// Before/after check for AI-edited listing photos. Runs in the browser, no dependencies.
// Question it answers: is the edited picture still the same room from the same viewpoint,
// and roughly how much of the frame was redrawn?
// Both pictures are first drawn to the same small canvas (see CHECK_W); pass their RGBA pixels here.

export const CHECK_W = 192;          // working width in pixels
const MAX_SHIFT = 0.06;              // search window for frame shift, share of width
const BLOCK = 16;                    // block size for the change map

function gray(rgba, n) {
  const g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  return g;
}
function blur(src, W, H) {           // 3x3 box blur, edges clamped
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) { const yy = Math.min(H - 1, Math.max(0, y + dy));
      for (let dx = -1; dx <= 1; dx++) s += src[yy * W + Math.min(W - 1, Math.max(0, x + dx))]; }
    out[y * W + x] = s / 9;
  }
  return out;
}
function edges(g, W, H) {            // Sobel gradient magnitude: tolerant to brightness and colour changes
  const e = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const gx = g[i - W + 1] + 2 * g[i + 1] + g[i + W + 1] - g[i - W - 1] - 2 * g[i - 1] - g[i + W - 1];
    const gy = g[i + W - 1] + 2 * g[i + W] + g[i + W + 1] - g[i - W - 1] - 2 * g[i - W] - g[i - W + 1];
    e[i] = Math.sqrt(gx * gx + gy * gy);
  }
  return e;
}
// zero-mean normalised cross-correlation of a window of `a` against the same window of `b` moved by (dx, dy)
function zncc(a, b, W, x0, y0, x1, y1, dx, dy) {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
  for (let y = y0; y < y1; y++) { const ra = y * W, rb = (y + dy) * W + dx;
    for (let x = x0; x < x1; x++) { const p = a[ra + x], q = b[rb + x]; sa += p; sb += q; saa += p * p; sbb += q * q; sab += p * q; n++; } }
  const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  return { c: va > 1e-6 && vb > 1e-6 ? (sab - sa * sb / n) / Math.sqrt(va * vb) : 0, va: va / n, vb: vb / n };
}

/** Compare two pictures of identical size W x H (RGBA pixel arrays). */
export function comparePhotos(rgbaBefore, rgbaAfter, W, H) {
  const n = W * H;
  const ea = edges(blur(gray(rgbaBefore, n), W, H), W, H), eb = edges(blur(gray(rgbaAfter, n), W, H), W, H);
  const R = Math.max(2, Math.round(W * MAX_SHIFT));
  let best = { c: -2, dx: 0, dy: 0 };
  for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) {       // coarse search
    const c = zncc(ea, eb, W, R, R, W - R, H - R, dx, dy).c; if (c > best.c) best = { c, dx, dy };
  }
  const coarse = best;
  for (let dy = coarse.dy - 1; dy <= coarse.dy + 1; dy++) for (let dx = coarse.dx - 1; dx <= coarse.dx + 1; dx++) {   // refine
    if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
    const c = zncc(ea, eb, W, R, R, W - R, H - R, dx, dy).c; if (c > best.c) best = { c, dx, dy };
  }
  // change map on blocks, each block allowed to settle within +-2 px of the global shift
  let blocks = 0, changed = 0, flat = 0; const map = [];
  for (let y = R + 2; y + BLOCK <= H - R - 2; y += BLOCK) for (let x = R + 2; x + BLOCK <= W - R - 2; x += BLOCK) {
    let bc = -2, va = 0, vb = 0;
    for (let ddy = -2; ddy <= 2; ddy++) for (let ddx = -2; ddx <= 2; ddx++) {
      const r = zncc(ea, eb, W, x, y, x + BLOCK, y + BLOCK, best.dx + ddx, best.dy + ddy);
      if (r.c > bc) { bc = r.c; va = r.va; vb = r.vb; }
    }
    blocks++;
    const quiet = va < 40 && vb < 40;                       // both blocks are plain surface: nothing to compare
    if (quiet) flat++; else if (bc < 0.35) changed++;
    map.push({ x: x / W, y: y / H, w: BLOCK / W, h: BLOCK / H, c: quiet ? 1 : bc });
  }
  const shiftPct = Math.max(Math.abs(best.dx), Math.abs(best.dy)) / W * 100;
  const changedPct = blocks ? changed / blocks * 100 : 0;
  return { score: best.c, dx: best.dx, dy: best.dy, shiftPct, changedPct, flatPct: blocks ? flat / blocks * 100 : 0, map };
}

/**
 * Turn the numbers into a decision.
 * Thresholds come from 35 saved pairs (18 honest edits, 17 different rooms): honest edits scored 0.48-0.99
 * with up to 18% of blocks changed; different rooms scored at most 0.22 with at least 57% changed.
 *  ok       - same room, same viewpoint
 *  review   - probably the same room, but a lot was redrawn: the person must look
 *  rejected - the AI drew a different room: do not offer this picture
 */
// Higher levels repaint surfaces and lawns on purpose, so more of the picture may change before a person must look.
// Level 1 keeps the measured thresholds. Levels 2 and 3 are first estimates: they still need saved pairs to be tuned.
const LIMITS = {
  1: { okScore: 0.4, okChanged: 35, badScore: 0.3, badChanged: 50 },
  2: { okScore: 0.35, okChanged: 50, badScore: 0.25, badChanged: 70 },
  3: { okScore: 0.3, okChanged: 65, badScore: 0.2, badChanged: 85 },
};
export function checkVerdict(r, level) {
  const t = LIMITS[level] || LIMITS[1];
  if (r.score >= t.okScore && r.changedPct <= t.okChanged && r.shiftPct <= 5) return 'ok';
  if (r.score < t.badScore || r.changedPct > t.badChanged) return 'rejected';
  return 'review';
}
