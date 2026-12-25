// T958: the offline page, each cause made for real in a browser: a small server stands in for the board (the worker is the
// real one), reached as localhost and, through the browser's own name map, as a Tailscale address. Run from board/ on the PC
// (t958-pc.sh). Everything runs at once: about half a minute.
//   node e2e/t958.mjs <sw.js> before|after <out> [frame,…]      <frame>-<width>-<mode>-{before,after}.png
// After each picture: the cause shown, no sideways scroll, no page error; then the board comes back and the page must load
// it, by Retry alone (light) or by itself (dark). And another site's link and form keep their marks through the worker. before: main's worker, its one page, pictures only.
import fs from 'node:fs';
import http from 'node:http';
import { chromium } from 'playwright-core';

const [sw, side, out, frames] = process.argv.slice(2), only = frames?.split(','), before = side === 'before';
const HOST = 'laptop.example-tail.ts.net', source = fs.readFileSync(sw);
const BOARD = '<!doctype html><meta name="viewport" content="width=device-width"><title>Ringmaster</title><p id="board">The board</p><script>navigator.serviceWorker.register("/sw.js")</script>';
/** frame → how the server fails, where from, the cause the page must show */
const CAUSES = {
  stopped: { reply: 502, cause: 'stopped' }, elsewhere: { reply: 404, cause: 'elsewhere' }, offline: { reply: 'reset', cut: true, cause: 'offline' },
  failed: { reply: 'reset', cause: 'failed' }, silent: { reply: 'hang', cause: 'silent' }, here: { reply: 'reset', local: true, cause: 'here' },
  'here-elsewhere': { reply: 404, local: true, cause: 'here-elsewhere' },
};
// given to the whole browser: a page's own agent doesn't reach its worker
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
let bad = 0;
const check = (name, ok, got) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(got)}`}`); };
fs.mkdirSync(out, { recursive: true });
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));

async function shot(frame, width, mode) {
  const { reply, cut, local, cause } = CAUSES[frame], phone = width < 500, name = `${frame}-${width}-${mode}`;
  if (only && !only.some(o => name.startsWith(o))) return;
  let now = 200;
  const server = http.createServer((q, s) => {
    if (now === 'reset') { q.socket.resetAndDestroy(); return; }
    if (now === 'hang') return;
    if (q.url === '/sw.js') { s.writeHead(200, { 'content-type': 'text/javascript' }); s.end(source); return; }
    s.writeHead(now, { 'content-type': 'text/html' }); s.end(now === 200 ? BOARD : '');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://${local ? 'localhost' : HOST}:${server.address().port}/`;
  // the worker needs a secure address: the made-up one is taken for one
  const browser = await chromium.launch({ executablePath, args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, `--unsafely-treat-insecure-origin-as-secure=${url.slice(0, -1)}`, ...(phone ? [`--user-agent=${IPHONE}`] : [])] });
  try {
    const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage(), errors = [];
    // by Retry: the page's own ways back (its 5 s question, the network's return) are off, so only the button can load it
    if (mode === 'light' && !before) await p.addInitScript(() => { window.setInterval = () => 0; addEventListener('online', e => e.stopImmediatePropagation(), true); });
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(url);
    await p.evaluate(async m => { localStorage.setItem('theme', m); await navigator.serviceWorker.ready; while (!navigator.serviceWorker.controller) await new Promise(r => setTimeout(r, 50)); }, mode);
    now = reply;
    if (cut) await ctx.setOffline(true);
    const t0 = Date.now();
    // main's worker waits for the browser to give up, which is minutes: its page is the same for every cause
    if (before && reply === 'hang') now = 'reset';
    await p.goto(url, { timeout: 20_000 });
    const took = Date.now() - t0;
    await p.waitForSelector('[data-offline-page]');
    // the two `elsewhere` causes, the rarest, are checked at every size and pictured at two
    if (!frame.endsWith('elsewhere') || phone === (mode === 'dark')) await p.screenshot({ path: `${out}/${name}-${side}.png`, fullPage: true });
    if (before) return;
    const got = await p.evaluate(() => ({ cause: [...document.querySelectorAll('[data-cause]')].filter(s => !s.hidden).map(s => s.dataset.cause).join(), words: document.querySelector('[data-cause]:not([hidden])').textContent, wide: document.documentElement.scrollWidth - innerWidth }));
    check(`${name}: says ${cause} (${(took / 1000).toFixed(1)} s)`, got.cause === cause && (local || !got.words.includes(phone ? 'this device' : 'this phone')), got);
    check(`${name}: no sideways scroll`, got.wide <= 0, got.wide);
    now = 200;
    if (cut) await ctx.setOffline(false);
    if (mode === 'light') {
      await p.waitForTimeout(1000);
      check(`${name}: waits for Retry`, await p.locator('#board').count() === 0, 'back without it');
      await p.click('#retry', { timeout: 3000 });
    }
    const back = await p.waitForSelector('#board', { timeout: 17_000 }).then(() => true, () => false);
    check(`${name}: ${mode === 'light' ? 'Retry loads' : 'loads by itself'} once it answers`, back, back);
    check(`${name}: no page errors`, errors.length === 0, errors);
  } finally { await browser.close(); server.closeAllConnections(); server.close(); }
}

/** A link and a form on another site, to the board's /api/, through the worker: the board must still see they're another
 *  site's (core/board/server.mjs refuses by Sec-Fetch-Site and Origin). */
async function crossSite() {
  const seen = {};
  const server = http.createServer((q, s) => {
    const at = q.url.split('?')[0];
    if (at.startsWith('/api/')) seen[at] = { site: q.headers['sec-fetch-site'], origin: q.headers.origin };
    if (at === '/sw.js') { s.writeHead(200, { 'content-type': 'text/javascript' }); s.end(source); return; }
    s.writeHead(200, { 'content-type': 'text/html' });
    const board = `http://localhost:${server.address().port}`;
    s.end(at === '/other' ? `<a href="${board}/api/study?name=x">link</a><form method="post" action="${board}/api/post"><button>form</button></form>` : BOARD);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, browser = await chromium.launch({ executablePath, args: ['--host-resolver-rules=MAP other.example 127.0.0.1'] });
  try {
    const p = await browser.newPage();
    await p.goto(`http://localhost:${port}/`);
    await p.evaluate(async () => { await navigator.serviceWorker.ready; while (!navigator.serviceWorker.controller) await new Promise(r => setTimeout(r, 50)); });
    for (const press of ['a', 'button']) {
      await p.goto(`http://other.example:${port}/other`);
      await Promise.all([p.waitForURL(/\/api\//), p.click(press)]);
    }
    const link = seen['/api/study'], form = seen['/api/post'];
    console.log(`${side}: another site's link and form arrive as ${JSON.stringify(seen)}`);
    check(`${side}: another site's link to /api/ is still marked cross-site`, link?.site === 'cross-site', link);
    check(`${side}: another site's form to /api/ still doesn't carry the board's origin`, form?.site === 'cross-site' && form.origin !== `http://localhost:${port}`, form);
  } finally { await browser.close(); server.closeAllConnections(); server.close(); }
}

const all = Object.keys(CAUSES).flatMap(f => [390, 1440].flatMap(w => ['light', 'dark'].map(m => [f, w, m])));
// main's page is one for every cause, always dark: one frame a width
const todo = before ? all.filter(([f, , m]) => f === 'failed' && m === 'dark') : all;
const next = async () => { for (let t; (t = todo.shift());) await shot(...t).catch(e => check(t.join('-'), false, String(e))); };
await Promise.all([...Array.from({ length: 6 }, next), ...(only ? [] : [crossSite().catch(e => check('cross-site', false, String(e)))])]);
console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
