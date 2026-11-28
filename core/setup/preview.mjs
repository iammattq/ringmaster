// A still of the logo's cells as the terminal would draw them (T256), for the frame studies: each cell 10 x 20 px,
// braille dots as round dots, octants and half blocks as solid blocks, on a dark background. The
// recordings (the PC's vhs) are the real terminal; this is for comparing takes side by side without one.
import { octant } from './cells.mjs';
import { png } from './png.mjs';

const CW = 10, CH = 20;

/** `cells` from cells.mjs's encode; returns a PNG. */
export function still(cells, cols, rows, bg) {
  const w = cols * CW, h = rows * CH, rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) rgb.set(bg, i * 3);
  const fill = (x0, y0, x1, y1, c, round = false) => {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rr = ((x1 - x0) / 2) ** 2;
    for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      let a = 1;
      if (round) { const d = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2; a = d <= rr ? 1 : d <= rr * 1.6 ? 0.45 : 0; }
      if (!a) continue;
      const o = (y * w + x) * 3;
      for (let k = 0; k < 3; k++) rgb[o + k] = Math.round(rgb[o + k] + (c[k] - rgb[o + k]) * a);
    }
  };
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const cell = cells[row * cols + col];
    if (!cell) continue;
    const x = col * CW, y = row * CH, cp = cell.ch.codePointAt(0);
    if (cell.bg) fill(x, y, x + CW, y + CH, cell.bg);
    if (cell.ch === ' ') continue;
    if (cp >= 0x2800 && cp <= 0x28ff) {
      const bits = cp - 0x2800, order = [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [0, 3], [1, 3]];
      order.forEach(([c, r], k) => { if (bits & (1 << k)) fill(x + c * 5 + 1, y + r * 5 + 1, x + c * 5 + 4, y + r * 5 + 4, cell.fg, true); });
    } else {
      const mask = blockMask(cell.ch);
      if (mask == null) continue;
      for (let k = 0; k < 8; k++) if (mask & (1 << k)) fill(x + (k % 2) * 5, y + (k >> 1) * 5, x + (k % 2) * 5 + 5, y + (k >> 1) * 5 + 5, cell.fg);
    }
  }
  return png(w, h, rgb);
}

/** The 2 x 4 pattern a block character draws (half blocks are octant patterns too). */
const MASKS = new Map(Array.from({ length: 256 }, (_, b) => [octant(b), b]));
const blockMask = ch => MASKS.get(ch) ?? null;
