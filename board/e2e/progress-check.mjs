#!/usr/bin/env node
// T33 (D277), T127 (D-startedCard, D-pmCard): progression on the sample project (pnpm build:sample; its fixture has a card
// at each stage, eng1 carrying B3 and B4, and B9 taken with no member yet). On the PC, through sample.sh, after the build:
// node e2e/progress-check.mjs <out>
//   - the stage strip on Queued and In progress cards; Queued cards show their held box (T147) or Next up
//   - T127: Queued keeps only cards nobody has taken: ready, then waiting under a hairline (T53); no started cards, no
//     fold (D340), no connectors (D286)
//   - In progress cards lead with every code they carry (eng1 · B3 · B4), a strip per code; each running code shows once
//     on the board; B9, taken with no member, is In progress's own card with its strip; the PM card drops B5 and B9
//   - D315: a finished member (latest line done) keeps its In progress card at Review, read as done and waiting
//   - captures: desktop and phone, dark and light, into <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 'progress-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });

try {
  for (const mode of ['dark', 'light']) {
    for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}`);
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
      const queued = p.getByRole('region', { name: 'Queued', exact: true }), prog = p.getByRole('region', { name: 'In progress', exact: true });
      if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
      // the strip and why a card waits
      const t6 = queued.locator('[role="listitem"]', { hasText: 'T6' }).first(), t7 = queued.locator('[role="listitem"]', { hasText: 'T7' }).first();
      check('a held Queued card: its strip says Briefed, then its held box (T147)', (await t6.locator('.strip .word').innerText()) === 'Briefed' && (await t6.locator('[data-hold-box] [data-hold-label]').innerText()).startsWith('Waiting'));
      check('an un-held one: Queued, then Next up', (await t7.locator('.strip .word').innerText()) === 'Queued' && (await t7.locator('.line').innerText()).trim() === 'Next up');
      check('the strip names every stage for assistive technology', /Queued, Briefed, Building, Review, For you, Merged/.test(await t7.locator('.strip').getAttribute('aria-label')));
      // T127: only cards nobody has taken: ready, then waiting; no started card, no fold, no connectors
      const order = await queued.evaluate(q => [...q.querySelectorAll('[data-card-title]')].map(t => t.closest('[data-id]')?.getAttribute('data-id')));
      check(`Queued reads ready, then waiting, and nothing taken (${order.join(' ')})`, Math.max(order.indexOf('T7'), order.indexOf('T8')) < Math.min(order.indexOf('T6'), order.indexOf('T9')) && order.indexOf('T7') >= 0 && !order.some(x => /^B\d/.test(x)));
      const sep = await queued.evaluate(q => { const w = q.querySelector('[data-waiting-list]'); return w ? { top: parseFloat(getComputedStyle(w).borderTopWidth), ids: [...w.querySelectorAll('[data-id]')].map(x => x.getAttribute('data-id')) } : null; });
      check(`…the waiting ones under a hairline (${JSON.stringify(sep)})`, !!sep && sep.top >= 1 && JSON.stringify(sep.ids) === '["T6","T9"]');
      const gone = await p.evaluate(() => ({ started: document.querySelectorAll('[data-started], [data-started-list]').length, fold: document.querySelectorAll('.fold-row, .fold-list').length, lines: document.querySelectorAll('svg.connectors').length }));
      check(`…no started cards, no fold, no connectors (${JSON.stringify(gone)})`, gone.started === 0 && gone.fold === 0 && gone.lines === 0);
      await p.screenshot({ path: `${out}/${label}-${mode}-queued.png`, fullPage: !phone });
      if (phone) { await p.getByRole('button', { name: /^In progress/ }).tap(); await pause(900); }
      // In progress: every code, a strip per code
      const eng1 = prog.locator('article', { hasText: 'eng1' }).first();
      check('eng1 leads with both its codes: eng1 · B3 · B4', /eng1 · B3 · B4/.test(await eng1.locator('.meta').first().innerText()));
      check('…and a strip for each', JSON.stringify(await eng1.locator('.strip').allInnerTexts()) === JSON.stringify(['B3 Building 2/4', 'B4 Building 0/2']));
      const all = await prog.locator('.strip .word').allInnerTexts();
      check(`a merged member's card says Merged; For you and Review show (${all.join(', ')})`, ['Merged', 'For you', 'Review'].every(w => all.includes(w)));
      // D315: a finished member keeps its card until a merge; it reads as done and waiting: the strip is its status line
      const eng7 = prog.locator('article', { hasText: 'eng7' }).first(), e7 = await eng7.evaluate(c => ({
        strip: c.querySelector('.strip .word')?.textContent, glyph: c.querySelector('svg.st')?.getAttribute('aria-label') ?? c.querySelector('[aria-label]')?.getAttribute('aria-label'),
        status: c.querySelector('svg.st')?.dataset.status, text: c.innerText, lines: c.querySelectorAll('.line, .body').length }));
      check(`a finished member's card stays, its strip at Review, done and waiting (${e7.strip}; ${e7.glyph}; ${e7.status})`, e7.strip === 'Review' && /Done, waiting on review/.test(e7.glyph ?? '') && e7.status !== 'you' && e7.status !== 'silent');
      check(`…no silent, amber or activity text (${e7.lines} lines)`, !/silent|asked|blocked/i.test(e7.text) && e7.lines === 0);
      // T127: each running code once; B9, taken with no member, is its own card with its strip
      const b9 = prog.locator('article[data-alone="B9"]');
      check('B9, taken with no member, is In progress\'s own card', (await b9.count()) === 1 && /Billing export/.test(await b9.innerText()));
      check('…with its strip at Briefed', (await b9.locator('.strip .word').innerText()) === 'Briefed');
      const idsIn = l => l.locator('[data-id]').evaluateAll(els => els.map(x => x.getAttribute('data-id')));
      const ids = [...await idsIn(queued), ...await idsIn(prog)].filter(x => /^B\d/.test(x));
      check(`no taken code shows twice across Queued and In progress (${ids.join(' ')})`, ids.length > 0 && new Set(ids).size === ids.length);
      const pm = prog.locator('[aria-label^="PM:"]'), pmText = (await pm.count()) ? await pm.first().innerText() : '';
      check(`the PM card drops B5 and B9: only the onboarding pass (${JSON.stringify(pmText.slice(0, 80))})`, /Reviewing the onboarding pass/.test(pmText) && !/B5|B9/.test(pmText));
      await p.screenshot({ path: `${out}/${label}-${mode}-progress.png`, fullPage: !phone });
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
