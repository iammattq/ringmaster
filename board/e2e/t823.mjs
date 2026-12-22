// T823: the Flow map pans and zooms like a whiteboard. Real gestures in a real browser: a drag, a swipe, a wheel, a pinch and
// a finger, where they leave the map, what fades in on the way, and a station's details at any zoom.
// Run from board/ after pnpm build, on the PC (t823-pc.sh). `--before` (FIXTURE_DIST: the base's build) takes only the
// before frames, with the same boards, sizes, theme and gestures.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, centre, look, pinchWheel, ringOf, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before');
const tag = before ? 'before' : 'after';
const state = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['building', 'eng4'],
  ['review', 'eng5'], ['review', undefined, 'pm'], ['you', undefined, 'you'], ['review', 'eng6'],
  ['checks', 'eng7'], ['checks', 'eng8'], ['landing', 'eng9']]);
const file = `${out}/t823-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

try {
  // both sizes at once, a page each
  await Promise.all([1440, 390].map(async width => {
    const phone = width === 390, height = phone ? 844 : 900;
    const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: true, colorScheme: 'dark' });
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(url + '/?mode=dark', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.locator('[data-flow-switch]').click();
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(2500);
    const cdp = await p.context().newCDPSession(p);
    const shot = frame => p.screenshot({ path: `${out}/${frame}-${width}-${tag}.png` });
    const wait = ms => p.waitForTimeout(ms);
    const unit = await p.locator('.flow-map > svg').evaluate(e => e.getScreenCTM().a);
    const near = (a, b, by, what) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= by), `${what}: ${a} is not ${b}`);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id: id + 1 })) });
    const home = async () => { await p.getByRole('button', { name: 'Home', exact: true }).click(); await wait(800); await p.evaluate(() => scrollTo(0, 0)); };
    const record = async act => {
      const frames = [], read = ({ data, sessionId, metadata }) => { frames.push({ data, at: metadata.timestamp * 1000 }); void cdp.send('Page.screencastFrameAck', { sessionId }); };
      cdp.on('Page.screencastFrame', read);
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
      await wait(150);
      await act();
      await wait(150);
      await cdp.send('Page.stopScreencast');
      cdp.off('Page.screencastFrame', read);
      return frames;
    };
    const on = (frames, t) => frames.findLast(f => f.at <= t) ?? frames[0];
    const strip = async (name, title, cells, columns, cell) => {
      const q = await browser.newPage({ viewport: { width: columns * (cell + 12) + 12, height: 600 } });
      await q.setContent(`<style>body{margin:0;padding:12px 0 0 12px;background:#444;color:#fff;font:14px sans-serif}h1{font-size:18px;margin:0 0 8px}
        div{display:grid;grid-template-columns:repeat(${columns},${cell}px);gap:12px;margin-bottom:12px}img{display:block;width:100%}</style><h1>${title}</h1><div>`
        + cells.map(([label, f]) => `<span>${label}<img src="data:image/jpeg;base64,${f.data}"></span>`).join('') + '</div>');
      await q.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
      await q.screenshot({ path: `${out}/${name}-${width}-${tag}.png`, fullPage: true });
      await q.close();
    };
    // every painted frame from now: the view, the fades, and how many times the world was moved for it
    const watch = () => p.evaluate(() => {
      const svg = document.querySelector('.flow-map > svg'), g = svg.querySelector('g'), set = g.setAttribute.bind(g);
      // the card under the pinch: others leave the screen, and fade for that
      const card = svg.querySelector('.lane-chip:has([data-chip="T784"])');
      const parts = ['.ticket > rect', '.who', '.member > text'].map(q => card.querySelector(q));
      let moves = 0;
      g.setAttribute = (...a) => { moves++; set(...a); };
      window.__frames = [];
      window.__watching = true;
      const read = () => {
        const [x, y, scale] = g.getAttribute('transform').match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
        const shown = parts.map(e => { let o = 1; for (let n = e; n && n !== svg; n = n.parentElement) o *= +getComputedStyle(n).opacity; return o; });
        window.__frames.push({ at: Date.now(), x, y, scale, moves, shown });
        moves = 0;
        if (window.__watching) requestAnimationFrame(read); else delete g.setAttribute;
      };
      requestAnimationFrame(read);
    });
    const watched = () => p.evaluate(() => { window.__watching = false; return window.__frames; });

    // the whole map, then the same pinch of a trackpad over Review, twice
    await shot('whole');
    const review = await ringOf(p, 2);
    await p.mouse.move(...review);
    await pinchWheel(p, 100 * Math.log(1.7));
    await wait(600);
    if (!before) near(await ringOf(p, 2), review, 1, 'Review left the pointer');
    await shot('mid');
    await p.mouse.move(...await ringOf(p, 2));
    await pinchWheel(p, 100 * Math.log(2.8 / 1.7));
    await wait(600);
    if (!before) {
      near([(await viewOf(p)).scale], [2.8], .06, 'the scale it was left at');
      const fonts = await p.evaluate(() => ['.lane-chip .member > text', '.who > text'].map(q => getComputedStyle(document.querySelector(q)).fontSize));
      assert.deepEqual(fonts, ['5.5px', '6px']);
      const said = await p.locator('.lane-chip .member > text').allTextContents();
      console.log(width, 'times on the lanes:', said.join(' | '));
      assert.ok(said.length && !said.some(t => /[a-z]{3}|·/i.test(t)), 'the lanes say the time alone (T843)');
    }
    await shot('deep');
    if (!before) {
      // a time on a lane opens its card as the chip does, and no station under it; the map stays
      const time = p.locator('.train:has([data-chip="T780"]) .member > text');
      await look(p, 1, 2.8);
      await centre(p, time);
      const rest = await viewOf(p);
      if (phone) await time.tap(); else await time.click();
      await p.locator('[role="dialog"]:not([inert])').first().waitFor({ timeout: 3000 });
      assert.equal(await p.locator('.flow-panel').count(), 0);
      await p.keyboard.press('Escape');
      await p.locator('[role="dialog"]:not([inert])').first().waitFor({ state: 'hidden', timeout: 3000 });
      assert.deepEqual(await viewOf(p), rest, 'the time moved the map');
    }
    await home();

    // a drag, let go off every station: it stays
    if (before) {
      await p.locator('[data-station="2"] .ring').evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      await wait(900);
    } else await look(p, 2, 1.7);
    const from = await viewOf(p), at = [width / 2, phone ? 420 : 480], to = phone ? [-70, 90] : [-330, 90];
    await p.evaluate(() => { window.__lift = 0; addEventListener('pointerup', () => { window.__lift = Date.now(); }, { capture: true, once: true }); });
    const drag = await record(async () => {
      if (phone) await touch('touchStart', [at]); else { await p.mouse.move(...at); await p.mouse.down(); }
      for (let s = 1; s <= 16; s++) {
        const x = at[0] + to[0] * s / 16, y = at[1] + to[1] * s / 16;
        if (phone) await touch('touchMove', [[x, y]]); else await p.mouse.move(x, y);
        await wait(12);
      }
      await wait(200);
      if (phone) await touch('touchEnd', []); else await p.mouse.up();
      await wait(1100);
    });
    const lift = await p.evaluate(() => window.__lift);
    assert.ok(lift, 'no release heard');
    await strip('release', 'A drag let go between stations', [0, 100, 200, 400, 1000].map(ms => [`release + ${ms} ms`, on(drag, lift + ms)]), phone ? 5 : 3, phone ? 250 : 640);
    if (before) { await p.close(); return; }
    const v = await viewOf(p);
    near([(v.x - from.x) * unit, (v.y - from.y) * unit], to, 1, 'the drag');
    assert.equal(v.scale, from.scale);
    await home();

    // a pinch through both thresholds: two fingers on the phone, a trackpad on the computer
    const car = p.locator('.lane-chip:has([data-chip="T784"]) > .car');
    const middleOf = async () => { const b = await car.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    if (phone) await car.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // a wheel tells its place in whole pixels
    const was = await middleOf(), middle = was.map(Math.round), steps = 26, most = 3.1;
    await watch();
    const start = [];
    const pinch = await record(async () => {
      if (phone) await touch('touchStart', [[middle[0], middle[1] - 45], [middle[0], middle[1] + 45]]);
      else { await p.mouse.move(...middle); await p.keyboard.down('Control'); }
      start.push(Date.now());
      for (let s = 1; s <= steps; s++) {
        const span = 45 * most ** (s / steps);
        if (phone) await touch('touchMove', [[middle[0], middle[1] - span], [middle[0], middle[1] + span]]);
        else await p.mouse.wheel(0, -100 * Math.log(most) / steps);
        await wait(Math.max(0, start[0] + s * 27 - Date.now()));
      }
      start.push(Date.now());
      if (phone) await touch('touchEnd', []); else await p.keyboard.up('Control');
      await wait(500);
    });
    const frames = await watched();
    const by = (await viewOf(p)).scale;
    near(await middleOf(), middle.map((m, i) => m + (was[i] - m) * by), .5, 'the card left the pinch');
    const seen = frames.filter(f => f.scale > 1 && f.at <= start[1] + 40);
    console.log(width, 'pinch', seen.length, 'frames, scale', seen[0].scale.toFixed(2), 'to', seen.at(-1).scale.toFixed(2), 'in', start[1] - start[0], 'ms');
    assert.ok(Math.abs(frames.at(-1).scale / most - 1) < .04, 'left at ' + frames.at(-1).scale);
    assert.ok(new Set(seen.map(f => f.scale)).size > 12, 'the zoom steps, it does not run');
    assert.ok(frames.every(f => f.moves <= 1), 'the world moved more than once in a frame: ' + frames.map(f => f.moves));
    for (const [k, what] of ['chips', 'names', 'details'].entries()) {
      const line = frames.map(f => f.shown[k]);
      assert.ok(line.every((o, i) => !i || o >= line[i - 1] - .001), what + ' flicker: ' + line.map(o => o.toFixed(2)));
      const half = frames.find(f => f.shown[k] >= .5)?.scale, part = line.filter(o => o > .02 && o < .98).length;
      console.log(width, what, 'half in at', half?.toFixed(2), 'times;', part, 'frames between none and full');
      assert.ok(line.at(-1) === 1 && part >= 1, what + ' popped');
    }
    const view = t => (frames.findLast(f => f.at <= t) ?? frames[0]).scale.toFixed(2) + '×';
    const times = Array.from({ length: 40 }, (_, i) => i * 50).filter(ms => start[0] + ms <= start[1] + 60);
    await strip('pinch', 'A pinch over T784 in Review, a frame every 50 ms', times.map(ms => [`${ms} ms · ${view(start[0] + ms)}`, on(pinch, start[0] + ms)]), phone ? 8 : 4, phone ? 200 : 480);

    // and back out to about the full map: the fades run the other way, and on the phone the page has its finger again
    await watch();
    const spread = f => [[middle[0], middle[1] - 150 * f], [middle[0], middle[1] + 150 * f]];
    if (phone) await touch('touchStart', spread(1)); else { await p.mouse.move(...middle); await p.keyboard.down('Control'); }
    const out3 = by / 1.03;
    for (let s = 1; s <= steps; s++) {
      if (phone) await touch('touchMove', spread(out3 ** (-s / steps))); else await p.mouse.wheel(0, 100 * Math.log(out3) / steps);
      await wait(20);
    }
    await wait(60);
    const held = await middleOf();
    if (phone) await touch('touchEnd', []); else await p.keyboard.up('Control');
    await wait(500);
    near(await middleOf(), held, 1, 'the map jumped when let go');
    const back = await watched();
    near([back.at(-1).scale], [1.03], .03, 'the scale it was left at');
    assert.ok(back.every(f => f.moves <= 1), 'the world moved more than once in a frame');
    for (const [k, what] of ['chips', 'names', 'details'].entries()) {
      const line = back.map(f => f.shown[k]);
      assert.ok(line[0] === 1 && line.at(-1) === 0 && line.every((o, i) => !i || o <= line[i - 1] + .001), what + ' flicker on the way out: ' + line.map(o => o.toFixed(2)));
    }
    console.log(width, 'back out to', back.at(-1).scale.toFixed(2), 'in', back.length, 'frames, no flicker, no jump');

    // the ways out and in: − + and Home, by button and key; never a level, always a scale
    await home();
    assert.deepEqual(await viewOf(p), { x: 0, y: 0, scale: 1 });
    await p.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await wait(500);
    const small = await p.evaluate(() => { const m = document.querySelector('.flow-map > svg'), k = [...m.querySelectorAll('.stop .ring')].map(r => r.getBoundingClientRect());
      return { top: Math.min(...k.map(r => r.top)), bottom: Math.max(...k.map(r => r.bottom)), bar: document.querySelector('.flow-bar').getBoundingClientRect().bottom,
        end: document.querySelector('[data-stack="floating"] .fy-bar')?.getBoundingClientRect().top ?? innerHeight }; });
    assert.ok(small.top >= small.bar && small.bottom <= small.end, 'the whole map does not fit at the least scale: ' + JSON.stringify(small));
    assert.ok(await p.getByRole('button', { name: 'Zoom out', exact: true }).isDisabled());
    await home();
    await p.locator('.flow-map > svg').evaluate(e => e.focus({ preventScroll: true }));
    for (const [key, scale] of [['+', 1.7], ['+', 2.8], ['-', 1.7], ['Home', 1]]) {
      await p.keyboard.press(key);
      await wait(700);
      assert.equal((await viewOf(p)).scale, scale, key);
    }

    // a real click or tap on Review opens its details at any zoom, × shuts them, and the map never moves
    for (const scale of [1, 1.4, 2, 3.2]) {
      if (scale > 1) await look(p, 2, scale);
      const rest = await viewOf(p), ring = await ringOf(p, 2);
      const press = ([x, y]) => phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y);
      await press(ring);
      await p.waitForSelector('.flow-panel');
      assert.equal(await p.locator('.flow-panel h2').textContent(), 'Review');
      await wait(400);
      if (scale === 2) await shot('panel');
      const box = await p.locator('.flow-panel').boundingBox();
      assert.ok(ring[0] + 15 < box.x || ring[0] - 15 > box.x + box.width || phone, 'the panel covers its station');
      assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y < height - 150, 'the panel is off the screen: ' + JSON.stringify(box));
      await press(await p.locator('.flow-close').boundingBox().then(b => [b.x + b.width / 2, b.y + b.height / 2]));
      await p.waitForSelector('.flow-panel', { state: 'detached' });
      await wait(400);
      assert.deepEqual(await viewOf(p), rest, 'the details moved the map at ' + scale);
      await home();
    }

    if (phone) {
      // one finger on the full map scrolls the page; zoomed in it pans the map and the page holds still
      const swipe = async () => {
        await touch('touchStart', [[200, 600]]);
        for (let s = 1; s <= 12; s++) { await touch('touchMove', [[200, 600 - 15 * s]]); await wait(12); }
        await touch('touchEnd', []);
        await wait(700);
      };
      await swipe();
      assert.deepEqual(await viewOf(p), { x: 0, y: 0, scale: 1 }, 'a finger moved the full map');
      const page = await p.evaluate(() => scrollY);
      assert.ok(page > 80, 'the page did not scroll: ' + page);
      await home();
      await look(p, 2, 2);
      const [a, top] = [await viewOf(p), await p.evaluate(() => scrollY)];
      await swipe();
      const b = await viewOf(p);
      near([(b.x - a.x) * unit, (b.y - a.y) * unit], [0, -180], 1, 'the finger');
      assert.equal(await p.evaluate(() => scrollY), top, 'the page scrolled under a zoomed map');
      console.log(width, 'one finger: the page scrolls', Math.round(page), 'px at the full map; the map pans 180 px zoomed in');
      // a pinch seldom ends at 1 exactly: about there, or smaller, the page still scrolls
      for (const scale of [1.03, .8]) {
        await home();
        await touch('touchStart', [[200, 300], [200, 500]]);
        for (let s = 1; s <= 10; s++) { const half = 100 * scale ** (s / 10); await touch('touchMove', [[200, 400 - half], [200, 400 + half]]); await wait(16); }
        await touch('touchEnd', []);
        await wait(400);
        const left = await viewOf(p), from = await p.evaluate(() => scrollY);
        near([left.scale], [scale], .02, 'the pinch');
        await swipe();
        assert.deepEqual(await viewOf(p), left, 'a finger moved the map at ' + scale);
        const went = await p.evaluate(() => scrollY) - from;
        assert.ok(went > 80, `the page did not scroll at ${scale}: ${went}`);
        console.log(width, 'pinched to', left.scale.toFixed(2), 'the page scrolls', Math.round(went), 'px');
      }
      await home();
    }
    // a swipe takes Release's ring off the map's top; its chips (beside it on the phone) stay while they are on it
    await look(p, 6, 3);
    const [aside, rise] = await p.evaluate(() => {
      const at = q => document.querySelector('[data-station="6"] ' + q).getBoundingClientRect(), chips = at('.chips');
      return [(chips.left + chips.right) / 2 - innerWidth / 2, at('.ring').bottom - document.querySelector('.flow-bar').getBoundingClientRect().bottom + 6];
    });
    await p.mouse.move(...await ringOf(p, 6));
    await p.mouse.wheel(Math.round(aside) || 1, 1); // never straight: the browser calls that a mouse's wheel
    for (let left = Math.ceil(rise); left > 0; left -= 80) await p.mouse.wheel(0, Math.min(80, left));
    await wait(700);
    near([(await viewOf(p)).scale], [3], .1, 'a swipe straight up zoomed');
    const chips = await p.evaluate(() => { const bar = document.querySelector('.flow-bar').getBoundingClientRect().bottom, q = document.querySelector('[data-station="6"] .chips');
      return { ring: document.querySelector('[data-station="6"] .ring').getBoundingClientRect().bottom - bar, end: q.getBoundingClientRect().bottom - bar, left: q.getBoundingClientRect().left, opacity: getComputedStyle(q).opacity, visibility: getComputedStyle(q).visibility }; });
    assert.ok(chips.ring < 0 && chips.end > 20 && chips.opacity === '1' && chips.visibility === 'visible', 'Release\'s chips went with its ring: ' + JSON.stringify(chips));
    await home();
    // dragged as far as it goes, some of the map is still there
    await look(p, 2, 2);
    for (const [dx, dy] of [[1, 1], [-1, -1]]) {
      for (let k = 0; k < 60; k++) await p.mouse.wheel(80 * dx, 80 * dy);
      await wait(300);
      const left = await p.evaluate(() => [...document.querySelectorAll('.flow-map .rail')].some(r => { const b = r.getBoundingClientRect(); return b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight; }));
      assert.ok(left, 'the map is off the screen');
    }
    console.log(width, 'ok');
    await p.close();
  }));
} finally {
  await browser.close();
  server.kill();
}
