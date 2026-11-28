// The word mark's write-on (T256): when each point of the script is inked, as a pen would ink it. Not a wipe: the ink
// flows along the strokes themselves, the distance travelled inside the letterforms (a geodesic, Dijkstra over the
// filled mask) from where the pen sets down. The R is written first from the end of its hook, then the joined
// "ingmaster" from its left; the pieces the pen lifts for (the i's dot, the t's bar) are inked as the run passes them.
import { coverage, flatten } from './raster.mjs';
import { WORDMARK_BOX, WORDMARK_D } from './wordmark.mjs';

/** Where the R's pen sets down: the end of its hook, in the mark's own units. */
const R_START = [10, 83];
/** A later stroke starts when the one before is this far through (overlap, as a quick hand writes). */
const OVERLAP = 0.8;
/** A lifted piece waits this long (in units of ink travelled) after the run passes beneath it. */
const LIFT = 24;

let cached = null;

/**
 * The pen-time field on the mark's own 644 x 184 grid: `t[y * w + x]` is in [0, 1] where there's ink (0 the first
 * point inked, 1 the last), and Infinity where there's none.
 */
export function inkTimes() {
  if (cached) return cached;
  const { w, h } = WORDMARK_BOX;
  const cov = coverage(flatten(WORDMARK_D), { w, h, scale: 1, ss: 4 });
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = cov[i] >= 0.5 ? 1 : 0;
  const comps = components(mask, w, h);
  const t = new Float64Array(w * h).fill(Infinity);
  const total = comps.reduce((n, c) => n + c.length, 0);
  const big = comps.filter(c => c.length > total * 0.03), small = comps.filter(c => c.length <= total * 0.03);
  const seedOf = c => {
    const rIdx = nearest(c, w, R_START);
    if (dist2(rIdx, w, R_START) < 30 * 30) return rIdx;
    return c.reduce((best, i) => (i % w < best % w ? i : best), c[0]);
  };
  big.sort((a, b) => minX(a, w) - minX(b, w));
  let offset = 0;
  for (const c of big) {
    const d = geodesic(mask, w, h, seedOf(c));
    let max = 0;
    for (const i of c) { t[i] = offset + d[i]; max = Math.max(max, d[i]); }
    offset += max * OVERLAP;
  }
  // a lifted piece: when the run has passed beneath it, then its own stroke from its left
  for (const c of small) {
    const cx = c.reduce((n, i) => n + (i % w), 0) / c.length;
    let under = Infinity;
    for (let y = 0; y < h; y++) for (let x = Math.max(0, Math.round(cx - 6)); x <= Math.min(w - 1, Math.round(cx + 6)); x++) {
      const v = t[y * w + x];
      if (v < under && !c.includes(y * w + x)) under = v;
    }
    if (!Number.isFinite(under)) under = (cx / w) * offset;
    const d = geodesic(mask, w, h, seedOf(c));
    for (const i of c) t[i] = under + LIFT + d[i];
  }
  let max = 0;
  for (const v of t) if (Number.isFinite(v)) max = Math.max(max, v);
  for (let i = 0; i < t.length; i++) if (Number.isFinite(t[i])) t[i] /= max;
  cached = { t, w, h, mask };
  return cached;
}

function components(mask, w, h) {
  const seen = new Uint8Array(mask.length), out = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const comp = [], stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w;
      comp.push(i);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    out.push(comp);
  }
  return out;
}

/** Distance inside the mask from `seed` (8-connected, diagonal steps √2): Dijkstra on a binary heap. */
function geodesic(mask, w, h, seed) {
  const d = new Float64Array(mask.length).fill(Infinity);
  const heap = [[0, seed]];
  d[seed] = 0;
  while (heap.length) {
    const [dv, i] = pop(heap);
    if (dv > d[i]) continue;
    const x = i % w, y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (!mask[j]) continue;
      const nd = dv + (dx && dy ? Math.SQRT2 : 1);
      if (nd < d[j]) { d[j] = nd; push(heap, [nd, j]); }
    }
  }
  return d;
}

function push(heap, item) {
  heap.push(item);
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heap[p][0] <= heap[i][0]) break;
    [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
  }
}

function pop(heap) {
  const top = heap[0], last = heap.pop();
  if (heap.length) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
      if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
      if (m === i) break;
      [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
    }
  }
  return top;
}

const minX = (c, w) => c.reduce((m, i) => Math.min(m, i % w), Infinity);
const dist2 = (i, w, [px, py]) => ((i % w) - px) ** 2 + (Math.floor(i / w) - py) ** 2;
const nearest = (c, w, p) => c.reduce((best, i) => (dist2(i, w, p) < dist2(best, w, p) ? i : best), c[0]);
