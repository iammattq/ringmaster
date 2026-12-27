// T836: a stopped card on the Flow map is red from fork to merge, its chip too; its preview and its opened card say why; its station's time is its own.
// Run from board/ after pnpm build, on the PC (t836-pc.sh). `--before` (FIXTURE_DIST: main's build) only takes the before
// frames, with the same board, clock, sizes, themes and steps; `--frames=` takes only the ones it names (peek-dark-390,
// or none). Frames, each -{1440,390}-{before,after}:
//   map-dark, map-light     the full map
//   lane-dark, lane-light   zoomed in on the blocked card's lane
//   peek-dark               its preview
// and, after only, opened-t784-390-dark (the sent-back card, tapped open) and peek-t785-1440-dark (failed checks' preview)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { holderOf } from '../../core/board/holder.mjs';
import { board, centre, details, look, mapUp, openCard } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), only = process.argv.find(a => a.startsWith('--frames='))?.slice(9).split(',');
const tag = before ? 'before' : 'after';

// Four cards in Building, the second blocked 12 minutes ago (the oldest started long before); one sent back by its
// landing in Review; one with failed checks. The holders are the server's own rule.
const s = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['building', 'eng4'], ['review', 'eng5', 'pm'], ['review', 'eng6', 'pm'], ['checks', 'eng7'], ['checks', 'eng8']]);
const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
const words = 'the PC is down, so its browser check can’t run; it needs the PC started or a go to finish without the pictures';
const blocked = { kind: 'blocked', text: words, at: ago(12) };
s.progress.facts = { T783: { doneAt: ago(20) }, T784: { doneAt: ago(34) }, T785: { doneAt: ago(30), at: ago(6) }, T786: { doneAt: ago(26), at: ago(4) } };
s.progress.stages.T785.checks = { state: 'failed' };
const start = { T779: 52, T780: 41, T781: 18, T782: 9 };
for (const t of s.progress.started) if (start[t.id]) t.at = ago(start[t.id]);
for (const { id, at } of s.progress.started) s.holders[id] = holderOf(id, { stage: s.progress.stages[id], fact: s.progress.facts[id], started: at,
  wait: id === 'T780' ? blocked : null, held: id === 'T784' ? [{ codes: [id], back: { why: 'conflict', at: ago(8) } }] : [] });
s.waiting = { eng2: blocked };
s.inbox = { eng2: { kind: 'blocked', text: 'T780: ' + words, at: blocked.at } };
s.work.people = [s.work.people[0], ...Object.keys(s.progress.members).map(who => {
  const id = s.progress.members[who][0], t = s.progress.started.find(x => x.id === id);
  return { who, now: id + ': ' + t.text, since: t.at, next: [] };
})];
// T785's member is on another card by now: its opened card must still say why T785 stopped
s.progress.members.eng7 = ['T790'];
s.watch.people = Object.fromEntries(Object.keys(s.progress.members).map(who => [who, { state: 'active', lastSeen: ago(1), alive: true }]));
const want = { 1: ['T780', 'eng2 blocked · ' + words, 'Blocked · 12m'], 2: ['T784', 'Landing failed', 'Failed · 8m'], 3: ['T785', 'PR checks failed', 'Failed · 6m'] };

const file = `${out}/t836-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(s));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt } });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

try {
  await Promise.all([1440, 390].flatMap(width => ['dark', 'light'].map(async mode => {
    const phone = width === 390, where = `${width} ${mode}`;
    const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: mode });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(s.recordedAt));
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(url + '/?mode=' + mode + '&tab=project', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await mapUp(p);
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(3000);
    const shot = (frame, name = `${frame}-${mode}-${width}`) => (!only || only.includes(name)) && p.screenshot({ path: `${out}/${name}-${tag}.png` });

    if (!before) {
      // as painted: every station's ring, its lanes and its cars, red or not
      const drawn = await p.evaluate(() => {
        const paint = (e, of = 'stroke') => getComputedStyle(e)[of], map = document.querySelector('.flow-map > svg');
        const car = id => { const g = map.querySelector(`[data-chip="${id}"]`).closest('.train, .lane-chip'); return paint(g.querySelector('.car'), 'fill'); };
        const chip = id => paint(map.querySelector(`[data-chip="${id}"] > rect`));
        const chips = i => [...map.querySelectorAll(i === 1 ? '.train [data-chip]' : `[data-station="${i}"] .lane-chip [data-chip]`)].map(e => e.dataset.chip);
        return [1, 2, 3, 4].map(i => ({
          i, ring: paint(map.querySelector(`[data-station="${i}"] .ring`)), caption: map.querySelector(`[data-station="${i}"] .caption`).textContent,
          rails: [...map.querySelectorAll(i === 1 ? '.rail.branch' : `.rail.lane[data-lane="${i}"]`)].map(e => paint(e)),
          cards: chips(i).map(id => ({ id, car: car(id), chip: chip(id) })),
        }));
      });
      const stop = drawn[0].ring;
      for (const { i, ring, caption, rails, cards } of drawn) {
        if (!want[i]) { assert.notEqual(ring, stop, `${where}: station ${i} is red`); continue; }
        const [id, , says] = want[i];
        assert.equal(ring, stop, `${where}: station ${i} isn't red`);
        assert.equal(caption, says, where);
        assert.equal(rails.length, cards.length);
        cards.forEach((c, k) => assert.deepEqual([rails[k] === stop, c.car === stop, c.chip === stop], Array(3).fill(c.id === id), `${where}: ${c.id}'s lane, car, chip`));
      }
      console.log(where, 'each red station has one red lane, car and chip; the others are not red');
    }
    await shot('map');

    const chip = p.locator('.train [data-chip="T780"]');
    await look(p, 1, 2.9);
    await centre(p, chip.locator('> rect'));
    await p.waitForTimeout(700);
    if (!before) {
      assert.equal(await p.locator('.flow-map').getAttribute('data-level'), '2');
      const label = p.locator('.train:has([data-chip="T780"]) .member');
      // its time alone; no failed card's reason is on the map's lines (the designer, L-T836, T843)
      assert.equal(await label.textContent(), '12m', where);
      assert.deepEqual((await p.locator('.flow-map .member > text').allTextContents()).filter(t => /Blocked|failed/.test(t)), [], where);
      // the label is on the map, and meets no chip and no other label
      const meets = await p.evaluate(() => {
        const box = e => e.getBoundingClientRect(), mine = document.querySelector('.train:has([data-chip="T780"])'), a = box(mine.querySelector('.member > text'));
        return [...document.querySelectorAll('.flow-map .ticket > rect, .flow-map .member > text, .flow-map .station-label > text, .flow-map .ring')]
          .filter(e => !mine.querySelector('.member').contains(e)).filter(e => { const b = box(e); return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1; })
          .map(e => e.textContent || e.parentElement.dataset.chip || e.getAttribute('class'));
      });
      assert.deepEqual(meets, [], `${where}: the label meets something`);
      console.log(where, 'label:', await label.textContent());
    }
    await shot('lane');

    const peek = p.locator('[role="tooltip"][data-flow-peek="T780"]');
    await chip.locator('> rect').hover();
    await peek.locator('.card').waitFor();
    await p.waitForTimeout(500);
    if (!before) {
      assert.equal((await peek.innerText()).split(words).length, 2, `${where}: the preview has the words once`);
      const line = peek.locator('.flow-reason');
      assert.equal(await line.textContent(), want[1][1] + ' · 12\u00a0min');
      assert.ok(await line.evaluate(e => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth), `${where}: the reason is cut`);
      const left = e => { const r = document.createRange(); r.selectNodeContents(e); return Math.round(r.getBoundingClientRect().left); };
      assert.equal(await line.evaluate(left), await peek.locator('.title').first().evaluate(left), `${where}: the reason isn't in line with the title`);
      // it stays, also where it covers its chip (390): the pointer goes through it
      assert.equal(await peek.count() && await peek.evaluate(e => getComputedStyle(e).opacity), '1', `${where}: the preview closed under the pointer`);
      const b = await peek.boundingBox();
      assert.ok(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= (phone ? 844 : 900), `${where}: the preview is off the screen`);
    }
    if (mode === 'dark') await shot('peek');
    await p.mouse.move(5, 5);
    // a click or tap and one on its face open the card, which says why too: on a phone there is no hover
    if (!before) {
      await openCard(p, chip.locator('> rect'), phone);
      const card = p.locator('[role="dialog"][aria-modal="true"]');
      await card.waitFor();
      assert.ok((await card.innerText()).includes(words), `${where}: the opened card doesn't say why`);
      assert.equal(await card.locator('[data-stopped]').count(), 0, `${where}: the opened card says why twice`);
      await p.keyboard.press('Escape');
      await card.waitFor({ state: 'detached' });
      // the other failed cards: their previews, and the cards they open
      for (const i of [2, 3]) {
        const [id, says, caption] = want[i], face = p.locator(`.flow-map [data-chip="${id}"] > rect`), its = p.locator(`[role="tooltip"][data-flow-peek="${id}"]`);
        await look(p, i, 2.9);
        await centre(p, face);
        await p.waitForTimeout(700);
        await face.hover();
        await its.locator('.card').waitFor();
        await p.waitForTimeout(500);
        assert.equal(await its.locator('.flow-reason').textContent(), says, `${where}: ${id}'s preview`);
        if (i === 3 && !phone && mode === 'dark') await shot('', 'peek-t785-1440-dark');
        await p.mouse.move(5, 5);
        await openCard(p, face, phone);
        await card.waitFor();
        await p.waitForTimeout(500);
        assert.deepEqual(await card.locator('[data-stopped] > p').allTextContents(), [says, `${id} · ${caption.split(' · ')[1]} ago`], `${where}: ${id}'s opened card`);
        if (i === 2 && phone && mode === 'dark') await shot('', 'opened-t784-390-dark');
        await p.keyboard.press('Escape');
        await card.waitFor({ state: 'detached' });
      }
      console.log(where, 'the reason: in each failed card\'s preview and opened card, not on the map');
    }
    if (!before) for (const i of [1, 2, 3]) {
      await details(p, i);
      // T1064: its row says the status alone; the reason is in the card it opens, read above
      assert.deepEqual([await p.locator(`.flow-panel [data-row="${want[i][0]}"]`).count(), await p.locator('.flow-panel .flow-reason').count()], [1, 0], `${where}: station ${i}'s details`);
      await p.getByRole('button', { name: 'Close details' }).click();
    }
    await p.close();
  })));
} finally {
  await browser.close();
  server.kill();
}
