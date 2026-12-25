#!/usr/bin/env node
// T960: a new project's first screen, and the first-feature guide walked to its first task, on the real board server
// (core/board/server.mjs) over scratch projects, at 1440 and 390, light and dark. Every step is the designer's own press:
// the guide's Add a feature, the words, a reply in the chat, the option that makes a task; the server's asker answers with
// a stand-in for Claude (RINGMASTER_CLAUDE), and writes the card itself. A project with features and work opens as it did on
// main, with the link alone.
//   HEAVY_OUT=<dir> node e2e/t960.mjs <dist> before|after [talk,press: these frames alone]      <frame>-<width>-<mode>-{before,after}.png
//   first    a new project as its board opens (both sides)    add    the + window the guide opens (dark)
//   talk, press, task   the guide's steps 2 to 4
//   board    a project with features and work, as it opens (dark, both sides)    link   its Ideas (dark, both sides)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const [distArg, side, only] = process.argv.slice(2), dist = path.resolve(distArg), out = process.env.HEAVY_OUT, before = side === 'before';
const root = path.resolve(new URL('../..', import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const WORDS = 'I’d like people to find a recipe by what’s in their fridge';
const ASKS = 'Your recipes already list their ingredients, so a search can use them as they are.\n\nShould it find recipes that use everything typed, or any of it?';
const OFFER = 'Then the recipes that use the most of it come first, and the rest follow.\n\nOptions:\na. Task: Add a search that finds recipes by their ingredients, best match first\nb. Show me what it could look like first';
const CARD = 'Add a search that finds recipes by their ingredients, best match first';

/** A board server on two projects of its own: `recipes`, as setup leaves a new one, and `shop`, with features and work. */
async function serve() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't960-')), data = (p, f) => path.join(dir, p, '.ringmaster', f);
  for (const p of ['recipes', 'shop']) put(data(p, 'config.json'), { name: p });
  const ago = h => new Date(Date.now() - h * 36e5).toISOString();
  const talked = (id, h, text, answer, more) => ({ id, at: ago(h), text, brainstorm: true, answer: { at: ago(h - 0.1), text: answer }, ...more });
  put(data('shop', 'next.json'), [{ id: 'T1', at: ago(20), text: 'Show the opening hours on the front page' }, { id: 'T2', at: ago(3), text: 'Let people save a basket and come back to it' }]);
  put(data('shop', 'questions.json'), [
    talked('Q1', 21, 'People keep phoning to ask when we’re open', 'The hours are only on the contact page. The front page has room for them under the address.', { tasks: ['T1'] }),
    talked('Q2', 4, 'Baskets are lost when someone closes the page', 'A basket can be kept in the browser for a week, with no account.', { tasks: ['T2'] }),
    talked('Q3', 1, 'A gift note with an order', 'It could be a box at checkout. Should the note be printed, or sent by email?'),
  ]);
  put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [path.join(dir, 'recipes'), path.join(dir, 'shop')] });
  // Claude's stand-in: the first turn is asked back, the next offers a task, a Make a task's is the card
  put(path.join(dir, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), q = JSON.parse(fs.readFileSync(${JSON.stringify(data('recipes', 'questions.json'))}, 'utf8')), last = q.at(-1);
const result = last.makeTask !== undefined ? ${JSON.stringify(CARD)} : q.length === 1 ? ${JSON.stringify(ASKS)} : ${JSON.stringify(OFFER)};
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 1500);
`, 0o755);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
  const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_SORTER: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
  return { base, read: f => JSON.parse(fs.readFileSync(data('recipes', f), 'utf8')), stop: () => { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

const b = await chromium.launch({ executablePath: exe, headless: true });
async function run(width, mode) {
  const s = await serve(), phone = width < 500, name = `${width}-${mode}`;
  const ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
  const pause = ms => p.waitForTimeout(ms), press = async l => { await (phone ? l.tap() : l.click()); await pause(600); };
  const open = async project => { await p.goto(`${s.base}?mode=${mode}&project=${project}`, { waitUntil: 'load' }); await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.evaluate(() => document.fonts.ready); await pause(2200); };
  const shot = async frame => { if (only && !only.split(',').includes(frame)) return; if (!phone) await p.mouse.move(width - 4, 450); await pause(500); await p.screenshot({ path: `${out}/${frame}-${name}-${side}.png`, animations: 'disabled', caret: 'hide' }); };
  const at = async n => { await p.locator(`[data-guide="${n}"]`).waitFor(); await pause(900); };
  /** The bar at the top, the header right under it, wherever the page is scrolled; nothing off the side. */
  const fits = async frame => {
    const m = await p.evaluate(() => { const r = q => document.querySelector(q)?.getBoundingClientRect(), g = r('[data-guide]'), h = r('header'), sw = r('[data-view-switch]'), row = document.querySelector('header > div');
      return { guide: [g.top, g.bottom, g.width].map(Math.round), header: [h.top, h.bottom].map(Math.round), row: row && Math.round(row.getBoundingClientRect().top), sw: Math.round(sw.top), scroll: Math.round(scrollY), wide: document.documentElement.scrollWidth, tall: document.documentElement.scrollHeight, view: [innerWidth, innerHeight] }; });
    console.log(frame, name, JSON.stringify(m));
    assert.equal(m.guide[0], 0, 'the bar is at the top');
    assert.ok(Math.abs((phone ? m.row : m.header[0]) - m.guide[1]) <= 1, 'the header starts where the bar ends');
    assert.ok(m.sw >= m.header[1] - 1, 'the switch is below the header');
    assert.ok(m.wide <= m.view[0], 'nothing runs off the side');
    if (!phone) await tall(frame);
  };
  /** The computer's Ideas is no taller with the bar than without it: main's page is 24 px over the window already. */
  const OVER = 24, tall = async frame => {
    const [page, view] = await p.evaluate(() => [document.documentElement.scrollHeight, innerHeight]);
    console.log('height', side, frame, name, page, view);
    assert.ok(page <= view + OVER, `Ideas is no taller than main's: ${page} in ${view}`);
  };
  const tab = t => p.locator('[data-view-switch]').getByRole('tab', { name: t });
  /** A project with features and work opens on Build and Deploy with its map; its Ideas has the guide's link, and no bar. */
  const work = async () => {
    await open('shop');
    assert.deepEqual([await p.locator('[data-shape]').getAttribute('data-view'), await p.locator('[data-guide]').count(), await p.locator('.flow-map').count()], ['project', 0, 1]);
    if (mode === 'dark') await shot('board');
    await press(tab('Ideas')); await p.getByText('A gift note with an order').first().waitFor(); await pause(900);
    assert.deepEqual([await p.locator('[data-guide-link]').count(), await p.locator('[data-guide]').count()], [before ? 0 : 1, 0]);
    if (mode === 'dark') await shot('link');
  };
  try {
    await open('recipes');
    if (before) {
      await shot('first');
      if (!phone) { await p.goto(`${s.base}?mode=${mode}&project=recipes&tab=idea`); await pause(2500); await tall('ideas'); }
      if (mode === 'dark') await work();
      return;
    }
    assert.equal(await p.locator('[data-shape]').getAttribute('data-view'), 'idea');
    await at(1); await fits('first'); await shot('first');
    // Build and Deploy has no map yet
    await press(tab('Build and Deploy')); await pause(900);
    assert.equal(await p.locator('.flow-map').count(), 0, 'no map with no task');
    await press(tab('Ideas')); await pause(900);
    await press(p.locator('[data-guide-act]'));
    await p.locator('[data-add-panel="feature"]').waitFor();
    await p.locator('#add-feature-text').fill(WORDS); await pause(500);
    if (mode === 'dark') await shot('add');
    await press(p.locator('[data-add-form="feature"] button[aria-label="Send"]'));
    await at(2);
    await p.getByText('Should it find recipes').first().waitFor();
    await pause(600); await fits('talk'); await shot('talk');
    const box = p.locator('[data-chat-foot] [data-chat-composer] textarea');
    await box.fill('Any of it');
    await press(p.locator('[data-chat-foot] [data-chat-composer] button[aria-label="Send"]'));
    await at(3);
    assert.match(await p.locator('[data-guide]').innerText(), /queue it\. The PM then starts an agent on it, which uses your Claude plan/);
    // the phone's chat doesn't chase an answer (T619): the options are a scroll away, and the bar stays through it
    if (phone) { await p.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })); await pause(600); assert.ok(await p.evaluate(() => scrollY) > 0, 'the page scrolled'); }
    await fits('press'); await shot('press');
    await press(p.locator('[data-option-row="a"] button').last());
    await at(4);
    const card = s.read('next.json');
    assert.equal(card.length, 1, 'the task is in the project’s queue'); console.log(`ok   ${name}: ${card[0].id} "${card[0].text}"`);
    await fits('task'); await shot('task');
    // the task's card and the phone's menu open over the bar, whole and in the window
    await press(p.getByText('Open', { exact: true }).last());
    const dialog = p.getByRole('dialog').last(); await dialog.waitFor(); await pause(900);
    const d = await dialog.boundingBox(); console.log('dialog', name, JSON.stringify(d));
    assert.ok(d.y >= 0 && d.y + d.height <= p.viewportSize().height + 1, 'the card is in the window');
    await p.keyboard.press('Escape'); await pause(900);
    if (phone) {
      await press(p.locator('header button').first()); await pause(900);
      const rows = await p.evaluate(() => { const m = document.querySelector('[data-menu-rows]'), f = [...m.querySelectorAll('button, a')].find(e => e.getBoundingClientRect().height), r = f.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2), g = document.querySelector('[data-guide]').getBoundingClientRect(), over = document.elementFromPoint(20, g.top + 20);
        return { first: f.textContent.slice(0, 20), top: Math.round(r.top), reached: f.contains(hit), overBar: !over.closest('[data-guide]') }; });
      console.log('menu', name, JSON.stringify(rows)); assert.ok(rows.reached, 'the menu’s first row can be pressed');
      await p.keyboard.press('Escape'); await pause(900);
    }
    await press(tab('Build and Deploy')); await p.locator('.flow-map').first().waitFor();
    await p.reload(); await at(4);
    await press(p.locator('[data-guide-close]'));
    await p.reload(); await pause(2500);
    assert.equal(await p.locator('[data-guide]').count(), 0, 'done, it stays closed');
    assert.equal(await p.evaluate(() => getComputedStyle(document.body).getPropertyValue('--rm-guide')), '', 'and leaves no room behind');
    await work();
    await press(p.locator('[data-guide-link]')); await at(1);
    console.log(`ok   ${name}: walked`);
  } catch (e) {
    process.exitCode = 1; console.error('FAILED', side, name, e.message.split('\n').slice(0, 6).join(' | '));
    await p.screenshot({ path: `${out}/fail-${name}-${side}.png` }).catch(() => {});
  } finally { await ctx.close(); s.stop(); }
}
try { await Promise.all([1440, 390].flatMap(w => ['light', 'dark'].map(m => run(w, m)))); } finally { await b.close(); }
