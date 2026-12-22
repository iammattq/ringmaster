// T794 (T795, T796, T797, T800, T801, T802, T807, T809): the Flow map's pan, the details panel's ×, the Release and Deploy
// stations, the chip previews and clicks, chips that fade and never meet, the panel that scrolls inside itself, and
// a card that enters Building at its line's start and moves with its step reports.
// Run from board/ after pnpm build, on the PC (t794-pc.sh). `--before` (FIXTURE_DIST: main's build) takes only the
// before frames, with the same boards, sizes, theme and steps.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { details, dragged, key, look, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before');
const only = process.argv.find(a => a === '1440' || a === '390'); // one size alone
const tag = before ? 'before' : 'after';

// The T790 sample board, with a deploy command (T800): v0.35.0 deployed, v0.36.0 tagged and next to deploy, v0.34.0 a
// past version; one landed card no version holds yet.
function sample() {
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  s.project.name = 'sample-app';
  const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
  const cards = ['Compare board layouts', 'Inventory project specs', 'Assign team members', 'Build the Flow view']
    .map((text, i) => ({ id: 'T' + (779 + i), text, at: ago(2 + i * 3) }));
  s.progress = { started: cards, stages: {}, members: {} };
  s.holders = {};
  for (const [i, c] of cards.entries()) {
    const who = 'eng' + (i + 1);
    // T809: each where its step reports put it (T781 has none yet: the line's start)
    s.progress.stages[c.id] = { stage: 'building', who, ...[{ step: 1, steps: 4 }, { step: 2, steps: 4 }, {}, { step: 3, steps: 4 }][i] };
    s.progress.members[who] = [c.id];
    s.holders[c.id] = { kind: 'member', who, lead: who + ' building', at: c.at };
  }
  s.landing = 'Landing paused: release freeze';
  s.inReview = [{ id: 'T771', text: 'Resolve old names on holds' }];
  s.progress.stages.T771 = { stage: 'review' };
  s.doneGroups.push({ version: null, status: 'none', count: 1, cards: [{ id: 'T525', text: 'Tile hover outline (T525)', at: ago(40) }] });
  s.completed.releases.push({ tag: 'v0.34.0', date: '2026-11-20', count: 2, gapDays: null });
  s.completed.lines.push({ id: 'F0', text: 'v0.34.0 released: first light', release: 'v0.34.0', by: 'position' },
    { id: 'F00', text: 'Light sources (T490)', release: 'v0.34.0', by: 'position' });
  s.releases.deploy = { next: { version: 'v0.36.0', command: 'ringmaster release deploy v0.36.0' },
    versions: { 'v0.35.0': { deployedAt: '2026-11-29T10:00:00.000Z' } } };
  return s;
}
// Crowded (T802, T807): twelve cards each in Review and Release, neighbours on the map, and fourteen queued.
function crowded() {
  const s = sample();
  const many = (from, n, word) => Array.from({ length: n }, (_, i) => ({ id: 'T' + (from + i), text: word + ' ' + (i + 1) }));
  s.inReview = many(600, 12, 'Review item');
  for (const c of s.inReview) s.progress.stages[c.id] = { stage: 'review' };
  s.next = [...s.next, ...many(640, 12, 'Queued item').map(t => ({ ...t, at: s.recordedAt }))];
  const planned = s.doneGroups.find(g => g.status === 'planned');
  planned.cards = [...planned.cards, ...many(620, 10, 'Planned item')];
  planned.count = planned.cards.length;
  return s;
}

async function serve(name, state) {
  const file = out + '/t794-' + name + '.json';
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
  server.stderr.pipe(process.stderr);
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
}
const servers = { sample: await serve('sample', sample()), crowded: await serve('crowded', crowded()) };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5;

try {
  for (const width of only ? [+only] : [1440, 390]) for (const name of ['sample', 'crowded']) {
    const phone = width === 390, height = phone ? 844 : 900;
    const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: true, colorScheme: 'dark' });
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(servers[name].url + '/?mode=dark', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.getByRole('tab', { name: 'Flow', exact: true }).click();
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(1500);
    const cdp = await p.context().newCDPSession(p);
    const shot = frame => p.screenshot({ path: `${out}/${frame}-${width}-${tag}.png` });
    const record = async (clip, act) => {
      const frames = [];
      const read = ({ data, sessionId, metadata }) => { frames.push({ data: Buffer.from(data, 'base64'), at: metadata.timestamp * 1000 }); void cdp.send('Page.screencastFrameAck', { sessionId }); };
      cdp.on('Page.screencastFrame', read);
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 94, everyNthFrame: 1 });
      await p.waitForTimeout(100);
      await act();
      await p.waitForTimeout(150);
      await cdp.send('Page.stopScreencast');
      cdp.off('Page.screencastFrame', read);
      // a large flash (a small part's blink is the settle check's): a painted frame lighter or darker than both the frames beside it
      const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', '60', '-i', '-', ...args], { input: Buffer.concat(input), maxBuffer: 1 << 26 });
      const light = [...String(ffmpeg(['-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], frames.map(f => f.data))).matchAll(/YAVG=([\d.]+)/g)].map(m => +m[1]);
      assert.equal(light.length, frames.length);
      const flash = Math.max(...light.slice(1, -1).map((y, i) => Math.max(0, Math.min(y - light[i], y - light[i + 2]), Math.min(light[i] - y, light[i + 2] - y))));
      const gaps = frames.slice(1).map((f, i) => f.at - frames[i].at);
      console.log(clip, width, frames.length, 'painted frames; largest one-frame flash', flash.toFixed(2), 'of 255; longest gap', Math.round(Math.max(...gaps)), 'ms');
      assert.ok(flash < 1, `${clip} flashes: ${flash}`);
      // the clip at its real speed: at each 60th of a second, the frame then on screen
      const shown = [];
      for (let t = frames[0].at; t <= frames.at(-1).at; t += 1000 / 60) shown.push(on(frames, t).data);
      ffmpeg(['-c:v', 'libx264', '-crf', '15', '-pix_fmt', 'yuv420p', `${out}/${clip}-${width}.mp4`], shown);
      return frames;
    };
    // the frame on screen at a time
    const on = (frames, t) => frames.findLast(f => f.at <= t) ?? frames[0];
    // when the page last heard the mouse or the finger lift
    const watchLift = () => p.evaluate(() => { window.__lift = 0; addEventListener('pointerup', () => { window.__lift = Date.now(); }, { capture: true, once: true }); });
    const liftedAt = async () => { const t = await p.evaluate(() => window.__lift); assert.ok(t, 'no pointerup heard'); return t; };
    // a strip: labelled frames of one or more clips, in rows
    const strip = async (file, rows, columns) => {
      const q = await browser.newPage({ viewport: { width: columns * (phone ? 272 : 732) + 12, height: 600 } });
      await q.setContent(`<style>body{margin:0;padding:12px 0 0 12px;background:#444;color:#fff;font:16px sans-serif}h1{font-size:18px;margin:0 0 8px}
        div{display:grid;grid-template-columns:repeat(${columns},${phone ? 260 : 720}px);gap:12px;margin-bottom:16px}img{display:block;width:100%}</style>`
        + rows.map(([title, cells]) => `<h1>${title}</h1><div>` + cells.map(([label, f]) => `<span>${label}<img src="data:image/jpeg;base64,${f.data.toString('base64')}"></span>`).join('') + '</div>').join(''));
      await q.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth));
      await q.screenshot({ path: `${out}/${file}-strip-${width}-after.png`, fullPage: true });
      await q.close();
    };
    const after = (frames, t, what) => [0, 100, 200, 400, 1000].map(ms => [`${what} + ${ms} ms`, on(frames, t + ms)]);
    const level = async want => {
      await p.waitForTimeout(500);
      assert.equal(await p.locator('.flow-map').getAttribute('data-level'), String(want));
    };
    const home = async () => {
      if (await p.locator('.flow-close').count()) await p.locator('.flow-close').click();
      await key(p, 'Home');
      await level(0);
      await p.evaluate(() => scrollTo(0, 0));
    };
    // a station in the middle, zoomed in, or closer with its details open (T823: the camera is free, a click only opens them)
    const go = async (i, n) => {
      await look(p, i, n === 2 ? 2.8 : 1.7);
      await level(n);
      if (n === 2) await details(p, i);
    };
    const transform = () => p.locator('.flow-map > svg > g').getAttribute('transform');
    const still = async () => {
      const a = await transform();
      await p.waitForTimeout(250);
      assert.equal(await transform(), a, 'the map is still moving');
    };
    const center = async i => {
      const r = await p.locator(`[data-station="${i}"] .ring`).boundingBox();
      return [r.x + r.width / 2, r.y + r.height / 2];
    };
    // T802: no two chips meet: the stations' chips at Items, where they show
    const apart = async () => {
      const boxes = await p.locator('.ticket.parked rect').evaluateAll(rs => rs.map(r => {
        const b = r.getBoundingClientRect();
        return { id: r.parentElement.dataset.chip, left: b.left, right: b.right, top: b.top, bottom: b.bottom };
      }));
      assert.ok(boxes.length >= (name === 'crowded' ? 20 : 5), 'chips: ' + boxes.length);
      for (const [k, a] of boxes.entries()) for (const b of boxes.slice(k + 1)) assert.ok(!overlap(a, b), `chips ${a.id} and ${b.id} meet`);
    };

    if (name === 'sample') {
      // the panels: Review (with its ×), Ready, Release, Deploy, Prod (T824)
      if (!before && !phone) {
        // T809: a queued card enters Building at its line's start, then moves right with two step reports
        const post = (body) => fetch(servers.sample.url + '/__fixture/stage', { method: 'POST', body: JSON.stringify(body) });
        const x = async id => { const b = await p.locator(`.train [data-chip="${id}"] > rect`).boundingBox(); return b.x + b.width / 2; };
        const parts = [];
        const part = async () => {
          const rails = await p.locator('.rail.branch').evaluateAll(rs => rs.map(r => r.getBoundingClientRect()));
          const top = Math.min(...rails.map(r => r.top)) - 30, bottom = Math.max(...rails.map(r => r.bottom)) + 30;
          const left = Math.min(...rails.map(r => r.left)) - 60, right = Math.max(...rails.map(r => r.right)) + 60;
          const file = `${out}/building-part-${parts.length}.png`;
          await p.screenshot({ path: file, clip: { x: left, y: top, width: right - left, height: bottom - top } });
          parts.push(file);
        };
        await go(1, 1); // Building's lines up close
        await post({ id: 'T523', start: true, stage: { stage: 'building', who: 'eng5', steps: 4 } });
        await p.waitForSelector('.train [data-chip="T523"]');
        await p.waitForTimeout(2500);
        const entered = await x('T523');
        await part();
        // each branch's straight run starts at its own x: the fraction the train was given, and its moves, on its rail
        const progress = async () => +await p.locator('.train:has([data-chip="T523"])').getAttribute('data-progress');
        const first = await progress();
        assert.ok(first < .25, 'T523 should enter by the line\'s start: ' + first);
        const at = [entered];
        for (const step of [1, 2]) {
          await post({ id: 'T523', stage: { stage: 'building', who: 'eng5', step, steps: 4 } });
          await p.waitForTimeout(2000);
          at.push(await x('T523'));
          assert.ok(Math.abs(await progress() - step / 4) < .01, 'a step ahead of its time (T834) places it');
          await part();
        }
        assert.ok(at[0] < at[1] && at[1] < at[2], 'T523 should move right with each step: ' + at);
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...parts.flatMap(f => ['-i', f]), '-filter_complex', 'vstack=inputs=' + parts.length, `${out}/building-strip-${width}-after.png`]);
        for (const f of parts) fs.rmSync(f);
        await fetch(servers.sample.url + '/__fixture/reset', { method: 'POST' });
        await p.waitForTimeout(1500);
        await home();
      }
      for (const [i, frame] of [[2, 'review-panel'], [5, 'ready-panel'], [6, 'release-panel'], [7, 'deploy-panel'], [8, 'prod-panel']]) {
        if (before && i === 8) continue;
        await go(i, 2);
        if (!before && i === 6) {
          // T824: the next version with Release…, and nothing else
          assert.equal(await p.locator('[data-station="6"] .count').textContent(), '2');
          assert.equal(await p.locator('[data-version="v0.37.0"] [data-release-count]').textContent(), '2 cards');
          assert.equal(await p.locator('.flow-panel [data-version]').count(), 1);
          assert.equal(await p.locator('.flow-panel [data-release-open]').count(), 1);
          assert.equal(await p.locator('.flow-panel [data-deploy-open]').count(), 0);
          // Release… at the head's right edge
          const [head, button] = await Promise.all(['.flow-version-head:has([data-release-open])', '[data-release-open]'].map(s => p.locator('.flow-panel ' + s).boundingBox()));
          const pad = phone ? 12 : 18;
          assert.ok(Math.abs(head.x + head.width - pad - button.x - button.width) < 1.5, 'Release… is off the right edge: ' + JSON.stringify([head, button]));
        }
        if (!before && i === 7) {
          // the tag with Deploy; no summary line as a card, no "Line" rows (T800)
          assert.equal(await p.locator('[data-station="7"] .count').textContent(), '1');
          assert.equal(await p.locator('[data-version="v0.36.0"] [data-release-count]').textContent(), '7 cards');
          assert.equal(await p.locator('[data-version="v0.36.0"] .flow-version-heading').textContent(), 'Mixers and pool glow');
          assert.equal(await p.locator('.flow-panel [data-deploy-open]').count(), 1);
          assert.equal(await p.locator('.flow-panel article', { hasText: /released|Line \d/ }).count(), 0);
        }
        if (!before && i === 8) {
          assert.match(await p.locator('[data-station="8"] .caption').textContent(), /^v0\.35\.0 · deployed \d/); // T835: its node is a check
          assert.equal(await p.locator('[data-version="v0.35.0"] [data-release-count]').textContent(), '2 cards');
          assert.match(await p.locator('.flow-panel [data-deploy="v0.35.0"]').textContent(), /Deployed/);
          assert.match(await p.locator('.flow-past summary').textContent(), /^v0\.34\.0 · 1 card/);
          // the map's own svg rules never size the panel's icons (the Deployed check)
          for (const b of await p.locator('.flow-panel svg').evaluateAll(l => l.map(e => e.getBoundingClientRect().height))) assert.ok(b <= 24, 'a panel icon ' + b + ' px tall');
          const done = await p.locator('.flow-panel [data-deploy] span', { hasText: 'Deployed' }).boundingBox();
          assert.ok(done.height < 24, 'the Deployed line wraps: ' + done.height);
          await p.locator('.flow-past summary').scrollIntoViewIfNeeded();
        }
        if (!before && i === 5) assert.equal(await p.locator('.flow-panel article').count(), 1);
        await shot(frame);
        if (!before && i === 2) {
          // T795: the × closes the details; T823: and leaves the map where it is
          const rest = await transform();
          await p.locator('.flow-close').click();
          await p.waitForTimeout(500);
          assert.equal(await p.locator('.flow-panel').count(), 0);
          assert.equal(await transform(), rest, 'the × moved the map');
          assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('data-station')), '2', 'the × left the focus nowhere');
        }
        await home();
      }
      if (!before) {
        await go(2, 1);
        await apart();
        // T794: a drag pans; T823: on release the map stays where it is; the drag is no station tap (a tap would open its
        // details). T802: Review's chips fade out as it leaves, back as it returns.
        const ring = await center(2), from = await viewOf(p);
        const unit = await p.locator('.flow-map > svg').evaluate(e => e.getScreenCTM().a);
        let last = [0, 0];
        const touch = (type, [dx, dy]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: ring[0] + dx, y: ring[1] + dy, id: 1 }] });
        const begin = () => phone ? touch('touchStart', [0, 0]) : p.mouse.move(...ring).then(() => p.mouse.down());
        // the finger or the mouse, from where it is to (dx, dy) from the ring, in steps
        const drag = async (dx, dy) => {
          const [x0, y0] = last;
          for (let s = 1; s <= 16; s++) {
            const at = [x0 + (dx - x0) * s / 16, y0 + (dy - y0) * s / 16];
            if (phone) await touch('touchMove', at); else await p.mouse.move(ring[0] + at[0], ring[1] + at[1]);
          }
          last = [dx, dy];
        };
        const lift = () => phone ? touch('touchEnd', last) : p.mouse.up();
        // T815: Review's chip rides its lane, and fades at its own place
        const off = () => p.locator('[data-station="2"] .lane-chip').first().evaluate(el => [el.hasAttribute('data-off'), getComputedStyle(el).opacity]);
        // from Items: each painted frame's map place, and each time a station's chips go or come back, after the lift
        let press, far, near;
        await watchLift();
        const pan = await record(phone ? 'touch' : 'pan', async () => {
          press = Date.now();
          await begin();
          if (phone) {
            // up to where a last strip of the chip is still on the map, and it shows
            const strip = () => p.evaluate(() => document.querySelector('[data-station="2"] .lane-chip .ticket > rect').getBoundingClientRect().bottom - document.querySelector('.flow-map > svg').getBoundingClientRect().top);
            await drag(30, 8 - await strip());
            await p.waitForTimeout(300);
            const left = await strip();
            assert.ok(left > 0 && left < 20, 'no strip of the chip on the map: ' + left);
            assert.deepEqual(await off(), [false, '1'], 'a chip partly on the map is hidden');
          }
          await drag(phone ? 30 : 700, phone ? last[1] - 80 : 40);
          await p.waitForTimeout(300);
          assert.deepEqual(await off(), [true, '0'], 'Review chips still showing off the map');
          far = Date.now();
          await drag(0, 0);
          await p.waitForTimeout(300);
          assert.deepEqual(await off(), [false, '1'], 'Review chips not back');
          near = Date.now();
          await drag(phone ? 24 : -330, phone ? -140 : 60);
          await p.evaluate(() => {
            const world = document.querySelector('.flow-map > svg > g'), stops = [...document.querySelectorAll('.flow-map .stop')];
            // every part drawn on the map: its rails, rings, labels, chips and trains
            const parts = [...document.querySelectorAll('.flow-map :is(.rail, .ring, .count, .station-label, .chips, .lane-chip, .ticket, .train > g)')];
            window.__settle = [];
            let up = false; // the drag's last move may still come after the first frames: the settle starts at the lift
            addEventListener('pointerup', () => { up = true; }, { once: true, capture: true });
            const read = () => {
              const [x, y] = world.getAttribute('transform').match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
              window.__settle.push({ x, y, up, off: stops.map(s => s.hasAttribute('data-off')),
                seen: parts.map(e => { const c = getComputedStyle(e); return !e.isConnected || c.visibility === 'hidden' || c.display === 'none' ? 0 : +c.opacity; }) });
              if (performance.now() < stop) requestAnimationFrame(read);
            };
            const stop = performance.now() + 1500;
            read();
          });
          await lift();
          await p.waitForTimeout(1100);
        });
        // it stays exactly where the drag left it, in every painted frame, and no chips blink
        const settle = await p.evaluate(() => window.__settle), end = settle.at(-1);
        const free = settle.filter(s => s.up); // from the lift: the drag's last move may come just before it
        assert.ok(free.length > 30, 'frames: ' + free.length);
        assert.ok(free.every(s => s.x === end.x && s.y === end.y), 'the map moved after the release');
        const moved = [end.x - from.x, end.y - from.y].map(v => v * unit);
        // T831: less the 3 px a click is allowed, 6 for a tap, whichever way the drag set out
        assert.ok(Math.hypot(moved[0] - last[0], moved[1] - last[1]) < (phone ? 6.5 : 3.5), 'the map left the pointer: ' + moved + ' for ' + last);
        // no part blinks: each one's opacity only rises or only falls, however small the part or long the blink
        assert.ok(end.seen.length > 30, 'parts: ' + end.seen.length);
        for (const i of end.seen.keys()) {
          const turns = settle.slice(1).map((s, k) => Math.sign(s.seen[i] - settle[k].seen[i])).filter(Boolean);
          assert.ok(new Set(turns).size <= 1, 'part ' + i + ' blinks: ' + settle.map(s => s.seen[i]));
        }
        console.log('released', width, 'stays put;', end.seen.length, 'parts, none blinks');
        for (const i of end.off.keys()) assert.ok(settle.filter((s, k) => k && s.off[i] !== settle[k - 1].off[i]).length <= 1, 'chips blink at station ' + i);
        const panRow = [['pressed', on(pan, press)], ['dragged away, chips gone', on(pan, far)], ['dragged back, chips back', on(pan, near)], ...after(pan, await liftedAt(), 'release')];
        if (!phone) await strip('pan', [['Mouse drag from Items', panRow]], 2);
        await level(1);
        assert.equal(await p.locator('.flow-panel').count(), 0, 'the drag opened a station');
        if (!phone) {
          // a plain two-finger swipe pans too, and stays
          const v = await viewOf(p), box = await p.locator('.flow-map > svg').boundingBox();
          await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          for (let s = 0; s < 6; s++) await p.mouse.wheel(30, 0);
          await p.waitForTimeout(1100);
          const now = await viewOf(p);
          assert.ok(Math.abs((v.x - now.x) * unit - 180) < 1 && now.y === v.y && now.scale === v.scale, 'the swipe: ' + JSON.stringify([v, now]));
          await still();
        }
        await home();
        if (!phone) {
          // the full map follows the mouse as well, and stays; Home brings it back
          const t = await transform(), box = await p.locator('.flow-map > svg').boundingBox();
          await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await p.mouse.down();
          await p.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2 + 40, { steps: 8 });
          await p.mouse.up();
          await p.waitForTimeout(1100);
          const v = await viewOf(p);
          assert.ok([v.x, v.y].every((n, i) => Math.abs(n * unit - dragged([-200, 40], 3)[i]) < 1) && v.scale === 1, 'the full map did not stay: ' + JSON.stringify(v));
          await home();
          assert.equal(await transform(), t);
        }
        // T797: a chip shows its kanban card, and none while the map moves; T801: a click opens its card
        await go(0, 1);
        const chip = p.locator('[data-chip="T518"]');
        let rested = await transform();
        await chip.hover();
        const tip = p.locator('[role="tooltip"][data-flow-peek="T518"] .card');
        await tip.waitFor({ timeout: 3000 });
        await p.waitForTimeout(300);
        if (!phone) {
          await p.mouse.wheel(40, 0);
          await p.locator('[role="tooltip"][data-flow-peek]').waitFor({ state: 'detached', timeout: 1000 });
          await p.waitForTimeout(1200);
          await home();
          await go(0, 1);
          rested = await transform();
        }
        await p.mouse.move(5, 5);
        await tip.waitFor({ state: 'detached', timeout: 3000 });
        let rest, peeked;
        await watchLift();
        const opened = await record('chip-open', async () => {
          rest = Date.now();
          await chip.hover();
          await tip.waitFor({ timeout: 3000 });
          await p.waitForTimeout(400);
          peeked = Date.now();
          if (phone) await chip.tap(); else await chip.click();
          await p.locator('[role="dialog"]:not([inert])').first().waitFor({ timeout: 3000 });
          await p.waitForTimeout(1100);
        });
        const openRow = [['before', on(opened, rest)], ['hovered, its card shows', on(opened, peeked)], ...after(opened, await liftedAt(), phone ? 'tap' : 'click')];
        if (phone) await strip('clips', [['Touch drag from Items', panRow], ['Chip: hover, then tap', openRow]], 8);
        else await strip('chip-open', [['Chip: hover, then click', openRow]], 2);
        assert.equal(await transform(), rested, 'the chip click moved the map');
        await p.keyboard.press('Escape');
        await p.locator('[role="dialog"]:not([inert])').first().waitFor({ state: 'hidden', timeout: 3000 });
      }
    } else {
      // T802: crowded neighbours, Review and Release, ten chips each: none meet
      await go(6, 1);
      if (!before) await apart();
      if (!phone) await shot('chips');
      await home();
      if (!before) {
        await go(2, 1);
        await apart();
        await home();
      }
      // T807: Queued's panel with fourteen cards ends with the visible map and scrolls inside itself
      await go(0, 2);
      // the picture budget: Queued's panel after only, at its top and its bottom (T807's evidence)
      if (!before) await shot('queued-top');
      if (!before) {
        const panel = p.locator('.flow-panel'), list = p.locator('.flow-panel-body');
        const bottom = phone ? Math.min(height, (await p.locator('[data-stack="floating"] .fy-bar').boundingBox())?.y ?? height) : height;
        const box = await panel.boundingBox();
        assert.ok(box.y + box.height <= bottom + 1, `the panel runs past the visible map: ${box.y + box.height} > ${bottom}`);
        assert.ok(await list.evaluate(l => l.scrollHeight > l.clientHeight + 20), 'the list should scroll');
        const head = (await p.locator('.flow-panel > header').boundingBox()).y, map = await transform(), page = await p.evaluate(() => scrollY);
        const at = [box.x + box.width / 2, box.y + box.height - 40];
        if (phone) {
          for (let k = 0; k < 4; k++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at[0], y: at[1], id: 1 }] });
            for (let s = 1; s <= 10; s++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at[0], y: at[1] - 30 * s, id: 1 }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await p.waitForTimeout(250);
          }
        } else {
          await p.mouse.move(...at);
          for (let k = 0; k < 30; k++) await p.mouse.wheel(0, 120);
        }
        await p.waitForTimeout(800);
        assert.ok(await list.evaluate(l => l.scrollTop + l.clientHeight >= l.scrollHeight - 2), 'the list did not reach its end');
        assert.equal((await p.locator('.flow-panel > header').boundingBox()).y, head, 'the header moved');
        assert.equal(await transform(), map, 'the map moved');
        assert.equal(await p.evaluate(() => scrollY), page, 'the page moved');
        await level(2);
        if (!phone) await p.mouse.move(5, 5); // no row's peek over the frame
        await p.waitForTimeout(300);
        await shot('queued-bottom');
        // one picture: the panel at its top, then at its bottom
        const parts = ['top', 'bottom'].map(at => `${out}/queued-${at}-${width}-after.png`);
        execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...parts.flatMap(f => ['-i', f]), '-filter_complex', phone ? 'hstack' : 'vstack', `${out}/queued-${width}-after.png`]);
        for (const f of parts) fs.rmSync(f);
      }
    }
    await p.close();
  }
} finally {
  await browser.close();
  for (const { server } of Object.values(servers)) server.kill();
}
