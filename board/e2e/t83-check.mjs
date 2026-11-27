#!/usr/bin/env node
// T232 retired T83's standalone band: --rm-top is the safe area alone everywhere, so this script's +2.5rem stand-in and
// its 40 px expectations describe the old rule and no longer match the board (board/e2e/t232-capture.mjs checks the top now).
// T83: the phone's Ideas head, and the phone's top kept clear of iOS 26's blur. On the PC, through t83.sh:
//   node e2e/t83-check.mjs <out> <after dist> <main dist>
// At 402×874 (touch), dark and light, on the default sample and ?bare&questions (Ideas empty):
//   - (T83's phone Ideas head, data-ideas-head, is retired: T109 gave every phone column desktop's head; t109-check)
//   - the header and its ancestors and children compute no filter, backdrop-filter, transform or opacity below 1 (an
//     icon's own paths aside: after T75 six paths inside the header's icons sit at opacity 0, which blurs nothing)
//   - in a browser tab: the header's top padding is the safe area (0 here), as on main
//   - standalone (display-mode emulated over CDP, or a stand-in setting --rm-top to its standalone value when it won't): the header's padding, the strip over
//     the clock and the pinned pills' top are 40px (safe area 0 + 2.5rem); scrolled, the pills pin at 40
//   - 1440: no Ideas head of the phone's (the column has its own)
// Captures into <out>: before (main) / after, full page and the header at 2x crop; standalone after. PASS/FAIL into
// <out>/results.txt; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't83-out');
const after = path.resolve(process.argv[3] ?? 'dist-sample'), main = path.resolve(process.argv[4] ?? 'dist-sample');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const serve = async dist => {
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}`);
const note = n => results.push(`NOTE ${n}`);
const STILL = '.rmb .rm-ring { animation: none !important; }';
const PHONE = { viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/** In the page: the header's computed blur/filter/transform/opacity, on it, its ancestors and everything in it. */
const headerStyle = p => p.evaluate(() => {
  const h = document.querySelector('body > #root header, #root header');
  const bad = [];
  const look = (e, who) => {
    const c = getComputedStyle(e);
    if (c.filter !== 'none') bad.push(`${who} filter ${c.filter}`);
    if (c.backdropFilter && c.backdropFilter !== 'none') bad.push(`${who} backdrop-filter ${c.backdropFilter}`);
    if (c.webkitBackdropFilter && c.webkitBackdropFilter !== 'none') bad.push(`${who} -webkit-backdrop-filter ${c.webkitBackdropFilter}`);
    if (c.transform !== 'none' && !e.matches('.rm-ring, .chev, svg *')) bad.push(`${who} transform ${c.transform}`);
    if (parseFloat(c.opacity) < 1 && !e.matches('svg *') && !e.closest('[data-pm-pop], .switcher-menu, .pool-menu')) bad.push(`${who} opacity ${c.opacity}`);
  };
  for (let e = h; e && e !== document.documentElement; e = e.parentElement) look(e, e === h ? 'header' : e.tagName.toLowerCase() + (e.id ? '#' + e.id : ''));
  for (const e of h.querySelectorAll('*')) if (e.getBoundingClientRect().width > 0) look(e, e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''));
  const r = h.getBoundingClientRect(), row = h.firstElementChild.getBoundingClientRect();
  const strip = [...document.querySelectorAll('div[aria-hidden].fixed')].find(d => getComputedStyle(d).top === '0px');
  const pills = document.querySelector('[data-pills]');
  return { bad, pt: parseFloat(getComputedStyle(h).paddingTop), rowTop: row.top - r.top, rowH: row.height, header: { x: r.x, y: r.y, w: r.width, h: r.height },
    strip: strip ? strip.getBoundingClientRect().height : null, pillsTop: pills ? parseFloat(getComputedStyle(pills).top) : null,
    standalone: matchMedia('(display-mode: standalone)').matches };
});
// (T109 retired T83's phone Ideas head and its checks: every phone column has desktop's head now, checked by t109-check)

const b = await chromium.launch({ executablePath: exe, headless: true });
const A = await serve(after), M = await serve(main);
try {
  for (const mode of ['dark', 'light']) {
    for (const [state, query] of [['filled', ''], ['empty', '&bare&questions']]) {
      for (const [pass, srv] of [['before', M], ['after', A]]) {
        const tag = `${pass} 402 ${mode} ${state}`, file = `${pass}-402-${mode}-${state}`;
        const ctx = await b.newContext(PHONE);
        const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
        await p.goto(srv.base + `?mode=${mode}${query}`, { waitUntil: 'networkidle' });
        await p.addStyleTag({ content: STILL }); await pause(1200);
        const h = await headerStyle(p);
        await p.screenshot({ path: `${out}/${file}.png`, fullPage: true });
        await p.screenshot({ path: `${out}/${file}-header.png`, clip: { x: 0, y: 0, width: 402, height: h.header.y + h.header.h + 8 } });
        if (pass === 'after') {
          check(`${tag}: the header has no blur, filter, transform or opacity (${h.bad.join('; ') || 'none'})`, h.bad.length === 0);
          check(`${tag}: in a tab, the header's top padding is the safe area (${h.pt}px)`, h.pt === 0);
        }
        await ctx.close();
      }
      // installed (standalone): the top kept clear of the system's blur
      const ctx = await b.newContext(PHONE);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`standalone ${mode} ${state}: ${e.message}`));
      const cdp = await ctx.newCDPSession(p);
      let emulated = true;
      try { await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }); } catch { emulated = false; }
      await p.goto(A.base + `?mode=${mode}${query}`, { waitUntil: 'networkidle' });
      await p.addStyleTag({ content: STILL });
      // headless Chromium doesn't emulate display-mode: the stand-in sets the standalone value of --rm-top itself
      const real = await p.evaluate(() => matchMedia('(display-mode: standalone)').matches);
      if (!emulated || !real) await p.addStyleTag({ content: '.rmb { --rm-top: calc(env(safe-area-inset-top, 0px) + 2.5rem) !important; }' });
      await pause(1200);
      const h = await headerStyle(p);
      const tag = `after 402 ${mode} ${state} standalone${real ? '' : ' (stand-in: --rm-top set as the standalone rule does)'}`;
      if (!real) note(`after 402 ${mode} ${state}: this Chromium won't emulate display-mode: standalone; the board.css rule is guarded by test/board-phone-top.test.ts`);
      {
        check(`${tag}: the header's top padding ${h.pt}px, the strip ${h.strip}px, the pills pin at ${h.pillsTop}px (all 40)`, h.pt === 40 && h.strip === 40 && h.pillsTop === 40);
        check(`${tag}: the header has no blur, filter, transform or opacity (${h.bad.join('; ') || 'none'})`, h.bad.length === 0);
        await p.screenshot({ path: `${out}/after-402-${mode}-${state}-standalone.png`, fullPage: true });
        await p.screenshot({ path: `${out}/after-402-${mode}-${state}-standalone-header.png`, clip: { x: 0, y: 0, width: 402, height: h.header.y + h.header.h + 8 } });
        // room to scroll past the pills, whatever the sample's height
        await p.addStyleTag({ content: '#root > div { padding-bottom: 200vh !important; }' });
        await p.evaluate(() => scrollTo(0, 600)); await pause(400);
        const pinned = await p.evaluate(() => document.querySelector('[data-pills]').getBoundingClientRect().top);
        if (await p.evaluate(() => scrollY) > 0) {
          check(`${tag}: scrolled, the pills pin under the kept room (${pinned.toFixed(1)}px)`, Math.abs(pinned - 40) <= 0.5);
          await p.screenshot({ path: `${out}/after-402-${mode}-${state}-standalone-scrolled.png` });
        }
      }
      await ctx.close();
    }
  }
  // the desktop: the column's own head, no phone head
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`1440: ${e.message}`));
  await p.goto(A.base + '?mode=dark', { waitUntil: 'networkidle' }); await pause(800);
  check('after 1440: no phone Ideas head', await p.locator('[data-ideas-head]').count() === 0);
  check('after 1440: the Ideas column keeps its head', await p.locator('section[aria-label="Ideas"] > header.col-head').count() === 1);
  await ctx.close();
} finally { await b.close(); A.server.close(); M.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
