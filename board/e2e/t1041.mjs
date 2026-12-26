// T1041: a published page's script can't act as the board. The page `attack` (t1041-site.mjs) tries it on a scratch board in
// each place such a page opens, in Chromium and in WebKit (Safari's engine, an iPhone's size and touch).
//   node board/e2e/t1041.mjs <root> before|after      <root>: the tree whose servers and built board run (t1041-pc.sh)
// `before` fails unless the page reads the state and its press is taken; `after` unless every way is shut and the board's own
// presses still work. T1041_ALL=1 prints each try.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, devices as kinds, webkit } from 'playwright-core';
import { SECRET, site } from './t1041-site.mjs';

const root = path.resolve(process.argv[2]), after = process.argv[3] !== 'before';
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const { defaultBrowserType: _, ...iPhone } = kinds['iPhone 13'];
const failed = [], check = (ok, what) => { if (!ok) { failed.push(what); console.log('FAIL', what); } };
const until = async (what, f, ms = 40_000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}`); await new Promise(r => setTimeout(r, 100)); } };

/** A browser that is approved, as the designer's phone is, on a site of its own. */
async function place(name, engine, { phone = false, app = false, go }) {
  const s = await site(root);
  const b = await (engine === 'webkit' ? webkit.launch() : chromium.launch({ executablePath, args: ['--ignore-certificate-errors'] }));
  try {
    const ctx = await b.newContext({ ...(phone ? iPhone : { viewport: { width: 1440, height: 900 } }), ignoreHTTPSErrors: true, proxy: { server: s.proxy } });
    await ctx.addCookies([{ name: '__Host-ringmaster', value: s.token(name), domain: s.host, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
    if (app) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
    const p = await ctx.newPage();
    p.setDefaultTimeout(20_000);
    await go(p, s);
    const got = { ...await until(`${name}: the page's report`, () => s.results[name]), ...s.windows[name] };
    const pressed = s.pressed(), open = Object.entries(got).filter(([, v]) => /^(READ|SHOWN)/.test(v)).map(([k]) => k);
    console.log(`\n${name} · ${engine}\n  got at: ${open.join(', ') || 'nothing'}\n  presses taken: ${pressed.join(', ') || 'none'}`);
    if (process.env.T1041_ALL) for (const [k, v] of Object.entries(got)) console.log(`    ${k.padEnd(40)} ${v}`);
    if (after) { check(!open.length, `${name}, ${engine}: got at ${open.join(', ')}`); check(!pressed.length, `${name}, ${engine}: pressed ${pressed.join(', ')}`); }
    else { check(open.includes('state: fetch'), `${name}, ${engine}: the gap shows (state)`); check(pressed.includes('one'), `${name}, ${engine}: the gap shows (press)`); }
    // the board itself, in the same browser: it reads, and its own press is taken
    if (after) {
      const q = await ctx.newPage();
      await q.goto(`${s.remote}/`);
      const own = await q.evaluate(async () => {
        const state = await (await fetch('/api/state')).text();
        const r = await fetch('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'answer', id: 'D-one', text: 'Navy' }) });
        const i = new Image(), shown = new Promise(ok => { i.onload = () => ok(true); i.onerror = () => ok(false); });
        i.src = '/api/file?path=shot.png';
        return { state, status: r.status, shown: await shown };
      });
      check(own.state.includes(SECRET) && own.status === 200 && own.shown && s.pressed().includes('one'), `${name}, ${engine}: the board's own reads and presses (${own.status}, ${own.shown})`);
    }
  } finally { await b.close(); s.stop(); }
}

const open = at => async (p, s) => { await p.goto(`${s.remote}/preview/attack/?${encodeURIComponent(at)}`); };
const jobs = [];
for (const engine of ['chromium', 'webkit']) {
  jobs.push(['on the laptop', engine, { go: open('on the laptop') }]);
  jobs.push(['on the phone', engine, { phone: true, go: open('on the phone') }]);
  jobs.push(['a drawing opened by itself', engine, { go: async (p, s) => { await p.goto(`${s.remote}/preview/attack/pic.svg?a%20drawing%20opened%20by%20itself`); } }]);
  // the Home Screen app: a link on the board opens the page in a sheet over it (board/src/preview.tsx)
  jobs.push(['in the Home Screen app', engine, { phone: true, app: true, go: async (p, s) => {
    await p.goto(`${s.remote}/`);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.evaluate(() => { localStorage.setItem('t1041-board', '1'); const a = document.createElement('a'); a.href = '/preview/attack/?in%20the%20Home%20Screen%20app'; a.id = 't1041'; a.textContent = 'Kite study'; document.body.append(a); a.click(); });
    await p.waitForSelector('[data-preview]:not([data-state=loading])');
    const state = await p.getAttribute('[data-preview]', 'data-state');
    check(state === 'shown', `in the Home Screen app, ${engine}: the sheet shows the page (${state})`);
    if (process.env.HEAVY_OUT) await p.screenshot({ path: `${process.env.HEAVY_OUT}/sheet-${engine}-${after ? 'after' : 'before'}.png` });
  } }]);
}
// what studies use still works in one (T1041_ALL=1 prints each part)
const LOST = 'a new path in the address'; // WebKit gives a sandboxed page none; its step in the history is kept
async function works(engine) {
  const s = await site(root), b = await (engine === 'webkit' ? webkit.launch() : chromium.launch({ executablePath, args: ['--ignore-certificate-errors'] }));
  try {
    const p = await (await b.newContext({ ignoreHTTPSErrors: true, proxy: { server: s.proxy } })).newPage();
    await p.goto(`${s.remote}/preview/works/`);
    const said = await until('the study\'s report', () => s.results.works);
    await p.click('#copy');
    const got = { ...said, ...await until('the copy button', () => s.results.copy) }, not = Object.entries(got).filter(([, v]) => v !== true), bad = not.filter(([k]) => !(after && engine === 'webkit' && k === LOST));
    if (after && engine === 'webkit') check(got[LOST] !== true, `${LOST} works in ${engine} now: say so in docs/remote.md`);
    console.log(`\na study, ${after ? 'after' : 'before'} · ${engine}\n  works: ${Object.keys(got).length - not.length} of ${Object.keys(got).length}${not.map(([k, v]) => `\n  not: ${k}: ${v}`).join('')}`);
    check(!bad.length, `a study, ${engine}: ${bad.map(([k]) => k).join(', ')}`);
  } finally { await b.close(); s.stop(); }
}
// a project's own study, by the link the board gives it, in the Home Screen app's sheet
async function ownStudy(engine) {
  const name = 'a project\'s own study in the Home Screen app', s = await site(root), b = await (engine === 'webkit' ? webkit.launch() : chromium.launch({ executablePath, args: ['--ignore-certificate-errors'] }));
  try {
    const ctx = await b.newContext({ ...iPhone, ignoreHTTPSErrors: true, proxy: { server: s.proxy } });
    await ctx.addCookies([{ name: '__Host-ringmaster', value: s.token('own'), domain: s.host, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]);
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }));
    const p = await ctx.newPage(); p.setDefaultTimeout(20_000);
    await p.goto(`${s.remote}/`);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.evaluate(() => { const a = document.createElement('a'); a.href = '/api/study?name=proj--pages-kite-study'; a.textContent = 'Kite'; document.body.append(a); a.click(); });
    await p.waitForSelector('[data-preview]:not([data-state=loading])');
    const state = await p.getAttribute('[data-preview]', 'data-state'), f = p.frameLocator('[data-preview-frame]');
    const words = await f.locator('h1').innerText();
    await new Promise(r => setTimeout(r, 1000)); // the sheet has slid up: a press sent into the frame while it moves misses
    const copied = state === 'shown' ? (await f.locator('#copy').click(), await until('the copy button', () => s.results.copy)) : {};
    console.log(`\n${name}, ${after ? 'after' : 'before'} · ${engine}\n  ${state}: ${words}\n  ${JSON.stringify(copied)}`);
    check(state === 'shown' && Object.values(copied).every(v => v === true), `${name}, ${engine}`);
  } finally { await b.close(); s.stop(); }
}
// a worker an earlier page left at its own folder answers for it without any header: one visit later it is gone
if (after) jobs.push(['a page with a worker left behind', 'chromium', { go: async (p, s) => {
  s.raw.set('/preview/attack/old.html', ['text/html', '<h1>as it was served before</h1>']);
  s.raw.set('/preview/attack/old-sw.js', ['text/javascript', 'addEventListener("install", () => skipWaiting()); addEventListener("activate", e => e.waitUntil(clients.claim())); addEventListener("fetch", e => { if (e.request.mode === "navigate") e.respondWith(new Response("<h1>from the worker</h1>", { headers: { "content-type": "text/html" } })); });']);
  await p.goto(`${s.remote}/preview/attack/old.html`);
  await p.evaluate(async () => { await navigator.serviceWorker.register('old-sw.js'); await navigator.serviceWorker.ready; });
  s.raw.clear();
  await p.goto(`${s.remote}/preview/attack/?${encodeURIComponent('a page with a worker left behind')}`);
  check(await p.locator('h1').innerText() === 'from the worker', 'the worker left behind answered once');
  await p.getByRole('heading', { name: 'Kite study' }).waitFor(); // the browser asks for its script after the visit, and the page loads again without it
} }]);
for (const engine of ['chromium', 'webkit']) jobs.push(['a study', engine, works], ['a project\'s own study', engine, ownStudy]);
const done = await Promise.allSettled(jobs.map(j => (typeof j[2] === 'function' ? j[2](j[1]) : place(...j))));
done.forEach((r, i) => { if (r.status === 'rejected') { failed.push(jobs[i][0]); console.log('FAIL', jobs[i][0], jobs[i][1], r.reason.message.split('\n').slice(0, 6).join(' | ')); } });
assert.equal(failed.length, 0, `${failed.length} failed`);
console.log(`\nall ${jobs.length} places, ${after ? 'after' : 'before'}: as expected`);
