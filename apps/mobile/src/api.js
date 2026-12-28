// Talks to the RealtyCopilot server. The session token lives in the phone's secure storage.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { BASE, APP_VERSION } from './config';

const KEY = 'rc_token';
let token = null;

const WEB = Platform.OS === 'web';      // the browser test build uses the site's cookie instead of a token
export async function loadToken() { if (WEB) return null; try { token = await SecureStore.getItemAsync(KEY); } catch { token = null; } return token; }
export async function saveToken(t) { if (WEB) return; token = t || null; try { if (t) await SecureStore.setItemAsync(KEY, t); else await SecureStore.deleteItemAsync(KEY); } catch { /* the session still works until the app is closed */ } }
// ---------- sending files ----------
// This Expo version replaces the phone's fetch with its own, which does not take React Native's { uri } file parts.
// So the file is read into memory here and the multipart body is put together by hand: the same bytes on every platform.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function fromBase64(str) {
  const clean = str.replace(/[^A-Za-z0-9+/]/g, ''), len = Math.floor(clean.length * 3 / 4), out = new Uint8Array(len);
  for (let i = 0, o = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]), b = B64.indexOf(clean[i + 1]), c = B64.indexOf(clean[i + 2]), d = B64.indexOf(clean[i + 3]);
    const n = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
    if (o < len) out[o++] = (n >> 16) & 255; if (c >= 0 && o < len) out[o++] = (n >> 8) & 255; if (d >= 0 && o < len) out[o++] = n & 255;
  }
  return out;
}
export async function fileBytes(uri) {
  if (WEB) return new Uint8Array(await (await fetch(uri)).arrayBuffer());
  const blob = await new Promise((ok, no) => {      // a local file can be opened this way on both Android and iPhone
    const x = new XMLHttpRequest(); x.responseType = 'blob';
    x.onload = () => ok(x.response); x.onerror = () => no(new Error('could not open the file')); x.open('GET', uri, true); x.send(null);
  });
  const dataUrl = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('could not read the file')); r.readAsDataURL(blob); });
  if (blob.close) blob.close();
  return fromBase64(dataUrl.slice(dataUrl.indexOf(',') + 1));
}
const utf8 = (t) => { const e = unescape(encodeURIComponent(t)), u = new Uint8Array(e.length); for (let i = 0; i < e.length; i++) u[i] = e.charCodeAt(i); return u; };
// One request with a file in it. `fields` are plain text values; `file` is { field, uri, name, type }.
export async function send(path, fields, file, opt = {}) {
  let bytes;
  try { bytes = await fileBytes(file.uri); } catch (e) { note('read ' + file.name, e); return { ok: false, error: 'The file could not be read from the phone. Try again.' }; }
  if (opt.minBytes && bytes.length < opt.minBytes) return { ok: false, tiny: true, error: 'That was too short.' };
  const boundary = '----rc' + Math.random().toString(36).slice(2) + Date.now().toString(36), parts = [];
  for (const [k, v] of Object.entries(fields || {})) parts.push(utf8(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(utf8(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), bytes, utf8(`\r\n--${boundary}--\r\n`));
  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { body.set(p, o); o += p.length; }
  return call(path, { method: 'POST', raw: body, type: 'multipart/form-data; boundary=' + boundary, timeout: opt.timeout || 120000 });
}

// The last few things that went wrong, for the "Diagnostics" view in Account (helps when a tester reports a problem).
export const TROUBLE = [];
function note(what, e) { TROUBLE.unshift(`${new Date().toISOString().slice(11, 19)} ${what}: ${String((e && e.message) || e).slice(0, 160)}`); TROUBLE.length = Math.min(TROUBLE.length, 30); }

export const abs = (path) => (path && path.startsWith('/') ? BASE + path : path);

// One request. Always answers an object with `ok`; never throws.
export async function call(path, opt = {}) {
  const headers = { Accept: 'application/json' };
  if (!WEB) headers['X-RC-Client'] = `app/${Platform.OS} ${APP_VERSION}`;
  if (token) headers.Authorization = 'Bearer ' + token;
  const init = { method: opt.method || 'GET', headers };
  if (opt.json) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opt.json); }
  if (opt.raw) { headers['Content-Type'] = opt.type; init.body = opt.raw; }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), opt.timeout || 30000);
  init.signal = ctl.signal;
  let r, j = {};
  try { r = await fetch(BASE + '/api/app' + path, init); }
  catch (e) { clearTimeout(timer); note((opt.method || 'GET') + ' ' + path, e); return { ok: false, offline: true, error: ctl.signal.aborted ? 'This is taking too long. Check the connection and try again.' : 'No connection. Check the internet and try again.' }; }
  clearTimeout(timer);
  try { j = await r.json(); } catch { j = {}; }
  if (j && j.token) await saveToken(j.token);
  if (!r.ok) note(`${opt.method || 'GET'} ${path} ${r.status}`, j.error || '');
  return { ...j, ok: r.ok && j.ok !== false, status: r.status };
}

// Opens the cabinet: the one this phone already has, or a new empty one.
export async function start() { await loadToken(); return call('/start', { method: 'POST' }); }
