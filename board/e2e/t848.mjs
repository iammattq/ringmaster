// T848: Build and Deploy opens on the Flow map, not the Kanban, at every width. Run from board/ on the PC (t848-pc.sh, which
// builds main's board too): node e2e/t848.mjs <main's dist> [--check]
// Pairs, dark, a fresh load: load-{1440,390}-{before,after}.png. `--check` takes no pictures.
// Checks at 1440 and 390: the map and the Flow tab on a fresh load, no painted frame with the Kanban on the way (main's, by
// the same watch, has them); Kanban's tab switches and Flow's goes back; a reload opens Flow whatever was picked; the Kanban
// by its tab stands where main's does at load, and so do Knowledge and Ideas' panes after the map; and what else opens the
// board opens what it did: ?tab=idea, ?tab=metrics, the ?open= link of a decide, a look and a run.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, pictures = !process.argv.includes('--check');
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7'], ['landing', 'eng9']]);
const file = out + '/t848-state.json';
fs.writeFileSync(file, JSON.stringify(state));
const servers = [];
async function serve(dist) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0];
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let failed = 0;
const check = (where, what, fn) => { try { fn(); console.log(`ok ${where}: ${what}`); } catch (e) { failed++; console.log(`FAIL ${where}: ${what}: ${e.message.split('\n').slice(0, 8).join(' ')}`); } };

/** From the first frame on: what each painted frame shows, as [the views seen, the selected tab], repeats left out. */
const watch = () => {
  window.__frames = [];
  const look = () => {
    const seen = q => !!document.querySelector(q)?.checkVisibility();
    const now = [seen('.flow-map') && 'Flow', (seen('[data-release]') || seen('[data-kanban-strip]') || seen('main.rm-shell[data-shell="project"]') || seen('[data-pills]')) && 'Kanban'].filter(Boolean).join('+') || '-';
    const tab = document.querySelector('[data-flow-switch] [aria-selected=true]')?.textContent ?? '-';
    if (window.__frames.at(-1) !== now + ' ' + tab) window.__frames.push(now + ' ' + tab);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};
async function loaded(p) {
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
}
async function open(url, width, query = '', motion = 'reduce') {
  const phone = width < 768;
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: motion });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL ${width} ${query}: ${e.message}`); });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.addInitScript(watch);
  await p.goto(`${url}/?mode=dark${query}`, { waitUntil: 'networkidle' });
  await loaded(p);
  return p;
}
const shown = p => p.evaluate(() => ({
  map: !!document.querySelector('.flow-map')?.checkVisibility(), kanban: !!document.querySelector('[data-release]')?.checkVisibility(),
  tab: document.querySelector('[data-flow-switch] [aria-selected=true]')?.textContent ?? null, view: document.querySelector('[data-shape]').dataset.view, y: scrollY,
}));
const FLOW = { map: true, kanban: false, tab: 'Flow', view: 'project', y: 0 }, KANBAN = { map: false, kanban: true, tab: 'Kanban', view: 'project', y: 0 };
/** Every element drawn under the switch but the map: where it is, and its words; and the panes' height. */
const panes = p => p.evaluate(() => {
  const root = document.querySelector('main.rm-shell') ?? document.querySelector('[data-pills]').parentElement;
  return { pane: root.style.getPropertyValue('--rm-pane-h'), page: document.documentElement.scrollHeight, wide: document.documentElement.scrollWidth,
    list: [root, ...root.querySelectorAll('*')].filter(e => e.checkVisibility()).map(e => {
      const b = e.getBoundingClientRect();
      return [e.tagName, [b.x, b.y, b.width, b.height].map(n => Math.round(n * 2) / 2).join(' '), e.children.length ? '' : e.textContent.slice(0, 40)].join(' | ');
    }) };
});
const same = (a, b) => {
  assert.ok(b.list.length > 30, `only ${b.list.length} elements to compare`);
  const { list, ...rest } = a, { list: was, ...before } = b, off = was.flatMap((l, i) => (l === list[i] ? [] : [`${l} is now ${list[i]}`]));
  assert.deepEqual({ ...rest, n: list.length, off: off.slice(0, 4) }, { ...before, n: was.length, off: [] });
};

try {
  const url = { before: await serve(process.argv[2]), after: await serve('dist') };
  await Promise.all([1440, 390].flatMap(width => {
    const phone = width < 768, press = (p, name) => { const t = p.getByRole('tab', { name, exact: true }); return phone ? t.tap() : t.click(); };
    const both = (query, motion) => Promise.all(['before', 'after'].map(side => open(url[side], width, query, motion)));
    return [
      // a fresh load, with motion as most have it: the pair, and every frame on the way
      async () => {
        const [b, a] = await both('', 'no-preference');
        await Promise.all([a, b].map(p => p.waitForTimeout(2500)));
        const got = await shown(a), was = await shown(b), frames = await a.evaluate(() => window.__frames), control = await b.evaluate(() => window.__frames);
        console.log(width, 'frames', JSON.stringify(frames), 'main', JSON.stringify(control));
        check(width, 'a fresh load shows the map, its tab selected', () => assert.deepEqual(got, FLOW));
        check(width, 'no painted frame shows the Kanban or its tab selected', () => { assert.ok(frames.includes('Flow Flow')); assert.deepEqual(frames.filter(f => /Kanban/.test(f)), []); });
        check(width, 'the watch sees main\'s Kanban', () => { assert.deepEqual(was, KANBAN); assert.ok(control.includes('Kanban Kanban')); });
        // between For you's nudges (T798: the first 0.7 s of every 7), so the pair shows the button alike
        if (pictures) await Promise.all([a, b].map(p => p.waitForFunction(() => document.querySelector('.fy-floating').getAnimations({ subtree: true }).filter(a => a.animationName?.startsWith('fy-nudge')).every(a => {
          const at = (a.currentTime - a.effect.getTiming().delay) % 7000;
          return at > 1000 && at < 6000;
        }))));
        if (pictures) for (const [p, side] of [[b, 'before'], [a, 'after']]) await p.screenshot({ path: `${out}/load-${width}-${side}.png` });
        await a.close(); await b.close();
      },
      // the tabs, a reload, and the Kanban's and the Ideas' places beside main's
      async () => {
        const [b, a] = await both('');
        await press(a, 'Kanban');
        await a.mouse.move(0, 0);
        await a.waitForTimeout(1200);
        const kanban = await shown(a), [now, main] = [await panes(a), await panes(b)];
        check(width, 'Kanban\'s tab switches to it', () => assert.deepEqual(kanban, KANBAN));
        check(width, 'the Kanban stands where main\'s does at load', () => same(now, main));
        await press(a, 'Flow');
        await a.waitForTimeout(1200);
        const back = await shown(a);
        check(width, 'Flow\'s tab goes back', () => assert.deepEqual(back, FLOW));
        // from the map to Knowledge and Ideas: the panes measured only now
        for (const p of [a, b]) { await press(p, 'Knowledge and Ideas'); await p.waitForSelector('[data-shape][data-view="idea"]'); await p.mouse.move(0, 0); await p.waitForTimeout(1500); }
        const [ideas, wasIdeas] = [await panes(a), await panes(b)];
        check(width, 'Knowledge and Ideas after the map as after main\'s Kanban', () => { if (!phone) assert.match(ideas.pane, /^[1-9]\d*(\.\d+)?px$/); same(ideas, wasIdeas); });
        await press(a, 'Build and Deploy');
        await a.waitForSelector('[data-shape][data-view="project"]');
        await a.waitForTimeout(1200);
        const again = await shown(a);
        check(width, 'Build and Deploy keeps the tab picked within the visit', () => assert.deepEqual(again, FLOW));
        await press(a, 'Kanban');
        await press(a, 'Knowledge and Ideas');
        await a.waitForSelector('[data-shape][data-view="idea"]');
        await a.waitForTimeout(800);
        await press(a, 'Build and Deploy');
        await a.waitForSelector('[data-shape][data-view="project"]');
        await a.waitForTimeout(1200);
        const kept = await shown(a);
        check(width, '… the Kanban too', () => assert.deepEqual([kept.map, kept.kanban, kept.tab], [false, true, 'Kanban']));
        await a.reload({ waitUntil: 'networkidle' });
        await loaded(a);
        const reloaded = await shown(a);
        check(width, 'a reload with the Kanban picked opens Flow', () => assert.deepEqual(reloaded, FLOW));
        await a.close(); await b.close();
      },
      // the other ways in
      async () => {
        for (const view of ['idea', 'metrics']) {
          const [b, a] = await both('&tab=' + view), [now, was] = [await shown(a), await shown(b)];
          check(width, `?tab=${view} opens it, as on main`, () => { assert.equal(was.view, view); assert.deepEqual(now, was); assert.equal(now.map, false); });
          if (view === 'idea') { const [x, y] = [await panes(a), await panes(b)]; check(width, '… its panes as main\'s', () => same(x, y)); }
          await a.close(); await b.close();
        }
        const over = [];
        for (const id of ['decide', 'look', 'run'].map(k => state.queue[k][0].id)) {
          const pages = await both('&open=' + id);
          const [b, a] = await Promise.all(pages.map(p => p.evaluate(() => ({ view: document.querySelector('[data-shape]').dataset.view, said: [...document.querySelectorAll('[role=dialog]')].filter(e => e.checkVisibility()).map(e => e.innerText).filter(Boolean), stack: document.querySelector('.fy-bar')?.getAttribute('aria-expanded') ?? null, at: document.querySelector('.fy-deck-card[data-depth="0"] [data-stack-card]')?.getAttribute('data-stack-card') ?? null }))));
          console.log(width, 'open', id, JSON.stringify({ ...b, said: b.said.map(s => s.slice(0, 60)) }));
          check(width, `?open=${id} opens what it does on main`, () => { assert.ok(b.said.length, 'main opens nothing'); assert.deepEqual(a, b); });
          over.push(a.view);
          await Promise.all(pages.map(p => p.close()));
        }
        check(width, 'one of them opens over Build and Deploy, on the map', () => assert.ok(over.includes('project'), String(over)));
      },
    ].map(run => run());
  }));
  // the checks' own helper: either view by name, on a build that opens on Flow and one that opens on the Kanban
  for (const side of ['before', 'after']) {
    const p = await open(url[side], 1440), got = [];
    for (const name of ['Kanban', 'Kanban', 'Flow', 'Flow', 'Kanban']) { await show(p, name); got.push((await shown(p)).tab); }
    check(side, 'show() opens the view named', () => assert.deepEqual(got, ['Kanban', 'Kanban', 'Flow', 'Flow', 'Kanban']));
    await p.close();
  }
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  fs.rmSync(file, { force: true });
}
console.log(failed ? `${failed} failed` : 'all checks pass');
if (failed) process.exitCode = 1;
