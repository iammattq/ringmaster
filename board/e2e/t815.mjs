// T815: Review, PR checks and Landing CI fan out into a lane per card like Building, and each card's worker is named over
// its chip once zoomed in, never on the full map.
// Run from board/ after pnpm build, on the PC (t815-pc.sh). `--before` (FIXTURE_DIST: main's build) takes only the
// before frames, with the same boards, sizes, theme and steps.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { centre, key, look, pan, ringOf, viewOf } from './flow-lib.mjs';
import { progression } from '../../core/board/progress.mjs';
import { holdersFor } from '../../core/board/holder.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before');
const tag = before ? 'before' : 'after';

const words = ['Compare board layouts', 'Inventory project specs', 'Assign team members', 'Build the Flow view'];
// cards: [where it is, its builder]. The stages and holders are the server's own (progression, holdersFor), from facts
// made up as the harness writes them: each card has its member, also while it waits on the PM or the designer.
function board(cards) {
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  s.project.name = 'sample-app';
  const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
  const f = { next: [], taken: [], people: [], registry: [], inbox: {}, queue: { decide: [], look: [] }, briefs: {}, merges: [], prs: {}, held: [], heads: () => 'abc' };
  for (const [i, [where, who]] of cards.entries()) {
    const id = 'T' + (779 + i), at = ago(2 + i * 3), text = words[i] ?? 'Sample card ' + (i + 1), branch = id.toLowerCase() + '-sample';
    f.taken.push({ id, text, at });
    f.people.push({ who, now: id + ': ' + text });
    f.briefs[id] = '# ' + id + '\n\n## Steps\n1. One.\n2. Two.\n3. Three.\n4. Four.\n';
    f.inbox[who] = where !== 'building' ? [{ kind: 'done', text: id + ': ready', at }]
      : i % 4 ? [{ kind: 'progress', text: id + ' step ' + i % 4 + ': done', at }] : [];
    if (where === 'look') f.queue.look.push({ id: 'L-' + id, what: text, at });
    if (where === 'checks' || where === 'passed') f.prs[branch] = { state: 'open', head: 'abc', codes: [id], opened: at, number: i,
      ...(where === 'passed' && { checks: { state: 'pass', head: 'abc', passedAt: at } }) };
    if (where === 'landing') f.held.push({ id, codes: [id], branch, at });
  }
  s.progress = progression(f);
  s.holders = holdersFor({ progress: s.progress, inbox: Object.fromEntries(Object.entries(f.inbox).map(([who, l]) => [who, l.at(-1)])), held: f.held, prs: f.prs });
  s.inReview = cards.flatMap(([where], i) => where === 'building' ? [] : [{ id: f.taken[i].id, text: f.taken[i].text, ...(where === 'look' && { you: true }) }]);
  s.landing = null;
  // landed since the last release: Ready's chips
  s.doneGroups.push({ version: null, status: 'none', count: 2, cards: [{ id: 'T701', text: 'Sample landed card', at: ago(90) }, { id: 'T702', text: 'Another landed card', at: ago(120) }] });
  return s;
}
// who has a card, over its chip: its member, the PM while the PM reviews it, no one while it waits on the designer
const label = { building: who => who, review: () => 'PM', look: () => undefined, checks: who => who, passed: () => 'PM', landing: who => who };
const at = { building: 1, review: 2, look: 2, checks: 3, passed: 3, landing: 4 };
const review = ['building', 'building', 'building', 'building', 'review', 'review', 'look', 'review', 'review'];
const named = l => l.map((where, i) => [where, 'eng' + (i + 1)]);
const lists = {
  review: named(review),
  busy: named([...review, 'checks', 'checks', 'passed', 'landing', 'landing']),
  // twelve cards at Review and PR checks, one more at Landing CI than the phone draws; Building's own lanes are as they were
  crowded: named([['building', 6], ['review', 12], ['checks', 12], ['landing', 15]].flatMap(([where, n]) => Array(n).fill(where))),
};
const boards = Object.fromEntries(Object.entries(lists).map(([name, l]) => [name, board(l)]));

async function serve(name, state) {
  const file = out + '/t815-' + name + '-' + tag + '.json';
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
  server.stderr.pipe(process.stderr);
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
}
const servers = {};
for (const name in boards) servers[name] = await serve(name, boards[name]);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

try {
  // one page a board and size, all at once
  await Promise.all([1440, 390].flatMap(width => Object.keys(boards).map(async name => {
    // VIEWS: only these, "busy-390", for a quicker look at one
    if (process.env.VIEWS && !process.env.VIEWS.split(' ').includes(name + '-' + width)) return;
    if (before && name === 'crowded') return;
    const phone = width === 390, height = phone ? 844 : 900;
    const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: true, colorScheme: 'dark' });
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(servers[name].url + '/?mode=dark', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.getByRole('tab', { name: 'Flow', exact: true }).click();
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(2500);
    // FRAMES: only these, "review-review-390 busy-landing-390" (a send-back has eight pictures)
    const only = process.env.FRAMES?.split(' ');
    const shot = frame => (!only || only.includes(frame + '-' + width)) && p.screenshot({ path: `${out}/${frame}-${width}-${tag}.png` });
    const level = async want => {
      await p.waitForTimeout(700);
      assert.equal(await p.locator('.flow-map').getAttribute('data-level'), String(want));
    };
    const home = async () => {
      await key(p, 'Home');
      await level(0);
      await p.evaluate(() => scrollTo(0, 0));
    };
    // T823: the camera is free, a station is brought to the middle; main's build of T815's day zoomed on its click
    const go = async (i, scale = 2) => {
      if (!before) return look(p, i, scale);
      const ring = p.locator(`[data-station="${i}"] .ring`);
      await ring.scrollIntoViewIfNeeded();
      await ring.evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
      await level(1);
      await p.mouse.move(5, 5);
      await p.waitForTimeout(300);
    };
    // a station's own chips are all on the map with its lanes in the middle
    const showing = async i => {
      await centre(p, p.locator(`[data-station="${i}"] .lanes`));
      await p.waitForTimeout(400);
      const seen = await p.locator(`[data-station="${i}"] .lane-chip`).evaluateAll(l => l.map(e => +getComputedStyle(e).opacity));
      assert.ok(seen.length && seen.every(o => o === 1), `${name} ${width}: chips hidden at station ${i}: ${seen}`);
    };
    // every name on the map, by its card, and how strongly it shows
    const names = () => p.locator('.flow-map .who').evaluateAll(l => Object.fromEntries(l.map(e =>
      [e.closest('[data-chip]').dataset.chip, [e.textContent, +getComputedStyle(e).opacity]])));
    // nothing drawn meets a chip or its name: other chips and names, ages, station names, rings
    const apart = async where => {
      const boxes = await p.evaluate(() => {
        const shown = e => { for (let n = e; n && n.tagName !== 'svg'; n = n.parentElement) { const c = getComputedStyle(n); if (c.visibility === 'hidden' || c.display === 'none' || +c.opacity < .05) return false; } return true; };
        const map = document.querySelector('.flow-map > svg');
        return [['chip', '.ticket > rect'], ['name', '.who > text'], ['age', '.member > text'], ['station', '.station-label > text'], ['more', '.stop .more'], ['ring', '.stop .ring']]
          .flatMap(([kind, q]) => [...map.querySelectorAll(q)].filter(shown).map(e => {
            const b = e.getBoundingClientRect(), text = e.tagName === 'text', side = b.height > b.width && kind !== 'ring';
            // a text's box holds its line's space above and below the letters
            const dx = text && side ? b.width * .2 : 0, dy = text && !side ? b.height * .2 : 0;
            return { kind, what: kind + ' ' + (e.closest('[data-chip]')?.dataset.chip ?? e.textContent ?? ''), left: b.left + dx, right: b.right - dx, top: b.top + dy, bottom: b.bottom - dy };
          }));
      });
      const lanes = boxes.filter(b => b.kind === 'chip' || b.kind === 'name' || b.kind === 'age');
      assert.ok(lanes.length, where + ': no chips');
      const meets = [];
      for (const a of lanes) for (const b of boxes) if (a !== b
        && Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5) meets.push(a.what + ' × ' + b.what);
      assert.deepEqual(meets, [], `${name} ${width} ${where}`);
      console.log(name, width, where, boxes.length, 'parts, none meet');
    };
    // the cards each station draws: on the phone fourteen, the rest counted
    const drawn = [1, 2, 3, 4].flatMap(i => lists[name].map(([where, who], k) => ({ id: 'T' + (779 + k), i, where, who }))
      .filter(c => at[c.where] === i).slice(0, i === 1 ? 99 : phone ? 14 : 24));
    const want = Object.fromEntries(drawn.map(c => [c.id, label[c.where](c.who)]).filter(([, who]) => who));
    // on the phone no chip on the map is under the For you bar
    const clear = async where => {
      if (!phone) return;
      const bar = await p.locator('.fy-bar').boundingBox();
      const chips = await p.locator('.lane-chip:not([data-off]) .ticket > rect').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return { id: e.parentElement.dataset.chip, x: r.left, bottom: r.bottom }; }));
      assert.ok(bar && chips.length, where + ': no For you bar or no chips');
      assert.deepEqual(chips.filter(c => c.bottom > bar.y && c.x < bar.x + bar.width), [], `${name} ${where}: chips under For you`);
    };

    if (!before) {
      // a lane per card, forking from its station and merging at the next; an empty station keeps its one line
      for (const i of [2, 3, 4]) {
        const n = drawn.filter(c => c.i === i).length;
        assert.equal(await p.locator(`.rail.lane[data-lane="${i}"]`).count(), n);
        assert.equal(await p.locator(`[data-station="${i}"] .lane-chip`).count(), n);
      }
      assert.deepEqual(await p.locator('.stop .more').allTextContents(), name === 'crowded' && phone ? ['+1 more'] : []);
      const shown = await names();
      assert.deepEqual(Object.fromEntries(Object.entries(shown).map(([id, [who]]) => [id, who])), want);
      assert.ok(Object.values(shown).every(([, o]) => o === 0), 'a name shows on the full map');
    }
    if (name !== 'crowded') await shot(name + '-home');
    if (!before) await p.evaluate(() => {
      // each painted frame of the zoom: its scale, and the names' strength
      window.__zoom = [];
      const svg = document.querySelector('.flow-map > svg'), one = svg.querySelector('.who');
      const until = performance.now() + 4000;
      const read = () => { window.__zoom.push([+svg.querySelector('g').getAttribute('transform').match(/scale\((.+)\)/)[1], +getComputedStyle(one).opacity]); if (performance.now() < until) requestAnimationFrame(read); };
      read();
    });
    await go(2);
    if (!before) {
      await p.waitForTimeout(2500);
      const zoom = await p.evaluate(() => window.__zoom);
      assert.ok(zoom.every(([scale, o]) => scale > 1.5 || o === 0) && zoom.at(-1)[1] === 1, 'names show too early: ' + JSON.stringify(zoom));
      assert.ok(Object.values(await names()).every(([, o]) => o === 1), 'a name is missing at Items');
      await apart('Items');
      await clear('Items');
      await showing(2);
    }
    if (name !== 'busy') await shot(name + '-review');
    if (name === 'busy') for (const [i, frame] of [[3, 'checks'], [4, 'landing']]) {
      await home();
      await go(i);
      if (!before) { await apart('at ' + frame); await clear('at ' + frame); await showing(i); }
      await shot(name + '-' + frame);
    }
    if (!before) {
      for (const i of name === 'crowded' ? [1, 2, 3, 4] : [1, 2]) {
        await home();
        await go(i, 2.9);
        await level(2);
        assert.ok(Object.values(await names()).every(([, o]) => o === 1), 'a name is missing at Details');
        await apart('Details at ' + i);
      }
      if (name === 'busy') {
        // a quick drag, let go at once: what it brings onto the map fades in once and stays, as the map does (T823).
        // PR checks' lowest chip above Landing CI; on the phone Ready's below it
        await home();
        await go(4);
        const part = phone ? '[data-station="5"] .chips' : '.lane-chip:has([data-chip="T790"])';
        assert.ok(await p.locator(part + ' .ticket').count(), 'no chip to watch');
        // first 30 px off the map, past the edge the drag brings it in over
        const mark = () => p.locator(part + (phone ? '' : ' .ticket > rect')).boundingBox();
        // T816: the phone's map runs on beside the For you bar, down to the window's bottom
        const edge = phone ? height : (await p.locator('.flow-map').boundingBox()).y;
        const inside = b => phone ? edge - b.y : b.y + b.height - edge;
        await pan(p, 0, (phone ? 1 : -1) * (inside(await mark()) + 30));
        await p.waitForTimeout(700);
        assert.ok(Math.abs(inside(await mark()) + 30) < 2, 'the chip is not just off the map: ' + inside(await mark()));
        await p.evaluate(q => {
          window.__quick = [];
          const e = document.querySelector(q), until = performance.now() + 2500;
          const read = () => { window.__quick.push(+getComputedStyle(e).opacity); if (performance.now() < until) requestAnimationFrame(read); };
          read();
        }, part);
        const [x, y, dy] = phone ? [320, 640, -150] : [720, 350, 230];
        await p.mouse.move(x, y);
        await p.mouse.down();
        for (let s = 1; s <= 16; s++) await p.mouse.move(x, y + dy * s / 16);
        const into = inside(await mark());
        await p.mouse.up();
        assert.ok(into > 60, 'the drag brought nothing in: ' + into);
        await p.waitForTimeout(2600);
        const quick = await p.evaluate(() => window.__quick);
        assert.ok(quick.length > 30 && quick.every((o, i) => !i || o >= quick[i - 1]), 'a chip flickers on a quick release: ' + quick);
        assert.deepEqual([quick[0], quick.at(-1)], [0, 1]);
        await level(1);
        console.log('busy', width, 'quick release:', quick.length, 'frames, no flicker');
      }
      if (name === 'busy' && !phone) {
        const post = body => fetch(servers.busy.url + '/__fixture/stage', { method: 'POST', body: JSON.stringify(body) });
        await home();
        await go(2);
        // a card that moves on rides a lane that's drawn, also when no lane runs down the middle (four left)
        await post({ id: 'T783', stage: { stage: 'checks', who: 'eng5', checks: { state: 'running' } } });
        await p.waitForSelector('.flow-transfers path', { state: 'attached', timeout: 3000 });
        const [ride, rails] = await p.evaluate(() => [document.querySelector('.flow-transfers path').getAttribute('d'), [...document.querySelectorAll('.rail.lane[data-lane="2"]')].map(e => e.getAttribute('d'))]);
        assert.equal(rails.length, 4);
        assert.ok(rails.includes(ride), 'the moving card leaves the lanes');
        await p.waitForTimeout(2000);
        // a chip just past the canvas's bottom comes back when a push moves its lane up into view
        const mine = () => p.locator('.lane-chip:has([data-chip="T787"])').evaluate(e => { const b = e.querySelector('.car').getBoundingClientRect(); return { off: e.hasAttribute('data-off'), y: (b.top + b.bottom) / 2, end: document.querySelector('.flow-map > svg').getBoundingClientRect().bottom }; });
        // T831: only the canvas's bottom edge moves, up past the chip: a shorter window would shrink the map with it, and its
        // bounds stop a swipe short of this. A swipe of a px has the chips read again.
        await p.evaluate(end => {
          const map = document.querySelector('.flow-map > svg'), box = map.getBoundingClientRect();
          map.getBoundingClientRect = () => new DOMRect(box.x, box.y, box.width, end - box.y);
        }, Math.round((await mine()).y) - 14);
        await p.mouse.move(700, 400);
        await p.mouse.wheel(1, 0);
        await p.mouse.move(5, 5);
        await p.waitForTimeout(600);
        const out = await mine();
        assert.ok(out.off && out.y > out.end, 'T787 should be off the map: ' + JSON.stringify(out));
        await post({ id: 'T788', stage: { stage: 'review', who: 'eng10' } });
        await p.waitForTimeout(1200);
        const back = await mine();
        assert.ok(!back.off && back.y < back.end, 'T787 stays hidden though it is on the map: ' + JSON.stringify(back));
        console.log('busy 1440 board pushes: the moving card on a lane, a chip back in view shown');
      }
      if (name === 'review') {
        // a lane's chip shows its kanban card, and its click is no station tap: the map stays as it was
        await home();
        await go(2);
        const chip = p.locator('.lane-chip [data-chip="T783"]');
        assert.equal(await chip.getAttribute('aria-label'), 'T783, PM: Sample card 5');
        await chip.locator('> rect').hover();
        await p.locator('[role="tooltip"][data-flow-peek="T783"] .card').waitFor({ timeout: 3000 });
        if (phone) {
          // the For you bar slides away with nothing waiting (T813): the map stays (T823) and shows the chip that was half under it
          const mine = p.locator('.lane-chip:has([data-chip="T783"])');
          const middle = () => mine.locator('.ticket > rect').evaluate(e => { const b = e.getBoundingClientRect(); return (b.top + b.bottom) / 2; });
          const bar = await p.locator('.fy-bar').boundingBox();
          // T831: over the map, not the chip's peek: there is no page to scroll under that
          await p.mouse.move(300, 400);
          await p.locator('[role="tooltip"]').waitFor({ state: 'detached', timeout: 3000 });
          const at = await middle(), view = await viewOf(p);
          await pan(p, 0, bar.y - at);
          await p.waitForTimeout(700);
          assert.ok(Math.abs(await middle() - bar.y) < 2, 'T783 is not at the For you bar\'s edge: ' + JSON.stringify([at, await middle(), bar, view, await viewOf(p)]));
          const off = () => mine.evaluate(e => e.hasAttribute('data-off'));
          const gone = on => p.locator('.fy-floating').evaluate((e, on) => e.toggleAttribute('data-gone', on), on).then(() => p.waitForTimeout(1200));
          const was = await viewOf(p);
          assert.ok(await off(), 'a chip shows half under For you');
          await gone(true);
          assert.ok(!await off(), 'the map keeps room for a bar that left');
          await gone(false);
          assert.ok(await off(), 'a chip shows half under the bar that came back');
          assert.deepEqual(await viewOf(p), was, 'the bar moved the map');
          console.log('review 390 the For you bar leaves and returns: the map stays, the chip under it shows and hides');
        }
        // also with its station's own ring off the map
        await home();
        await go(3);
        const [x, y] = await ringOf(p, 2), top = (await p.locator('.flow-map').boundingBox()).y;
        await pan(p, phone ? 0 : Math.min(0, -x - 40), phone ? Math.min(0, top - y - 40) : 0);
        await p.waitForTimeout(700);
        const [rx, ry] = await ringOf(p, 2), rest = await viewOf(p);
        assert.ok(phone ? ry < top - 30 : rx < -30, 'Review\'s ring is still on the map: ' + [rx, ry]);
        const far = p.locator('.lane-chip:not([data-off]) [data-chip="T784"]');
        await far.locator('> rect').hover({ timeout: 3000 });
        await p.locator('[role="tooltip"][data-flow-peek="T784"] .card').waitFor({ timeout: 3000 });
        if (phone) await far.locator('> rect').tap(); else await far.locator('> rect').click();
        await p.waitForTimeout(700);
        assert.deepEqual(await viewOf(p), rest, 'the chip click moved the map');
      }
    }
    await p.close();
  })));
} finally {
  await browser.close();
  for (const { server } of Object.values(servers)) server.kill();
}
