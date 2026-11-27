#!/usr/bin/env node
// T197: the release warning at 22 unreleased (?unreleased=22 on the sample preview), 1440 x 900 light: its card in Your
// work and its dialog open. Main's has no Not now (past 20); this branch's has. Same script, same state, both pages.
//   node e2e/t197-capture.mjs <out> <dist-sample> <before|after>
// Frames into <out>: warning-card-1440-light-<tag>.png, warning-dialog-1440-light-<tag>.png. Checks (after only): Not
// now and Prep in the dialog, no "Past 20" line. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t197-capture.mjs <out> <dist-sample> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const results = [];
const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got).slice(0, 300) + ')'}`);
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto(base + '?mode=light&unreleased=22', { waitUntil: 'networkidle' }); await pause(1300); await settled(p);
  const card = p.locator('[data-stack="row"] [data-stack-card="alarm-W-release"]').first();
  check('the warning card is in Your work', (await card.count()) === 1);
  await card.screenshot({ path: `${out}/warning-card-1440-light-${tag}.png` });
  await card.locator('[data-card-title]').first().click(); await pause(1100); await settled(p);
  const dlg = p.getByRole('dialog');
  const box = await dlg.boundingBox();
  await p.screenshot({ path: `${out}/warning-dialog-1440-light-${tag}.png`, clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 16), width: box.width + 32, height: box.height + 32 } });
  const text = await dlg.innerText();
  const notNow = await dlg.getByRole('button', { name: 'Not now' }).count();
  results.push(`INFO ${tag}: Not now buttons ${notNow}; Past 20 line ${/Past 20/.test(text)}`);
  if (tag === 'after') {
    check('the dialog has Not now', notNow === 1);
    check('…and Prep next release', (await dlg.getByRole('button', { name: 'Prep next release' }).count()) === 1);
    check('…and no "Past 20" line', !/Past 20/.test(text), text);
  }
  check('no page errors', errors.length === 0, errors);
  await ctx.close();
} finally { await b.close(); server.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
