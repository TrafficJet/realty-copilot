// AI improvement of one listing photo: the prompt, the call to the image model, and the before/after check.
// Product rule: the agent picks how far a photo is improved (level 1, 2 or 3). At every level the home keeps its
// real layout, size, fixtures and surroundings; every improved photo is labelled and its original stays one tap away.

import decode from './jpeg-decoder.js';
import { CHECK_W, comparePhotos, checkVerdict } from '../../../src/lib/photoCheck.js';

export const LEVELS = [1, 2, 3];
export const levelOf = (v) => (LEVELS.includes(Number(v)) ? Number(v) : 1);

// True at every level: what the home IS does not change.
const BASE =
  'Edit this real estate listing photo. It must stay a truthful picture of the SAME property: the same room or building, the ' +
  'same camera position and framing, the same layout, room size and proportions, the same walls, floors, ceilings, windows, ' +
  'doors, stairs, built-in fixtures, cabinets, appliances and furniture in the same places, the same materials and colours, ' +
  'and the same view through the windows. Do NOT add, remove, move, resize, redesign or replace any permanent feature, ' +
  'furniture or appliance. Outdoors, keep every building, shed, fence, pole, wire, tree, shrub, driveway and neighbouring ' +
  'house exactly where and how it is. Never repair structural damage: holes in walls, floors or ceilings, missing or broken ' +
  'parts, broken fixtures, sagging or collapsed areas and large cracks stay visible exactly as they are. ' +
  'Never add anything that is not in the photo: no new paths, paving, steps, lamps, planting beds, shrubs, furniture, ' +
  'blinds or decor. A dirt path stays a dirt path and bare ground does not become paving. What is seen through windows ' +
  'and open doors stays exactly as photographed: the same buildings, trees and ground outside, never a new lawn, house or ' +
  'garden. Appliances and cabinets keep their exact position and shape, even when one stands pulled out or crooked. ' +
  'The roof keeps its exact shape and every ridge, hip and porch line. Floors keep the same boards, tiles or sheet and ' +
  'the same pattern; wood stays that wood, vinyl stays that vinyl.';
const PRIVACY =
  'Remove personal items that identify people: photographs of people (framed or loose), greeting cards, documents, mail, ' +
  'calendars with handwriting, name plates, and any screen showing messages. Decorative pictures that show no people stay. ' +
  'Leave the empty surface or plain wall in their place.';
const STEPS = {
  1: 'LEVEL 1, basic clean-up. Remove loose clutter and movable mess: bins, buckets, bags, boxes, cables lying on the floor, ' +
    'bottles, toiletries, laundry, dishes left out, cleaning tools, forgotten clothes or caps hanging on walls, rubbish and ' +
    'junk left in the yard. Show the plain surface behind them. Balance exposure and white balance so the picture is ' +
    'naturally bright and neutral. Straighten the picture so vertical lines are vertical and the horizon is level, without ' +
    'changing the viewpoint. Outdoors, clear fallen leaves, twigs and litter from the grass and paths and freshen dull ' +
    'grass to a natural healthy green.',
  2: 'LEVEL 2, clean and tidy home. Also make the lawn even, dense and green, including over ' +
    'thin and bare patches, with neat edges. Clean the outside of the house: wash dirt, algae, moss and streaks off the ' +
    'roof, siding, walls, porch, steps and paths so they look freshly washed in their real colour and material. Indoors, ' +
    'remove every cobweb, including long thin strands and dusty threads hanging or stretched across walls, corners, ' +
    'ceilings and door frames (a thin dark thread lying on a wall is a cobweb, not a crack), and remove dust, dirt, grime, ' +
    'smudges, scuff marks and small surface marks from walls, ceilings, floors, doors, ' +
    'trim, cabinets and appliances, so every surface looks freshly cleaned. Touch up small cosmetic blemishes such as ' +
    'chipped or flaking paint spots and light scratches.',
  3: 'LEVEL 3, best presentation. Also show every surface in well-kept condition. ' +
    'Walls and ceilings in even, fresh, rich paint of their existing colour, without stains, marks, scratches or patchy ' +
    'areas. Floors clean and evenly finished in their existing material, without scratches, dull or worn patches. Cabinets, ' +
    'doors and trim clean with an even finish in their existing colour. Windows clean and clear. Outdoors, fresh clean ' +
    'siding and roof in their existing colour, a lush healthy lawn, tidy beds, and healthy foliage on the shrubs and ' +
    'plants that are already there. Use warm, bright, inviting natural light; a dull grey sky may become a soft blue sky ' +
    'with light clouds.',
};
// What each level must still leave alone (level 3 has only the BASE limits).
const KEEP = {
  1: 'Keep every stain, mark, scratch and sign of wear on walls, floors, ceilings and cabinets, and keep bare patches and ' +
    'the shape of the lawn.',
  2: 'Water stains, mould, worn-through finishes and anything that needs real repair stay as they are.',
  3: '',
};
const EXTRA = {
  cars: 'Remove parked vehicles and wheelie bins standing in front of the property. Rebuild only what is plainly continuing ' +
    'behind them (driveway, lawn, wall); do not invent gates, doors, windows or any new feature.',
  flowers: 'Add one small vase of fresh flowers on an existing table or counter, in a natural place. Add nothing else.',
};
const TAIL = 'Change nothing that is not listed above. Do not invent detail that is not in the photo. Photorealistic result ' +
  'with the same aspect ratio and framing as the input.';

// What a buyer is told under the photos, by the highest level used on the page.
export const LEVEL_NOTE = {
  1: 'clutter and personal items were removed, the light was balanced and the grass was tidied',
  2: 'clutter and personal items were removed, surfaces were cleaned, small cosmetic marks were touched up, and the lawn and light were improved',
  3: 'clutter and personal items were removed and surfaces, finishes, lawn, sky and light were improved to show the home at its best',
};

export function buildPrompt(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const lv = levelOf(o.level), parts = [BASE];
  for (const n of LEVELS) if (n <= lv) parts.push(STEPS[n]);   // each level includes the ones below it
  if (KEEP[lv]) parts.push(KEEP[lv]);
  parts.push(PRIVACY);                              // always on: product rule
  for (const k of ['cars', 'flowers']) if (o[k] === true) parts.push(EXTRA[k]);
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
export function checkEdit(beforeJpeg, afterJpeg, level) {
  const opt = { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 12, maxMemoryUsageInMB: 96 };
  const a = decode(beforeJpeg, opt), b = decode(afterJpeg, opt);
  const W = CHECK_W, H = Math.max(32, Math.round(W * a.height / a.width));
  const res = comparePhotos(shrink(a, W, H), shrink(b, W, H), W, H);
  return { verdict: checkVerdict(res, level), changed: Math.round(res.changedPct * 10) / 10, score: Math.round(res.score * 100) / 100 };
}
