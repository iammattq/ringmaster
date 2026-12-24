// T909: an idea stays in Ideas while its Proceed is built, until Reviewed. Run from board/ on the PC (t909-pc.sh, which
// builds the base's board and this one). `--before` (FIXTURE_DIST: the base's build) takes the before frames alone, over the
// same two ideas as the base's server gives them: out of Ideas since the Proceed. <frame>-<width>-<mode>-{before,after}.png:
//   list      Ideas: one idea building, one built and waiting for Reviewed (1440 and 402, light and dark)
//   reviewed  the built one's chat once Reviewed is pressed; before, as its Proceed leaves it (1440 light, 402 dark)
// `--shots list,reviewed-402`: only frames whose name starts with one. The presses on a real server are t909-live.mjs's.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT;
if (!out) throw new Error('HEAVY_OUT: where the pictures go (ringmaster heavy --kind capture sets it)');
const before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const at = process.argv.indexOf('--shots'), only = at < 0 ? null : process.argv[at + 1].split(',');
const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
// named as the fixture server serves it: a press goes to the project on screen by name (T908), or it comes back with the stock board
state.project.name = state.projects[0].name = 'sample-app';
const pause = ms => new Promise(r => setTimeout(r, ms));
const proto = (study, title) => ({ study, title, url: `http://localhost:4790/${study}/`, verdict: { how: 'proceed', at: new Date(Date.parse(state.recordedAt) - 3 * 3600_000).toISOString(), locked: 'The PM has started: T931, T932 are on it' } });
const set = (id, name, stand, study, title, build, badge, you) => {
  const i = state.ideas.find(x => x.id === id);
  Object.assign(i, { name, stand, prototype: proto(study, title) }, before ? { state: 'done', reason: 'in Build and Deploy' } : { build, badge, ...(you ? { you: true } : {}) });
  if (before) delete i.badge;
};
set('Q930', 'Wires that hum', 'Three pitches, short wires high', 'hum', 'Hum: three pitches on one map', { landed: 2, total: 5, cards: ['T931', 'T932', 'T933', 'T934', 'T935'] }, 'Building · 2 of 5 landed');
set('Q924', 'The mixer rule', 'Two lights meet and mix once', 'mixer', 'Mixer: two lights, one wire', { landed: 4, total: 4, cards: ['T941', 'T942', 'T943', 'T944'] }, 'Built: review it', true);

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync('/tmp/t909-'), file = `${tmp}/state.json`;
fs.writeFileSync(file, JSON.stringify(state));
/** A server of its own for each picture: it keeps what is pressed, and Reviewed in one would take the idea out of the rest. */
const serve = async () => {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
};

/** On a phone the list is the strip's first page. */
const toList = async s => { if (s.phone) await s.press(s.p.locator('[data-pills] button').first()); };
const FRAMES = {
  list: ['Q925', async s => {
    await toList(s);
    const rows = s.p.locator('[data-ideas=active] [data-id="Q924"], [data-ideas=active] [data-id="Q930"]');
    assert.equal(await rows.count(), before ? 0 : 2);
    if (before) return;
    assert.deepEqual(await rows.locator('[data-badge]').allInnerTexts(), ['Built: review it', 'Building · 2 of 5 landed']);
    const b = await s.p.locator('[data-idea-reviewed]').boundingBox(), clip = await rows.locator('[data-badge] span:last-child').evaluateAll(els => els.map(e => e.scrollWidth - e.clientWidth));
    console.log(s.name, 'Reviewed is', Math.round(b.width), 'by', Math.round(b.height), '; the badges are cut by', clip.join(', '), 'px');
    assert.ok(clip.every(c => c <= 0), 'the counts are whole');
  }],
  reviewed: ['Q924', async s => {
    if (!before) { await toList(s); await s.press(s.p.locator('[data-idea-reviewed]')); await s.p.locator('[data-ideas=active] [data-id="Q924"]').waitFor({ state: 'detached' });
      if (s.phone) await s.press(s.p.locator('[data-pills] button').nth(1)); }
    const card = s.p.locator('[data-prototype-card]');
    if (!before) { await card.locator('[data-verdict-reviewed]').waitFor(); assert.equal(await card.locator('[data-verdict-change]').count(), 1); }
    await card.scrollIntoViewIfNeeded();
  }],
};
const SHOTS = [...[1440, 402].flatMap(w => ['light', 'dark'].map(m => ['list', w, m])), ['reviewed', 1440, 'light'], ['reviewed', 402, 'dark']];

async function shot([frame, width, mode]) {
  const name = `${frame}-${width}-${mode}`, [id, then] = FRAMES[frame], phone = width < 500;
  if (only && !only.some(o => name.startsWith(o))) return;
  const { server, url } = await serve(), ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(state.recordedAt));
    await p.goto(`${url}/?mode=${mode}&tab=idea&idea=${id}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await pause(900);
    await then({ p, name, phone, press: async l => { await (phone ? l.tap() : l.click()); await pause(700); } });
    if (!phone) await p.mouse.move(2, 2);
    await pause(400);
    const [wide, view] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    if (!before) assert.ok(wide <= view, `${name}: nothing runs off the side (${wide} of ${view})`);
    await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await ctx.close(); server.kill(); }
}
try {
  const left = [...SHOTS];
  await Promise.all(Array.from({ length: 3 }, async () => { for (let x; (x = left.shift());) try { await shot(x); } catch (e) { process.exitCode = 1; console.error('FAILED', side, x, e.message.split('\n').slice(0, 6).join(' | ')); } }));
} finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
