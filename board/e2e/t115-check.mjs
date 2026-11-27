#!/usr/bin/env node
// T115 (the board's columns onto levain's Column, D-levainColumn: no look change). Two sample builds side by side,
// before (main at the branch's base) and after, on one held clock: desktop 1440 and the phone at 390 and 402, dark and
// light. Desktop: the Work board (the whole page) and each column alone. Phone: each column, paged to by its pill (the
// whole page). Each shot: a pixel diff (red-on-grey where any channel differs) and the page's text compared; and each
// column's geometry measured in both builds (the section, its head, the glyph, the title, the count, the action, the
// first card; not the body's own box, whose padding moved in from the section, T115), so a diff that is only rounding (every box within 1 px) can be told from a move.
// PASS: no pixel differs. ROUND: pixels differ, some box moved but none by more than 1 px, and the text is the same.
// FAIL otherwise (pixels that differ with no box moved at all are a paint change, not rounding).
// Shots, diffs and results.txt into <out>; exits non-zero on any FAIL. Run by t115-pc.sh:
//   node e2e/t115-check.mjs <before dist> <after dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t115-check.mjs <before dist> <after dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
async function serve(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
const builds = { before: await serve(beforeDist), after: await serve(afterDist) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const NOW = Date.parse('2026-11-24T12:00:00Z');
const COLUMNS = ['Ideas', 'Queued', 'In progress'];
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** In the page: each column in view, its boxes (rounded to 0.01 px). The head is the section's own header in both builds. */
const geometry = p => p.evaluate(names => {
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(v => Math.round(v * 100) / 100); };
  const inView = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left > -2 && r.right < innerWidth + 2; };
  const g = {};
  for (const n of names) {
    const s = [...document.querySelectorAll(`section[aria-label="${n}"]`)].filter(e => e.querySelector(':scope > header')).find(inView);
    if (!s) continue;
    const h = s.querySelector(':scope > header'), body = s.querySelector(':scope > div');
    const action = h.querySelector('button');
    g[n] = { section: box(s), head: box(h), glyph: box(h.querySelector('svg')), title: box(h.querySelector('h2')), count: box(h.querySelector('.count')), action: box(action), firstCard: box(body?.querySelector('article, [role=listitem], li, p')) };
  }
  return g;
}, COLUMNS);

/** One scene in one build: its shot, its text and its columns' geometry. */
async function shoot(build, tag, scene, viewport, phone, mode) {
  const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag} ${scene}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds[build].url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
  const col = scene.startsWith('col-') ? COLUMNS[Number(scene.slice(4))] : null;
  if (phone && col) {
    await p.getByRole('navigation', { name: 'Columns' }).getByRole('button', { name: new RegExp('^' + col + ',') }).tap();
    await pause(1200);
  }
  await p.mouse.move(0, 0); await pause(300);
  const file = `${out}/${tag}-${scene}-${build}.png`;
  if (!phone && col) await p.locator(`main section.column[aria-label="${col}"]`).screenshot({ path: file, animations: 'disabled', caret: 'hide' });
  else await p.screenshot({ path: file, fullPage: true, animations: 'disabled', caret: 'hide' });
  const text = await p.evaluate(() => document.body.innerText);
  const geo = await geometry(p);
  await ctx.close();
  return { file, text, geo };
}

/** Pixels that differ between two PNGs, counted in a page's canvas; a diff image (red where they differ) beside them. */
async function diff(a, z, file) {
  const p = await b.newPage();
  const res = await p.evaluate(async ([a64, z64]) => {
    const load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'data:image/png;base64,' + src; });
    const [A, Z] = await Promise.all([load(a64), load(z64)]);
    if (A.width !== Z.width || A.height !== Z.height) return { size: `${A.width}x${A.height} vs ${Z.width}x${Z.height}` };
    const px = img => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, c.width, c.height); };
    const da = px(A), dz = px(Z);
    const c = document.createElement('canvas'); c.width = A.width; c.height = A.height; const x = c.getContext('2d'); const o = x.createImageData(A.width, A.height);
    let n = 0, box = null;
    for (let i = 0; i < da.data.length; i += 4) {
      const same = da.data[i] === dz.data[i] && da.data[i + 1] === dz.data[i + 1] && da.data[i + 2] === dz.data[i + 2] && da.data[i + 3] === dz.data[i + 3];
      const g = (da.data[i] + da.data[i + 1] + da.data[i + 2]) / 12 + 160;
      if (same) { o.data[i] = o.data[i + 1] = o.data[i + 2] = g; } else {
        n++; o.data[i] = 255; o.data[i + 1] = 0; o.data[i + 2] = 0;
        const X = (i / 4) % A.width, Y = Math.floor(i / 4 / A.width);
        box = box ? { x0: Math.min(box.x0, X), y0: Math.min(box.y0, Y), x1: Math.max(box.x1, X), y1: Math.max(box.y1, Y) } : { x0: X, y0: Y, x1: X, y1: Y };
      }
      o.data[i + 3] = 255;
    }
    x.putImageData(o, 0, 0);
    return { n, total: da.data.length / 4, box, png: n ? c.toDataURL('image/png').split(',')[1] : null };
  }, [fs.readFileSync(a).toString('base64'), fs.readFileSync(z).toString('base64')]);
  await p.close();
  if (res.png) fs.writeFileSync(file, Buffer.from(res.png, 'base64'));
  return res;
}

/** Every box in both builds' geometry: the largest difference in any edge, and the parts that moved by more than 1 px. */
function moved(a, z) {
  let worst = 0; const far = [];
  for (const n of new Set([...Object.keys(a), ...Object.keys(z)])) {
    if (!a[n] || !z[n]) { far.push(`${n} (in one build only)`); continue; }
    for (const part of Object.keys(a[n])) {
      const x = a[n][part], y = z[n][part];
      if (!x && !y) continue;
      if (!x || !y) { far.push(`${n} ${part} (in one build only)`); continue; }
      const d = Math.max(...x.map((v, i) => Math.abs(v - y[i])));
      worst = Math.max(worst, d);
      if (d > 1) far.push(`${n} ${part} ${JSON.stringify(x)} → ${JSON.stringify(y)}`);
    }
  }
  return { worst: Math.round(worst * 100) / 100, far };
}

try {
  const SIZES = [['desktop', { width: 1440, height: 900 }, false], ['phone390', { width: 390, height: 844 }, true], ['phone402', { width: 402, height: 874 }, true]];
  for (const [label, viewport, phone] of SIZES) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const scenes = phone ? ['col-0', 'col-1', 'col-2'] : ['work', 'col-0', 'col-1', 'col-2'];
      for (const scene of scenes) {
        const name = scene === 'work' ? 'work board' : COLUMNS[Number(scene.slice(4))];
        let before, after;
        try { before = await shoot('before', tag, scene, viewport, phone, mode); after = await shoot('after', tag, scene, viewport, phone, mode); }
        catch (e) { results.push(`FAIL ${tag} ${name}: couldn't take the shots (${String(e.message).split('\n')[0]})`); continue; }
        const d = await diff(before.file, after.file, `${out}/${tag}-${scene}-diff.png`);
        const sameText = before.text === after.text;
        const m = moved(before.geo, after.geo);
        const columns = Object.keys(after.geo).length;
        const verdict = !columns ? 'FAIL' : d.n === 0 && sameText && !m.far.length ? 'PASS' : !d.size && sameText && !m.far.length && m.worst > 0 ? 'ROUND' : 'FAIL';
        const where = d.box ? ` in ${d.box.x0},${d.box.y0}–${d.box.x1},${d.box.y1}` : '';
        results.push(`${verdict} ${tag} ${name}: ${d.size ? `sizes differ (${d.size})` : `${d.n} of ${d.total} pixels differ${where}`}; text ${sameText ? 'same' : 'differs'}; ${columns} column(s) measured, boxes within ${m.worst} px${m.far.length ? `; moved: ${m.far.join('; ')}` : ''}`);
        if (!sameText) fs.writeFileSync(`${out}/${tag}-${scene}-text.txt`, `--- before\n${before.text}\n--- after\n${after.text}\n`);
        fs.writeFileSync(`${out}/${tag}-${scene}-geometry.json`, JSON.stringify({ before: before.geo, after: after.geo }, null, 1));
      }
    }
  }
} finally { await b.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
const fail = results.filter(r => r.startsWith('FAIL')).length, round = results.filter(r => r.startsWith('ROUND')).length;
console.log(`t115-check: ${results.length - fail - round} identical, ${round} within rounding, ${fail} failed`);
process.exit(fail ? 1 : 0);
