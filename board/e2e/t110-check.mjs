#!/usr/bin/env node
// T110: the gap under the head is one number everywhere. On the PC, through t110.sh:
//   node e2e/t110-check.mjs <out> <dist>
// Measures head bottom to first card top: desktop's Ideas column (1440), the phone's Ideas head (390) and the Questions
// head at both widths. All must be equal; captures of head and first card at each width into <out>.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't110-out'), dist = path.resolve(process.argv[3] ?? 'dist-sample');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}`);
const STILL = '.rmb .rm-ring { animation: none !important; }';
/** Head bottom to the first card's top (in the head's own section, or the page for the phone's Ideas head), and the shot's box. */
const gap = (p, head) => p.evaluate(head => {
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 1 && r.left < innerWidth - 1; };
  const h = [...document.querySelectorAll(head)].find(vis);
  if (!h) return null;
  const hr = h.getBoundingClientRect();
  const card = [...(h.closest('section') ?? document).querySelectorAll('.card')].filter(vis).find(c => c.getBoundingClientRect().top >= hr.bottom - 1);
  if (!card) return null;
  const cr = card.getBoundingClientRect();
  return { gap: cr.top - hr.bottom, box: { x: 0, y: Math.max(0, hr.top - 8), width: innerWidth, height: cr.top - hr.top + 60 } };
}, head);
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
const b = await chromium.launch({ executablePath: exe, headless: true });
const gaps = {};
try {
  for (const mode of ['dark', 'light']) {
    for (const [name, opts, head, query = ''] of [
      ['desktop-ideas', DESK, 'section[aria-label="Ideas"] > header.col-head'],
      ['desktop-questions', DESK, '[data-questions-head]', '&questions'],
      ['phone-ideas', PHONE, '[data-ideas-head]'],
      ['phone-questions', PHONE, '[data-questions-head]', '&questions'],
    ]) {
      const ctx = await b.newContext(opts);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${name} ${mode}: ${e.message}`));
      await p.goto(base + `?mode=${mode}${query}`, { waitUntil: 'networkidle' });
      await p.addStyleTag({ content: STILL }); await pause(1000);
      const g = await gap(p, head);
      check(`${name} ${mode}: head and first card found`, !!g);
      if (g) {
        gaps[`${name} ${mode}`] = g.gap;
        results.push(`NOTE ${name} ${mode}: head bottom to first card top ${g.gap.toFixed(2)}px`);
        await p.screenshot({ path: `${out}/${name}-${mode}.png`, clip: g.box });
      }
      await ctx.close();
    }
    const d = gaps[`desktop-ideas ${mode}`];
    for (const k of ['phone-ideas', 'phone-questions', 'desktop-questions']) {
      const v = gaps[`${k} ${mode}`];
      check(`${mode}: ${k} gap ${v?.toFixed(2)}px equals desktop Ideas' ${d?.toFixed(2)}px`, v !== undefined && d !== undefined && Math.abs(v - d) < 0.5);
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
