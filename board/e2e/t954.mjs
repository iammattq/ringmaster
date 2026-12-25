// T954: the PM's strip with no PM running, and Start the PM from it. Run from board/ on the PC (t954-pc.sh, which builds
// main's board and this one). `--before` (FIXTURE_DIST: main's build) takes main's side of down and panel alone.
//   down         no PM running, one that has logged before        starting     its window open, the PM not up yet
//   no-terminal  pressed on a machine with no terminal set        first        a project whose PM has never run (dark)
//   unheard      pressed, and no reply came back (390 dark, 1440 light)
//   panel        the Flow map's PM panel, no PM running (dark, 1440)
// <frame>-<width>-<mode>-{before,after}.png, 390 and 1440. Named frames after the flags: those alone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), side = before ? 'before' : 'after', only = process.argv.slice(2).filter(a => !a.startsWith('--'));
const base = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5']]), T0 = Date.parse(base.recordedAt), ago = s => new Date(T0 - s * 1000).toISOString();
const log = [['reviewing', 'Reviewing the export guide'], ['merged', 'Merged T825: the release window opens again'], ['started', 'Started T829: smaller text in the lists'], ['answered', 'Answered eng3: keep the old export format'], ['released', 'Released v0.57.0']]
  .map(([kind, text], i) => ({ at: ago(3600 + i * 900), kind, text }));
const down = { ...base, pm: null, pmLog: log };
const STATES = { down, first: { ...base, pm: null, pmLog: [], work: { ...base.work, people: (base.work?.people ?? []).filter(p => p.who !== 'PM') } },
  starting: { ...down, pm: { state: 'down', since: T0 - 20_000, tokens: null, cost: null, restart: { at: ago(20), updated: ago(1), step: 'opening', forced: true, start: true, unit: 'sample-app-pm-1' } } } };
const NO_TERMINAL = "The machine config has no terminal, so the board can't open the PM's window: run ringmaster pm in the project's folder"; // startRefusal's (test/t954-start-pm.test.ts)
const all = [390, 1440].flatMap(w => ['light', 'dark'].map(m => [w, m])), dark = all.filter(([, m]) => m === 'dark');
const SHOTS = [...all.map(x => ['down', ...x]), ['panel', 1440, 'dark'], ...(before ? [] : [...all.map(x => ['starting', ...x]), ...all.map(x => ['no-terminal', ...x]), ...dark.map(x => ['first', ...x]), ['unheard', 390, 'dark'], ['unheard', 1440, 'light']])].filter(([f]) => !only.length || only.includes(f));

const browser = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });
const tmp = fs.mkdtempSync('/tmp/t954-'), servers = [];
/** A board of its own for each picture: a press changes its state. */
async function serve(key, i) {
  const file = `${tmp}/${i}.json`;
  fs.writeFileSync(file, JSON.stringify(STATES[key]));
  const s = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: base.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(s);
  return String((await once(s.stdout, 'data'))[0]).match(/http:\S+/)[0];
}
async function shot([frame, width, mode], i) {
  const name = `${frame}-${width}-${mode}`, phone = width < 500, url = await serve(STATES[frame] ? frame : 'down', i);
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage(), sent = [], press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(700); };
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
    p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/action')) { const a = JSON.parse(r.postData()); if (a.kind !== 'viewed') sent.push(a.kind); } });
    await p.clock.setFixedTime(new Date(base.recordedAt));
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    if (frame === 'no-terminal') await p.route('**/api/action*', r => r.fulfill({ json: { ok: false, error: NO_TERMINAL } }));
    if (frame === 'unheard') await p.route('**/api/action*', r => r.fulfill({ body: 'gone' }));
    await p.goto(`${url}/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    if (!await p.locator('[data-flow-switch]').count()) await press(p.getByRole('radio', { name: 'Project' }));
    await press(p.getByRole('tab', { name: frame === 'panel' ? 'Flow' : 'Kanban', exact: true }));
    if (frame === 'panel') await press(p.locator('[data-pm-stop]'));
    else if (phone) await press(p.locator('[data-pill="In progress"]').first());
    const strip = p.locator(`${frame === 'panel' ? '[data-pm-panel]' : '[data-kanban-strip]'} [data-pm-log]`).first(), start = strip.getByRole('button', { name: 'Start the PM', exact: true }), state = strip.locator('[data-pm-start]');
    await strip.waitFor();
    if (frame === 'no-terminal') { await press(start); assert.equal(await state.getAttribute('data-pm-start'), 'stopped'); assert.ok(await strip.locator('[data-command-block]').isVisible()); }
    if (frame === 'unheard') { await press(start); assert.match(await state.innerText(), /may not have started/); assert.equal(await strip.locator('[data-command-block]').count(), 0); }
    if (!phone) await p.mouse.move(width - 5, 895);
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
    // what runs over: the page, the strip, and each thing in the strip past its right edge
    const over = await strip.evaluate(e => { const r = e.getBoundingClientRect().right, d = document.documentElement; return { page: d.scrollWidth - innerWidth, strip: e.scrollWidth - e.clientWidth, by: [...e.querySelectorAll('*')].filter(x => x.getBoundingClientRect().right > r + 1).slice(0, 4).map(x => (x.getAttribute('class') ?? x.tagName) + ' +' + Math.round(x.getBoundingClientRect().right - r)) }; });
    if (before) { assert.equal(await start.count(), 0); return console.log('ok  ', side, name, JSON.stringify(over)); }
    const m = await strip.evaluate(e => ({ says: e.querySelector('[data-pm-start]').innerText.replace(/\s+/g, ' ').slice(0, 90), button: Math.round([...e.querySelectorAll('.pm-start-press')][0]?.getBoundingClientRect().height ?? 0) }));
    console.log('ok  ', side, name, JSON.stringify({ ...m, over }));
    // the panel's Workers row reaches 8px past the strip on main too (its before says so)
    assert.ok(over.page <= 0 && !over.by.some(x => !x.startsWith('pm-workers')), 'nothing runs over: ' + JSON.stringify(over));
    if (phone && frame !== 'starting') assert.ok(m.button >= 44, 'a finger tall');
    if (frame === 'starting') return assert.equal(await start.count(), 0, 'no second press');
    if (frame === 'no-terminal' || frame === 'unheard') return assert.deepEqual(sent, ['pm-start']);
    await press(start);
    assert.equal(await state.getAttribute('data-pm-start'), 'starting');
    assert.equal(await start.count(), 0);
    assert.deepEqual(sent, ['pm-start'], 'one press, one start');
  } finally { await ctx.close(); }
}
try {
  const done = await Promise.allSettled(SHOTS.map(shot));
  done.forEach((d, i) => { if (d.status === 'rejected') { process.exitCode = 1; console.error('FAILED', side, SHOTS[i].join('-'), d.reason.message.split('\n').slice(0, 6).join(' | ')); } });
} finally { await browser.close(); servers.forEach(s => s.kill()); fs.rmSync(tmp, { recursive: true, force: true }); }
