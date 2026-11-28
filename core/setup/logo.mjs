// The Ringmaster logo in the terminal (T256): the ring (the favicon's: three arcs of 84°, r 300, stroke 55.4, the
// gaps at the top and the two lower diagonals) and the script word mark, drawn on a grid of dots (2 x 4 to a cell),
// and its launch, staged as a show:
//   the house lights: a soft spotlight pool fades up on the dark terminal (cell backgrounds, so it's smooth);
//   the ring, big, centre stage, comes in as the board's launch loop does (board/index.html, T210): the line, the
//     ring's three dashes laid out straight, rides out of a soft tunnel along the ring's foot and loops up like a
//     roller coaster, slowing, its head hot, until it fills the ring exactly, the board's cream all round;
//   the ring flies up to its place and shrinks, and lands with a burst of sparks;
//   the script writes on under it, the pen's tip hot, sparks falling from it;
//   a sheen sweeps across the whole mark, and the tagline types on.
// `scene` lays it out for a terminal size once; `frame` draws one moment of it.
import { coverage, flatten } from './raster.mjs';
import { inkTimes } from './ink.mjs';
import { WORDMARK_BOX, WORDMARK_D } from './wordmark.mjs';

/** The launch's beats, in seconds. */
export const BEATS = {
  lights: [0, 0.6], // the spotlight pool fades up
  ring: [0.1, 1.55], // the line rides in out of a tunnel and loops up into the big ring, and holds
  fly: [1.75, 2.45], // it flies up to its place and lands
  write: [2.25, 3.95], // the script writes on
  sheen: [3.85, 4.5], // a sheen sweeps across
  tagline: [4.05, 4.75], // the tagline types on
  end: 4.85,
};

/**
 * Warm white throughout (D-T256r1): the board's cream (--rm-wordmark) is the colour; light and shade are its
 * brightness, never another hue. HOT is the near-white of a highlight (the pen's tip, a glint, the sheen), SHADE the
 * cream in shadow (a spark dying).
 */
export const CREAM = [245, 233, 207], HOT = [255, 251, 242], SHADE = CREAM.map(v => Math.round(v * 0.6));
/** The spotlight's light, at full: a warm grey, how far a lit cell's background moves towards it. */
export const SPOT = [66, 63, 57], SPOT_MAX = 0.24;
/** The mark as it lands, a step dimmer, before the sheen passes and leaves it the board's cream. */
const WET = CREAM.map(v => v * 0.8);

/** The ring's dashes: 84° in every 120°, so at rest centred at 90° (its foot), -30° and 210° (clockwise from 3 o'clock,
 * y down): the gaps at the top and the two lower diagonals. */
const PERIOD = 120, DASH = 84;
/** The ring's stroke, as a fraction of its radius (55.4 / 2 / 300). */
const HALF_WIDTH = 0.0923;
/** How far ahead of where the script's ink has reached it blends in, and how long the pen's heat trails. */
const SOFT = 0.012, TRAIL = 0.05;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const mix = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const outCubic = x => 1 - (1 - x) ** 3;
const inOutSine = x => -(Math.cos(Math.PI * x) - 1) / 2;
const inOutCubic = x => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const progress = (t, [a, b]) => clamp((t - a) / (b - a));
/** A small seeded generator, so every run (and every still) has the same sparks. */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/**
 * Lays the logo out for a terminal of `cols` x `rows` cells. The word mark is as wide as the terminal allows, up to
 * 112 columns, and narrower if the height needs it; the ring rests above it, 0.19 of its width across (the board's
 * proportion); the whole is centred, a line left free below for the tagline. The big ring of the opening fills most
 * of the screen's height.
 */
export function scene(cols, rows) {
  const dw = cols * 2, dh = rows * 4;
  let wordCols = Math.min(112, cols - 16), layout;
  for (; ; wordCols -= 2) {
    const s = (wordCols * 2) / WORDMARK_BOX.w; // dots per mark unit
    const wordW = Math.round(WORDMARK_BOX.w * s), wordH = Math.ceil(WORDMARK_BOX.h * s);
    const ringR = Math.round(wordW * 0.095), gap = Math.round(ringR * 0.5);
    const total = ringR * 2 + gap + wordH + 8; // 8: the tagline's line and a blank above it
    layout = { s, wordW, wordH, ringR, gap, total };
    if (total <= dh - 8 || wordCols <= 40) break;
  }
  const { s, wordW, wordH, ringR, gap, total } = layout;
  const top = Math.max(0, Math.round((dh - total) / 2 / 4) * 4);
  const wordX = Math.round((dw - wordW) / 2), wordY = top + ringR * 2 + gap;
  const rest = { cx: dw / 2, cy: top + ringR, r: ringR * (1 - HALF_WIDTH) - 0.5 };
  const bigR = Math.min(dh * 0.4, dw * 0.22);
  const big = { cx: dw / 2, cy: dh / 2 - 2, r: bigR * (1 - HALF_WIDTH) };
  // the word mark's coverage and pen times, once
  const cov = coverage(flatten(WORDMARK_D), { w: wordW, h: wordH, scale: s, ss: 8 });
  const ink = inkTimes(), tau = new Float32Array(wordW * wordH).fill(Infinity);
  const front = []; // every inked dot, by when the pen reaches it: where the pen is at any moment
  for (let y = 0; y < wordH; y++) for (let x = 0; x < wordW; x++) {
    if (cov[y * wordW + x] <= 0) continue;
    const u0 = Math.floor(x / s) - 1, u1 = Math.ceil((x + 1) / s) + 1, v0 = Math.floor(y / s) - 1, v1 = Math.ceil((y + 1) / s) + 1;
    let m = Infinity;
    for (let v = Math.max(0, v0); v <= Math.min(ink.h - 1, v1); v++) for (let u = Math.max(0, u0); u <= Math.min(ink.w - 1, u1); u++) m = Math.min(m, ink.t[v * ink.w + u]);
    tau[y * wordW + x] = m;
    if (m < Infinity && cov[y * wordW + x] > 0.5) front.push([m, wordX + x, wordY + y]);
  }
  front.sort((a, b) => a[0] - b[0]);
  const word = { x: wordX, y: wordY, w: wordW, h: wordH, cov, tau };
  const sc = { cols, rows, dw, dh, ring: rest, big, word, taglineRow: (wordY + wordH) / 4 + 1 };
  sc.sparks = sparks(sc, front);
  return sc;
}

/** Where the pen is at write progress `p` (0 to 1): the furthest inked dot it has reached. */
function penAt(front, p) {
  let lo = 0, hi = front.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (front[m][0] <= p) lo = m; else hi = m - 1; }
  return front[lo];
}

/** The sparks, each `{ t0, life, x, y, vx, vy }` in seconds and dots (per second): the ring's landing, the pen's. */
function sparks(sc, front) {
  const rand = rng(256), out = [], g = sc.dh * 1.1;
  const { cx, cy, r } = sc.ring;
  for (let k = 0; k < 64; k++) {
    const a = rand() * Math.PI * 2, v = (0.6 + rand()) * r * 2.6;
    out.push({ t0: BEATS.fly[1] - 0.04 + rand() * 0.08, life: 0.45 + rand() * 0.5, x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.8 - r, g });
  }
  const [w0, w1] = BEATS.write;
  for (let k = 0; k < 140; k++) {
    const t0 = w0 + (w1 - w0) * (k / 140) * 0.97 + rand() * 0.01;
    const [, x, y] = penAt(front, inOutSine(progress(t0, BEATS.write)) * (1 + SOFT));
    out.push({ t0, life: 0.3 + rand() * 0.45, x, y, vx: (rand() - 0.5) * 70, vy: -(20 + rand() * 60), g });
  }
  return out;
}

/**
 * The logo at `t` seconds into its launch (BEATS.end or more: at rest): `ink`, how much of each dot is drawn (0 to
 * 1), `rgb`, each dot's colour (three floats a dot), both the size of the terminal's dot grid; and `light`, the
 * spotlight on each cell (0 to 1, a cell each).
 */
export function frame(sc, t) {
  const n = sc.dw * sc.dh;
  const f = { ink: new Float32Array(n), rgb: new Float32Array(n * 3), light: new Float32Array(sc.cols * sc.rows) };
  drawLight(sc, t, f);
  drawRing(sc, t, f);
  drawWord(sc, t, f);
  drawSparks(sc, t, f);
  drawSheen(sc, t, f);
  return f;
}

/** Puts colour `c` at dot `i` with coverage `a`, if it covers more than what's there. */
function put(f, i, a, c) {
  if (a <= f.ink[i]) return;
  f.ink[i] = a;
  f.rgb[i * 3] = c[0]; f.rgb[i * 3 + 1] = c[1]; f.rgb[i * 3 + 2] = c[2];
}

function drawLight(sc, t, f) {
  // the pool follows the ring up, and widens to take in the word; a stage light's flicker as it warms
  const up = progress(t, BEATS.lights), fly = inOutCubic(progress(t, BEATS.fly));
  const flicker = up < 1 ? 1 - 0.3 * (1 - up) * Math.abs(Math.sin(t * 47) * Math.sin(t * 19)) : 1;
  const level = outCubic(up) * flicker * lerp(1, 0.55, progress(t, [BEATS.sheen[1], BEATS.end]));
  if (level <= 0) return;
  const cx = sc.cols / 2, cy = lerp(sc.big.cy / 4, (sc.ring.cy + sc.word.y + sc.word.h) / 8, fly);
  const rx = lerp(sc.big.r / 2 + 14, sc.word.w / 4 + 14, fly), ry = lerp(sc.big.r / 4 + 6, (sc.word.y + sc.word.h - sc.ring.cy) / 8 + 7, fly);
  for (let row = 0; row < sc.rows; row++) for (let col = 0; col < sc.cols; col++) {
    const d = ((col + 0.5 - cx) / rx) ** 2 + ((row + 0.5 - cy) / ry) ** 2;
    // quantised, so a still pool rewrites no cells
    f.light[row * sc.cols + col] = Math.round(level * Math.exp(-d * 1.6) * 32) / 32;
  }
}

function drawRing(sc, t, f) {
  if (t < BEATS.ring[0]) return;
  const q = inOutCubic(progress(t, BEATS.fly));
  const cx = lerp(sc.big.cx, sc.ring.cx, q), cy = lerp(sc.big.cy, sc.ring.cy, q), r = lerp(sc.big.r, sc.ring.r, q);
  const hw = r * HALF_WIDTH * 1.06 + 0.35, L = 2 * Math.PI * r, foot = cy + r;
  // the tunnels' mouths, either side of centre (the board's 40 units to the ring's 6.5, inside the screen), opaque
  // 0.55 of the way in, eased between: the line fades in out of the left one and never shows an end
  const mouth = Math.min(6.15 * sc.big.r, sc.dw / 2 - 4);
  const tunnel = x => {
    const d = Math.abs(x - cx) / mouth;
    return d <= 0.55 ? 1 : d >= 1 ? 0 : inOutSine((1 - d) / 0.45);
  };
  // the head's place on the track, from a ring's length back in the left tunnel (as the board's, whose mouth is about
  // that far: so the line spends the same share of the move on the run in) to L (the line fills the loop: the still
  // logo), slowing as it comes round; it holds there, and from the fly it is the ring
  const IN = -(Math.max(L, mouth) + hw + 2), p = progress(t, BEATS.ring);
  const h = lerp(IN, L, outCubic(p)), tail = h - L;
  const speed = 3 * (1 - p) ** 2; // the move's speed, at most 3 (outCubic's slope)
  const landed = progress(t, [BEATS.fly[1] - 0.05, BEATS.fly[1] + 0.35]);
  const flash = landed > 0 && landed < 1 ? Math.sin(Math.PI * landed) * 0.8 : 0;
  // inked where the line is, in the ring's dashes: from the tail, a dash's middle at the tail (at the hold, the foot)
  const inked = s => {
    if (s < tail || s > h) return false;
    const phi = (((s - tail) / r) * 180) / Math.PI;
    return (phi + DASH / 2) % PERIOD < DASH;
  };
  const x0 = Math.max(0, Math.floor(Math.min(cx - r, cx + Math.max(-mouth, tail)) - hw - 1));
  const x1 = Math.min(sc.dw, Math.ceil(cx + r + hw + 1));
  const SS = 3;
  for (let y = Math.max(0, Math.floor(cy - r - hw - 1)); y < Math.min(sc.dh, Math.ceil(foot + hw + 1)); y++) {
    for (let x = x0; x < x1; x++) {
      let hits = 0, s0 = null, fade = 0;
      for (let j = 0; j < SS; j++) for (let k = 0; k < SS; k++) {
        const X = x + (k + 0.5) / SS - cx, Y = y + (j + 0.5) / SS - cy;
        // where on the track this point is: on the loop, or on a run along its foot
        let s = null;
        if (Math.abs(Math.hypot(X, Y) - r) <= hw) {
          const a = Math.atan2(X, Y); // 0 at the foot, the way the line goes round (up the right side first)
          const loop = ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * r;
          if (inked(loop)) s = loop;
          else if (loop > L - 2 * hw && inked(loop - L)) s = loop - L; // where the loop meets the runs, at its foot
        }
        if (s == null && X < 0 && Math.abs(Y - r) <= hw && inked(X)) s = X; // the run in
        if (s == null) continue;
        const a = s < 0 ? tunnel(cx + X) : 1;
        if (a <= 0.04) continue;
        hits++; fade += a;
        s0 ??= s;
      }
      if (!hits) continue;
      // the board's cream throughout, as its ring is: all three dashes alike at the hold
      let c = mix(CREAM, WET, q); // it lands a step dim, like the word's ink; the sheen leaves both cream
      // the head runs hot while it moves, cooling as it slows into place
      const glow = Math.exp(-(((h - s0) / (r * 0.35)) ** 2)) * clamp(speed / 1.5);
      c = mix(c, HOT, clamp(Math.max(glow, flash)));
      c = c.map(v => (v * fade) / hits); // in a tunnel's fade, dimmer
      put(f, y * sc.dw + x, hits / (SS * SS), c);
    }
  }
}

function drawWord(sc, t, f) {
  const { x: ox, y: oy, w, h, cov, tau } = sc.word;
  const p = inOutSine(progress(t, BEATS.write)) * (1 + SOFT + TRAIL);
  if (p <= 0) return;
  const cool = 1 - progress(t, [BEATS.write[1], BEATS.write[1] + 0.3]); // the pen lifts, its heat goes
  for (let y = 0; y < h; y++) {
    const row = (oy + y) * sc.dw + ox;
    for (let x = 0; x < w; x++) {
      const c = cov[y * w + x];
      if (c <= 0.02) continue;
      const d = p - tau[y * w + x];
      if (d <= 0) continue;
      const heat = Math.exp(-((d / TRAIL) ** 2)) * cool;
      put(f, row + x, Math.min(1, c) * clamp(d / SOFT), mix(WET, HOT, heat));
    }
  }
}

function drawSparks(sc, t, f) {
  for (const s of sc.sparks) {
    const a = (t - s.t0) / s.life;
    if (a < 0 || a >= 1) continue;
    const dt = t - s.t0;
    const x = Math.round(s.x + s.vx * dt), y = Math.round(s.y + s.vy * dt + 0.5 * s.g * dt * dt);
    if (x < 0 || y < 0 || x >= sc.dw || y >= sc.dh) continue;
    const c = a < 0.35 ? mix(HOT, CREAM, a / 0.35) : mix(CREAM, SHADE, (a - 0.35) / 0.65);
    put(f, y * sc.dw + x, 1 - a * a, c);
  }
}

function drawSheen(sc, t, f) {
  const p = progress(t, BEATS.sheen);
  if (p <= 0) return;
  // a diagonal band of light crosses the mark, left to right: ahead of it the mark is a step dim, behind it the
  // board's cream, in it near white
  const x0 = sc.word.x - 40, x1 = sc.word.x + sc.word.w + 40, at = p >= 1 ? Infinity : lerp(x0, x1, inOutSine(p));
  const dry = CREAM.map((v, k) => v - WET[k]);
  for (let i = 0; i < sc.dw * sc.dh; i++) {
    if (f.ink[i] <= 0) continue;
    const x = i % sc.dw, y = (i - x) / sc.dw, along = x + (y - sc.dh / 2) * 0.45;
    const k = clamp((at - along) / 14), band = at === Infinity ? 0 : Math.exp(-(((along - at) / 8) ** 2));
    for (let c = 0; c < 3; c++) f.rgb[i * 3 + c] = lerp(Math.min(255, f.rgb[i * 3 + c] + dry[c] * k), HOT[c], band * 0.9);
  }
}
