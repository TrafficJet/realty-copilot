// AI tidy-up of one listing photo: the prompt, the call to the image model, and the before/after check.
// Product rule: the property is never changed, only tidied.

import decode from './jpeg-decoder.js';
import { CHECK_W, comparePhotos, checkVerdict } from '../../../src/lib/photoCheck.js';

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

// Sends one stored photo to the image model. Answers { ok: true, bytes } with the edited JPEG,
// or { ok: false, code, error } where code is 'refused' (the model declined the picture) or 'engine'.
export async function editStored(env, jpegBytes, opts, w, h) {
  const fd = new FormData();
  fd.append('model', env.IMAGE_MODEL || 'gpt-image-2.6-sunburst');
  fd.append('image[]', new Blob([jpegBytes], { type: 'image/jpeg' }), 'photo.jpg');
  fd.append('prompt', buildPrompt(opts));
  fd.append('size', targetSize(w, h));
  fd.append('quality', env.IMAGE_QUALITY || 'medium');
  fd.append('output_format', 'jpeg');
  fd.append('output_compression', '90');
  fd.append('n', '1');
  let r;
  try { r = await fetch((env.OPENAI_BASE || 'https://api.openai.com') + '/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_KEY}` }, body: fd }); }
  catch (e) { console.log('tidy network error', String(e).slice(0, 200)); return { ok: false, code: 'engine', error: 'The photo engine did not answer. Try again in a minute.' }; }
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    console.log('tidy error', r.status, t.slice(0, 300));
    const refused = r.status === 400 && /moderation|safety/i.test(t);
    return { ok: false, code: refused ? 'refused' : 'engine', error: refused ? 'This photo could not be processed. The original is kept.' : 'The photo engine is busy. Try again in a minute.' };
  }
  let b64 = null;
  try { b64 = (await r.json()).data[0].b64_json; } catch { b64 = null; }
  if (!b64) return { ok: false, code: 'engine', error: 'The photo engine sent no picture. Try again in a minute.' };
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8)) return { ok: false, code: 'engine', error: 'The photo engine sent no picture. Try again in a minute.' };
  return { ok: true, bytes };
}

// A decoded picture averaged down to W x H (RGBA), the same working size the browser check uses.
function shrink(img, W, H) {
  const out = new Uint8ClampedArray(W * H * 4), d = img.data, sw = img.width, sh = img.height;
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * sh / H), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sh / H));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * sw / W), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sw / W));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0, i = (yy * sw + x0) * 4; xx < x1; xx++, i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      const o = (y * W + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return out;
}

// Is the edited picture still the same room from the same viewpoint? { verdict: 'ok' | 'review' | 'rejected', changed }
export function checkEdit(beforeJpeg, afterJpeg) {
  const opt = { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 12, maxMemoryUsageInMB: 96 };
  const a = decode(beforeJpeg, opt), b = decode(afterJpeg, opt);
  const W = CHECK_W, H = Math.max(32, Math.round(W * a.height / a.width));
  const res = comparePhotos(shrink(a, W, H), shrink(b, W, H), W, H);
  return { verdict: checkVerdict(res), changed: Math.round(res.changedPct * 10) / 10, score: Math.round(res.score * 100) / 100 };
}
