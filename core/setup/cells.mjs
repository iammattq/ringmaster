// The logo's dots as terminal cells (T256). Three ways to draw a 2 x 4 grid of dots in a cell: braille (each dot a
// dot), octants (each dot a solid eighth of the cell: Unicode 16's block octants), and half blocks (2 pixels a cell,
// top and bottom, each its own colour). Each cell takes one colour, from the dots it draws, and its background from
// the spotlight.
import { SPOT, SPOT_MAX } from './logo.mjs';

const BRAILLE_BIT = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]]; // [row][col]

const blend = (under, c, a) => [0, 1, 2].map(k => Math.round(under[k] + (c[k] - under[k]) * a));

/** A cell's background under the spotlight at `light` (0 to 1), or null for the terminal's own. */
export function lit(light, bg) {
  return light > 0.02 ? blend(bg, SPOT, light * SPOT_MAX / 0.3) : null;
}

/**
 * The cells for a frame: `{ ch, fg, bg }` a cell, row by row (fg and bg are [r, g, b] or null for the terminal's
 * own). `kind` is 'braille', 'octant' or 'half'; `bg` is the terminal's background, for blending.
 */
export function encode(kind, sc, f, bg) {
  const out = new Array(sc.cols * sc.rows);
  for (let row = 0; row < sc.rows; row++) for (let col = 0; col < sc.cols; col++) {
    const cellBg = lit(f.light[row * sc.cols + col], bg);
    out[row * sc.cols + col] = kind === 'half' ? half(sc, f, row, col, bg, cellBg) : dots(kind, sc, f, row, col, bg, cellBg);
  }
  return out;
}

const blank = cellBg => (cellBg ? { ch: ' ', fg: null, bg: cellBg } : BLANK);
const BLANK = Object.freeze({ ch: ' ', fg: null, bg: null });

function dots(kind, sc, { ink, rgb }, row, col, bg, cellBg) {
  const threshold = kind === 'braille' ? 0.3 : 0.5;
  let bits = 0, top = 0, w = 0;
  const c = [0, 0, 0];
  for (let r = 0; r < 4; r++) for (let k = 0; k < 2; k++) {
    const i = (row * 4 + r) * sc.dw + col * 2 + k, v = ink[i];
    if (v < threshold) continue;
    bits |= kind === 'braille' ? BRAILLE_BIT[r][k] : 1 << (r * 2 + k);
    top = Math.max(top, v); w += v;
    for (let m = 0; m < 3; m++) c[m] += rgb[i * 3 + m] * v;
  }
  if (!bits) return blank(cellBg);
  // the brightness is the strongest dot's: a cell on a stroke's edge draws fewer dots, not dimmer ones
  return { ch: kind === 'braille' ? String.fromCodePoint(0x2800 + bits) : octant(bits), fg: blend(cellBg ?? bg, c.map(v => v / w), top), bg: cellBg };
}

function half(sc, { ink, rgb }, row, col, bg, cellBg) {
  const px = r0 => {
    let s = 0;
    const c = [0, 0, 0];
    for (let r = r0; r < r0 + 2; r++) for (let k = 0; k < 2; k++) {
      const i = (row * 4 + r) * sc.dw + col * 2 + k;
      s += ink[i];
      for (let m = 0; m < 3; m++) c[m] += rgb[i * 3 + m] * ink[i];
    }
    return { v: s / 4, c: s ? blend(cellBg ?? bg, c.map(v => v / s), Math.min(1, s / 4)) : null };
  };
  const a = px(0), b = px(2);
  if (a.v < 0.04 && b.v < 0.04) return blank(cellBg);
  if (b.v < 0.04) return { ch: '▀', fg: a.c, bg: cellBg };
  if (a.v < 0.04) return { ch: '▄', fg: b.c, bg: cellBg };
  return { ch: '▀', fg: a.c, bg: b.c };
}

/**
 * A 2 x 4 pattern's character (bit r * 2 + c, octant numbers 1 to 8 reading across then down). Unicode 16 left
 * out of its octants the 26 patterns other blocks already draw; those come from the older blocks.
 */
export function octant(bits) {
  return OCTANT[bits];
}

const OLDER = {
  0: ' ', 255: '█', 15: '▀', 240: '▄', 85: '▌', 170: '▐', 5: '▘', 10: '▝', 80: '▖', 160: '▗', 90: '▞', 165: '▚',
  95: '▛', 175: '▜', 245: '▙', 250: '▟', 192: '▂', 252: '▆', 3: '\u{1FB82}', 63: '\u{1FB85}', 20: '\u{1FBE6}', 40: '\u{1FBE7}',
  1: '\u{1CEA8}', 2: '\u{1CEAB}', 64: '\u{1CEA3}', 128: '\u{1CEA0}',
};
const OCTANT = (() => {
  const t = new Array(256);
  let cp = 0x1cd00;
  for (let b = 0; b < 256; b++) t[b] = OLDER[b] ?? String.fromCodePoint(cp++);
  return t;
})();
