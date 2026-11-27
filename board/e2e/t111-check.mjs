#!/usr/bin/env node
// T111: a dialog's image opens in a viewer over the dialog on the phone and in the Home Screen app, and closing it goes
// back. On the sample preview (L7, the look with two images), at 390×844 and 402×874 with touch, dark and light:
//   - the thumbnails are buttons, not links; a tap opens the viewer (levain's Modal, the image's frame the dialog) over
//     the look's dialog, which stays open; no new page; the image fits the screen; a tap on the image keeps it open;
//   - each close path (Escape, the ✕, a tap on the scrim) closes only the viewer: the look's dialog is still open,
//     scrolled where it was, and focus is back on the thumbnail;
//   - on a shorter screen, a dialog scrolled part way is scrolled where it was after the viewer;
//   - turned to landscape with the viewer open, the viewer stays until closed, then the thumbnail is a link;
//   - a pinch on the image zooms (visualViewport.scale > 1), through CDP's synthesized pinch: a series of captures; a
//     SKIP if the headless browser doesn't zoom on it.
// At 1440×900 the thumbnail is still a link to a new tab; with display-mode: standalone emulated (CDP), a button.
// Captures into <out>/<width>-<mode>-{dialog,viewer,closed}.png and <out>/<width>-<mode>-pinch-{0,1,2}.png.
// PASS/FAIL per check; exits non-zero on a FAIL or a page error. Run by t111-pc.sh on the PC.
//   node e2e/t111-check.mjs <out> [dist]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't111-out'), dist = path.resolve(process.argv[3] ?? path.join(here, '..', 'dist-sample'));
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const LOOK = '[role="dialog"][aria-modal="true"]:not([data-image-viewer])';
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, w, h] of [['390', 390, 844], ['402', 402, 874]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${ok || got === undefined ? '' : ' ' + JSON.stringify(got)}`);
      const shot = name => p.screenshot({ path: path.join(out, `${tag}-${name}.png`) });
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const cdp = await ctx.newCDPSession(p);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const swipe = async (from, to) => { await touch('touchStart', from.x, from.y); for (let i = 1; i <= 8; i++) { await touch('touchMove', from.x + (to.x - from.x) * i / 8, from.y + (to.y - from.y) * i / 8); await pause(16); } await pause(150); await touch('touchEnd', 0, 0); await pause(1200); };
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);

      // L7 to the top of Your work's pile, then open it
      const pile = p.locator('[data-stack="pile"]'), top = () => pile.locator('[role="list"]').first().getAttribute('data-top');
      for (let i = 0; i < 10 && (await top()) !== 'L7'; i++) {
        const c = await pile.locator(`[data-stack-card="${await top()}"]`).first().boundingBox();
        await swipe({ x: c.x + c.width / 2, y: c.y + c.height / 2 }, { x: c.x + c.width / 2 - 220, y: c.y + c.height / 2 + 2 });
      }
      await pile.locator('[data-stack-card="L7"] [data-card-title]').first().tap(); await pause(1300);
      // the look's dialog (levain's StatusCardDialog; a pair's is its stack), and the layer it scrolls in
      const look = p.locator(LOOK);
      const viewer = p.locator('[data-image-viewer]');
      check('the look\'s dialog opens', await look.count() === 1);
      const thumbs = look.locator('[data-thumb]');
      check('its thumbnails are buttons that open the viewer, no links', await thumbs.count() >= 2
        && await thumbs.evaluateAll(ts => ts.every(t => t.tagName === 'BUTTON' && t.getAttribute('aria-haspopup') === 'dialog')), await thumbs.evaluateAll(ts => ts.map(t => t.tagName)));
      // scroll the stack's layer a little, so "scrolled where it was" means something
      const layer = look.locator('xpath=..');
      await layer.evaluate(l => { l.scrollTop = Math.min(80, l.scrollHeight - l.clientHeight); });
      await thumbs.first().scrollIntoViewIfNeeded(); await pause(300);
      await shot('dialog');
      const scrolled = await layer.evaluate(l => l.scrollTop);

      const pages = ctx.pages().length;
      const open = async () => { await thumbs.first().tap(); await pause(900); };
      const closedBack = async how => {
        const after = await p.evaluate(() => ({ focus: document.activeElement?.getAttribute('aria-label'), thumb: document.activeElement?.hasAttribute('data-thumb') }));
        check(`${how}: the viewer closes, the look's dialog stays open`, await viewer.count() === 0 && await look.count() === 1, { viewer: await viewer.count(), look: await look.count() });
        check(`${how}: focus is back on the thumbnail (${after.focus})`, after.thumb === true && /^View /.test(after.focus ?? ''), after);
        const now = await layer.evaluate(l => l.scrollTop);
        check(`${how}: the dialog is scrolled where it was (${now} px, was ${scrolled})`, Math.abs(now - scrolled) <= 1, now);
      };

      await open();
      check('a tap on a thumbnail opens the viewer over the dialog, no new page', await viewer.count() === 1 && await look.count() === 1 && ctx.pages().length === pages);
      const fit = await viewer.locator('img').evaluate(i => { const r = i.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: innerWidth, h: innerHeight, natural: i.naturalWidth, touch: getComputedStyle(i).touchAction }; });
      check(`the image fits the screen (${Math.round(fit.right - fit.left)}×${Math.round(fit.bottom - fit.top)} in ${fit.w}×${fit.h})`, fit.natural > 0 && fit.top >= 0 && fit.left >= 0 && fit.right <= fit.w && fit.bottom <= fit.h, fit);
      check(`the image takes a pinch (touch-action: ${fit.touch})`, fit.touch === 'pinch-zoom', fit.touch);
      const x = p.getByRole('button', { name: 'Close modal' });
      const xb = await x.boundingBox();
      check('the ✕ is on screen at the top', !!xb && xb.y >= 0 && xb.y + xb.height <= h / 2, xb);
      check('focus is in the viewer', await p.evaluate(() => !!document.activeElement?.closest('[data-image-viewer]')));
      await shot('viewer');
      await viewer.locator('img').tap(); await pause(600);
      check('a tap on the image keeps it open', await viewer.count() === 1);

      await p.keyboard.press('Escape'); await pause(900);
      await closedBack('Escape');
      await shot('closed');
      await open(); await x.tap(); await pause(900);
      await closedBack('the ✕');
      await open(); await p.touchscreen.tap(6, h - 6); await pause(900);
      await closedBack('a tap on the scrim');

      // a dialog scrolled part way (a shorter screen, so L7's dialog overflows; since T87 its body scrolls inside it,
      // [data-dialog-scroll], else the layer): the thumbnail scrolled into view, then the viewer; closing keeps that scroll
      await p.setViewportSize({ width: w, height: 480 }); await pause(600);
      const scroller = async () => (await look.locator('[data-dialog-scroll][data-scrolls]').count()) ? look.locator('[data-dialog-scroll][data-scrolls]').first() : layer;
      await thumbs.first().scrollIntoViewIfNeeded(); await pause(300);
      const sc = await scroller();
      const part = await sc.evaluate(l => l.scrollTop);
      await thumbs.first().tap(); await pause(900);
      const during = await viewer.count();
      await p.keyboard.press('Escape'); await pause(900);
      const back = await sc.evaluate(l => l.scrollTop);
      check(`a dialog scrolled part way (${part} px) is scrolled where it was after the viewer (${back} px)`, part > 0 && during === 1 && Math.abs(back - part) <= 1, { part, during, back });
      check('…and focus is back on the thumbnail', await p.evaluate(() => document.activeElement?.hasAttribute('data-thumb')));
      await p.setViewportSize({ width: w, height: h }); await pause(600);

      // turned to landscape with the viewer open (past the phone width): the viewer stays; closing goes back to the
      // thumbnail; the next tap follows the rule (a link at that width)
      await open();
      await p.setViewportSize({ width: h, height: w }); await pause(900);
      const onTop = await p.evaluate(() => { const v = document.querySelector('[data-image-viewer] img')?.getBoundingClientRect(); return !!v && !!document.elementFromPoint(v.x + v.width / 2, v.y + v.height / 2)?.closest('[data-image-viewer]'); });
      check('turned to landscape with the viewer open: the viewer stays, on top of the dialog', await viewer.count() === 1 && await look.count() === 1 && onTop, onTop);
      await p.screenshot({ path: path.join(out, `${tag}-landscape-viewer.png`) });
      await p.keyboard.press('Escape'); await pause(900);
      const turned = await p.evaluate(() => ({ thumb: !!document.activeElement?.hasAttribute('data-thumb'), tag: document.activeElement?.tagName }));
      check(`…Escape closes only it, the dialog open with focus on the thumbnail (${turned.tag})`, await viewer.count() === 0 && await look.count() === 1 && turned.thumb, turned);
      check('…and the thumbnails are then the landscape width\'s links', await thumbs.evaluateAll(ts => ts.every(t => t.tagName === 'A')));
      await p.setViewportSize({ width: w, height: h }); await pause(900);

      // pinch zoom on the image (CDP's synthesized pinch, touch)
      await open();
      const c = await viewer.locator('img').boundingBox();
      const scale = () => p.evaluate(() => visualViewport?.scale ?? 1);
      await p.screenshot({ path: path.join(out, `${tag}-pinch-0.png`) });
      try {
        await cdp.send('Input.synthesizePinchGesture', { x: c.x + c.width / 2, y: c.y + c.height / 2, scaleFactor: 1.8, gestureSourceType: 'touch' }); await pause(500);
        await p.screenshot({ path: path.join(out, `${tag}-pinch-1.png`) });
        await cdp.send('Input.synthesizePinchGesture', { x: c.x + c.width / 2, y: c.y + c.height / 2, scaleFactor: 1.6, gestureSourceType: 'touch' }); await pause(500);
        await p.screenshot({ path: path.join(out, `${tag}-pinch-2.png`) });
        const s = await scale();
        // headless Chromium takes the synthesized pinch but may not zoom its visual viewport: then it can't say
        if (s > 1.2) check(`a pinch on the image zooms (visualViewport.scale ${s.toFixed(2)})`, true);
        else results.push(`SKIP ${tag}: the browser took the synthesized pinch but didn't zoom (visualViewport.scale ${s.toFixed(2)}); unverified here`);
      } catch (e) { results.push(`SKIP ${tag}: the browser can't drive a pinch (${e.message})`); }
      await ctx.close();
    }
  }

  // a desktop browser: still a link; the Home Screen app (display-mode: standalone, emulated): the viewer
  for (const standalone of [false, true]) {
    const tag = standalone ? '1440-standalone' : '1440';
    const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${ok || got === undefined ? '' : ' ' + JSON.stringify(got)}`);
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    if (standalone) {
      const cdp = await ctx.newCDPSession(p);
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }).catch(() => {});
    }
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await pause(1400);
    if (standalone && !(await p.evaluate(() => matchMedia('(display-mode: standalone)').matches))) { results.push(`SKIP ${tag}: the browser can't emulate display-mode: standalone`); await ctx.close(); continue; }
    await p.locator('[data-stack-card="L7"] [data-card-title]').first().click(); await pause(1200);
    const thumbs = p.locator(LOOK + ' [data-thumb]');
    const tags = await thumbs.evaluateAll(ts => ts.map(t => t.tagName + (t.getAttribute('target') ? ' ' + t.getAttribute('target') : '')));
    if (!standalone) check(`the thumbnails are links to a new tab (${tags.join(', ')})`, tags.length >= 2 && tags.every(t => t === 'A _blank'), tags);
    else {
      check(`the thumbnails are buttons (${tags.join(', ')})`, tags.length >= 2 && tags.every(t => t === 'BUTTON'), tags);
      await thumbs.first().click(); await pause(900);
      check('a click opens the viewer over the dialog', await p.locator('[data-image-viewer]').count() === 1 && await p.locator(LOOK).count() === 1);
      await p.screenshot({ path: path.join(out, `${tag}-viewer.png`) });
      await p.keyboard.press('Escape'); await pause(900);
      check('Escape closes the viewer only; focus back on the thumbnail', await p.locator('[data-image-viewer]').count() === 0
        && await p.locator(LOOK).count() === 1 && await p.evaluate(() => document.activeElement?.hasAttribute('data-thumb')));
    }
    await ctx.close();
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
