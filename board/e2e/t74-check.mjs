#!/usr/bin/env node
// T74: even space under Queued's folded "Being worked on" row. On the PC, through t74.sh:
//   node e2e/t74-check.mjs <out> <after dist> <main dist>
//   - ?held (every Queued card held), folded: what the eye reads above the row (desktop: the Queued head's text line;
//     the phone: the pills' hairline) to the row's top = the row's bottom to the hairline = the hairline to the first
//     held card, within 1 px, at 1440 and 402, dark and light. Main's numbers beside them.
//   - unheld cards, folded: the row to the first card as on main (the column's rhythm), within 1 px
//   - open, both cases: every gap from the row down the started cards to what follows them as on main, within 1 px
//   - captures at 2x of Queued folded, both cases, this tree and main (<case>-<layout>-<mode>-<after|main>.png)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't74-out');
const after = path.resolve(process.argv[3] ?? 'dist-sample'), main = path.resolve(process.argv[4] ?? 'dist-sample');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const serve = async dist => {
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
const A = await serve(after), M = await serve(main);

// folded: the gaps around the row; open: the row and every started card, then what follows them
const measure = p => p.evaluate(() => {
  const q = document.querySelector('section[aria-label="Queued"]'), row = q.querySelector('button.fold-row').getBoundingClientRect();
  const pills = document.querySelector('[data-pills]'), head = q.querySelector('h2');
  const above = pills && pills.getBoundingClientRect().height > 0 ? pills.getBoundingClientRect().bottom : head.getBoundingClientRect().bottom;
  const wait = q.querySelector('[data-waiting-list]'), first = q.querySelector('[role="list"][aria-label="Queued"] [role="listitem"]');
  const hair = wait && wait.getBoundingClientRect(), held = wait?.querySelector('[role="listitem"]')?.getBoundingClientRect();
  const line = hair ? parseFloat(getComputedStyle(wait).borderTopWidth) : 0;
  const started = [...q.querySelectorAll('.card[data-started]')].map(c => c.getBoundingClientRect()).filter(r => r.height > 0);
  const next = first?.getBoundingClientRect() ?? hair;
  const open = [row.bottom, ...started.flatMap(r => [r.top, r.bottom]), next?.top].filter(v => v != null);
  const gaps = []; for (let i = 0; i + 1 < open.length; i += 2) gaps.push(+(open[i + 1] - open[i]).toFixed(1));
  return { above: +(row.top - above).toFixed(1), below: hair ? +(hair.top - row.bottom).toFixed(1) : null, hairToCard: hair && held ? +(held.top - hair.top - line).toFixed(1) : null,
    rowToCard: first ? +(first.getBoundingClientRect().top - row.bottom).toFixed(1) : null, openGaps: gaps, crop: { top: row.top + scrollY - 48, left: q.getBoundingClientRect().left - 8, width: q.getBoundingClientRect().width + 16 } };
});
const near = (a, c) => a != null && c != null && Math.abs(a - c) <= 1;

try {
  for (const mode of ['dark', 'light']) {
    for (const [layout, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
      for (const kase of ['held', 'unheld']) {
        const got = {};
        for (const [which, srv] of [['after', A], ['main', M]]) {
          const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
          const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${which}: ${e.message}`));
          await p.goto(srv.base + `?mode=${mode}${kase === 'held' ? '&held' : ''}`, { waitUntil: 'networkidle' }); await pause(1400);
          if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
          const folded = await measure(p);
          await p.screenshot({ path: `${out}/${kase}-${layout}-${mode}-${which}.png`, clip: { x: Math.max(0, folded.crop.left), y: Math.max(0, folded.crop.top), width: Math.min(folded.crop.width, viewport.width), height: 420 } });
          const r = p.locator('button.fold-row');
          if (phone) await r.tap(); else await r.click();
          await pause(900);
          got[which] = { folded, open: (await measure(p)).openGaps };
          await ctx.close();
        }
        const tag = `${layout} ${mode} ${kase}`, a = got.after, m = got.main, f = a.folded;
        if (kase === 'held') {
          results.push(`${near(f.above, f.below) && near(f.below, f.hairToCard) ? 'PASS' : 'FAIL'} ${tag}, folded: above the row ${f.above}, row to hairline ${f.below}, hairline to first held card ${f.hairToCard} (main: ${m.folded.above}, ${m.folded.below}, ${m.folded.hairToCard})`);
        } else {
          results.push(`${near(f.rowToCard, m.folded.rowToCard) ? 'PASS' : 'FAIL'} ${tag}, folded: row to first card ${f.rowToCard}, main ${m.folded.rowToCard}`);
        }
        const same = a.open.length === m.open.length && a.open.every((g, i) => near(g, m.open[i]));
        results.push(`${same ? 'PASS' : 'FAIL'} ${tag}, open: the gaps down the started cards as on main (${a.open.join(' ')} | main ${m.open.join(' ')})`);
      }
    }
  }
} finally { await b.close(); A.server.close(); M.server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
