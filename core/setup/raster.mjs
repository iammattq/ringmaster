// The setup's rasteriser (T256): an SVG path (M, L, C, Z, absolute, as the word mark is written) flattened to
// polygons and filled even-odd into a coverage grid, exact across each row and supersampled down it. No dependency:
// the intro draws the word mark from its own path, at whatever size the terminal gives it.

/** The path's subpaths, each a flat list of points [x0, y0, x1, y1, …], its curves cut into `steps` lines each. */
export function flatten(d, steps = 16) {
  const tok = d.match(/[MLCZmlcz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const polys = [];
  let cur = null, i = 0, cmd = '', x = 0, y = 0;
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
    if (cmd === 'M') { x = num(); y = num(); cur = [x, y]; polys.push(cur); cmd = 'L'; }
    else if (cmd === 'L') { x = num(); y = num(); cur.push(x, y); }
    else if (cmd === 'C') {
      const x1 = num(), y1 = num(), x2 = num(), y2 = num(), x3 = num(), y3 = num();
      for (let s = 1; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        cur.push(u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
          u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
      }
      x = x3; y = y3;
    } else if (cmd === 'Z' || cmd === 'z') { cmd = ''; }
    else throw new Error(`flatten: unsupported path command ${cmd}`);
  }
  return polys;
}

/**
 * Even-odd coverage of `polys` on a w x h grid, each point mapped by (x * scale + ox, y * scale + oy). Each cell's
 * coverage is exact across its row (fractional span ends) and averaged over `ss` sample lines down it.
 */
export function coverage(polys, { w, h, scale, ox = 0, oy = 0, ss = 8 }) {
  const out = new Float32Array(w * h);
  const edges = [];
  for (const p of polys) {
    for (let k = 0; k < p.length; k += 2) {
      const j = (k + 2) % p.length;
      const x0 = p[k] * scale + ox, y0 = p[k + 1] * scale + oy, x1 = p[j] * scale + ox, y1 = p[j + 1] * scale + oy;
      if (y0 !== y1) edges.push(y0 < y1 ? [x0, y0, x1, y1] : [x1, y1, x0, y0]);
    }
  }
  // bucket the edges by the pixel rows they span
  const rows = Array.from({ length: h }, () => []);
  for (const e of edges) {
    const r0 = Math.max(0, Math.floor(e[1])), r1 = Math.min(h - 1, Math.floor(e[3]));
    for (let r = r0; r <= r1; r++) rows[r].push(e);
  }
  const xs = [];
  for (let r = 0; r < h; r++) {
    const bucket = rows[r];
    if (!bucket.length) continue;
    for (let s = 0; s < ss; s++) {
      const sy = r + (s + 0.5) / ss;
      xs.length = 0;
      for (const [x0, y0, x1, y1] of bucket) if (sy >= y0 && sy < y1) xs.push(x0 + ((sy - y0) / (y1 - y0)) * (x1 - x0));
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) span(out, r * w, w, xs[k], xs[k + 1], 1 / ss);
    }
  }
  return out;
}

/** Adds `amt` x the covered fraction of each cell in [a, b) to one row. */
function span(out, base, w, a, b, amt) {
  if (b <= 0 || a >= w) return;
  a = Math.max(0, a); b = Math.min(w, b);
  const ia = Math.floor(a), ib = Math.floor(b);
  if (ia === ib) { out[base + ia] += (b - a) * amt; return; }
  out[base + ia] += (ia + 1 - a) * amt;
  for (let i = ia + 1; i < ib; i++) out[base + i] += amt;
  if (ib < w) out[base + ib] += (b - ib) * amt;
}
