#!/usr/bin/env node
// T113's checks: "Needs work" can't be sent without words. On the sample preview at 1440×900 (mouse) and 390×844
// (touch), dark and light:
//   (base)    the lone look L7: Needs work with an empty (or whitespace) box sends nothing, focuses the box and shows
//             "Say what needs work" under it; with words it sends (L7 leaves Your work). Good still sends bare.
//   ?origin   the pair L9 (for D15): Needs work picked with empty (or whitespace) notes keeps Next off, its caption
//             "Say what needs work"; with words Next is on. Good with empty notes turns Next on.
// Shots into <out>/<width>-<mode>-*.png; PASS/FAIL into <out>/results.txt.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't113-out');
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
const LINE = 'Say what needs work';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, w, h, phone] of [['1440', 1440, 900, false], ['390', 390, 844, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const tap = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      const card = id => p.locator(`[data-stack-card="${id}"]`).first();
      const go = async q => {
        await p.goto(base + `?${q}${q ? '&' : ''}mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
        const s = p.getByRole('button', { name: /^Show all/ }).first(); if (await s.isVisible().catch(() => false)) { await tap(s); await pause(700); }
      };
      const open = async id => { await tap(card(id).locator('[data-card-title]').first()); await pause(1200); };
      const shows = async () => (await dialog.innerText()).includes(LINE);
      // sent, an item's dialog closes as it leaves Your work; while open its card hides (the dialog grew out of it)
      const stillL7 = async () => await dialog.isVisible() && (await dialog.innerText()).includes('Onboarding, second pass');
      const focused = () => p.evaluate(() => document.activeElement?.id ?? '');

      // 1. the lone look
      await go('');
      await open('L7');
      check('the lone look L7 opens, no line yet', await dialog.isVisible() && !(await shows()));
      await tap(dialog.getByRole('button', { name: 'Needs work', exact: true })); await pause(500);
      check('Needs work with the box empty sends nothing: L7 stays, its dialog open', await stillL7());
      check(`…the box takes the focus and "${LINE}" shows under it`, (await focused()) === 'comment' && await shows(), await focused());
      check('…the line is the box\'s description', await dialog.locator('#comment').getAttribute('aria-describedby') === 'comment-helper' && (await dialog.locator('#comment-helper').innerText()) === LINE);
      await p.screenshot({ path: `${out}/${tag}-look-empty.png` });
      await dialog.locator('#comment').fill('   '); await pause(150);
      await tap(dialog.getByRole('button', { name: 'Needs work', exact: true })); await pause(500);
      check('whitespace only counts as empty: still nothing sent, the line still shows', await stillL7() && await shows());
      await dialog.locator('#comment').fill('the gap under the header is off'); await pause(200);
      check('with words in the box the line goes', !(await shows()));
      await p.screenshot({ path: `${out}/${tag}-look-words.png` });
      await tap(dialog.getByRole('button', { name: 'Needs work', exact: true })); await pause(1200);
      check('…and Needs work sends: L7 leaves Your work', (await card('L7').count()) === 0);
      await go('');
      await open('L7');
      await tap(dialog.getByRole('button', { name: 'Good', exact: true })); await pause(1200);
      check('Good with the box empty still sends at once: L7 leaves Your work', (await card('L7').count()) === 0);

      // 2. the pair's look step
      await go('origin');
      await open('L9');
      const next = dialog.getByRole('button', { name: 'Next', exact: true });
      const notes = dialog.locator('#look-notes');
      await tap(dialog.getByRole('button', { name: 'Needs work', exact: true })); await pause(300);
      check(`the pair L9: Needs work picked, notes empty: Next off, its caption "${LINE}"`, await next.isDisabled() && await shows());
      await p.screenshot({ path: `${out}/${tag}-pair-empty.png` });
      await notes.fill('  \n '); await pause(150);
      check('…whitespace notes: Next still off', await next.isDisabled() && await shows());
      await notes.fill('the gap under the header is off'); await pause(200);
      check('…with words: Next on, the caption "Then the decision"', await next.isEnabled() && (await dialog.innerText()).includes('Then the decision') && !(await shows()));
      await p.screenshot({ path: `${out}/${tag}-pair-words.png` });
      await notes.fill(''); await pause(150);
      await tap(dialog.getByRole('button', { name: 'Good', exact: true })); await pause(300);
      check('Good with notes empty: Next on (notes optional)', await next.isEnabled() && !(await shows()));
      await tap(next); await pause(1200);
      check('…and Next goes on to the decision', await dialog.getByRole('button', { name: 'Send', exact: true }).isVisible());
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(`${out}/results.txt`, [...results, ...errors.map(e => 'ERROR ' + e)].join('\n') + '\n');
const fails = results.filter(r => r.startsWith('FAIL'));
console.log(results.join('\n'));
if (errors.length) console.log(errors.join('\n'));
console.log(`t113-check: ${results.length - fails.length} passed, ${fails.length} failed, ${errors.length} page errors`);
process.exit(fails.length || errors.length ? 1 : 0);
