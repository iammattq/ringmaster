#!/usr/bin/env node
// T116's checks: a held card shows the cards it waits for. On the sample preview with ?waits (board/src/api.ts): T6
// after B3 (in progress, eng1) and B2 (merged), T9 after T7 (queued), T8 an old hold with no `after`. At 1440×900
// (mouse) and 390×844 (touch), dark and light:
//   - T6's line: "Waiting for", B3 a button reading "in progress · eng1", B2 plain text, "merged", with its check; the
//     reason under it
//   - T9's chip T7 "queued" opens T7's dialog; B3's opens eng1's; neither opens the held card's own
//   - T8: no Waiting for line, its reason as before
//   - nothing wider than the screen
// Shots of the Waiting list into <out>/<width>-<mode>-waiting.png and the whole board <out>/<width>-<mode>-board.png;
// PASS/FAIL into <out>/results.txt.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't116-out');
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
  for (const [label, w, h, phone] of [['1440', 1440, 900, false], ['390', 390, 844, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const tap = l => (phone ? l.tap() : l.click());
      const go = async () => {
        await p.goto(base + `?waits&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
        if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
      };
      await go();
      const card = id => p.locator(`article[data-id="${id}"]`);
      const lineOf = id => card(id).evaluate(c => {
        const l = c.querySelector('[data-waits]');
        return {
          waits: l ? { text: l.textContent.replace(/\s+/g, ' ').trim(), chips: [...l.querySelectorAll('.wait')].map(x => ({ tag: x.tagName, state: x.dataset.state, text: x.textContent.replace(/\s+/g, ' ').trim(), check: !!x.querySelector('svg') })) } : null,
          reason: [...c.querySelectorAll('p.line')].map(x => x.textContent.trim()).find(t => t.startsWith('Waiting:')) ?? null,
          order: l ? !!(l.compareDocumentPosition([...c.querySelectorAll('p.line')].find(x => x.textContent.trim().startsWith('Waiting:'))) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
        };
      });
      const t6 = await lineOf('T6');
      check('T6: Waiting for B3 (in progress · eng1, a button) and B2 (merged, plain, its check)',
        t6.waits?.chips.length === 2 && t6.waits.chips[0].tag === 'BUTTON' && t6.waits.chips[0].text === 'B3 in progress · eng1'
        && t6.waits.chips[1].tag === 'SPAN' && t6.waits.chips[1].text === 'B2 merged' && t6.waits.chips[1].check, t6);
      check('T6: its reason stays, under the Waiting for line', t6.reason === 'Waiting: after B3 and B2, same list' && t6.order === true, t6);
      const t9 = await lineOf('T9');
      check('T9: Waiting for T7 (queued, a button)', t9.waits?.chips.length === 1 && t9.waits.chips[0].tag === 'BUTTON' && t9.waits.chips[0].text === 'T7 queued', t9);
      const t8 = await lineOf('T8');
      check('T8: an old hold, no Waiting for line, its reason as before', t8.waits === null && t8.reason === "Waiting: waiting on the designer's copy for the empty state", t8);
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check('nothing wider than the screen', wide <= 0, wide);
      const list = p.locator('[data-waiting-list]');
      await list.scrollIntoViewIfNeeded(); await pause(300);
      await list.screenshot({ path: `${out}/${tag}-waiting.png` });
      await p.screenshot({ path: `${out}/${tag}-board.png` });
      // the chips open their cards, never the held card's own dialog
      const dialog = p.getByRole('dialog');
      await tap(card('T9').locator('button.wait')); await pause(900);
      const t7 = (await dialog.count()) ? await dialog.first().innerText() : '';
      check("T7's chip opens T7's dialog", /Keyboard shortcuts for the search box/.test(t7) && !/Export the audit log/.test(t7), t7.slice(0, 200));
      if (label === '1440' && mode === 'dark') await p.screenshot({ path: `${out}/${tag}-T7-opened.png` });
      await p.keyboard.press('Escape'); await pause(900);
      await tap(card('T6').locator('button.wait')); await pause(900);
      const eng1 = (await dialog.count()) ? await dialog.first().innerText() : '';
      check("B3's chip opens eng1's card", /eng1/.test(eng1) && !/Drag and drop between/.test(eng1), eng1.slice(0, 200));
      await p.keyboard.press('Escape'); await pause(900);
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
console.log(`t116-check: ${results.filter(r => r.startsWith('PASS')).length} passed, ${results.filter(r => r.startsWith('FAIL')).length} failed`);
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
