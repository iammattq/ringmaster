// T843: a lane on the Flow map says a card's time beside its chip and nothing else; the title, and why it stopped, are in its preview.
// Run from board/ after pnpm build, on the PC (t843-pc.sh). `--before` (FIXTURE_DIST: the base's build) only takes the
// before frames, with the same board, clock, sizes and steps. Frames, dark:
//   lanes-{1440,390}-{before,after}   Building's and Review's lanes; on the phone Building's
//   review-390-after                  the phone's Review lanes
//   preview-1440-after                a stopped card's preview on hover, over its lane
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { holderOf } from '../../core/board/holder.mjs';
import { board, centre, look } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';

// the designer's picture: four in Building, four in Review, from minutes to a day and more; T780 is blocked
const s = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['building', 'eng4'],
  ['review', 'eng5', 'pm'], ['review', 'eng6', 'pm'], ['review', 'eng7', 'pm'], ['review', 'eng8', 'pm'], ['checks', 'eng9'], ['landing', 'eng10']]);
const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
const titles = ['Study: design the Release page', 'The text on flow doesn’t need the details', 'Why does the page have a gap at its end', 'Building shows a red ring', 'Cards move along the map',
  'Free pan and zoom on the map', 'The Prod station names its version', 'No empty space under the map', 'The landing line in the corner', 'A Release button at its station'];
const minutes = [589, 12, 84, 40, 107, 24, 1605, 5, 9, 63];
const says = ['9h 49m', '12m', '1h 24m', '40m', '1h 47m', '24m', '1d 2h', '5m', '9m', '1h 3m'];
const words = 'the PC is down, so its browser check can’t run';
const blocked = { kind: 'blocked', text: words, at: ago(12) };
s.progress.facts = {};
for (const [i, t] of s.progress.started.entries()) {
  Object.assign(t, { text: titles[i], at: ago(minutes[i]) });
  const item = s.inReview.find(x => x.id === t.id);
  if (item) { item.text = t.text; s.progress.facts[t.id] = { doneAt: t.at }; }
  s.holders[t.id] = holderOf(t.id, { stage: s.progress.stages[t.id], fact: s.progress.facts[t.id], started: t.at, wait: t.id === 'T780' ? blocked : null }) ?? { ...s.holders[t.id], at: t.at };
}
s.waiting = { eng2: blocked };
// each member's own work, which the opened card takes its title from
s.work.people = [s.work.people[0], ...Object.entries(s.progress.members).map(([who, [id]]) => {
  const t = s.progress.started.find(x => x.id === id);
  return { who, now: id + ': ' + t.text, since: t.at, next: [] };
})];
s.watch.people = Object.fromEntries(Object.keys(s.progress.members).map(who => [who, { state: 'active', lastSeen: ago(1), alive: true }]));

const file = `${out}/t843-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(s));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt } });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

try {
  await Promise.all([1440, 390].map(async width => {
    const phone = width === 390, height = phone ? 844 : 900;
    const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(s.recordedAt));
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
    await p.locator('[data-flow-switch]').click();
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(3000);
    const frames = before ? ['lanes-1440', 'lanes-390'] : ['lanes-1440', 'lanes-390', 'review-390', 'preview-1440'];
    const shot = async frame => { if (frames.includes(`${frame}-${width}`)) await p.screenshot({ path: `${out}/${frame}-${width}-${tag}.png` }); };
    // every lane's words by card, whether they show at this zoom or not
    const labels = () => p.evaluate(() => [...document.querySelectorAll('.flow-map .train, .flow-map .lane-chip')]
      .map(g => [g.querySelector('[data-chip]').dataset.chip, g.querySelector('.member > text')?.textContent ?? '']));
    const lanes = async () => Object.fromEntries(await labels());
    const want = Object.fromEntries(says.map((t, i) => ['T' + (779 + i), t]));
    const check = async where => { if (!before) assert.deepEqual(await lanes(), want, `${width} ${where}`); };
    // a time's own ground holds it, and it meets no chip, name, ring, station name or other time
    const apart = async where => {
      if (before) return;
      const bad = await p.evaluate(() => {
        const box = e => e.getBoundingClientRect(), all = [...document.querySelectorAll('.flow-map .member')];
        const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
        const others = [...document.querySelectorAll('.flow-map .ticket > rect, .flow-map .who > text, .flow-map .member > text, .flow-map .station-label > text, .flow-map .stop .compact, .flow-map .ring')];
        return all.flatMap(m => {
          const text = m.querySelector('text'), t = box(text), g = box(m.querySelector('rect')), side = t.height > t.width;
          const held = side ? t.top >= g.top && t.bottom <= g.bottom : t.left >= g.left && t.right <= g.right;
          return [...held ? [] : [text.textContent + ' is wider than its ground'], ...others.filter(e => e !== text && over(t, box(e))).map(e => text.textContent + ' × ' + (e.textContent || e.getAttribute('class') || e.parentElement.dataset.chip))];
        });
      });
      assert.deepEqual(bad, [], `${width} ${where}`);
    };
    await check('the full map');
    // from the full map each time: a pinch needs its station on screen
    const go = async (i, scale) => { await p.getByRole('button', { name: 'Home', exact: true }).click(); await p.waitForTimeout(800); await look(p, i, scale); };

    await look(p, phone ? 1 : 2, 2.7);
    if (phone) await centre(p, p.locator('.train [data-chip="T781"] > rect'));
    await p.waitForTimeout(700);
    await check('Building and Review');
    await apart('Building and Review');
    if (!before) assert.equal(await p.locator('.train:has([data-chip="T779"]) .member').evaluate(e => getComputedStyle(e).opacity), '1', 'the times show');
    await shot('lanes');

    const face = p.locator('.train [data-chip="T780"] > rect'), peek = p.locator('[role="tooltip"][data-flow-peek="T780"]');
    await face.hover();
    await peek.locator('.card').waitFor();
    await p.waitForTimeout(500);
    if (!before) {
      const text = await peek.innerText();
      assert.ok(text.includes(titles[1]), `${width}: the preview lost the title: ${text}`);
      assert.ok(text.includes(words), `${width}: the preview lost the reason: ${text}`);
    }
    await shot('preview');
    await p.mouse.move(5, 5);
    if (!before) {
      // a tap or click still opens the card, which has the title too
      await (phone ? face.tap() : face.click());
      const card = p.locator('[role="dialog"][aria-modal="true"]');
      await card.waitFor();
      const opened = await card.innerText();
      assert.ok(opened.includes(titles[1]), `${width}: the opened card has no title: ${opened}`);
      await p.keyboard.press('Escape');
      await card.waitFor({ state: 'detached' });
    }

    if (phone) {
      await go(2, 2.7);
      await centre(p, p.locator('.lane-chip [data-chip="T784"] > rect'));
      await p.waitForTimeout(700);
      await check('Review');
      await shot('review');
    }
    for (const [i, scale] of [[3, 1.7], [4, 4]]) { await go(i, scale); await check(`station ${i} at ${scale}`); await apart(`station ${i} at ${scale}`); }
    if (!before) {
      const own = await lanes();
      await p.getByRole('button', { name: 'Compare 10 members' }).click();
      await p.waitForTimeout(600);
      const ten = (await labels()).map(x => x[1]); // by lane, not card: its samples have the same IDs at each station
      assert.ok(ten.length === 34 && ten.some(Boolean) && ten.every(t => !t || says.includes(t)), `${width}: the 10-member view says ${ten}`);
      console.log(width, 'lanes:', Object.entries(own).map(x => x.join(' ')).join(' | '), '; the title and the reason are in the preview');
    }
    await p.close();
  }));
} finally {
  await browser.close();
  server.kill();
}
