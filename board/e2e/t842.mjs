// T842: no landing notice sits over the Flow map, whatever the landing says: a round, a wait, a send-back, "Landed …", a
// pause. The map fits as it does with none, and Landing CI's details have the whole line. "History unavailable" keeps the
// corner, clear of the stations without room of its own.
// Run from board/ after pnpm build, on the PC (t842-pc.sh). `--before` (FIXTURE_DIST: the base's build) takes the before
// frames and asserts nothing; `--check` takes no pictures. Frames, dark, under a long "Landed … (a flake on the way: …)" line, each {before,after}:
//   map-1440, map-390           the map at rest
//   details-1440, details-390   Landing CI's details open
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, details, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
// as core/landing-line.mjs writes them
const flakes = ['board-server', 'mailbox-heavy', 'harness-core-suite', 't517-landing', 't532-paused', 't608-watch', 't658-version-gate', 't762-pause', 't790-flow'];
const landed = `Landed T847 (a flake on the way: ${flakes.map(f => `test/${f}.test.ts`).join(', ')})`;
const lines = {
  landed, none: null,
  running: 'Landing: T847, T848, T849 tested together · 6 of about 11 min',
  waiting: 'Landing: T847 waits for its PR\'s checks or the next round',
  back: 'T848 sent back: 2 tests failed (the queue keeps its order; a held card waits)',
  paused: 'Landing paused: nothing lands until T648 · 3 cards wait',
};
const state = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'], ['review', undefined, 'pm'],
  ['checks', 'eng7'], ['landing', 'eng9']]);
const servers = [];
async function serve(name) {
  const file = `${out}/t842-${name}-${tag}.json`;
  fs.writeFileSync(file, JSON.stringify({ ...state, landing: lines[name] }));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  return url;
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

async function open(url, width, height, offline = false) {
  const phone = width <= 390;
  const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.route('**/api/flow*', r => offline ? r.fulfill({ status: 503, body: '' }) : r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await p.mouse.move(5, 5);
  await p.waitForTimeout(2500);
  return p;
}
async function shot(p, frame) {
  if (process.argv.includes('--check')) return;
  // between For you's nudges (T798: the first 0.7 s of every 7), so a pair shows the bar alike
  await p.waitForFunction(() => document.querySelector('.fy-floating').getAnimations({ subtree: true }).filter(a => a.animationName?.startsWith('fy-nudge')).every(a => {
    const at = (a.currentTime - a.effect.getTiming().delay) % 7000;
    return at > 1000 && at < 6000;
  }));
  await p.screenshot({ path: `${out}/${frame}-${tag}.png` });
}
/** Where the map is drawn, and what is in it beside the drawing. */
const measure = p => p.evaluate(() => {
  const map = document.querySelector('.flow-map'), svg = map.querySelector(':scope > svg'), { a, e, f } = svg.getScreenCTM();
  const n = v => +v.toFixed(2), boxes = [...map.querySelectorAll('.stop .ring')].map(r => r.getBoundingClientRect());
  return { fit: [a, e, f].map(n), head: n(boxes.reduce((t, b) => Math.min(t, b.top), Infinity) - map.getBoundingClientRect().top),
    rings: boxes.map(b => [n(b.left), n(b.top), n(b.width)]), pad: getComputedStyle(svg).paddingTop,
    over: [...map.children].filter(c => c !== svg && c.className !== 'flow-arrange').map(c => c.className), words: map.innerText + [...map.querySelectorAll('text')].map(t => t.textContent).join('\n') };
});

try {
  const names = before ? ['landed'] : Object.keys(lines);
  const urls = Object.fromEntries(await Promise.all(names.map(async name => [name, await serve(name)])));
  for (const [width, height] of before ? [[1440, 900], [390, 844]] : [[1440, 900], [390, 844], [1024, 768], [375, 667]]) {
    const seen = {};
    await Promise.all(names.map(async name => {
      const p = await open(urls[name], width, height), m = seen[name] = await measure(p), at = `${width}x${height} ${name}`;
      console.log(tag, at, JSON.stringify({ fit: m.fit, head: m.head, pad: m.pad, over: m.over }));
      const framed = name === 'landed' && (width === 1440 || width === 390);
      if (framed) await shot(p, 'map-' + width);
      if (!before) {
        assert.deepEqual(m.over, [], at + ': something over the map');
        assert.equal(m.pad, '0px', at + ': room kept at the top');
        if (lines[name]) assert.ok(!m.words.includes(lines[name]), at + ': the line is on the map');
      }
      if (lines[name]) {
        await details(p, 4);
        const said = p.locator('.flow-panel-body > p').first();
        if (!before) {
          assert.equal(await said.textContent(), lines[name], at + ': the details');
          assert.ok(await said.evaluate(e => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1), at + ': the details cut the line');
          assert.deepEqual((await measure(p)).over, ['flow-panel'], at + ': something beside the details');
        }
        if (framed) await shot(p, 'details-' + width);
      }
      await p.close();
    }));
    if (!before) for (const name of names) assert.deepEqual([seen[name].fit, seen[name].rings], [seen.none.fit, seen.none.rings], `${width}x${height} ${name}: not the fit with no landing line`);
  }
  // offline: the history's short line, with no room kept for it
  if (!before) await Promise.all([[320, 568], [360, 740], [390, 844], [768, 1024], [1024, 500], [1024, 768], [1440, 900]].map(async ([width, height]) => {
    const p = await open(urls.landed, width, height, true);
    const got = await p.evaluate(() => {
      const a = document.querySelector('.flow-corner').getBoundingClientRect();
      const parts = [...document.querySelectorAll('.flow-map .ring, .flow-map .station-label > text')].map(e => ({ what: e.textContent || 'a ring', b: e.getBoundingClientRect() }))
        .filter(({ b }) => b.left < a.right && a.left < b.right);
      return { said: document.querySelector('.flow-corner').textContent, box: [a.left, a.top, a.right, a.bottom].map(Math.round), clear: +Math.min(...parts.map(({ b }) => b.top - a.bottom)).toFixed(1), under: parts.length };
    });
    console.log(tag, `${width}x${height} offline`, JSON.stringify(got));
    assert.equal(got.said, 'History unavailable');
    assert.ok(got.clear > 0, `${width}x${height}: the history's line covers a station`);
    // on the computer the line goes to the side the details aren't (the phone's: t839.mjs)
    if (width >= 1024 && height >= 768) for (const [station, left] of [[1, false], [4, true]]) {
      await details(p, station);
      const [line, panel, side] = await p.evaluate(() => {
        const at = e => { const b = document.querySelector(e).getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; };
        return [at('.flow-corner'), at('.flow-panel'), document.querySelector('.flow-panel').hasAttribute('data-left')];
      });
      console.log(tag, `${width}x${height} offline, station ${station}'s details`, JSON.stringify({ line, panel }));
      assert.equal(side, left, `station ${station}'s details are on the other side`);
      assert.ok(left ? line[0] >= panel[1] && line[1] <= width : line[0] >= 0 && line[1] <= panel[0], `${width}x${height}: station ${station}'s details cover the history's line`);
      await p.locator('.flow-close').click();
      await p.waitForSelector('.flow-panel', { state: 'detached' });
    }
    await p.close();
  }));
  console.log(tag, 'ok');
} finally {
  await browser.close();
  for (const s of servers) s.kill();
}
