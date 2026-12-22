// T829's last step: the Flow map's text, a step smaller too. The branch's build beside its base's on the same board, every
// element of the map one against the other: words drawn on the map are 7/8 of what they were and reach nowhere they
// didn't, the bar's and the details panel's are one size down the scale, and rings, rails, chips, spacing are the same.
// Run from board/ on the PC: node e2e/t829-flow.mjs <the base's dist>   (t829-pc.sh <base> flow builds both)
// Pairs: {map,zoomed}-<width>-{before,after}.png, zoomed with Building's details open. `--check` takes no pictures.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { board, flip, look } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, pictures = !process.argv.includes('--check');
const s = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'], ['review', undefined, 'pm'], ['checks', 'eng7'], ['landing', 'eng9']]);
const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
// T780 is blocked: its reason in its preview and its row. T781 was sent back: the map's list and its badge. A long title folds.
const reason = { kind: 'blocked', text: 'the PC is down, so its browser check can’t run', at: ago(12) };
s.waiting = { eng2: reason };
s.holders.T780 = { kind: 'blocked', who: 'eng2', lead: 'Blocked', at: reason.at, text: reason.text };
s.inbox = { eng2: { kind: 'blocked', text: 'T780: ' + reason.text, at: reason.at } };
s.progress.started[2].text = 'Assign team members to their projects by role, by the hours each has left this month and by who worked on the project before, and say why each one was picked, in one line';
s.landing = 'Next: T785';
// v0.35.0 in production, v0.36.0 waiting to go out
s.releases.deploy = { next: { version: 'v0.36.0', command: 'ringmaster release deploy v0.36.0' }, versions: { 'v0.35.0': { deployedAt: ago(4000) } } };
const feed = { cards: { T781: { backs: [{ at: ago(30), why: 'review', notice: null }], queue: [], rounds: [] } }, last: { at: ago(50), outcome: 'landed' } };
const notes = '# v0.35.0\n\n## Features\n\n- Level select remembers the last level\n- Source tiles pulse\n';

const file = out + '/t829-flow.json';
fs.writeFileSync(file, JSON.stringify(s));
const serve = async dist => {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt, FIXTURE_PULSE_MS: '0' } });
  server.stderr.pipe(process.stderr);
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
};
const sides = { before: await serve(process.argv[2]), after: await serve('dist') };
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

const press = async (p, name) => { await p.getByRole('button', { name, exact: true }).click(); await p.waitForTimeout(500); };
const details = i => async p => {
  await p.locator(`[data-station="${i}"] .ring`).evaluate(e => e.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await p.waitForSelector('.flow-panel');
  if (i === 8) await p.waitForSelector('[data-notes="ready"]');
  await p.locator('.flow-panel details').evaluateAll(l => l.forEach(d => { d.open = true; }));
  await p.waitForTimeout(400);
};
// [view, steps, a picture?]
const VIEWS = [
  ['map', async () => {}, true],
  ['zoomed', async p => { await press(p, 'Zoom in'); await details(1)(p); }, true],
  ['compare', async p => { await p.getByRole('button', { name: /^Compare \d+ members$/ }).click(); await p.waitForTimeout(500); }],
  ['deep', async p => { await look(p, 1, 2.8); }],
  ...[4, 5, 6, 7, 8].map(i => ['details ' + i, details(i)]),
  ['preview', async p => { await look(p, 1, 2.8); await p.locator('.train [data-chip="T780"]').hover(); await p.waitForSelector('.flow-peek-card .flow-reason'); }],
];

const read = () => {
  const num = v => Math.round(parseFloat(v) * 100) / 100 || 0, list = [];
  const own = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join(' ').trim();
  for (const root of document.querySelectorAll('.rm-flow, .flow-peek-card')) for (const e of [root, ...root.querySelectorAll('*')]) {
    const c = getComputedStyle(e), r = e.getBoundingClientRect(), text = own(e), drawn = !!e.closest('.flow-map > svg');
    list.push({ name: e.tagName.toLowerCase() + (e.getAttribute('class') ? '.' + e.getAttribute('class').trim().split(/\s+/).slice(0, 3).join('.') : ''), text: text.slice(0, 50), drawn,
      size: text && e.tagName !== 'title' ? num(c.fontSize) : null, box: [r.left, r.top, r.right, r.bottom].map(num), shape: drawn && /^(rect|circle|path)$/.test(e.tagName),
      // sized by the board's own classes, which stepped down with the rest of the board
      shared: !e.closest('.flow-notes, .flow-reason') && !!e.closest('[class*="type-"], .flow-version-head button, [data-deploy], .flow-peek-card'),
      glyph: e.matches('.flow-close, .flow-camera button:not(:nth-child(2))'),
      // an `auto` side margin takes what the words leave
      space: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom', ...(e.matches('.flow-scale, .flow-pill') ? [] : ['marginLeft', 'marginRight']), 'rowGap', 'columnGap'].map(k => num(c[k])).join(' '),
      cut: !!text && !drawn && c.display !== 'inline' && (e.scrollWidth - e.clientWidth > 1 || e.scrollHeight - e.clientHeight > 1 && /hidden|clip/.test(c.overflowY)) });
  }
  return { list, wide: document.documentElement.scrollWidth - innerWidth, unit: document.querySelector('.flow-map > svg').getScreenCTM().a };
};
// levain's scale; a size off it goes to the next one down, 10 px is the least
const SCALE = [10, 12, 14, 16, 20, 24, 28], step = v => SCALE.filter(n => n < v).at(-1) ?? 10;

let failed = 0;
const tally = { map: {}, page: {} };
const fail = (where, what, list) => { if (!list.length) return; failed++; console.log(`FAIL ${where}: ${what} (${list.length})`); [...new Set(list)].slice(0, 12).forEach(l => console.log('     ' + l)); };
// three views at a time at each width
const jobs = [1440, 390].flatMap(width => [0, 1, 2].map(k => [width, VIEWS.filter((_, i) => i % 3 === k)]));
await Promise.all(jobs.map(async ([width, views]) => {
  const phone = width === 390;
  for (const [view, steps, picture] of views) {
    if (phone && view === 'preview') continue; // a tap opens the card there
    const where = view + ' ' + width;
    try {
      const [a, b] = await Promise.all(['before', 'after'].map(async side => {
        // 1x but for a picture: at 2x a test's pinch counts for half, and `look` falls short
        const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: picture ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: 'reduce' });
        p.setDefaultTimeout(10000);
        p.on('pageerror', e => { failed++; console.log(`FAIL ${where} ${side}: ${e.message}`); });
        await p.route('**/api/flow*', r => r.fulfill({ json: feed }));
        await p.route('**/api/knowledge*', r => r.fulfill({ contentType: 'text/plain; charset=utf-8', body: notes }));
        await p.clock.setFixedTime(new Date(s.recordedAt));
        await p.goto(sides[side].url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
        await p.waitForSelector('#rm-startup', { state: 'detached' });
        await flip(p);
        await p.waitForSelector('.flow-map .stop');
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(1500);
        await steps(p);
        if (view !== 'preview') await p.mouse.move(5, 5);
        await p.waitForTimeout(600);
        if (picture && pictures) await p.screenshot({ path: `${out}/${view}-${width}-${side}.png` });
        const got = await p.evaluate(read);
        await p.close();
        return got;
      }));
      if (a.list.length !== b.list.length) fail(where, 'not the same page', [`${a.list.length} elements before, ${b.list.length} after`]);
      const both = b.list.map((n, i) => [a.list[i], n]).filter(([o]) => o), line = (o, n, x) => `${n.name} "${n.text}" ${x}`;
      fail(where, 'not the same page', both.filter(([o, n]) => o.name !== n.name || o.text !== n.text).map(([o, n]) => `${o.name} "${o.text}" / ${n.name} "${n.text}"`));
      const words = both.filter(([o, n]) => o.size && n.size), drawn = words.filter(([, n]) => n.drawn), page = words.filter(([, n]) => !n.drawn && !n.shared);
      for (const [o, n] of [...drawn, ...page]) { const t = tally[n.drawn ? 'map' : 'page'], k = `${o.size} → ${n.size}${n.glyph ? ' glyph' : ''}`; t[k] = (t[k] ?? 0) + 1; }
      fail(where, 'a word on the map not 7/8 of its size', drawn.filter(([o, n]) => n.size / o.size < .855 || n.size / o.size > .885).map(([o, n]) => line(o, n, `${o.size} → ${n.size}`)));
      fail(where, 'a word on the map reaches further than it did', drawn.filter(([o, n]) => n.box[0] < o.box[0] - .6 || n.box[1] < o.box[1] - .6 || n.box[2] > o.box[2] + .6 || n.box[3] > o.box[3] + .6).map(([o, n]) => line(o, n, `${o.box} → ${n.box}`)));
      fail(where, 'text not one size smaller', page.filter(([o, n]) => n.size !== (n.glyph ? o.size : step(o.size))).map(([o, n]) => line(o, n, `${o.size} → ${n.size}`)));
      fail(where, 'the board’s own text changed', words.filter(([o, n]) => !n.drawn && n.shared && o.size !== n.size).map(([o, n]) => line(o, n, `${o.size} → ${n.size}`)));
      fail(where, 'spacing changed', both.filter(([o, n]) => o.space !== n.space).map(([o, n]) => line(o, n, `${o.space} → ${n.space}`)));
      fail(where, 'a ring, rail or chip moved or changed size', both.filter(([o, n]) => n.shape && n.box.some((v, i) => Math.abs(v - o.box[i]) > .6)).map(([o, n]) => line(o, n, `${o.box} → ${n.box}`)));
      fail(where, 'words newly cut off', both.filter(([o, n]) => n.cut && !o.cut).map(([o, n]) => line(o, n, '')));
      if (b.wide > 0) fail(where, 'the page scrolls sideways', [b.wide + ' px']);
      if (view === 'map') {
        const on = q => words.filter(([, n]) => n.drawn).find(([, n]) => q(n)).map(e => +(e.size * a.unit).toFixed(1)).join(' → ');
        console.log(`${where}, on the screen: a name ${on(n => n.text === 'Queued' && !n.name.includes('compact'))}, a caption ${on(n => n.name.includes('caption'))}, a count ${on(n => n.name.includes('count'))} px`);
      }
      console.log(`${where}: ${drawn.length} words on the map, ${page.length} in the bar and panel, ${both.length} elements compared`);
    } catch (e) { failed++; console.log(`FAIL ${where}: ${e.message.split('\n').slice(0, 4).join(' ')}`); }
  }
}));
for (const [name, t] of Object.entries(tally)) console.log(name + ':', Object.entries(t).sort((x, y) => parseFloat(x[0]) - parseFloat(y[0])).map(([k, n]) => `${k} (${n})`).join(', '));
await browser.close();
for (const { server } of Object.values(sides)) server.kill();
console.log(failed ? `FAILED: ${failed}` : 'PASS');
process.exit(failed ? 1 : 0);
