// RealtyCopilot cabinet: accounts, listings, photos, public listing pages.
// Routes (all on realtycopilot.app):
//   /api/app/*   JSON API for the cabinet page (/app/)
//   /l/<slug>    public page of one listing
//   /m/<key>     photos and logos from the R2 bucket
// Bindings: DB (D1), MEDIA (R2), COUNTER (Durable Object).
//
// Accounts: a visitor gets an account on first use, tied to the browser by a session cookie.
// Sign-in on another device: a one-time link sent to e-mail (binding EMAIL, Cloudflare Email Sending).

export const FREE_LISTINGS = 3;     // listings ever created on the free plan (deleting one does not give it back)
export const FREE_EDITS = 30;       // AI tidy-ups on the free plan
export const MAX_PHOTOS = 20;       // photos per listing
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MAX_LOGO_BYTES = 500 * 1024;
const LOGIN_MINUTES = 20;           // how long a sign-in link works
const LOGIN_FROM = 'RealtyCopilot <login@realtycopilot.app>';
const PLAN_PRICE = 50;              // shown on the "paid plan is coming" screen; no payment is taken yet
const ORIGINS = ['https://realtycopilot.app', 'http://localhost:4321', 'http://127.0.0.1:4321'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, created TEXT, email TEXT, email_verified INTEGER DEFAULT 0,
     name TEXT, brokerage TEXT, phone TEXT, license TEXT, logo TEXT, org_id TEXT, role TEXT DEFAULT 'owner',
     plan TEXT DEFAULT 'free', edits_used INTEGER DEFAULT 0, listings_created INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT, created TEXT)`,
  `CREATE TABLE IF NOT EXISTS listings (id TEXT PRIMARY KEY, user_id TEXT, org_id TEXT, slug TEXT UNIQUE, status TEXT,
     deal TEXT, ptype TEXT, title TEXT, location TEXT, price TEXT, beds TEXT, baths TEXT, sqft TEXT, features TEXT,
     description TEXT, lang TEXT DEFAULT 'en', created TEXT, updated TEXT, views INTEGER DEFAULT 0, leads INTEGER DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS listings_user ON listings (user_id)`,
  `CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, listing_id TEXT, user_id TEXT, pos INTEGER, w INTEGER, h INTEGER,
     has_edit INTEGER DEFAULT 0, use_edit INTEGER DEFAULT 0, verdict TEXT, changed REAL, kind TEXT, created TEXT)`,
  `CREATE INDEX IF NOT EXISTS photos_listing ON photos (listing_id)`,
  `CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, listing_id TEXT, user_id TEXT, name TEXT, contact TEXT, message TEXT, created TEXT)`,
  `CREATE INDEX IF NOT EXISTS leads_user ON leads (user_id)`,
  `CREATE TABLE IF NOT EXISTS waitlist (id TEXT PRIMARY KEY, user_id TEXT, email TEXT, note TEXT, created TEXT)`,
  `CREATE TABLE IF NOT EXISTS daily (listing_id TEXT, day TEXT, views INTEGER DEFAULT 0, PRIMARY KEY (listing_id, day))`,
  // sign-in by a link sent to e-mail: `logins` holds confirmed addresses, `login_tokens` the one-time links (only their hash)
  `CREATE TABLE IF NOT EXISTS logins (email TEXT PRIMARY KEY, user_id TEXT, created TEXT)`,
  `CREATE TABLE IF NOT EXISTS login_tokens (hash TEXT PRIMARY KEY, email TEXT, user_id TEXT, created TEXT, used INTEGER DEFAULT 0)`,
];
// Columns added after the first release. They are added to an existing database the first time a Worker starts.
const COLUMNS = {
  listings: { active: 'INTEGER DEFAULT 1', notes: 'TEXT', look: 'TEXT' },   // active = 0: the page says the listing is no longer available
  leads: { listing_title: 'TEXT' },                                         // kept so a request stays readable after its listing is deleted
};
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) schemaReady = (async () => {
    await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
    for (const [table, cols] of Object.entries(COLUMNS)) {
      // If the column list cannot be read, every column is simply tried; one that is already there is skipped by its error.
      const have = new Set(await env.DB.prepare(`PRAGMA table_info(${table})`).all().then((r) => r.results.map((c) => c.name), () => []));
      for (const [col, def] of Object.entries(cols)) if (!have.has(col))
        await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`).run().catch((e) => { if (!/duplicate column/i.test(String(e))) throw e; });
    }
  })().catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

// ---------- small helpers ----------
const json = (o, status = 200, extra = {}) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
const now = () => new Date().toISOString();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
function rid(n = 16) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map((b) => (b % 36).toString(36)).join('');
}
async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function readCookie(req, name) {
  const m = (req.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([a-z0-9]+)'));
  return m ? m[1] : null;
}
const slugify = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'home';
// Requests that change something must come from our own pages.
const fromOurSite = (req) => ORIGINS.includes(req.headers.get('Origin') || '');
const isJpeg = async (f) => { const b = new Uint8Array(await f.slice(0, 3).arrayBuffer()); return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff; };
const isPng = async (f) => { const b = new Uint8Array(await f.slice(0, 4).arrayBuffer()); return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47; };

// ---------- accounts ----------
export async function currentUser(req, env) {
  const token = readCookie(req, 'rc_sid');
  if (!token || !env.DB) return null;
  await ensureSchema(env);
  return env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ?').bind(await sha256hex(token)).first();
}
const cookieFor = (req, token, age = 31536000) =>
  `rc_sid=${token}; Path=/; Max-Age=${age}; HttpOnly;${new URL(req.url).protocol === 'https:' ? ' Secure;' : ''} SameSite=Lax`;
async function newSession(req, env, userId) {
  const token = rid(40);
  await env.DB.prepare('INSERT INTO sessions (hash, user_id, created) VALUES (?, ?, ?)').bind(await sha256hex(token), userId, now()).run();
  return cookieFor(req, token);
}
async function newAccount(req, env) {
  const id = 'u_' + rid(14);
  await env.DB.prepare('INSERT INTO users (id, created) VALUES (?, ?)').bind(id, now()).run();
  const cookie = await newSession(req, env, id);
  return { user: await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first(), cookie };
}
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Step 1 of sign-in: send a one-time link. The answer is the same whether or not the address is known.
async function loginRequest(req, env, user) {
  const b = await req.json().catch(() => ({}));
  const email = clean(b.email, 160).toLowerCase();
  if (!EMAIL_RE.test(email)) return json({ error: 'That e-mail does not look right.' }, 400);
  const ip = req.headers.get('CF-Connecting-IP') || '0', day = env.COUNTER.get(env.COUNTER.idFromName('day:' + now().slice(0, 10)));
  if (!(await day.bump('login:ip:' + ip, 8)) || !(await day.bump('login:to:' + email, 5)))
    return json({ error: 'Too many sign-in links today. Try again tomorrow.' }, 429);
  const token = rid(40), link = `${new URL(req.url).origin}/app/?login=${token}`;
  await env.DB.prepare('INSERT INTO login_tokens (hash, email, user_id, created) VALUES (?, ?, ?, ?)').bind(await sha256hex(token), email, user ? user.id : null, now()).run();
  if (!env.EMAIL || env.DEV_LOG_LINKS) { console.log('DEV sign-in link for', email, link); return json({ ok: true, dev: true }); }   // local runs: the link goes to the log, no mail is sent
  try {
    await env.EMAIL.send({
      to: email, from: LOGIN_FROM, subject: 'Your RealtyCopilot sign-in link',
      text: `Open this link to sign in to your RealtyCopilot cabinet:\n\n${link}\n\nIt works once, for ${LOGIN_MINUTES} minutes. If you did not ask for it, ignore this e-mail.`,
      html: `<p>Open this link to sign in to your RealtyCopilot cabinet:</p><p><a href="${link}" style="display:inline-block;background:#4f46e5;color:#fff;font-weight:700;padding:12px 18px;border-radius:10px;text-decoration:none">Sign in to RealtyCopilot</a></p><p style="color:#6b7280;font-size:13px">It works once, for ${LOGIN_MINUTES} minutes. If you did not ask for it, ignore this e-mail.</p>`,
    });
  } catch (e) {
    console.log('sign-in mail failed', e && e.code, String(e).slice(0, 200));
    return json({ error: 'We could not send the e-mail right now. Try again in a few minutes.', code: 'mail' }, 502);
  }
  return json({ ok: true });
}
// Step 2: the cabinet page posts the token from the link. Posting (not opening) keeps mail scanners from using it up.
async function loginVerify(req, env) {
  const b = await req.json().catch(() => ({}));
  const hash = await sha256hex(clean(b.token, 80));
  const used = await env.DB.prepare('UPDATE login_tokens SET used = 1 WHERE hash = ? AND used = 0 AND created > ?')
    .bind(hash, new Date(Date.now() - LOGIN_MINUTES * 60000).toISOString()).run();
  if (used.meta.changes !== 1) return json({ error: 'This sign-in link has expired or was already used. Ask for a new one.', code: 'expired' }, 400);
  const t = await env.DB.prepare('SELECT email, user_id FROM login_tokens WHERE hash = ?').bind(hash).first();
  const known = await env.DB.prepare('SELECT user_id FROM logins WHERE email = ?').bind(t.email).first();
  let userId = known && known.user_id;
  if (!userId) {
    // First confirmation of this address: it becomes the sign-in of the cabinet that asked for the link (or of a new one).
    const asker = t.user_id && (await env.DB.prepare('SELECT u.id FROM users u LEFT JOIN logins g ON g.user_id = u.id WHERE u.id = ? AND g.email IS NULL').bind(t.user_id).first());
    userId = asker ? asker.id : 'u_' + rid(14);
    const stmts = [env.DB.prepare('INSERT INTO logins (email, user_id, created) VALUES (?, ?, ?)').bind(t.email, userId, now())];
    if (!asker) stmts.unshift(env.DB.prepare('INSERT INTO users (id, created) VALUES (?, ?)').bind(userId, now()));
    await env.DB.batch(stmts);
  }
  return json({ ok: true }, 200, { 'Set-Cookie': await newSession(req, env, userId) });
}

// One AI tidy-up on the account. False when the free allowance is used up.
export async function chargeEdit(env, user) {
  if (user.plan !== 'free') return true;
  const r = await env.DB.prepare('UPDATE users SET edits_used = edits_used + 1 WHERE id = ? AND edits_used < ?').bind(user.id, FREE_EDITS).run();
  return r.meta.changes === 1;
}
export async function refundEdit(env, user) {
  if (user.plan !== 'free') return;
  await env.DB.prepare('UPDATE users SET edits_used = MAX(edits_used - 1, 0) WHERE id = ?').bind(user.id).run();
}

const photoView = (p) => ({ id: p.id, pos: p.pos, w: p.w, h: p.h, kind: p.kind || null, original: `/m/p/${p.id}-o.jpg`, edited: p.has_edit ? `/m/p/${p.id}-e.jpg` : null,
  useEdited: !!(p.has_edit && p.use_edit), verdict: p.verdict, changed: p.changed });

async function state(env, user) {
  const login = await env.DB.prepare('SELECT email FROM logins WHERE user_id = ?').bind(user.id).first();
  const rows = await env.DB.prepare(
    `SELECT l.id, l.slug, l.status, l.active, l.deal, l.title, l.location, l.price, l.views, l.leads, l.updated,
            (SELECT COUNT(*) FROM photos p WHERE p.listing_id = l.id) AS photos,
            (SELECT p.id || CASE WHEN p.has_edit AND p.use_edit THEN '-e' ELSE '-o' END FROM photos p WHERE p.listing_id = l.id ORDER BY p.pos LIMIT 1) AS cover
       FROM listings l WHERE l.user_id = ? AND l.status != 'archived' ORDER BY l.updated DESC`).bind(user.id).all();
  return {
    user: { email: user.email || '', name: user.name || '', brokerage: user.brokerage || '', phone: user.phone || '', license: user.license || '',
      logo: user.logo ? '/m/' + user.logo : null, plan: user.plan, signIn: login ? login.email : null },
    limits: { listings: FREE_LISTINGS, edits: FREE_EDITS, photos: MAX_PHOTOS, price: PLAN_PRICE },
    usage: { listings: user.listings_created, edits: user.edits_used },
    listings: rows.results.map((l) => ({ ...l, active: l.active !== 0, cover: l.cover ? `/m/p/${l.cover}.jpg` : null, url: `/l/${l.slug}/` })),
  };
}

const LISTING_FIELDS = { ptype: 60, title: 120, location: 160, price: 40, beds: 8, baths: 8, sqft: 12, features: 600, description: 3000, notes: 3000 };   // notes: the agent's own words, never shown on the page
function listingInput(b) {
  const out = {};
  for (const [k, max] of Object.entries(LISTING_FIELDS)) if (k in b) out[k] = clean(b[k], max);
  if ('deal' in b) out.deal = b.deal === 'rent' ? 'rent' : 'sale';
  return out;
}
async function ownListing(env, user, id) {
  return env.DB.prepare("SELECT * FROM listings WHERE id = ? AND user_id = ? AND status != 'archived'").bind(id, user.id).first();
}

// ---------- listing text from the agent's own words ----------
const PTYPES = ['Single-family home', 'Condo', 'Townhouse', 'Apartment', 'Multi-family', 'Land'];
const DRAFT_RULES = `You turn a real estate agent's notes into listing fields. Use ONLY facts that are in the notes. Never invent features, measurements, renovation claims, school or neighbourhood claims. Follow US Fair Housing rules: describe the property, never the people it suits (no "perfect for families", "ideal for young professionals", nothing about race, colour, religion, national origin, sex, familial status or disability).
Answer with JSON only, with exactly these keys:
- "deal": "sale" or "rent" if stated or clear from the price wording, otherwise "".
- "ptype": one of ${PTYPES.map((t) => `"${t}"`).join(', ')}, or "" if unclear.
- "title": up to 70 characters, factual, for example "3-bedroom home with a renovated kitchen".
- "location": neighbourhood, city and state as given.
- "price": as said, with the currency sign (rent: the monthly amount).
- "beds", "baths", "sqft": numbers as text.
- "features": up to 8 things the property has (deck, oak floors, kitchen island), comma separated. Not a list of rooms.
- "description": plain sentences that only restate facts from the notes, 30 to 110 words — as long as the facts need, never padded. Every clause must come from the notes. Do not add what a feature is good for, how it feels, or who would like it, and do not end with a sales sentence. Do not use: perfect, ideal, seamless, inviting, ample, convenience, enjoy, boasts, offering, providing, making it, stunning, charming, vibrant, dream, must-see, nestled. No exclamation marks.
- Wording: say "home" instead of "family home" (keep "single-family" and "multi-family" as property types), "primary bedroom" instead of "master bedroom", and "could be used as an office" style only if the agent said so.
Write in the language of the notes. Leave a key as "" when the notes do not say it.`;

async function chatJson(env, messages, maxTokens = 600) {
  const r = await fetch((env.OPENAI_BASE || 'https://api.openai.com') + '/v1/chat/completions', {
    method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: env.TEXT_MODEL || 'gpt-4o-mini', messages, response_format: { type: 'json_object' }, max_tokens: maxTokens, temperature: 0.2 }),
  });
  if (!r.ok) throw new Error('llm ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return JSON.parse((await r.json()).choices[0].message.content);
}
function draftFields(j) {
  const out = listingInput(j && typeof j === 'object' ? j : {});
  if (out.ptype && !PTYPES.includes(out.ptype)) out.ptype = '';
  if (j && j.deal !== 'sale' && j.deal !== 'rent') delete out.deal;
  delete out.notes;
  return out;
}
const notesFrom = (b) => ['deal', 'ptype', 'title', 'location', 'price', 'beds', 'baths', 'sqft', 'features']
  .filter((k) => b[k]).map((k) => `${k}: ${clean(b[k], 600)}`).join('; ');

async function transcribe(env, audio) {
  const base = env.OPENAI_BASE || 'https://api.openai.com';
  for (const model of [env.TRANSCRIBE_MODEL || 'gpt-4o-mini-transcribe', 'whisper-1']) {
    const fd = new FormData(); fd.append('file', audio, audio.name || 'voice.webm'); fd.append('model', model);
    const r = await fetch(base + '/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_KEY}` }, body: fd });
    if (r.ok) return clean((await r.json()).text, 3000);
    console.log('transcribe error', model, r.status, (await r.text()).slice(0, 200));
  }
  return null;
}
const dayCounter = (env) => env.COUNTER.get(env.COUNTER.idFromName('day:' + now().slice(0, 10)));
// Every e-mail left on the site or in the app is also written as one row to the owner's Google Sheet
// ("TrafficJet site subscribers") through a hidden Google Form: no key is needed. Failures are only logged.
const SHEET_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSevgcd_AVSW_wtkC2V3a_g3XWcHZMuvETRmyuRL-i7puEp1TQ/formResponse';
async function toSheet(env, email, source) {
  try {
    const r = await fetch(env.SHEET_FORM_URL || SHEET_FORM, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ 'entry.970197845': email, 'entry.671045262': clean('realtycopilot.app | ' + source, 900), 'entry.1347251051': 'no' }) });
    if (!r.ok) console.log('sheet row not saved', r.status);
  } catch (e) { console.log('sheet row not saved', String(e).slice(0, 120)); }
}
// Removes stored files, 1000 keys a call (the storage limit).
async function dropFiles(env, keys) { for (let i = 0; i < keys.length; i += 1000) await env.MEDIA.delete(keys.slice(i, i + 1000)); }
const photoKeys = (ids) => ids.flatMap((id) => [`p/${id}-o.jpg`, `p/${id}-e.jpg`]);

// The agent talks; we return the fields and a description. What was already typed is kept as context.
async function voice(req, env, user) {
  if (!env.OPENAI_KEY) return json({ error: 'Voice input is not switched on yet.', code: 'not_ready' }, 503);
  const form = await req.formData().catch(() => null), audio = form?.get('audio');
  if (!audio || typeof audio === 'string') return json({ error: 'No recording arrived. Try again.' }, 400);
  if (audio.size > 3 * 1024 * 1024) return json({ error: 'That recording is too long. Keep it under a minute.' }, 400);
  if (!/^(audio|video)\/(webm|mp4|mpeg|ogg|wav|x-m4a|m4a)/.test(audio.type || '')) return json({ error: 'This recording format is not supported.' }, 400);
  // mode=dictate: only the words, for a text field. Otherwise the words are also turned into listing fields.
  const dictate = form.get('mode') === 'dictate';
  if (!(await dayCounter(env).bump((dictate ? 'dictate:' : 'voice:') + user.id, dictate ? 40 : 20))) return json({ error: 'Voice input was used many times today. Type instead, or try tomorrow.' }, 429);
  const text = await transcribe(env, audio);
  if (!text || text.length < (dictate ? 2 : 8)) return json({ error: 'We could not make out the words. Tap and talk again, a little closer to the phone.', code: 'unclear' }, 422);
  if (dictate) return json({ ok: true, transcript: text });
  let current = {}; try { current = JSON.parse(form.get('current') || '{}'); } catch { current = {}; }
  const known = notesFrom(current), typed = clean(form.get('notes'), 3000);
  try {
    const j = await chatJson(env, [{ role: 'system', content: DRAFT_RULES },
      { role: 'user', content: (known ? `Already entered: ${known}\n` : '') + (typed ? `The agent wrote earlier: ${typed}\n` : '') + `The agent said: ${text}` }]);
    return json({ ok: true, transcript: text, fields: draftFields(j) });
  } catch (e) { console.log('voice draft failed', String(e).slice(0, 200)); return json({ ok: true, transcript: text, fields: {}, code: 'engine' }); }   // the words are still worth keeping
}
// The same as voice, for notes the agent typed.
async function draft(req, env, user) {
  if (!env.OPENAI_KEY) return json({ error: 'The writer is not switched on yet.', code: 'not_ready' }, 503);
  const b = await req.json().catch(() => ({})), text = clean(b.text, 3000);
  if (text.length < 10) return json({ error: 'Write a few words about the place first.' }, 400);
  if (!(await dayCounter(env).bump('draft:' + user.id, 30))) return json({ error: 'The writer was used many times today. Fill in the details by hand, or try tomorrow.' }, 429);
  const known = notesFrom(b.current && typeof b.current === 'object' ? b.current : {});
  try {
    const j = await chatJson(env, [{ role: 'system', content: DRAFT_RULES },
      { role: 'user', content: (known ? `Already entered: ${known}\n` : '') + `The agent wrote: ${text}` }]);
    return json({ ok: true, fields: draftFields(j) });
  } catch (e) { console.log('draft failed', String(e).slice(0, 200)); return json({ error: 'Could not write the listing now. Try again in a minute.', code: 'engine' }, 502); }
}
async function describe(req, env, user) {
  if (!env.OPENAI_KEY) return json({ error: 'The writer is not switched on yet.', code: 'not_ready' }, 503);
  const b = await req.json().catch(() => ({})), notes = notesFrom(b);
  if (notes.length < 10) return json({ error: 'Add a few details first.' }, 400);
  if (!(await dayCounter(env).bump('describe:' + user.id, 30))) return json({ error: 'The writer was used many times today. Try tomorrow.' }, 429);
  try {
    const j = await chatJson(env, [{ role: 'system', content: DRAFT_RULES }, { role: 'user', content: `Notes: ${notes}` }]);
    const d = clean(j.description, 3000);
    if (!d) throw new Error('empty');
    return json({ ok: true, description: d });
  } catch (e) { console.log('describe failed', String(e).slice(0, 200)); return json({ error: 'Could not write it now. Try again in a minute.', code: 'engine' }, 502); }
}

// ---------- automatic photo order ----------
// The order buyers expect in a listing: outside first, then living areas, kitchen, bedrooms, baths, the rest, outdoors last.
const KINDS = ['exterior', 'living', 'kitchen', 'dining', 'bedroom', 'bathroom', 'office', 'hallway', 'laundry', 'garage', 'outdoor', 'view', 'other'];
async function autoOrder(env, user, l) {
  const ph = (await env.DB.prepare('SELECT id, pos FROM photos WHERE listing_id = ? ORDER BY pos').bind(l.id).all()).results;
  if (ph.length < 2) return json({ ok: true, order: ph.map((p) => p.id), kinds: {} });
  if (!env.OPENAI_KEY) return json({ error: 'Automatic order is not switched on yet.', code: 'not_ready' }, 503);
  if (!(await env.COUNTER.get(env.COUNTER.idFromName('day:' + now().slice(0, 10))).bump('sort:' + user.id, 20)))
    return json({ error: 'Automatic order was used many times today. Use the arrows, or try tomorrow.' }, 429);
  const origin = env.PUBLIC_ORIGIN || 'https://realtycopilot.app';
  const content = [{ type: 'text', text: `You are sorting ${ph.length} real estate listing photos. For each photo, in the order given, name what it mainly shows using exactly one of: ${KINDS.join(', ')}. "exterior" is the front or outside of the building; "outdoor" is a yard, garden, patio, balcony, pool or carport; "view" is a view from the property. Answer with JSON only: {"kinds": ["...", "..."]} with exactly ${ph.length} items.` },
    ...ph.map((p) => ({ type: 'image_url', image_url: { url: `${origin}/m/p/${p.id}-o.jpg`, detail: 'low' } }))];
  let kinds = null;
  try {
    const r = await fetch((env.OPENAI_BASE || 'https://api.openai.com') + '/v1/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${env.OPENAI_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: env.VISION_MODEL || 'gpt-4o-mini', messages: [{ role: 'user', content }], response_format: { type: 'json_object' }, max_tokens: 400, temperature: 0 }),
    });
    if (!r.ok) console.log('auto order error', r.status, (await r.text()).slice(0, 300));
    else kinds = JSON.parse((await r.json()).choices[0].message.content).kinds;
  } catch (e) { console.log('auto order failed', String(e).slice(0, 200)); }
  if (!Array.isArray(kinds) || kinds.length !== ph.length) return json({ error: 'Could not sort the photos now. Use the arrows, or try again in a minute.', code: 'engine' }, 502);
  const rows = ph.map((p, i) => ({ id: p.id, pos: p.pos, kind: KINDS.includes(kinds[i]) ? kinds[i] : 'other' }));
  rows.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.pos - b.pos);
  await env.DB.batch(rows.map((r, i) => env.DB.prepare('UPDATE photos SET pos = ?, kind = ? WHERE id = ?').bind(i, r.kind, r.id)));
  return json({ ok: true, order: rows.map((r) => r.id), kinds: Object.fromEntries(rows.map((r) => [r.id, r.kind])) });
}

// ---------- API ----------
async function api(req, env, url, path) {
  const method = req.method;
  if (method !== 'GET' && !fromOurSite(req)) return json({ error: 'Not allowed from this site.' }, 403);
  await ensureSchema(env);

  // public: a buyer leaves a request on a listing page
  if (path === 'lead' && method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const contact = clean(b.contact, 160), name = clean(b.name, 80), message = clean(b.message, 1000);
    if (contact.length < 5) return json({ error: 'Leave a phone number or e-mail so the agent can reach you.' }, 400);
    const l = await env.DB.prepare("SELECT id, user_id, title FROM listings WHERE slug = ? AND status = 'published'").bind(clean(b.slug, 80)).first();
    if (!l) return json({ error: 'This listing is no longer available.' }, 404);
    const ip = req.headers.get('CF-Connecting-IP') || '0';
    const ok = await env.COUNTER.get(env.COUNTER.idFromName('day:' + now().slice(0, 10))).bump('lead:' + ip, 10);
    if (!ok) return json({ error: 'Too many requests today. Please call the agent instead.' }, 429);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO leads (id, listing_id, user_id, name, contact, message, created, listing_title) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind('ld_' + rid(12), l.id, l.user_id, name, contact, message, now(), l.title),
      env.DB.prepare('UPDATE listings SET leads = leads + 1 WHERE id = ?').bind(l.id),
    ]);
    return json({ ok: true });
  }

  // public: someone on the landing page leaves an e-mail — to test the product, or to hear when the paid plan opens
  if (path === 'interest' && method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const email = clean(b.email, 160).toLowerCase();
    if (!EMAIL_RE.test(email)) return json({ error: 'That e-mail does not look right.' }, 400);
    const ip = req.headers.get('CF-Connecting-IP') || '0';
    if (!(await dayCounter(env).bump('interest:' + ip, 6))) return json({ error: 'Too many requests today. Try again tomorrow.' }, 429);
    const kind = b.kind === 'paid' ? 'paid plan' : 'tester', role = ['agent', 'owner', 'other'].includes(b.role) ? b.role : '';
    const note = [kind, role, clean(b.message, 600)].filter(Boolean).join(' | ');
    await env.DB.prepare('INSERT INTO waitlist (id, user_id, email, note, created) VALUES (?, ?, ?, ?, ?)').bind('w_' + rid(12), null, email, note, now()).run();
    await toSheet(env, email, note);
    return json({ ok: true });
  }

  let user = await currentUser(req, env), setCookie = null;
  if (path === 'login' && method === 'POST') return loginRequest(req, env, user);
  if (path === 'login/verify' && method === 'POST') return loginVerify(req, env);
  if (path === 'logout' && method === 'POST') {
    const token = readCookie(req, 'rc_sid');
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await sha256hex(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': cookieFor(req, 'x', 0) });
  }
  if (path === 'start' && method === 'POST') {
    if (!user) { const a = await newAccount(req, env); user = a.user; setCookie = a.cookie; }
    return json({ ok: true, ...(await state(env, user)) }, 200, setCookie ? { 'Set-Cookie': setCookie } : {});
  }
  if (!user) return json({ error: 'Open your cabinet first.', code: 'no_session' }, 401);

  if (path === 'me' && method === 'GET') return json({ ok: true, ...(await state(env, user)) });

  if (path === 'profile' && method === 'PUT') {
    const b = await req.json().catch(() => ({}));
    const email = clean(b.email, 160);
    if (email && !EMAIL_RE.test(email)) return json({ error: 'That e-mail does not look right.' }, 400);
    await env.DB.prepare('UPDATE users SET name = ?, brokerage = ?, phone = ?, license = ?, email = ? WHERE id = ?')
      .bind(clean(b.name, 80), clean(b.brokerage, 100), clean(b.phone, 40), clean(b.license, 40), email, user.id).run();
    return json({ ok: true });
  }
  if (path === 'logo' && method === 'POST') {
    const f = (await req.formData().catch(() => null))?.get('logo');
    if (!f || typeof f === 'string') return json({ error: 'Attach a logo file.' }, 400);
    if (f.size > MAX_LOGO_BYTES) return json({ error: 'Logo too large (max 500 KB).' }, 400);
    const ext = (await isPng(f)) ? 'png' : (await isJpeg(f)) ? 'jpg' : null;
    if (!ext) return json({ error: 'Logo must be a PNG or JPG file.' }, 400);
    const key = `logo/${rid(18)}.${ext}`;
    await env.MEDIA.put(key, f.stream(), { httpMetadata: { contentType: ext === 'png' ? 'image/png' : 'image/jpeg' } });
    if (user.logo) await env.MEDIA.delete(user.logo).catch(() => {});
    await env.DB.prepare('UPDATE users SET logo = ? WHERE id = ?').bind(key, user.id).run();
    return json({ ok: true, logo: '/m/' + key });
  }
  if (path === 'waitlist' && method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const email = clean(b.email, 160);
    if (!EMAIL_RE.test(email)) return json({ error: 'That e-mail does not look right.' }, 400);
    await env.DB.prepare('INSERT INTO waitlist (id, user_id, email, note, created) VALUES (?, ?, ?, ?, ?)').bind('w_' + rid(12), user.id, email, clean(b.note, 300), now()).run();
    await toSheet(env, email, 'in the app | ' + clean(b.note, 300));
    return json({ ok: true });
  }
  // Deletes the cabinet and everything in it: files first, so nothing is left in storage if a later step fails.
  if (path === 'account' && method === 'DELETE') {
    const b = await req.json().catch(() => ({}));
    if (b.confirm !== true) return json({ error: 'Confirm the deletion first.' }, 400);
    const ph = (await env.DB.prepare('SELECT id FROM photos WHERE user_id = ?').bind(user.id).all()).results;
    try { await dropFiles(env, [...photoKeys(ph.map((p) => p.id)), ...(user.logo ? [user.logo] : [])]); }
    catch (e) { console.log('account delete: files', String(e).slice(0, 200)); return json({ error: 'Could not delete everything right now. Try again in a minute.' }, 502); }
    const mine = (sql) => env.DB.prepare(sql).bind(user.id);
    await env.DB.batch([
      mine('DELETE FROM daily WHERE listing_id IN (SELECT id FROM listings WHERE user_id = ?)'),
      mine('DELETE FROM photos WHERE user_id = ?'), mine('DELETE FROM leads WHERE user_id = ?'), mine('DELETE FROM listings WHERE user_id = ?'),
      mine('DELETE FROM waitlist WHERE user_id = ?'),
      env.DB.prepare('DELETE FROM login_tokens WHERE user_id = ? OR email IN (SELECT email FROM logins WHERE user_id = ?)').bind(user.id, user.id),
      mine('DELETE FROM logins WHERE user_id = ?'), mine('DELETE FROM sessions WHERE user_id = ?'), mine('DELETE FROM users WHERE id = ?'),
    ]);
    return json({ ok: true }, 200, { 'Set-Cookie': cookieFor(req, 'x', 0) });
  }
  if (path === 'voice' && method === 'POST') return voice(req, env, user);
  if (path === 'draft' && method === 'POST') return draft(req, env, user);
  if (path === 'describe' && method === 'POST') return describe(req, env, user);
  if (path === 'leads' && method === 'GET') {
    const r = await env.DB.prepare(`SELECT d.name, d.contact, d.message, d.created, COALESCE(l.title, d.listing_title, 'Deleted listing') AS title
      FROM leads d LEFT JOIN listings l ON l.id = d.listing_id WHERE d.user_id = ? ORDER BY d.created DESC LIMIT 50`).bind(user.id).all();
    return json({ ok: true, leads: r.results });
  }

  if (path === 'listings' && method === 'POST') {
    // Check-and-count in one statement, so two taps cannot create a fourth free listing.
    const r = await env.DB.prepare("UPDATE users SET listings_created = listings_created + 1 WHERE id = ? AND (plan != 'free' OR listings_created < ?)").bind(user.id, FREE_LISTINGS).run();
    if (r.meta.changes !== 1) return json({ error: `The free plan includes ${FREE_LISTINGS} listings.`, code: 'paywall', price: PLAN_PRICE }, 402);
    const b = listingInput(await req.json().catch(() => ({})));
    const id = 'l_' + rid(14), t = now(), title = b.title || 'New listing', slug = slugify(title) + '-' + rid(5);
    await env.DB.prepare(`INSERT INTO listings (id, user_id, org_id, slug, status, deal, ptype, title, location, price, beds, baths, sqft, features, description, notes, created, updated)
      VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, user.id, user.org_id || null, slug, b.deal || 'sale', b.ptype || '', title, b.location || '', b.price || '', b.beds || '', b.baths || '', b.sqft || '', b.features || '', b.description || '', b.notes || '', t, t).run();
    return json({ ok: true, id, url: `/l/${slug}/` });
  }

  let m = path.match(/^listings\/(l_[a-z0-9]+)$/);
  if (m) {
    const l = await ownListing(env, user, m[1]);
    if (!l) return json({ error: 'Listing not found.' }, 404);
    if (method === 'GET') {
      const ph = await env.DB.prepare('SELECT * FROM photos WHERE listing_id = ? ORDER BY pos').bind(l.id).all();
      return json({ ok: true, listing: { ...l, active: l.active !== 0, url: `/l/${l.slug}/` }, photos: ph.results.map(photoView) });
    }
    if (method === 'DELETE') {
      // Gone for good: the photo files, then the rows. Requests already received stay, with the title they came for.
      const ph = (await env.DB.prepare('SELECT id FROM photos WHERE listing_id = ?').bind(l.id).all()).results;
      try { await dropFiles(env, photoKeys(ph.map((p) => p.id))); }
      catch (e) { console.log('listing delete: files', String(e).slice(0, 200)); return json({ error: 'Could not delete the listing right now. Try again in a minute.' }, 502); }
      await env.DB.batch([
        env.DB.prepare('UPDATE leads SET listing_title = ? WHERE listing_id = ? AND listing_title IS NULL').bind(l.title, l.id),
        env.DB.prepare('DELETE FROM photos WHERE listing_id = ?').bind(l.id),
        env.DB.prepare('DELETE FROM daily WHERE listing_id = ?').bind(l.id),
        env.DB.prepare('DELETE FROM listings WHERE id = ?').bind(l.id),
      ]);
      return json({ ok: true });
    }
    if (method === 'PUT') {
      const b = await req.json().catch(() => ({}));
      const f = listingInput(b), sets = [], vals = [];
      for (const [k, v] of Object.entries(f)) { sets.push(`${k} = ?`); vals.push(v); }
      if (typeof b.active === 'boolean') { sets.push('active = ?'); vals.push(b.active ? 1 : 0); }
      if (b.status === 'published' || b.status === 'draft') {
        if (b.status === 'published') {
          const title = f.title ?? l.title, location = f.location ?? l.location;
          const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE listing_id = ?').bind(l.id).first();
          if (!title || !location || !n.n) return json({ error: 'To publish, add a title, a location and at least one photo.' }, 400);
        }
        sets.push('status = ?'); vals.push(b.status);
        // The address is made when the listing is first published, from the title it has by then.
        if (b.status === 'published' && l.status === 'draft' && /^new-listing-/.test(l.slug)) {
          l.slug = slugify(f.title ?? l.title) + '-' + rid(5); sets.push('slug = ?'); vals.push(l.slug);
        }
      }
      sets.push('updated = ?'); vals.push(now());
      const stmts = [env.DB.prepare(`UPDATE listings SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, l.id)];
      if (Array.isArray(b.order)) b.order.slice(0, MAX_PHOTOS).forEach((pid, i) =>
        stmts.push(env.DB.prepare('UPDATE photos SET pos = ? WHERE id = ? AND listing_id = ?').bind(i, clean(pid, 40), l.id)));
      if (b.use && typeof b.use === 'object') for (const [pid, v] of Object.entries(b.use).slice(0, MAX_PHOTOS))
        stmts.push(env.DB.prepare('UPDATE photos SET use_edit = ? WHERE id = ? AND listing_id = ? AND has_edit = 1').bind(v ? 1 : 0, clean(pid, 40), l.id));
      await env.DB.batch(stmts);
      return json({ ok: true, url: `/l/${l.slug}/` });
    }
  }

  m = path.match(/^listings\/(l_[a-z0-9]+)\/sort$/);
  if (m && method === 'POST') {
    const l = await ownListing(env, user, m[1]);
    if (!l) return json({ error: 'Listing not found.' }, 404);
    return autoOrder(env, user, l);
  }

  m = path.match(/^listings\/(l_[a-z0-9]+)\/photos$/);
  if (m && method === 'POST') {
    const l = await ownListing(env, user, m[1]);
    if (!l) return json({ error: 'Listing not found.' }, 404);
    const c = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(pos), -1) AS last FROM photos WHERE listing_id = ?').bind(l.id).first();
    if (c.n >= MAX_PHOTOS) return json({ error: `A listing can hold up to ${MAX_PHOTOS} photos.`, code: 'full' }, 400);
    const form = await req.formData().catch(() => null);
    const orig = form?.get('original'), edit = form?.get('edited');
    if (!orig || typeof orig === 'string' || !(await isJpeg(orig))) return json({ error: 'Send the photo as a JPEG file.' }, 400);
    if (orig.size > MAX_PHOTO_BYTES) return json({ error: 'Photo too large (max 3 MB).' }, 400);
    const hasEdit = edit && typeof edit !== 'string' && edit.size <= MAX_PHOTO_BYTES && (await isJpeg(edit));
    let meta = {}; try { meta = JSON.parse(form.get('meta') || '{}'); } catch { meta = {}; }
    const id = 'ph' + rid(18), put = { httpMetadata: { contentType: 'image/jpeg' } };
    await env.MEDIA.put(`p/${id}-o.jpg`, orig.stream(), put);
    if (hasEdit) await env.MEDIA.put(`p/${id}-e.jpg`, edit.stream(), put);
    const verdict = ['ok', 'review'].includes(meta.verdict) ? meta.verdict : null;
    const row = { id, pos: c.last + 1, w: Math.round(Number(meta.w)) || 0, h: Math.round(Number(meta.h)) || 0, has_edit: hasEdit ? 1 : 0,
      use_edit: hasEdit && meta.useEdited !== false ? 1 : 0, verdict: hasEdit ? verdict : null, changed: hasEdit ? Number(meta.changed) || 0 : null };
    await env.DB.batch([
      env.DB.prepare('INSERT INTO photos (id, listing_id, user_id, pos, w, h, has_edit, use_edit, verdict, changed, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, l.id, user.id, row.pos, row.w, row.h, row.has_edit, row.use_edit, row.verdict, row.changed, now()),
      env.DB.prepare('UPDATE listings SET updated = ? WHERE id = ?').bind(now(), l.id),
    ]);
    return json({ ok: true, photo: photoView(row) });
  }

  m = path.match(/^photos\/(ph[a-z0-9]+)$/);
  if (m && method === 'DELETE') {
    const p = await env.DB.prepare('SELECT id FROM photos WHERE id = ? AND user_id = ?').bind(m[1], user.id).first();
    if (!p) return json({ error: 'Photo not found.' }, 404);
    await env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(p.id).run();
    await env.MEDIA.delete([`p/${p.id}-o.jpg`, `p/${p.id}-e.jpg`]).catch(() => {});
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}

// ---------- files ----------
async function media(env, key) {
  if (!/^(p\/ph[a-z0-9]+-[oe]\.jpg|logo\/[a-z0-9]+\.(png|jpg))$/.test(key)) return new Response('Not found', { status: 404 });
  const o = await env.MEDIA.get(key);
  if (!o) return new Response('Not found', { status: 404 });
  return new Response(o.body, { headers: { 'Content-Type': o.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } });
}

// ---------- public listing page ----------
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|headless|lighthouse/i;

async function listingPage(req, env, ctx, slug) {
  await ensureSchema(env);
  const l = await env.DB.prepare("SELECT * FROM listings WHERE slug = ? AND status != 'archived'").bind(slug).first();
  const viewer = l ? await currentUser(req, env) : null;
  const owner = !!(l && viewer && viewer.id === l.user_id);
  if (!l || (l.status !== 'published' && !owner))
    return new Response('<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Listing not found</title><body style="font-family:system-ui;padding:40px;text-align:center"><h1>This listing is not available</h1><p><a href="https://realtycopilot.app/app/">Create your own listing page →</a></p>', { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const [ph, agent] = await Promise.all([
    env.DB.prepare('SELECT * FROM photos WHERE listing_id = ? ORDER BY pos').bind(l.id).all(),
    env.DB.prepare('SELECT name, brokerage, phone, email, license, logo FROM users WHERE id = ?').bind(l.user_id).first(),
  ]);
  if (!owner && req.method === 'GET' && !BOT.test(req.headers.get('User-Agent') || '')) {
    const day = now().slice(0, 10);
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare('UPDATE listings SET views = views + 1 WHERE id = ?').bind(l.id),
      env.DB.prepare('INSERT INTO daily (listing_id, day, views) VALUES (?, ?, 1) ON CONFLICT (listing_id, day) DO UPDATE SET views = views + 1').bind(l.id, day),
    ]).catch(() => {}));
  }
  return new Response(listingHTML(l, ph.results.map(photoView), agent || {}, owner), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function listingHTML(l, photos, a, owner) {
  const rent = l.deal === 'rent';
  const price = l.price ? esc(l.price) + (rent && !/\/|per|mo/i.test(l.price) ? ' / month' : '') : '';
  const facts = [l.ptype, l.beds && `${l.beds} bd`, l.baths && `${l.baths} ba`, l.sqft && `${l.sqft} sqft`].filter(Boolean).map(esc).join(' · ');
  const shot = (p, hero) => {
    const src = p.useEdited ? p.edited : p.original;
    return `<figure class="${hero ? 'hero' : 'cell'}"><a href="${src}"><img src="${src}" alt="${esc(l.title)}" loading="${hero ? 'eager' : 'lazy'}"${p.w && p.h ? ` width="${p.w}" height="${p.h}"` : ''}></a>${
      p.useEdited ? `<figcaption><span class="tag">Digitally altered</span> <a href="${p.original}">See the original photo</a></figcaption>` : ''}</figure>`;
  };
  const altered = photos.some((p) => p.useEdited);
  const hasAgent = a.name || a.brokerage || a.phone || a.email || a.logo;
  const desc = esc(l.description).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>');
  const feats = (l.features || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
  const off = l.status === 'published' && l.active === 0;      // still opens, but says it is no longer available
  const ask = off ? 'Contact the agent' : rent ? 'Ask about this rental' : 'Ask about this home';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#ffffff">
<title>${esc(l.title)}${l.location ? ' — ' + esc(l.location) : ''}</title>
<meta name="description" content="${esc((l.description || l.title).slice(0, 150))}">
<meta name="robots" content="noindex,follow">
<meta property="og:title" content="${esc(l.title)}"><meta property="og:description" content="${esc((l.description || '').slice(0, 150))}">
${photos[0] ? `<meta property="og:image" content="https://realtycopilot.app${photos[0].useEdited ? photos[0].edited : photos[0].original}">` : ''}
<link rel="icon" href="/favicon.svg">
<style>*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,system-ui,sans-serif;color:#111114;background:#fff;line-height:1.45;font-size:17px;-webkit-font-smoothing:antialiased}
.wrap{max-width:760px;margin:0 auto;padding:18px 16px 120px}a{color:#111114;text-underline-offset:3px}
.draft{background:#f2f2f7;border-radius:14px;padding:12px 14px;margin-bottom:14px;font-size:15px}
.badge{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:#166534;background:#f2f2f7;border-radius:999px;padding:4px 11px}.badge::before{content:"";width:8px;height:8px;border-radius:50%;background:#16a34a}
.badge.off{color:#48484a}.badge.off::before{background:#8e8e93}.gone{background:#111114;color:#fff;border-radius:14px;padding:14px 16px;margin-bottom:14px;font-size:16px}.gone strong{display:block;font-size:18px}.was{color:#636366;text-decoration:line-through}
h1{font-size:30px;line-height:1.12;font-weight:800;letter-spacing:-.02em;margin:12px 0 4px}.loc{color:#636366;font-size:16px}.price{font-size:26px;font-weight:800;letter-spacing:-.01em;margin-top:10px}.facts{color:#636366;font-size:16px;margin-top:2px}
figure{margin:0}img{display:block;width:100%;height:auto;border-radius:16px;background:#f2f2f7}.hero{margin-top:16px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.cell img{aspect-ratio:4/3;object-fit:cover;border-radius:12px}@media(min-width:620px){.grid{grid-template-columns:repeat(3,1fr)}}
figcaption{font-size:12px;color:#636366;margin-top:5px}.tag{display:inline-block;background:#111114;color:#fff;font-weight:700;font-size:10px;letter-spacing:.04em;text-transform:uppercase;border-radius:999px;padding:2px 8px}
.card{padding:22px 0 0;margin-top:22px;border-top:1px solid #e5e5ea}h2{font-size:22px;font-weight:700;letter-spacing:-.01em;margin:0 0 8px}.card p{margin:0 0 10px}
ul.f{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:8px}ul.f li{background:#f2f2f7;border-radius:999px;padding:6px 13px;font-size:15px}
.agent{display:flex;gap:14px;align-items:center}.agent img{width:64px;height:64px;border-radius:14px;object-fit:contain;background:#f2f2f7}
label{display:block;font-size:13px;color:#636366;margin-top:14px}input,textarea{display:block;width:100%;border:0;border-bottom:1px solid #e5e5ea;border-radius:0;padding:6px 0 8px;font:inherit;color:#111114;background:transparent}input:focus,textarea:focus{outline:0;border-bottom-color:#111114;box-shadow:0 1px 0 #111114}
button,.cta a{display:flex;align-items:center;justify-content:center;width:100%;margin-top:16px;background:#111114;color:#fff;border:0;border-radius:14px;padding:0 20px;min-height:52px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}button:active,.cta a:active{opacity:.75}
button:focus-visible,a:focus-visible{outline:2px solid #111114;outline-offset:2px}
#ls{display:block;margin-top:10px;font-size:15px}.note{font-size:13px;color:#636366;margin-top:14px}.ok{color:#15803d;font-weight:600}.bad{color:#d70015;font-weight:600}
.foot{text-align:center;font-size:13px;color:#636366;margin-top:34px}
.cta{position:fixed;left:0;right:0;bottom:0;padding:10px 16px calc(12px + env(safe-area-inset-bottom));background:rgba(255,255,255,.88);-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px);border-top:1px solid rgba(0,0,0,.06)}.cta a{max-width:728px;margin:0 auto}
@media(min-width:760px){.cta{display:none}.wrap{padding-bottom:64px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}</style></head><body><main class="wrap">
${owner && l.status !== 'published' ? '<div class="draft"><strong>Draft.</strong> Only you can see this page. Publish it in your cabinet to share the link.</div>' : ''}
${off ? `<div class="gone" role="status"><strong>No longer available</strong>This ${rent ? 'rental' : 'home'} is off the market. You can still ask the agent about similar ones.</div>` : ''}
<span class="badge${off ? ' off' : ''}">${off ? 'No longer available' : rent ? 'For rent' : 'For sale'}</span>
<h1>${esc(l.title)}</h1>${l.location ? `<div class="loc">${esc(l.location)}</div>` : ''}
${price ? `<div class="price${off ? ' was' : ''}">${price}</div>` : ''}${facts ? `<div class="facts">${facts}</div>` : ''}
${photos[0] ? shot(photos[0], true) : ''}
${photos.length > 1 ? `<div class="grid">${photos.slice(1).map((p) => shot(p, false)).join('')}</div>` : ''}
${altered ? '<p class="note">Photos marked “Digitally altered” were tidied with AI: loose clutter and personal items were removed. Nothing about the property itself was changed, and the original of each photo is one tap away.</p>' : ''}
${desc ? `<section class="card"><h2>About this ${rent ? 'rental' : 'home'}</h2><p>${desc}</p></section>` : ''}
${feats.length ? `<section class="card"><h2>Features</h2><ul class="f">${feats.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></section>` : ''}
${hasAgent ? `<section class="card"><h2>Listed by</h2><div class="agent">${a.logo ? `<img src="/m/${esc(a.logo)}" alt="${esc(a.brokerage || a.name || 'Agent')} logo">` : ''}<div>
${a.name ? `<strong>${esc(a.name)}</strong><br>` : ''}${a.brokerage ? `${esc(a.brokerage)}<br>` : ''}${a.license ? `<span class="loc">Lic. #${esc(a.license)}</span><br>` : ''}
${a.phone ? `<a href="tel:${esc(a.phone.replace(/[^+\d]/g, ''))}">${esc(a.phone)}</a><br>` : ''}${a.email ? `<a href="mailto:${esc(a.email)}">${esc(a.email)}</a>` : ''}</div></div></section>` : ''}
<section class="card" id="ask"><h2>${ask}</h2>
<form id="lead"><label for="ln">Your name</label><input id="ln" autocomplete="name" maxlength="80">
<label for="lc">Phone or e-mail *</label><input id="lc" required autocomplete="email" maxlength="160">
<label for="lm">Message</label><textarea id="lm" rows="3" maxlength="1000" placeholder="${off ? 'What are you looking for?' : rent ? 'When would you like to move in?' : 'When would you like to see it?'}"></textarea>
<button type="submit">Send request</button><span id="ls" role="status" aria-live="polite"></span></form></section>
<p class="foot">Page made with <a href="https://realtycopilot.app/app/">RealtyCopilot</a> — listing pages for agents, free to start.</p>
</main><div class="cta"><a href="#ask">${ask}</a></div><script>
document.getElementById('lead').addEventListener('submit',async function(e){e.preventDefault();var s=document.getElementById('ls');s.className='';s.textContent='Sending…';
try{var r=await fetch('/api/app/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({slug:${JSON.stringify(l.slug)},name:document.getElementById('ln').value,contact:document.getElementById('lc').value,message:document.getElementById('lm').value})});
var j=await r.json();if(r.ok){s.className='ok';s.textContent='Sent. The agent will get back to you.';e.target.reset();}else{s.className='bad';s.textContent=j.error||'Could not send. Try again.';}}
catch(x){s.className='bad';s.textContent='Connection lost. Try again.';}});
if('IntersectionObserver' in window){new IntersectionObserver(function(e){document.querySelector('.cta').style.visibility=e[0].isIntersecting?'hidden':'';}).observe(document.getElementById('lead'));}
</script></body></html>`;
}

// ---------- entry ----------
export async function handleApp(req, env, ctx, url) {
  const p = url.pathname;
  if (p.startsWith('/api/app/')) return api(req, env, url, p.slice(9).replace(/\/$/, ''));
  if (p.startsWith('/m/') && req.method === 'GET') return media(env, p.slice(3));
  const m = p.match(/^\/l\/([a-z0-9-]{3,80})\/?$/);
  if (m && (req.method === 'GET' || req.method === 'HEAD')) return listingPage(req, env, ctx, m[1]);
  return null;
}
