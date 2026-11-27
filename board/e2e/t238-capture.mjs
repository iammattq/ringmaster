#!/usr/bin/env node
// T238: lettered, styled options. Three frames, each before (main's page) and after, by this same script:
//   decide: D-rev016 (the designer's screenshot: three options, the first a long one) in its dialog, the body scrolled
//     to its end: main draws the options as full-width buttons in the actions, the long one cut off; after, a lettered
//     list in the body (the rec marked Recommended) and a row of letter buttons a, b, c.
//   answer: Q31, a PM answer ending in an `Options:` block: main shows the block as text; after, the lettered list and
//     the letter buttons in the thread's foot.
//   look: L7 with its own options (T239): main's Good, Bar ground, Glass, Needs work; after, the list and its letters.
//   node e2e/t238-capture.mjs <out> <dist> [before|after]
// Opened at 402 x 874 (an iPhone's user agent, touch) and 1440 x 900, light and dark: <out>/<w>-<theme>-<frame>-<phase>.png.
// Both phases on one held clock (NOW: the fixture's times and the page's Date, Los Angeles time); the answer's body at its top
// in both.
// After, at 1440 light: letter b on D-rev016 posts its full option text, letter c on L7 posts "Glass", letter b on Q31
// posts the follow-up "b. <text>" (the server catches each, changes nothing). Lines into <out>/results-<phase>.txt;
// `after` makes the checks FAIL lines, `before` only logs them. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t238-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const FILES = [path.join(here, 'fixture')];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
// one held clock for both phases (the fixture's times and the page's Date), so the pairs show the same times
const NOW = Date.parse('2026-11-26T18:52:00Z');
const shift = NOW - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
// D-rev016 as the designer saw it (private/attachments/mwy69bkj-bbfb73e8.png), in D12's place
const LONG = 'Fix all nine in one card: answers to your questions always reach the board, sign-in steps go up only once someone has checked they work, a look can carry its options so you answer once, and the rest';
const D = state.queue.decide.find(d => d.id === 'D12');
for (const k of Object.keys(D)) delete D[k];
Object.assign(D, {
  id: 'D-rev016', title: 'Fixes from the v0.16.0 review', rec: LONG, options: [LONG, 'Only the first five: the ones that cost you time', 'Not now'],
  q: "My review of the last release found nine things that cost you time or money. The biggest: an assessment you asked for never reached your Questions (you asked where it went); two Gemini sign-in items you couldn't complete; a recommendation in words you didn't understand; three Antigravity runs that ended without a report; a background pick asked before its look, so you answered twice; one merge question that said two reviews passed when the first sent it back. The rest are wasted check-ins and small command refusals. Full list: the report.",
});
const L7 = state.queue.look.find(l => l.id === 'L7');
delete L7.for;
Object.assign(L7, { title: 'Phone menu ground', what: 'The phone menu over the bar on each of three grounds. The pictures show all three.', options: ['Card ground', 'Bar ground', 'Glass'], rec: 'Card ground' });
// Q31: a PM answer ending in an Options block
const asked = new Date(NOW - 20 * 60000).toISOString(), answered = new Date(NOW - 12 * 60000).toISOString();
state.questions = [{
  id: 'Q31', at: asked, text: 'The bell on the phone sits over the title. What can we do?',
  answer: { at: answered, text: "The bell is drawn after the title on the phone, so a long project name runs under it. Each way out is a small change to the top bar:\n\n- the menu has room, and the bell's count can show on the menu button\n- a shorter title keeps the bar as it is\n\nOptions:\na. Move the bell into the phone menu, beside Settings\nb. Cut the title to the project's short name on the phone\nc. Leave it: it only happens with names over 20 characters" },
}];

const posted = [];
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/file') {
    const name = path.basename(p.searchParams.get('path') ?? '');
    const f = FILES.map(d => path.join(d, name)).find(x => fs.existsSync(x));
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); return fs.createReadStream(f).pipe(res);
  }
  // an answer: caught for the check, never applied
  if (p.pathname === '/api/action' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { posted.push(body); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
    return;
  }
  if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p.pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (req, socket) => {
  const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) return socket.destroy();
  c.send(JSON.stringify({ type: 'state', state }));
});
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
const must = (ok, l) => log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
// the launch page (index.html's #rm-startup) covers the board for a loop and its wipe: wait it out
const ready = async p => { await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 20000 }).catch(() => {}); await pause(300); return p.locator('#rm-startup').count().then(n => n === 0); };
const openItem = async (p, id) => { await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1500); };
const close = async p => { await p.keyboard.press('Escape'); await pause(900); };
/** The open dialog's body scrolled to its end: the options, the thread's newest. */
const toEnd = p => p.evaluate(() => { for (const e of document.querySelectorAll('[role="dialog"] [data-dialog-scroll]')) e.scrollTop = e.scrollHeight; }).then(() => pause(300));
/** The thread's body at its top, the same in both phases: before, the body fits and can't scroll; after, the lettered rows
 *  make it a little taller than the sheet, and scrolling to its end would show a different slice. Returns the room left. */
const toTop = p => p.evaluate(() => {
  const box = document.querySelector('[role="dialog"] [data-dialog-scroll]');
  if (!box) return -1;
  box.scrollTop = 0;
  return box.scrollHeight - box.clientHeight;
}).then(async y => { await pause(300); return y; });
/** The open dialog's option rows: the letter, the rec's mark, whether every part shows whole (nothing clipped). */
const rows = p => p.evaluate(() => [...document.querySelectorAll('[role="dialog"] [data-option-row]')].map(r => ({
  letter: r.getAttribute('data-option-row'), rec: r.hasAttribute('data-rec'),
  whole: [...r.querySelectorAll('span')].every(s => s.scrollWidth <= s.clientWidth + 1 && s.scrollHeight <= s.clientHeight + 1),
})));
const letters = p => p.evaluate(() => [...document.querySelectorAll('[role="dialog"] [data-letter]')].map(b => b.getAttribute('data-letter')));
const press = async (p, sel) => { posted.length = 0; await p.locator(sel).first().click(); await pause(800); return [...posted]; };

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const tag = `${w} ${theme}`, phone = w < 600;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, timezoneId: 'America/Los_Angeles' });
    const p = await ctx.newPage();
    await p.clock.setFixedTime(NOW);
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    must(await ready(p), `${tag}: the launch page has left`);
    await p.evaluate(() => document.fonts.ready);
    const shot = name => p.screenshot({ path: `${out}/${w}-${theme}-${name}-${phaseArg}.png` });
    const clicks = after && w === 1440 && theme === 'light';

    // the decide
    await openItem(p, 'D-rev016');
    await toEnd(p);
    const dr = await rows(p);
    log(`${tag}: decide rows ${JSON.stringify(dr)}`);
    must(dr.length === 3 && dr.every(r => r.whole), `${tag}: decide: three option rows, each shown whole`);
    must(dr.filter(r => r.rec).map(r => r.letter).join() === 'a', `${tag}: decide: the rec's row (a) is marked`);
    must((await letters(p)).join() === 'a,b,c', `${tag}: decide: letter buttons a, b, c`);
    await shot('decide');
    if (clicks) {
      const got = await press(p, '[role="dialog"] [data-letter="b"]');
      log(`${tag}: decide b posted ${JSON.stringify(got)}`);
      must(got.some(x => x.includes('"D-rev016"') && x.includes('Only the first five: the ones that cost you time')), `${tag}: decide: b answers with its option's full text`);
    }
    await close(p);

    // the look
    await openItem(p, 'L7');
    await toEnd(p);
    const lr = await rows(p);
    log(`${tag}: look rows ${JSON.stringify(lr)}`);
    must(lr.length === 3 && lr.filter(r => r.rec).map(r => r.letter).join() === 'a', `${tag}: look: three rows, the rec (a) marked`);
    must((await letters(p)).join() === 'a,b,c', `${tag}: look: letter buttons a, b, c`);
    await shot('look');
    if (clicks) {
      const got = await press(p, '[role="dialog"] [data-letter="c"]');
      log(`${tag}: look c posted ${JSON.stringify(got)}`);
      must(got.some(x => x.includes('"L7"') && x.includes('"Glass"')), `${tag}: look: c answers "Glass"`);
    }
    await close(p);

    // the answer, from its card under Questions (t230-capture's way in)
    const card = p.locator('section[aria-label="Questions"]').first().locator('[role="listitem"]').filter({ hasText: 'Q31' }).first();
    if (await card.count()) { await card.scrollIntoViewIfNeeded(); await (phone ? card.tap() : card.click()); await pause(1300); }
    must(await p.getByRole('dialog').count() > 0, `${tag}: answer: Q31's dialog opened`);
    log(`${tag}: answer body at its top (${await toTop(p)}px more below)`);
    const ar = await rows(p);
    log(`${tag}: answer rows ${JSON.stringify(ar)}`);
    must(ar.length === 3 && ar.every(r => r.whole), `${tag}: answer: the Options block as three rows, each whole`);
    must(await p.locator('[role="dialog"]').getByText('Options:', { exact: true }).count() === 0, `${tag}: answer: no "Options:" line left as text`);
    must((await letters(p)).join() === 'a,b,c', `${tag}: answer: letter buttons a, b, c in the foot`);
    await shot('answer');
    if (clicks) {
      const got = await press(p, '[role="dialog"] [data-letter="b"]');
      log(`${tag}: answer b posted ${JSON.stringify(got)}`);
      must(got.some(x => x.includes('Q31') && x.includes("b. Cut the title to the project's short name on the phone")), `${tag}: answer: b responds "b. <its text>"`);
    }
    await ctx.close();
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
