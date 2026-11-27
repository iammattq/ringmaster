#!/usr/bin/env node
// T112: the phone's header (D-T112): on load the logo and "Ringmaster" show for about a second, then slide out left as
// the menu icon takes their place; then menu icon | divider | project picker, the PM icon, the bell and the … (More)
// at the right: the … stays as on main until levain's drawer ships (D-T112stopgap). On the PC, through t112.sh:
//   node e2e/t112-check.mjs <out> <dist>
// Checks on the sample build (<dist>), at 390 and 402 with touch: the logo first, the menu icon after ~1 s, the …
// in place (its popover still holds Releases and Theme, <out>/<width>-<mode>-more.png), the menu icon a 44 px target on the header's 16 px edge, the divider between it and the picker; the slide's
// frames (the logo's x per animation frame, <out>/trace-*.txt); the slide plays once per load (a narrow-wide-narrow
// resize remounts the header on the menu icon); under Reduce Motion the swap is instant; the desktop header keeps its
// logo and name. Captures, light and dark: <out>/<width>-<mode>-load.png (the logo), -slid.png (menu | picker), and a
// frame series of the slide, <out>/<width>-<mode>-frames.png (with each frame alone in <out>/frames-<width>-<mode>/).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't112-out'), dist = path.resolve(process.argv[3] ?? 'dist-sample');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`);
const phone = (width, extra = {}) => ({ viewport: { width, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, ...extra });
const brand = '[data-phone-brand]';

// watches the brand from the page's first frames: per animation frame, the time, the brand's state and the logo's x
// (null once it has left the DOM), from the moment the brand appears
const WATCH = () => {
  const t = [];
  window.__trace = t;
  const tick = () => {
    const b = document.querySelector('[data-phone-brand]');
    if (b) {
      const logo = b.querySelector('.logo')?.parentElement; // the sliding span: the mark and the word
      const menu = b.querySelector('button[aria-label="Menu"]');
      t.push({ at: Math.round(performance.now()), state: b.getAttribute('data-phone-brand'), logoX: logo ? Math.round(logo.getBoundingClientRect().x * 10) / 10 : null,
        logoOpacity: logo ? +getComputedStyle(logo).opacity : null, menuOpacity: menu ? +getComputedStyle(menu).opacity : null });
    }
    if (t.length < 600) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const traceOf = async p => p.evaluate(() => window.__trace);
const fmt = tr => tr.map(f => `${f.at}\t${f.state}\tlogoX=${f.logoX}\tlogoOpacity=${f.logoOpacity}\tmenuOpacity=${f.menuOpacity}`).join('\n') + '\n';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const width of [390, 402]) {
    for (const mode of ['light', 'dark']) {
      const tag = `${width}-${mode}`;
      const ctx = await b.newContext(phone(width)), p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.addInitScript(WATCH);
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'commit' });
      const header = p.locator('header').first();
      await p.locator(`${brand}[data-phone-brand="logo"]`).waitFor({ timeout: 10000 });
      const shown = Date.now();
      await header.screenshot({ path: `${out}/${tag}-load.png` });
      check(`${tag}: on load the header shows the logo and 'Ringmaster', no menu icon`, (await p.locator(brand).getByText('Ringmaster', { exact: true }).count()) === 1 && (await p.getByRole('button', { name: 'Menu' }).count()) === 0);
      // the frame series: header shots as fast as they come, from just before the swap until the logo has gone
      const framesDir = `${out}/frames-${tag}`; fs.mkdirSync(framesDir, { recursive: true });
      await pause(Math.max(0, 850 - (Date.now() - shown)));
      const frames = [];
      for (let i = 0; i < 40 && Date.now() - shown < 2400; i++) {
        const f = `${framesDir}/${String(i).padStart(2, '0')}.png`;
        await header.screenshot({ path: f, scale: 'css', animations: 'allow' });
        frames.push([f, Date.now() - shown]);
      }
      await p.locator(`${brand}[data-phone-brand="menu"]`).waitFor({ timeout: 5000 }); await pause(900);
      await header.screenshot({ path: `${out}/${tag}-slid.png` });
      const tr = await traceOf(p);
      fs.writeFileSync(`${out}/trace-${tag}.txt`, fmt(tr));
      const first = tr.find(f => f.state === 'logo'), swap = tr.find(f => f.state === 'menu'), gone = tr.find(f => f.state === 'menu' && f.logoX === null);
      const hold = swap && first ? swap.at - first.at : null, leave = gone && swap ? gone.at - swap.at : null;
      check(`${tag}: the logo holds about a second (${hold} ms from its first frame to the swap)`, hold !== null && hold >= 900 && hold <= 1400, hold);
      const xs = tr.filter(f => f.state === 'menu' && f.logoX !== null).map(f => f.logoX);
      check(`${tag}: the logo slides out to the left (x ${xs[0]} → ${xs.at(-1)} over ${xs.length} frames)`, xs.length >= 5 && xs.at(-1) < xs[0] - 20 && xs.every((x, i) => i === 0 || x <= xs[i - 1] + 0.5), xs);
      check(`${tag}: …and is gone after about the arrival's length (${leave} ms)`, leave !== null && leave >= 450 && leave <= 1000, leave);
      // the menu icon fades in only once the logo has gone: no frame shows both
      const both = tr.filter(f => f.logoX !== null && f.logoOpacity > 0 && f.menuOpacity > 0);
      check(`${tag}: the menu icon never shows over the sliding logo (${both.length} frames with both)`, both.length === 0, both.slice(0, 3));
      // no overshoot: the menu icon's opacity never passes 1, the logo never moves right of where it started
      check(`${tag}: no overshoot`, tr.every(f => (f.menuOpacity ?? 0) <= 1.001) && xs.every(x => x <= xs[0] + 0.5));

      // the header after the slide: menu | divider | picker, the PM icon, the bell and the … right (D-T112stopgap)
      check(`${tag}: the … (More) button is still there`, (await header.getByRole('button', { name: 'More' }).count()) === 1);
      const geo = await p.evaluate(() => {
        const b = document.querySelector('[data-phone-brand]'), m = b.querySelector('button[aria-label="Menu"]'), d = b.querySelector('.w-px');
        // the picker's name: the Switcher's button text (its project dot sits before it), or the plain name
        const picker = b.querySelector('.switcher-button .truncate') ?? d.nextElementSibling, header = document.querySelector('header').getBoundingClientRect();
        const r = e => { const x = e.getBoundingClientRect(); return { l: Math.round(x.left), r: Math.round(x.right), w: Math.round(x.width), h: Math.round(x.height), cy: Math.round(x.top + x.height / 2) }; };
        const icon = r(m.querySelector('svg'));
        return { menu: r(m), icon, divider: r(d), picker: r(picker), pickerText: picker.textContent, dot: b.querySelector('.others') ? r(b.querySelector('.others')) : null, bell: r(document.querySelector('[data-notify]') ?? document.querySelector('header button[aria-label*="otif"]')), more: r(document.querySelector('header button[aria-label="More"]')), headerR: Math.round(header.right), logo: !!b.querySelector('.logo') };
      });
      results.push(`NOTE ${tag}: ${JSON.stringify(geo)}`);
      check(`${tag}: the menu icon is a 44 px target`, geo.menu.w >= 44 && geo.menu.h >= 44, geo.menu);
      check(`${tag}: its icon sits on the header's 16 px edge`, Math.abs(geo.icon.l - 16) <= 1, geo.icon);
      check(`${tag}: menu icon, then the divider, then the picker's name (${geo.pickerText}), on one line`, geo.pickerText.trim().length > 0 && geo.picker.w > 24 && geo.icon.r < geo.divider.l && geo.divider.r < geo.picker.l && (!geo.dot || (geo.divider.r < geo.dot.l && geo.dot.r <= geo.picker.l)) && Math.abs(geo.icon.cy - geo.picker.cy) <= 2, geo);
      check(`${tag}: no logo left in the header's left end`, !geo.logo);
      check(`${tag}: the bell, then the … at the right end`, geo.bell.r <= geo.more.l + 1 && geo.more.r > width - 40, { bell: geo.bell, more: geo.more });
      // the menu icon is there but does nothing yet (the panel waits on levain's drawer, D-T112drawer)
      await p.getByRole('button', { name: 'Menu' }).tap(); await pause(500);
      check(`${tag}: the menu icon's tap opens nothing yet`, (await p.getByRole('dialog').count()) === 0);
      // the …'s popover as on main: Releases, Theme, the workers
      const more = header.getByRole('button', { name: 'More' });
      await more.tap(); await pause(400);
      const pop = await header.innerText();
      check(`${tag}: the … opens its popover with Releases and Theme`, (await more.getAttribute('aria-expanded')) === 'true' && pop.includes('Releases') && pop.includes('Theme'), pop);
      await p.screenshot({ path: `${out}/${tag}-more.png`, clip: { x: 0, y: 0, width, height: 420 } });
      await more.tap(); await pause(300);

      // the frame series as one sheet
      const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
      const sheet = await b.newContext({ viewport: { width: width + 120, height: 400 }, deviceScaleFactor: 2 }), s = await sheet.newPage();
      await s.setContent(`<body style="margin:0;background:#888;font:12px sans-serif;padding:8px">${frames.map(([f, ms]) =>
        `<div style="display:flex;align-items:center;gap:8px;margin-bottom:2px"><span style="width:96px">+${ms} ms</span><img src="${img(f)}" style="width:${width}px;display:block"></div>`).join('')}</body>`);
      await s.screenshot({ path: `${out}/${tag}-frames.png`, fullPage: true });
      await sheet.close();
      results.push(`NOTE ${tag}: ${frames.length} frames`);

      // once per load, light and dark: wide, then narrow again (the header remounts) starts on the menu icon, with no logo
      {
        await p.setViewportSize({ width: 1440, height: 900 }); await pause(800);
        await p.setViewportSize({ width, height: 844 }); await pause(150);
        const again = await p.locator(brand).getAttribute('data-phone-brand').catch(() => null);
        await pause(1500);
        check(`${tag}: a remount doesn't replay the slide (${again}, then ${await p.locator(brand).getAttribute('data-phone-brand')})`, again === 'menu' && (await p.locator(brand).getAttribute('data-phone-brand')) === 'menu');
        // a reload plays it again
        await p.reload({ waitUntil: 'commit' });
        await p.locator(`${brand}[data-phone-brand="logo"]`).waitFor({ timeout: 10000 }).then(() => check(`${tag}: a reload plays it again`, true), () => check(`${tag}: a reload plays it again`, false));
      }
      await ctx.close();
    }
  }

  // ---- Reduce Motion: the swap is instant ----
  {
    const ctx = await b.newContext(phone(390, { reducedMotion: 'reduce' })), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`reduce: ${e.message}`));
    await p.addInitScript(WATCH);
    await p.goto(base + '?mode=light', { waitUntil: 'commit' });
    await p.locator(`${brand}[data-phone-brand="menu"]`).waitFor({ timeout: 10000 }); await pause(600);
    const tr = await traceOf(p);
    fs.writeFileSync(`${out}/trace-reduce.txt`, fmt(tr));
    const swap = tr.findIndex(f => f.state === 'menu'), after = tr.slice(swap);
    // instant: no frame in between (the logo whole and in place, the menu icon not shown, or the menu icon alone and
    // whole), and React's swap done within a few frames
    const lingering = after.filter(f => f.logoX !== null).length;
    // a frame is in between when what shows is partly one, partly the other: the logo seen (opacity above 0) but faded
    // or moved, the menu icon part-faded, or both seen at once
    const seen = f => f.logoX !== null && f.logoOpacity > 0;
    const between = after.filter(f => (seen(f) && (f.logoX !== tr[0].logoX || f.logoOpacity !== 1)) || (f.menuOpacity > 0 && f.menuOpacity < 1) || (seen(f) && f.menuOpacity > 0)).length;
    check(`reduce: the logo showed first (${tr.filter(f => f.state === 'logo').length} frames)`, tr.some(f => f.state === 'logo'));
    check(`reduce: the swap is instant (frames in between: ${between}; the logo left the DOM ${lingering} frames after the swap)`, between === 0 && lingering <= 3, { between, lingering });
    await ctx.close();
  }

  // ---- the desktop keeps its header ----
  {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`desktop: ${e.message}`));
    await p.goto(base + '?mode=light', { waitUntil: 'networkidle' }); await pause(2000);
    const h = p.locator('header').first();
    check('desktop: the header keeps its logo and Ringmaster', (await h.locator('.logo').count()) === 1 && (await h.getByText('Ringmaster', { exact: true }).count()) === 1);
    check('desktop: no menu icon, no phone brand', (await p.getByRole('button', { name: 'Menu' }).count()) === 0 && (await p.locator(brand).count()) === 0);
    await h.screenshot({ path: `${out}/desktop-header.png` });
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
