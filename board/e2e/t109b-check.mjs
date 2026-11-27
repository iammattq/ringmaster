#!/usr/bin/env node
// T109b (D-T109cards: A): Queued's cards and a Queued card's dialog head take the column's list icon (lucide's
// list-ordered); In progress's cards keep the three-arc ring. On the PC, through t109b.sh:
//   node e2e/t109b-check.mjs <out> <dist>
// On the sample build at 390×844 with touch, dark and light: the Queued column (its pill tapped) and one Queued card's
// dialog open; the glyphs checked in the page. Captures queued-390-<mode>.png and queued-dialog-390-<mode>.png into
// <out>; PASS/FAIL into <out>/results.txt.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't109b-out'), dist = path.resolve(process.argv[3] ?? 'dist-sample');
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
const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`);
const STILL = '.rmb .rm-ring { animation: none !important; }';

/** A column's glyphs, in view: its head's and each card's. */
const glyphs = (p, n) => p.evaluate(n => {
  const s = [...document.querySelectorAll(`section[aria-label="${n}"]`)].find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left > -2 && r.right < innerWidth + 2; });
  const kind = svg => !svg ? null : svg.classList.contains('lucide-list-ordered') ? 'list' : svg.classList.contains('rm-ring') ? 'ring' : 'other';
  return s ? { head: kind(s.querySelector(':scope > header svg.st')), cards: [...s.querySelectorAll('[data-card-title]')].map(t => kind(t.parentElement.querySelector('svg.st'))) } : null;
}, n);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const mode of ['dark', 'light']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${mode}: ${e.message}`));
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1200);
    const tap = async n => { await p.getByRole('navigation', { name: 'Columns' }).getByRole('button', { name: new RegExp('^' + n + ',') }).tap(); await pause(1000); };
    await tap('In progress');
    const ip = await glyphs(p, 'In progress');
    // its exceptions (waiting on you, blocked) keep their own glyphs; none is the list icon
    check(`${mode}: In progress's head and its working cards keep the ring, none the list icon`, !!ip && ip.head === 'ring' && ip.cards.includes('ring') && !ip.cards.includes('list'), ip);
    await tap('Queued');
    const q = await glyphs(p, 'Queued');
    check(`${mode}: Queued's head and every card show the list icon`, !!q && q.head === 'list' && q.cards.length > 0 && q.cards.every(k => k === 'list'), q);
    await p.screenshot({ path: `${out}/queued-390-${mode}.png` });
    const card = p.locator('section[aria-label="Queued"] [data-card-title]:not([inert] *)').first(); // not a folded started card
    await card.scrollIntoViewIfNeeded(); await card.tap(); await pause(1200);
    const d = await p.evaluate(() => { const g = document.querySelector('[role="dialog"] .rm-status svg'); return { open: !!document.querySelector('[role="dialog"]'), list: !!g?.classList.contains('lucide-list-ordered'), word: document.querySelector('[role="dialog"] .rm-status')?.textContent }; });
    check(`${mode}: a Queued card's dialog head shows the list icon and "Queued"`, d.open && d.list && d.word === 'Queued', d);
    await p.screenshot({ path: `${out}/queued-dialog-390-${mode}.png` });
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
