// RealtyCopilot Studio worker.
// Routes: realtycopilot.app/api/studio/* (this file) and the cabinet in app.js (/api/app/*, /l/*, /m/*)
//   GET  /api/studio/health  -> { ok, ready, model, limit }   (ready=false until the OPENAI_KEY secret is set)
//   POST /api/studio/edit    -> multipart: photo (JPEG/PNG/WebP, <= 6 MB), opts (JSON), w, h
//                               answers with the OpenAI image JSON passed through untouched ({ data: [{ b64_json }] })
// Bindings: COUNTER (Durable Object, daily counters), secret OPENAI_KEY, vars IMAGE_MODEL / IMAGE_QUALITY / DAY_LIMIT_IP / DAY_LIMIT_ALL.
// No photo is stored here: it goes to the image model and the result goes back to the browser.

import { DurableObject } from 'cloudflare:workers';
import { handleApp, currentUser, chargeEdit, refundEdit, FREE_EDITS } from './app.js';

const MAX_BYTES = 6 * 1024 * 1024;
const ALLOWED_ORIGINS = ['https://realtycopilot.app', 'http://localhost:4321', 'http://127.0.0.1:4321'];

// What the model may and may not do. Product rule: the property is never changed, only tidied and gently complemented.
const BASE =
  'Edit this real estate listing photo. Keep the property EXACTLY as it is: the same room, the same camera position, framing and ' +
  'perspective, the same walls, floors, ceilings, windows, doors, built-in fixtures, appliances, furniture, finishes, the view ' +
  'through the windows, and every visible defect, stain, crack or sign of wear. Do NOT repair, repaint, replace, resize, move, add ' +
  'or remove any permanent feature. Outdoors, never remove poles, wires, fences, neighbouring buildings, trees or landscaping. ' +
  'Every piece of furniture and every appliance that stays must keep its exact shape, size, material, colour and position: ' +
  'do not redesign, restyle or replace furniture. Keep wall art, mirrors, clocks, lamps, curtains, rugs and plants.';
const RULES = {
  tidy: 'Remove loose clutter and movable mess only: bins, buckets, bags, boxes, cables lying on the floor, bottles, toiletries, ' +
    'laundry, dishes left out, cleaning tools. Show the plain surface that is behind them.',
  privacy: 'Remove personal items that identify people: photographs of people (framed or loose), greeting cards, documents, mail, ' +
    'calendars with handwriting, name plates, and any screen showing messages. Decorative pictures that show no people stay. ' +
    'Leave the empty surface or plain wall in their place.',
  cars: 'Remove parked vehicles and wheelie bins standing in front of the property. Rebuild only what is plainly continuing ' +
    'behind them (driveway, lawn, wall); do not invent gates, doors, windows or any new feature.',
  flowers: 'Add one small vase of fresh flowers on an existing table or counter, in a natural place. Add nothing else.',
  light: 'Gently balance exposure and white balance so the picture looks naturally bright and neutral. Do not change the time ' +
    'of day. If a window is blown out or dull, only soften its brightness; never replace or improve the view.',
};
const TAIL = 'Change nothing that is not listed above. Photorealistic result with the same aspect ratio and framing as the input.';

export function buildPrompt(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const parts = [BASE];
  if (o.tidy !== false) parts.push(RULES.tidy);
  parts.push(RULES.privacy);                       // always on: product rule
  for (const k of ['cars', 'flowers', 'light']) if (o[k] === true) parts.push(RULES[k]);
  parts.push(TAIL);
  return parts.join(' ');
}

// Output size: same shape as the input, both edges multiples of 16, total pixels inside the range the image API accepts.
export function targetSize(w, h) {
  w = Number(w); h = Number(h);
  if (!(w > 0 && h > 0)) return 'auto';
  let r = w / h; r = Math.min(3, Math.max(1 / 3, r));
  const MAXE = 1536, MINPX = 655360;
  let W = r >= 1 ? MAXE : MAXE * r, H = r >= 1 ? MAXE / r : MAXE;
  W = Math.round(W / 16) * 16; H = Math.round(H / 16) * 16;
  while (W * H < MINPX) { if (W <= H) W += 16; else H += 16; }
  return `${W}x${H}`;
}

const json = (o, status = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });

function cors(req) {
  const o = req.headers.get('Origin');
  return o && ALLOWED_ORIGINS.includes(o) ? { 'Access-Control-Allow-Origin': o, 'Vary': 'Origin' } : {};
}

const today = () => new Date().toISOString().slice(0, 10);

// Daily counters. One object per day; check-and-count is a single step, so two photos sent at the same moment
// cannot both slip under the limit (a KV counter would let them).
export class Counter extends DurableObject {
  async take(who, limWho, limAll) {
    const m = await this.ctx.storage.get(['ip:' + who, 'all']);
    const nWho = m.get('ip:' + who) || 0, nAll = m.get('all') || 0;
    if (nWho >= limWho) return { ok: false, code: 'limit' };
    if (nAll >= limAll) return { ok: false, code: 'busy' };
    await this.ctx.storage.put({ ['ip:' + who]: nWho + 1, all: nAll + 1 });
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 3 * 86400000);
    return { ok: true, left: limWho - nWho - 1 };
  }
  // Plain daily counter for anything else (for example requests left on listing pages). True while under the limit.
  async bump(key, limit) {
    const n = (await this.ctx.storage.get(key)) || 0;
    if (n >= limit) return false;
    await this.ctx.storage.put(key, n + 1);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 3 * 86400000);
    return true;
  }
  async alarm() { await this.ctx.storage.deleteAll(); }   // forget the day's counters (and the visitor addresses in them)
}

async function handleEdit(req, env) {
  const h = cors(req);
  const origin = req.headers.get('Origin');
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ error: 'Not allowed from this site.' }, 403);
  if (!env.OPENAI_KEY) return json({ error: 'Photo studio is not switched on yet.', code: 'not_ready' }, 503, h);

  const form = await req.formData().catch(() => null);
  if (!form) return json({ error: 'Send the photo as multipart form data.' }, 400, h);
  const photo = form.get('photo');
  if (!photo || typeof photo === 'string') return json({ error: 'Attach a photo (JPG, PNG or WebP).' }, 400, h);
  if (!/^image\/(jpeg|png|webp)$/.test(photo.type || '')) return json({ error: 'Only JPG, PNG or WebP photos.' }, 400, h);
  if (photo.size > MAX_BYTES) return json({ error: 'Photo too large (max 6 MB).' }, 400, h);
  let opts = {};
  try { opts = JSON.parse(form.get('opts') || '{}'); } catch { opts = {}; }

  // Count before the call: a request that reaches the image model costs money even if the visitor leaves.
  // A visitor with a cabinet spends the account's free allowance; without one, only the daily limits apply.
  // If the accounts database is unreachable, the studio keeps working for the visitor as if they had no cabinet.
  let user = null;
  try { user = await currentUser(req, env); } catch (e) { console.log('studio edit: account lookup failed', String(e).slice(0, 200)); }
  if (user && !(await chargeEdit(env, user)))
    return json({ error: `Your ${FREE_EDITS} free AI tidy-ups are used. You can still add photos as they are.`, code: 'quota' }, 402, h);
  const ip = req.headers.get('CF-Connecting-IP') || '0';
  const limIp = parseInt((user ? env.DAY_LIMIT_IP_ACCOUNT : env.DAY_LIMIT_IP) || '12', 10), limAll = parseInt(env.DAY_LIMIT_ALL || '200', 10);
  const t = await env.COUNTER.get(env.COUNTER.idFromName('day:' + today())).take(ip, limIp, limAll);
  if (!t.ok) {
    if (user) await refundEdit(env, user);
    return json(t.code === 'limit'
      ? { error: `Daily limit reached (${limIp} photos). Come back tomorrow.`, code: 'limit' }
      : { error: 'The studio is at capacity for today. Please try again tomorrow.', code: 'busy' }, 429, h);
  }

  const fd = new FormData();
  fd.append('model', env.IMAGE_MODEL || 'gpt-image-2.6-sunburst');
  fd.append('image[]', photo, photo.name || 'photo.jpg');
  fd.append('prompt', buildPrompt(opts));
  fd.append('size', targetSize(form.get('w'), form.get('h')));
  fd.append('quality', env.IMAGE_QUALITY || 'medium');
  fd.append('output_format', 'jpeg');
  fd.append('output_compression', '90');
  fd.append('n', '1');
  // Note: the multipart form of this endpoint rejects `store` ("Unknown parameter"); opting out of stored edits needs the JSON form.

  const base = env.OPENAI_BASE || 'https://api.openai.com';
  let r;
  try {
    r = await fetch(base + '/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_KEY}` }, body: fd });
  } catch (e) {
    console.log('studio edit network error', String(e).slice(0, 200));
    if (user) await refundEdit(env, user);
    return json({ error: 'The photo engine did not answer. Try again in a minute.', code: 'engine' }, 502, h);
  }
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    console.log('studio edit error', r.status, t.slice(0, 300));
    if (user) await refundEdit(env, user);
    const refused = r.status === 400 && /moderation|safety/i.test(t);
    return json({ error: refused ? 'This photo could not be processed. Try another one.' : 'The photo engine is busy. Try again in a minute.', code: refused ? 'refused' : 'engine' }, 502, h);
  }
  // Pass the answer through untouched: no parsing of a megabyte of base64 inside the worker.
  return new Response(r.body, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Studio-Left': String(t.left), 'Access-Control-Expose-Headers': 'X-Studio-Left', ...h } });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...cors(req), 'Access-Control-Allow-Methods': 'POST, GET, PUT, DELETE', 'Access-Control-Allow-Headers': 'Content-Type' } });
    try {
      const app = await handleApp(req, env, ctx, url);
      if (app) return app;
      if (url.pathname === '/api/studio/health' && req.method === 'GET')
        return json({ ok: true, ready: !!env.OPENAI_KEY, model: env.IMAGE_MODEL || 'gpt-image-2.6-sunburst', limit: parseInt(env.DAY_LIMIT_IP || '12', 10) }, 200, cors(req));
      if (url.pathname === '/api/studio/edit' && req.method === 'POST') return await handleEdit(req, env);
    } catch (e) {
      console.log('studio crash', String(e && e.stack || e).slice(0, 400));
      return json({ error: 'Service hiccup. Try again in a minute.' }, 502, cors(req));
    }
    return json({ error: 'Not found' }, 404, cors(req));
  },
};
