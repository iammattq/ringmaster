#!/usr/bin/env node
// T33 (D277), T127 (D-startedCard, D-pmCard): progression on the sample project (pnpm build:sample; its fixture has a card
// at each stage, eng1 carrying B3 and B4, and B9 taken with no member yet). On the PC, through sample.sh, after the build:
// node e2e/progress-check.mjs <out>
//   - T541: on the kanban (T540), whose cards carry a status line; the stage strip, a card's codes in one card, and the
//     PM card went with the old shape (the PM is In progress's strip)
//   - Queued cards say why they wait (T147) or Next up; Queued keeps only cards nobody has taken: ready, then the waiting
//     ones in their own list (T53); no started cards, no fold (D340), no connectors (D286)
//   - In progress: a card per code (eng1's B3 and B4 each), the member named; each running code shows once on the board;
//     B9, taken with no member, is In progress's own card
//   - D315: a finished member (latest line done) keeps its card, waiting for review
//   - captures: desktop and phone, dark and light, into <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { show } from './flow-lib.mjs';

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
      // T541: each check stands alone; a missing surface fails its own line, not the run
      const ck = async (n, f) => { try { const [ok, got] = await f(); check(got === undefined ? n : `${n} (${got})`, ok); } catch (e) { check(`${n} (${String(e.message ?? e).split('\n')[0]})`, false); } };
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); p.setDefaultTimeout(4000);
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {}); await show(p, 'Kanban'); await pause(600); // T541: the startup page
      const queued = p.getByRole('region', { name: 'Queued', exact: true }), prog = p.getByRole('region', { name: 'In progress', exact: true });
      if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
      // why a card waits: a held card's status line (T147, T510); the first ready card says Next up, a New one nothing
      const card = id => p.locator(`article[data-id="${id}"]`), line = id => card(id).locator('[data-status-line]');
      await ck('a held Queued card says why it waits (T6)', async () => [(await line('T6').getAttribute('data-status-line')) === 'held' && (await line('T6').innerText()).startsWith('Waiting: after the search index lands')]);
      await ck('the first Briefed card says Next up (T8); a New one says nothing (T7)', async () => [(await line('T8').innerText()).trim() === 'Next up' && (await line('T7').count()) === 0]);
      // T127: only cards nobody has taken: ready, then waiting; no started card, no fold, no connectors
      const order = await queued.evaluate(q => [...q.querySelectorAll('[data-card-title]')].map(t => t.closest('[data-id]')?.getAttribute('data-id')));
      await ck(`Queued reads ready, then waiting, and nothing taken (${order.join(' ')})`, async () => [Math.max(order.indexOf('T7'), order.indexOf('T8')) < Math.min(order.indexOf('T6'), order.indexOf('T9')) && order.indexOf('T7') >= 0 && !order.some(x => /^B\d/.test(x))]);
      const waiting = await queued.locator('[data-waiting-list] [data-id]').evaluateAll(els => els.map(x => x.getAttribute('data-id')));
      await ck(`…the waiting ones in their own list, after Briefed (${waiting.join(' ')})`, async () => [JSON.stringify(waiting) === '["T6","T9"]']);
      const gone = await p.evaluate(() => ({ started: document.querySelectorAll('[data-started], [data-started-list]').length, fold: document.querySelectorAll('.fold-row, .fold-list').length, lines: document.querySelectorAll('svg.connectors').length }));
      await ck(`…no started cards, no fold, no connectors (${JSON.stringify(gone)})`, async () => [gone.started === 0 && gone.fold === 0 && gone.lines === 0]);
      await p.screenshot({ path: `${out}/${label}-${mode}-queued.png`, fullPage: !phone });
      if (phone) { await p.getByRole('button', { name: /^In progress/ }).tap(); await pause(900); }
      // In progress (T540): a card per code, its member named on it and in its status line
      const eng1 = await Promise.all(['B3', 'B4'].map(async id => [await card(id).getAttribute('aria-label'), await line(id).innerText()]));
      await ck(`eng1's two codes are a card each, eng1 on both (${JSON.stringify(eng1)})`, async () => [eng1.every(([a, l]) => /^B\d, eng1:/.test(a) && l.startsWith('eng1 · started'))]);
      const kinds = await prog.locator('[data-status-line]').evaluateAll(els => els.map(x => x.getAttribute('data-status-line')));
      await ck(`a card waiting on you, one blocked and one for review show (${kinds.join(', ')})`, async () => [['you', 'blocked', 'review'].every(k => kinds.includes(k))]);
      await ck("a merged member's card says so (eng6, B2)", async () => [/merged/.test(await card('eng6').innerText()) && /B2/.test(await card('eng6').innerText())]);
      // D315: a finished member keeps its card until a merge, read as done and waiting: eng7's B8 waits for review
      const b8 = { label: await card('B8').getAttribute('aria-label'), kind: await line('B8').getAttribute('data-status-line'), text: await card('B8').innerText() };
      await ck(`a finished member's card stays, waiting for review (${b8.kind}; ${b8.label})`, async () => [/^B8, eng7:/.test(b8.label ?? '') && b8.kind === 'review' && /Waiting for review/.test(b8.text)]);
      await ck('…no silent, amber or activity text', async () => [!/silent|asked|blocked/i.test(b8.text)]);
      // T127: each running code once; B9, taken with no member, is its own card
      const b9 = prog.locator('article[data-alone="B9"]');
      await ck('B9, taken with no member, is In progress\'s own card', async () => [(await b9.count()) === 1 && /Billing export/.test(await b9.innerText())]);
      const idsIn = l => l.locator('[data-id]').evaluateAll(els => els.map(x => x.getAttribute('data-id')));
      const ids = [...await idsIn(queued), ...await idsIn(prog)].filter(x => /^B\d/.test(x));
      await ck(`no taken code shows twice across Queued and In progress (${ids.join(' ')})`, async () => [ids.length > 0 && new Set(ids).size === ids.length]);
      await p.screenshot({ path: `${out}/${label}-${mode}-progress.png`, fullPage: !phone });
      await ctx.close();
    }
  }
} catch (e) { results.push('FAIL stopped: ' + String(e.message ?? e).split('\n')[0]); // T541: the checks so far still print
} finally { await b.close(); server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
