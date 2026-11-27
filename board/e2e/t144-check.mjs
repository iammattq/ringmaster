#!/usr/bin/env node
// T144: the release dialog's "Releasing v…" line is the Release button's green. On the sample preview at 1440x900, dark and
// light: ?assess&unreleased=15&release (T10's Assessing… card behind, the release dialog on top), Release, Release in
// the confirm: the dialog says Releasing…. Prints each line's computed colour (text and mark) beside the expected
// --color-success-fg; FAIL when they differ. Shots into <out>: <mode>-releasing.png (the page), -releasing-dialog.png,
// -assessing-card.png. Run by t144-pc.sh on the PC.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't144-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const mode of ['dark', 'light']) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${mode}: ${e.message}`));
    await p.goto(base + `?assess&unreleased=15&release&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
    const dialog = p.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Release v0.4.0' }).click(); await pause(400);
    const btn = dialog.getByRole('button', { name: 'Release', exact: true });
    const button = await btn.evaluate(e => getComputedStyle(e).backgroundColor);
    await dialog.screenshot({ path: `${out}/${mode}-confirm-button-dialog.png` });
    await btn.click(); await pause(900);
    const colours = await p.evaluate(() => {
      const probe = document.createElement('i'); probe.style.color = 'var(--color-success-fg)'; document.body.append(probe);
      const want = getComputedStyle(probe).color; probe.remove();
      const of = el => el ? { color: getComputedStyle(el).color, mark: getComputedStyle(el.querySelector('svg')).color, text: el.textContent } : null;
      return { want, dialog: of(document.querySelector('[data-release-actions="releasing"] p')), card: of(document.querySelector('[data-assess="assessing"] .assessing')) };
    });
    console.log(`${mode}: Release button background ${button}; expected ${colours.want}\n  dialog line: ${JSON.stringify(colours.dialog)}\n  Assessing…:  ${JSON.stringify(colours.card)}`);
    const ok = (n, c) => results.push(`${c ? 'PASS' : 'FAIL'} ${mode}: ${n}`);
    ok('the Releasing… line is success-fg', colours.dialog?.color === colours.want);
    ok('its mark is success-fg', colours.dialog?.mark === colours.want);
    ok('the Release button background is success-fg', button === colours.want);
    await p.screenshot({ path: `${out}/${mode}-releasing.png` });
    await dialog.screenshot({ path: `${out}/${mode}-releasing-dialog.png` });
    await p.locator('[data-assess="assessing"]').first().screenshot({ path: `${out}/${mode}-assessing-card.png` }).catch(e => errors.push(`${mode}: card shot: ${e.message.split('\n')[0]}`));
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(`${out}/results.txt`, results.concat(errors.map(e => 'ERROR ' + e)).join('\n') + '\n');
console.log(results.join('\n'), errors.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
