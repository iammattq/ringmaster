#!/usr/bin/env node
// T157: before against after for t157-forms.mjs's captures.
//   node e2e/t157-forms-compare.mjs <dir>
// Per screen: the share of pixels that differ (in a browser canvas), and a diff image (<dir>/diff-<screen>.png, the
// differing pixels in magenta over a faded after) when any do; then every form control whose role, name, id or state
// changed. Into <dir>/compare.txt.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.argv[2] ?? '.');
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const p = await b.newPage();
  for (const f of fs.readdirSync(dir).filter(f => f.startsWith('before-') && f.endsWith('.png')).sort()) {
    const screen = f.slice('before-'.length, -4), a = path.join(dir, 'after-' + screen + '.png');
    if (!fs.existsSync(a)) { lines.push(`${screen}: no after`); continue; }
    const url = x => 'data:image/png;base64,' + fs.readFileSync(x).toString('base64');
    const r = await p.evaluate(async ([u1, u2]) => {
      const load = u => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.src = u; });
      const [i1, i2] = await Promise.all([load(u1), load(u2)]);
      if (i1.width !== i2.width || i1.height !== i2.height) return { size: `${i1.width}x${i1.height} -> ${i2.width}x${i2.height}` };
      const c = document.createElement('canvas'); c.width = i1.width; c.height = i1.height;
      const g = c.getContext('2d');
      g.drawImage(i1, 0, 0); const d1 = g.getImageData(0, 0, c.width, c.height).data;
      g.drawImage(i2, 0, 0); const img = g.getImageData(0, 0, c.width, c.height), d2 = img.data;
      let n = 0, box = [1e9, 1e9, -1, -1];
      for (let k = 0; k < d1.length; k += 4) {
        const same = Math.abs(d1[k] - d2[k]) < 4 && Math.abs(d1[k + 1] - d2[k + 1]) < 4 && Math.abs(d1[k + 2] - d2[k + 2]) < 4;
        if (same) { d2[k + 3] = 60; continue; }
        n++; const x = (k / 4) % c.width, y = Math.floor(k / 4 / c.width);
        box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
        d2[k] = 255; d2[k + 1] = 0; d2[k + 2] = 255; d2[k + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      return { n, total: d1.length / 4, box, png: n ? c.toDataURL('image/png') : null };
    }, [url(path.join(dir, f)), url(a)]);
    if (r.size) { lines.push(`${screen}: size changed ${r.size}`); continue; }
    if (r.png) fs.writeFileSync(path.join(dir, `diff-${screen}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
    lines.push(`${screen}: ${r.n} px differ (${(100 * r.n / r.total).toFixed(3)}%)${r.n ? `, within x ${r.box[0]}..${r.box[2]}, y ${r.box[1]}..${r.box[3]} (device px)` : ''}`);
  }
} finally { await b.close(); }

const before = JSON.parse(fs.readFileSync(path.join(dir, 'before-controls.json'), 'utf8'));
const after = JSON.parse(fs.readFileSync(path.join(dir, 'after-controls.json'), 'utf8'));
lines.push('', 'form controls (before -> after):');
for (const k of Object.keys({ ...before, ...after })) {
  const x = JSON.stringify(before[k] ?? null), y = JSON.stringify(after[k] ?? null);
  lines.push(x === y ? `${k}: same (${(after[k] ?? []).length})` : `${k}:\n  before ${x}\n  after  ${y}`);
}
fs.writeFileSync(path.join(dir, 'compare.txt'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
