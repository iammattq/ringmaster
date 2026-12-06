#!/usr/bin/env node
// T368: shots of the home page at 1440 and 390 wide, light and dark (full page and the hero), plus a short
// recording of the hero at each width with a click on the board's recommended answer.
// T370: the page is the Next.js export, served over http from the built folder (site/build.sh's out dir). And the hero
// ring's intro (D-T368logo), light and dark: a frame strip on Playwright's paused clock (the beats' times in each
// frame's name) and a real-time recording; `intro` captures only that.
// T380: the opening plays on a first visit only (a cookie). `opening` captures it at 1440 and 390, light: a frame strip
// (the ring on the paused clock, the fades held at their time through the Web Animations API), a real-time recording,
// and checks that a second load and Reduce Motion show the page settled. Round 2 (L-T380s): the storyboard's 8 s
// timeline; on the phone the stage waits below the fold until a scroll brings it in; a key, a tap or an early scroll
// skips to the settled page (checked too). The other shots are of the settled page: each
// context carries the seen cookie (on main, before T380, it does nothing). Review 3: `scroll` checks the page scrolls
// freely past the stage, a real wheel at 1440 and a touch swipe at 390, recorded.
// Runs on the PC: ringmaster heavy t370-capture --kind capture --on pc --out <dir> \
//   sh -c 'site/build.sh /tmp/t370-dist && node site/capture.mjs <dir> /tmp/t370-dist [hero]'
// playwright-core comes from the board's dependencies.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(path.join(here, '../board/package.json'))('playwright-core');
const out = process.argv[2];
const site = process.argv[3] && path.resolve(process.argv[3]);
const mode = process.argv[4], heroOnly = mode === 'hero';
if (!out || !site) throw new Error('usage: capture.mjs <out dir> <built site dir> [hero|intro|opening|scroll]');
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');

// a plain static server over the built folder, as Vercel serves it
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.woff': 'font/woff', '.sh': 'text/plain', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  let f = path.join(site, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!f.startsWith(path.resolve(site)) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = theme => `http://127.0.0.1:${server.address().port}/?theme=${theme}`;
const browser = await chromium.launch({ executablePath: exe, headless: true });
const errors = [];
const sizes = [[1440, 900, 1], [390, 844, 2]];
// the opening's seen cookie (ring-intro.ts's SEEN_COOKIE): a page in a context that has it shows settled
const SEEN = { name: 'rm_opening', value: '1', url: url('light') };
async function settled(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.addCookies([SEEN]);
  const page = await ctx.newPage();
  page.once('close', () => ctx.close());
  return page;
}

// T380: the opening at each width, light. The frames' times are ms from the opening's start (ring-intro.ts): the ring's
// beats to 2.7 s, the hold, the word mark, the copy line by line, then the stage. At 1440 the stage is in view and turns
// at 6.5 s; at 390 it waits below the fold, and the strip scrolls it in at 7 s.
// at 390 a phone: touch, so a finger's swipe is a real touch drag (CDP touch events, as a phone sends them: pointerdown,
// then the scroll, no click)
const touch = width => (width < 1000 ? { hasTouch: true, isMobile: true } : {});
async function swipe(page, dy, x = 200, y = 700) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - (dy * i) / 10 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(300);
  await cdp.detach();
}
// every data-state the opening goes through, in order (window.__states)
const TRACK = () => {
  window.__states = [];
  new MutationObserver(() => {
    const s = document.querySelector('[data-intro]')?.getAttribute('data-state');
    if (s && window.__states.at(-1) !== s) window.__states.push(s);
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
};
const state = page => page.evaluate(() => document.querySelector('[data-intro]')?.getAttribute('data-state'));
async function opening() {
  const TIMES = [['blank', 150], ['ride', 450], ['ride', 800], ['ride', 1250], ['ride', 1800], ['ride', 2250], ['ring', 2700], ['hold', 3000], ['wordmark', 3650], ['wordmark-in', 4000], ['headline', 4550], ['sub', 5300], ['install', 6000], ['copy-in', 6300]];
  const STAGE = [['strip', 300], ['board', 1100], ['settled', 1500]];
  for (const [width, height, dpr] of sizes) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr, colorScheme: 'light' });
    page.on('pageerror', e => errors.push(`opening ${width}: ${e.message}`));
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'));
    await page.goto(url('light'), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.locator('[data-intro][data-state="playing"]').waitFor();
    const heroH = await page.evaluate(() => Math.ceil(document.querySelector('header.hero').getBoundingClientRect().bottom));
    const shots = [];
    let at = 0;
    // the fades are CSS animations on the real clock: each held at its time (the copy's from the opening's start, the
    // stage's from its turn)
    const hold = (copy, stage) => page.evaluate(([copy, stage]) => document.getAnimations().filter(x => x.effect?.target?.closest?.('.hero')).map(x => {
      x.pause(); x.currentTime = x.effect.target.closest('.lockup') ? copy : stage; return x.animationName; }), [copy, stage]);
    const shoot = async (name, t) => {
      const f = path.join(out, `opening-${width}-${String(t).padStart(4, '0')}-${name}.png`);
      await page.screenshot({ path: f, clip: { x: 0, y: 0, width, height: heroH }, fullPage: true });
      shots.push([name, t, fs.readFileSync(f).toString('base64')]);
      console.log(f);
    };
    for (const [name, t] of TIMES) {
      await page.clock.runFor(t - at); at = t;
      if (!(await hold(t, 0)).length && t > 3300) errors.push(`opening ${width}: no fades at ${t} ms`);
      await shoot(name, t);
    }
    // the stage's turn: on time when it's in view (1440); at 390 it waits until a scroll brings it in
    await page.clock.runFor(6500 - at); at = 6500;
    if (width < 1000) {
      await page.clock.runFor(500); at = 7000;
      if (await state(page) !== 'playing') errors.push(`opening ${width}: the stage didn't wait below the fold (${await state(page)})`);
      await shoot('stage-waits', at);
      await page.evaluate(() => document.getElementById('stage').scrollIntoView({ block: 'center' }));
      // the scroll event is the browser's own, on real time
      for (let i = 0; i < 40 && await state(page) !== 'stage'; i++) await new Promise(r => setTimeout(r, 50));
      await page.evaluate(() => scrollTo(0, 0));
    }
    if (await state(page) !== 'stage') errors.push(`opening ${width}: no stage turn at ${at} ms (${await state(page)})`);
    const turn = at;
    for (const [name, dt] of STAGE) {
      await page.clock.runFor(turn + dt - at); at = turn + dt;
      if (name !== 'settled') await hold(at, dt);
      await shoot(name, at);
    }
    if (await state(page) !== 'done') errors.push(`opening ${width}: not settled 1.5 s after the stage's turn (${await state(page)})`);
    const w = width > 1000 ? 240 : 110;
    await page.setContent(`<body style="margin:0;background:Canvas;color:CanvasText;font:12px system-ui"><div id="strip" style="display:inline-flex;align-items:start;gap:8px;padding:8px">${shots.map(([n, t, b]) => `<figure style="margin:0;text-align:center"><img src="data:image/png;base64,${b}" style="width:${w}px;display:block;outline:1px solid GrayText"><figcaption>${t} ms<br>${n}</figcaption></figure>`).join('')}</div></body>`);
    const strip = path.join(out, `opening-${width}-strip.png`);
    await page.locator('#strip').screenshot({ path: strip });
    console.log(strip);
    await page.close();

    // a key, a tap or a scroll 1.5 s in skips to the settled page (at 390 a finger's tap and swipe)
    for (const how of ['key', 'tap', 'scroll']) {
      const sp = await browser.newPage({ viewport: { width, height }, colorScheme: 'light', ...touch(width) });
      await sp.goto(url('light'), { waitUntil: 'load' });
      await sp.locator('[data-intro][data-state="playing"]').waitFor();
      await sp.waitForTimeout(1500);
      if (how === 'key') await sp.keyboard.press('ArrowDown');
      else if (how === 'tap') await (width < 1000 ? sp.touchscreen.tap(width - 20, height - 20) : sp.mouse.click(width - 20, height - 20));
      else if (width < 1000) await swipe(sp, 200);
      else await sp.mouse.wheel(0, 200);
      await sp.waitForTimeout(100);
      const got = await sp.evaluate(() => ({ state: document.querySelector('[data-intro]')?.getAttribute('data-state'), h1: getComputedStyle(document.querySelector('h1')).opacity, board: getComputedStyle(document.querySelector('.stage .win')).opacity, wrap: getComputedStyle(document.querySelector('#stage').closest('.wrap')).opacity }));
      console.log(`opening ${width} skip by ${how}: ${JSON.stringify(got)}`);
      if (got.state !== 'done' || got.h1 !== '1' || got.board !== '1' || got.wrap !== '1') errors.push(`opening ${width}: a ${how} didn't skip to the settled page: ${JSON.stringify(got)}`);
      await sp.close();
    }

    // review 2: after the stage's turn a scrolling key scrolls, not skips; End jumps past the stage in one step at 390,
    // and the stage still plays (never left hidden)
    {
      const kp = await browser.newPage({ viewport: { width, height }, colorScheme: 'light' });
      await kp.addInitScript(TRACK);
      await kp.goto(url('light'), { waitUntil: 'load' });
      await kp.waitForTimeout(7000);
      await kp.keyboard.press(width < 1000 ? 'End' : 'Space');
      await kp.waitForTimeout(2000);
      const got = await kp.evaluate(() => ({ seq: window.__states, y: scrollY, board: getComputedStyle(document.querySelector('.stage .win')).opacity }));
      console.log(`opening ${width} key after the turn: ${JSON.stringify(got)}`);
      if (got.seq.join() !== 'wait,playing,stage,done' || got.board !== '1') errors.push(`opening ${width}: a scroll key after the turn didn't play the stage: ${JSON.stringify(got)}`);
      if (width < 1000 && got.y < 1000) errors.push(`opening ${width}: End didn't jump past the stage (${got.y})`);
      await kp.close();
    }

    // real time, from a first load, through the whole opening (at 390 a scroll brings the stage in at 7.5 s); then a
    // second load in the same context (the cookie set) is settled at once
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', ...touch(width), recordVideo: { dir: out, size: { width, height } } });
    await ctx.addInitScript(TRACK);
    const vp = await ctx.newPage();
    await vp.goto(url('light'), { waitUntil: 'load' });
    if (width > 1000) await vp.waitForTimeout(9000);
    else {
      // review 2: a finger's swipe after the stage's turn scrolls the stage in and it plays (a touch's pointerdown
      // doesn't skip it); then the same for a scroll key on a desktop-sized check below
      await vp.waitForTimeout(7500);
      if (await state(vp) !== 'playing') errors.push(`opening ${width}: not waiting for the stage at 7.5 s (${await state(vp)})`);
      const y0 = await vp.evaluate(() => scrollY);
      await swipe(vp, 400);
      const y1 = await vp.evaluate(() => scrollY);
      if (y1 - y0 < 200) errors.push(`opening ${width}: the swipe didn't scroll (${y0} to ${y1})`);
      await vp.waitForTimeout(2500);
    }
    const end = await state(vp), seq = await vp.evaluate(() => window.__states);
    console.log(`opening ${width} real-time first load: ${seq.join(' > ')}`);
    if (end !== 'done') errors.push(`opening ${width}: the real-time first load ended "${end}", not settled`);
    if (seq.join() !== 'wait,playing,stage,done') errors.push(`opening ${width}: the real-time first load went ${seq.join(' > ')}, not through the stage`);
    const cookies = await ctx.cookies();
    if (!cookies.some(c => c.name === 'rm_opening' && c.value === '1')) errors.push(`opening ${width}: no seen cookie after the first load`);
    await vp.reload({ waitUntil: 'load' });
    await vp.waitForTimeout(150);
    const second = await vp.evaluate(() => ({ intro: document.documentElement.classList.contains('intro'), state: document.querySelector('[data-intro]')?.getAttribute('data-state'), h1: getComputedStyle(document.querySelector('h1')).opacity, mark: getComputedStyle(document.querySelector('.markrow')).opacity }));
    console.log(`opening ${width} second load: ${JSON.stringify(second)}`);
    if (second.intro || second.state !== 'done' || second.h1 !== '1' || second.mark !== '1') errors.push(`opening ${width}: the second load isn't settled: ${JSON.stringify(second)}`);
    const second150 = path.join(out, `opening-${width}-second-load-150ms.png`);
    await vp.screenshot({ path: second150 });
    console.log(second150);
    const v = vp.video();
    await ctx.close();
    const webm = path.join(out, `opening-${width}.webm`);
    fs.renameSync(await v.path(), webm);
    console.log(webm);

    // Reduce Motion, first visit: settled at once, no cookie
    const rctx = await browser.newContext({ viewport: { width, height }, colorScheme: 'light', reducedMotion: 'reduce' });
    const rp = await rctx.newPage();
    await rp.goto(url('light'), { waitUntil: 'load' });
    await rp.waitForTimeout(150);
    const still = await rp.evaluate(() => ({ intro: document.documentElement.classList.contains('intro'), state: document.querySelector('[data-intro]')?.getAttribute('data-state'), h1: getComputedStyle(document.querySelector('h1')).opacity, cookie: document.cookie }));
    console.log(`opening ${width} reduce: ${JSON.stringify(still)}`);
    if (still.intro || still.state !== 'done' || still.h1 !== '1' || still.cookie) errors.push(`opening ${width}: Reduce Motion isn't settled: ${JSON.stringify(still)}`);
    await rctx.close();
  }
}

// review 3 (L-T380b, "a scroll fight when I scroll past the claude code mock screen"): a real wheel at 1440 and a real
// touch swipe at 390 (CDP input, as a mouse and a phone send it) from the top of the page to well past the stage,
// recorded. Every wheel notch must move the page its full 100 px and every finger move its 40, never back: the streaming
// terminal lines once pulled it back a line each (scroll anchoring). Settled, and at 1440 the first visit too, once the
// opening is done.
async function scrollCheck() {
  for (const [name, width, height, dpr, first] of [['wheel-1440', 1440, 900, 1, false], ['wheel-1440-first', 1440, 900, 1, true], ['swipe-390', 390, 844, 2, false]]) {
    const touch = name.startsWith('swipe');
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, colorScheme: 'light', recordVideo: { dir: out, size: { width, height } }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    if (!first) await ctx.addCookies([SEEN]);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`scroll ${name}: ${e.message}`));
    await page.goto(url('light'), { waitUntil: 'load' });
    await page.waitForTimeout(first ? 9000 : 1500);
    const y = () => page.evaluate(() => Math.round(scrollY));
    const past = await page.evaluate(() => { const s = document.getElementById('stage').getBoundingClientRect(); return Math.round(s.bottom + scrollY + 600); });
    const steps = [];
    if (!touch) {
      await page.mouse.move(width / 2, height / 2);
      for (let i = 0; i < 60 && (await y()) < past; i++) { const a = await y(); await page.mouse.wheel(0, 100); await page.waitForTimeout(120); steps.push((await y()) - a); }
    } else {
      const cdp = await ctx.newCDPSession(page);
      for (let k = 0; k < 12 && (await y()) < past; k++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 700 }] });
        // the first move takes up the touch slop; the steps after it are counted
        for (let i = 1; i <= 12; i++) { const a = await y(); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: 700 - 40 * i }] }); await page.waitForTimeout(32); if (i > 2) steps.push((await y()) - a); }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(700);
      }
    }
    const full = touch ? 40 : 100, short = steps.filter(d => d !== full);
    console.log(`scroll ${name}: ${steps.length} steps to ${await y()} (past the stage at ${past}); ${short.length ? 'short or back: ' + short.join(' ') : 'every one ' + full + ' px'}`);
    if (short.length) errors.push(`scroll ${name}: steps that weren't ${full} px: ${short.join(' ')}`);
    if ((await y()) < past) errors.push(`scroll ${name}: stopped at ${await y()}, short of ${past}`);
    const v = page.video();
    await ctx.close();
    const f = path.join(out, `scroll-${name}.webm`);
    fs.renameSync(await v.path(), f);
    console.log(f);
  }
}

try {
  // the intro: the clock paused before the page loads, then run on to each beat, the ring and its run of line shot each time
  // review 3: one move, the board's launch loop riding in out of the left tunnel (its mouth 2.5 rings left of centre)
  const FRAMES = [['ride', 400], ['ride', 550], ['ride', 750], ['ride', 1000], ['ride', 1350], ['ride', 1800], ['ride', 2300], ['ring', 2700]];
  if (mode === 'opening') await opening();
  else if (mode === 'scroll') await scrollCheck();
  else for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: theme });
    page.on('pageerror', e => errors.push(`intro ${theme}: ${e.message}`));
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'));
    await page.goto(url(theme), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.locator('[data-intro][data-state="playing"]').waitFor();
    const box = await page.locator('[data-intro]').boundingBox();
    const clip = { x: box.x + box.width / 2 - box.width * 2.75, y: box.y - 12, width: box.width * 3.75, height: box.height + 24 };
    const shots = [];
    let at = 0;
    for (const [name, t] of FRAMES) {
      await page.clock.runFor(t - at);
      at = t;
      const f = path.join(out, `intro-${theme}-${String(t).padStart(4, '0')}-${name}.png`);
      await page.screenshot({ path: f, clip });
      shots.push([name, t, fs.readFileSync(f).toString('base64')]);
      console.log(f);
    }
    // drawn, the ring is the still one (the rest of the opening plays on after it)
    await page.clock.runFor(100);
    const ring = await page.evaluate(() => ({ state: document.querySelector('[data-intro]')?.getAttribute('data-state'), d: document.querySelector('[data-intro] svg path:not(.still)')?.getAttribute('d') ?? null }));
    if (ring.d !== 'M 8 1.5 A 6.5 6.5 0 0 0 8 14.5 A 6.5 6.5 0 0 0 8 1.5') errors.push(`intro ${theme}: the ring isn't the still ring at 2.8 s: ${JSON.stringify(ring)}`);
    // the strip: the frames side by side, each with its time
    await page.setContent(`<body style="margin:0;color-scheme:${theme};background:Canvas;color:CanvasText;font:12px system-ui"><div id="strip" style="display:inline-flex;gap:8px;padding:8px">${shots.map(([n, t, b]) => `<figure style="margin:0;text-align:center"><img src="data:image/png;base64,${b}" style="width:220px;display:block"><figcaption>${t} ms · ${n}</figcaption></figure>`).join('')}</div></body>`);
    const strip = path.join(out, `intro-${theme}-strip.png`);
    await page.locator('#strip').screenshot({ path: strip });
    console.log(strip);
    await page.close();
    // real time: the top of the page from load, about 4 s
    const ctx = await browser.newContext({ viewport: { width: 800, height: 420 }, colorScheme: theme, recordVideo: { dir: out, size: { width: 800, height: 420 } } });
    const vp = await ctx.newPage();
    await vp.goto(url(theme), { waitUntil: 'load' });
    await vp.waitForTimeout(4000);
    const v = vp.video();
    await ctx.close();
    const webm = path.join(out, `intro-${theme}.webm`);
    fs.renameSync(await v.path(), webm);
    console.log(webm);
  }
  if (mode !== 'intro' && mode !== 'opening' && mode !== 'scroll') {
  for (const [width, height, dpr] of sizes) {
    for (const theme of ['light', 'dark']) {
      for (const motion of heroOnly ? ['no-preference'] : ['no-preference', 'reduce']) {
        const page = await settled({ viewport: { width, height }, deviceScaleFactor: dpr, colorScheme: theme, reducedMotion: motion });
        page.on('pageerror', e => errors.push(`${width} ${theme} ${motion}: ${e.message}`));
        await page.goto(url(theme), { waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(1500);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (overflow > 0) errors.push(`${width} ${theme}: page is ${overflow}px wider than the viewport`);
        const tag = motion === 'reduce' ? '-still' : '';
        if (!heroOnly && motion !== 'reduce') {
          const view = path.join(out, `view-${width}-${theme}.png`);
          await page.screenshot({ path: view });
          console.log(view);
        }
        const hero = path.join(out, `hero-${width}-${theme}${tag}.png`);
        await page.locator('header.hero').screenshot({ path: hero });
        console.log(hero);
        if (!heroOnly && motion !== 'reduce') {
          const full = path.join(out, `home-${width}-${theme}.png`);
          await page.screenshot({ path: full, fullPage: true });
          console.log(full);
        }
        await page.close();
      }
    }
  }
  // the hero moving (recorded in dark): about 10 seconds, the recommended answer clicked at 3 s, then the next
  // question arrives; light gets the answered shot only
  for (const [width, height, dpr] of sizes) for (const theme of ['dark', 'light']) {
    const video = theme === 'dark' ? { recordVideo: { dir: out, size: { width, height } } } : {};
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, colorScheme: theme, ...video });
    await ctx.addCookies([SEEN]);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`${width} ${theme} answered: ${e.message}`));
    await page.goto(url(theme), { waitUntil: 'load' });
    await page.locator('#stage').evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(3000);
    const before = await page.locator('[data-live]').textContent();
    if (before !== '2 working · 1 waiting') errors.push(`${width} ${theme}: board header reads "${before}" with a question open`);
    // the question is the stack's front Decide card (review 3): a tap opens it, as on the board, then the answer
    // (a build from before review 3, shot for the before, has its answers on the board itself)
    if (await page.locator('.row .card.q').count()) {
      await page.locator('.row .card.q').click();
      await page.waitForTimeout(400);
      const asking = path.join(out, `hero-${width}-${theme}-asking.png`);
      await page.screenshot({ path: asking });
      console.log(asking);
    }
    await page.locator('.ans.rec').click();
    await page.waitForTimeout(3000);
    const after3 = await page.locator('[data-live]').textContent();
    if (after3 !== '3 working') errors.push(`${width} ${theme}: board header reads "${after3}" once answered`);
    const after = path.join(out, `hero-${width}-${theme}-answered.png`);
    await page.screenshot({ path: after });
    console.log(after);
    if (theme === 'light') { await ctx.close(); continue; }
    await page.waitForTimeout(4000);
    const v = page.video();
    await ctx.close();
    const f = path.join(out, `hero-${width}-motion.webm`);
    fs.renameSync(await v.path(), f);
    console.log(f);
  }
  }
} finally {
  await browser.close();
  server.close();
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
