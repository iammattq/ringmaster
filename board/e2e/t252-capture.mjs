#!/usr/bin/env node
// T252: the blue mark beside the project's name (and the menu row's) shows only while another project has a Your work
// item the designer hasn't viewed. On the real board server (core/board/server.mjs of <tree>, serving <dist>), two
// registered projects in a temp folder: `here` (empty) and `other` (decides only). The same script makes the before
// (main's tree and page) and the after:
//   node e2e/t252-capture.mjs <out> <tree> <dist> [before|after]
// At 1440 x 900, `other` has 6 decides: the row shows some, the rest are under its right pile. At 402 x 874 (touch), 8:
// the pile's top shows, the rest behind it; spread out, some sit below the fold.
//   1. `here`, the menu open: the mark and other's row lit          -> lit-<w>-before|after.png
//   2. `other`'s board a while: only the face-up cards are viewed (after: checked against <state>/other/viewed.json)
//   3. `here` again: still lit (the buried ones are unviewed)
//   4. `other`, Show all, a while: only the cards at least half in the window are viewed (none below the fold); then
//      scrolled to the bottom, a while: every card viewed
//   5. `here`, the menu open: the mark falls back to idle            -> clear-<w>-before|after.png (main: still lit)
// Checks into <out>/results-<phase>.txt; `after` makes them FAIL lines, `before` only logs them.
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, treeArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !treeArg || !distArg) { console.error('usage: t252-capture.mjs <out> <tree> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), tree = path.resolve(treeArg), dist = path.resolve(distArg), phase = phaseArg, after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const lines = [];
let bad = 0;
const check = (ok, what) => { const l = `${ok ? 'PASS' : after ? 'FAIL' : 'INFO'} ${what}`; lines.push(l); console.log(l); if (!ok && after) bad++; };

const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const TITLES = ['Which header for the pricing page?', 'Ship the dark theme first?', 'Keep the old export?', 'Rename Teams to Spaces?', 'Weekly or daily digest?', 'Drop IE11 notes?', 'Move billing to its own tab?', 'Keep the beta badge?'];
/** A fresh pair of projects and a server on them; `n` decides in `other`. */
async function world(n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't252-'));
  const proj = (name, decide) => {
    const root = path.join(dir, name), d = path.join(root, '.ringmaster');
    put(path.join(d, 'config.json'), { name });
    put(path.join(d, 'decisions.json'), { decide, look: [], run: [] });
    put(path.join(d, 'decisions-answers.json'), {});
    put(path.join(d, 'team-status.json'), { updated: new Date().toISOString(), people: [{ who: 'PM' }], done: [] });
    put(path.join(d, 'todo.json'), []);
    put(path.join(d, 'next.json'), []);
    return root;
  };
  const here = proj('here', []);
  const other = proj('other', TITLES.slice(0, n).map((t, i) => ({ id: `D${i + 1}`, title: t, q: t, options: ['Yes', 'No'] })));
  put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [here, other] });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_')));
  Object.assign(env, { RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state/here', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_BOARD_PULSE_MS: '300', RINGMASTER_NOTIFY: 'off' });
  const child = spawn('node', [path.join(tree, 'core/board/server.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const port = await new Promise((res, rej) => {
    let s = '';
    child.stdout.on('data', d => { s += d; const m = /localhost:(\d+)/.exec(s); if (m) res(Number(m[1])); });
    child.on('exit', c => rej(new Error('board exited ' + c + ': ' + s)));
  });
  const viewed = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'state/other/viewed.json'), 'utf8')).items.map(i => i.id).sort(); } catch { return []; } };
  return { base: `http://localhost:${port}/`, viewed, end: () => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe });
for (const [w, h, n] of [[1440, 900, 6], [402, 874, 8]]) {
  const phone = w < 600;
  const wd = await world(n);
  const page = await browser.newPage({ viewport: { width: w, height: h }, ...(phone ? { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  page.on('pageerror', e => { check(false, `${w}: page error ${e.message}`); });
  const mark = () => page.locator('.others').first().getAttribute('data-others').catch(() => null);
  // `here` with the switcher's menu open, the mark and the rows in the frame
  const atHere = async () => {
    await page.goto(wd.base + '?project=here');
    await page.waitForSelector('.others', { timeout: 15000 });
    await page.waitForTimeout(400);
  };
  const shot = async (name) => {
    await page.locator('.others').first().click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(out, `${name}-${w}-${phase}.png`), clip: { x: 0, y: 0, width: w, height: Math.min(h, 360) } });
    await page.keyboard.press('Escape');
  };
  const atOther = async (ms) => {
    await page.goto(wd.base + '?project=other');
    await page.waitForSelector('[data-stack-card]', { timeout: 15000 });
    await page.waitForTimeout(ms);
  };

  await atHere();
  check(await mark() === 'waiting', `${w}: other's ${n} unviewed decides light the mark`);
  await shot('lit');

  await atOther(2000);
  const v1 = wd.viewed();
  if (phone) check(v1.length === 1 && v1[0] === 'D1', `${w}: only the pile's top card is viewed (got ${JSON.stringify(v1)})`);
  else check(v1.length >= 2 && v1.length < n && v1[0] === 'D1', `${w}: the row's face-up cards are viewed, not those under its right pile (got ${JSON.stringify(v1)})`);

  await atHere();
  check(await mark() === 'waiting', `${w}: with cards still buried, the mark stays lit`);

  await atOther(300);
  await page.getByRole('button', { name: `Show all ${n}` }).click();
  await page.waitForTimeout(2000);
  // the cards at least half in the window now, by their boxes
  const inView = await page.evaluate(() => [...document.querySelectorAll('[data-stack-card]')].filter(c => {
    const r = c.getBoundingClientRect(), seen = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    return r.height > 0 && seen / r.height >= 0.5;
  }).map(c => c.getAttribute('data-stack-card')));
  const v2 = wd.viewed(), was = new Set(v1), below = TITLES.slice(0, n).map((_, i) => `D${i + 1}`).filter(id => !inView.includes(id));
  check(v2.every(id => was.has(id) || inView.includes(id)) && inView.every(id => v2.includes(id)), `${w}: spread out, the cards in the window are viewed and no others (in view ${JSON.stringify(inView)}, got ${JSON.stringify(v2)})`);
  if (!below.some(id => !was.has(id))) lines.push(`INFO ${w}: spread out, every card fits the window (nothing below the fold to check)`);
  else check(below.filter(id => !was.has(id)).every(id => !v2.includes(id)), `${w}: spread out, a card below the fold, never scrolled to, isn't viewed (below ${JSON.stringify(below)})`);
  await atHere();
  check(await mark() === 'waiting' || !below.some(id => !was.has(id)), `${w}: with a card never scrolled to, the mark stays lit`);
  await atOther(300);
  await page.getByRole('button', { name: `Show all ${n}` }).click();
  await page.waitForTimeout(600);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(2000);
  check(wd.viewed().length === n, `${w}: scrolled down, every card is viewed (got ${JSON.stringify(wd.viewed())})`);

  await atHere();
  check(await mark() === 'idle', `${w}: every item viewed, the mark falls back to idle (got ${await mark()})`);
  await shot('clear');

  await page.close();
  wd.end();
}
await browser.close();
fs.writeFileSync(path.join(out, `results-${phase}.txt`), lines.join('\n') + '\n');
process.exit(bad ? 1 : 0);
