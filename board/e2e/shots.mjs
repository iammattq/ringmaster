#!/usr/bin/env node
// Pictures of the board from a recipe, in place of a script per card (README.md, "Pictures by recipe"):
//   ringmaster shots <recipe.json> [--side before|after] [--root <checkout>] [--out <dir>] [--dry]
// Each picture is a board of its own (the fixture server, or with "state": "real" the real board server on a scratch
// home), a fresh page, the frame's steps, then <frame>-<width>-<mode>.png, or …-before.png with --side before.
// --root: the checkout whose built board (board/dist) is shown, main's for the before; nothing is built here.
// --dry: checks the recipe and lists the pictures, with no browser (the laptop). The rest runs on the PC (shots-pc.sh).
// A step whose target isn't there, or a page that throws, fails the run: that picture is not saved.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { merge, outDir, parseRecipe, plan, stepWords } from './shots-recipe.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const die = m => { console.error(`ringmaster shots: ${m}`); process.exit(2); };
const args = process.argv.slice(2), flags = { side: 'after', root: path.resolve(here, '../..') };
let file;
for (let a; (a = args.shift()) !== undefined;) {
  if (a === '--dry') flags.dry = true;
  else if (['--side', '--root', '--out'].includes(a)) flags[a.slice(2)] = args.shift() ?? die(`${a} needs a value`);
  else if (a.startsWith('-') || file) die(`don't know ${a}. Usage: ringmaster shots <recipe.json> [--side before|after] [--root <checkout>] [--out <dir>] [--dry]`);
  else file = a;
}
if (!file) die('which recipe? Usage: ringmaster shots <recipe.json> [--side before|after] [--root <checkout>] [--out <dir>] [--dry]');
let recipe, shots, out, base;
try {
  recipe = parseRecipe(JSON.parse(fs.readFileSync(file, 'utf8')));
  shots = plan(recipe, flags.side);
  base = stateFile(recipe);
  out = outDir({ out: flags.out, env: process.env, card: recipe.card, tasks: flags.out || process.env.HEAVY_OUT ? '' : await tasksFolder() });
} catch (e) { die(`${file}:\n${e.message}`); }
if (flags.dry) { console.log(`${shots.length} pictures into ${out}\n${shots.map(s => s.file).join('\n')}`); process.exit(0); }

const root = path.resolve(flags.root), dist = path.join(root, 'board/dist');
if (!fs.existsSync(path.join(dist, 'index.html'))) die(`no built board at ${dist}: build that checkout first (pnpm build in ${root}/board; shots-pc.sh does it on the PC).`);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!exe) die('no Chromium found (set CHROMIUM). Browsers run on the PC: see README.md');
const { chromium } = await import('playwright-core');
const { centre, details, mapUp } = await import('./flow-lib.mjs'), { openAdd } = await import('./add-menu.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-')), real = recipe.state === 'real';
let state = null, n = 0;
if (base || recipe.patch) {
  state = merge(JSON.parse(fs.readFileSync(base ?? path.join(here, 'fixture/state.json'), 'utf8')), recipe.patch ?? {});
  fs.writeFileSync(`${tmp}/state.json`, JSON.stringify(state));
}

/** The state's file: none for "sample" and "real", a fixture by name, or a file beside the recipe. */
function stateFile({ state, home }) {
  if (home && !fs.existsSync(path.resolve(path.dirname(file), home))) throw new Error(`"home": no folder ${home} beside the recipe`);
  if (state === 'sample' || state === 'real') return null;
  const named = path.join(here, 'fixture', `${state}.json`), own = path.resolve(path.dirname(file), state);
  if (/^[a-z0-9-]+$/.test(state) && fs.existsSync(named)) return named;
  if (state.endsWith('.json') && fs.existsSync(own)) return own;
  throw new Error(`"state": no fixture ${state}.json in board/e2e/fixture, and no file ${state} beside the recipe`);
}
/** The project's tasks folder, this worktree's copy first, as the done check reads captures (core/self-review.mjs). */
async function tasksFolder() {
  const { PROJECT } = await import('../../core/paths.mjs'), { tasksDirs } = await import('../../core/self-review.mjs');
  if (!PROJECT) return '';
  let tree = ''; try { tree = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
  return tasksDirs(tree)[0];
}
/** A board of its own: { url, stop }. */
async function board() {
  const at = `${tmp}/${++n}`, clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT|GH|GITHUB|HEAVY|FIXTURE)_/.test(k)));
  let server;
  if (real) {
    // a computer with no project yet, as the per-card scripts made it: nothing of this machine's is read or written
    fs.mkdirSync(`${at}/home`, { recursive: true });
    if (recipe.home) fs.cpSync(path.resolve(path.dirname(file), recipe.home), `${at}/home`, { recursive: true });
    fs.writeFileSync(`${at}/machine.json`, JSON.stringify({ designer: 'Sam', computer: 'studio', tailscale: { cli: `${at}/none` }, projects: [] }));
    fs.writeFileSync(`${at}/gitconfig`, '[user]\n\tname = Sam\n\temail = sam@example.com\n');
    server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: at, stdio: ['ignore', 'pipe', 'inherit'], env: { ...clean, HOME: `${at}/home`, GIT_CONFIG_GLOBAL: `${at}/gitconfig`, GIT_CONFIG_NOSYSTEM: '1',
      RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE_ROOT: `${at}/state`, RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`, RINGMASTER_USAGE_DIR: `${at}/usage`,
      RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off' } });
  } else {
    server = spawn(process.execPath, [path.join(here, 'fixture-server.mjs')], { cwd: path.join(here, '..'), stdio: ['ignore', 'pipe', 'inherit'], env: { ...clean, FIXTURE_DIST: dist, FIXTURE_PULSE_MS: '0',
      ...(state && { FIXTURE_STATE: `${tmp}/state.json`, ...(state.recordedAt && { FIXTURE_NOW: state.recordedAt }) }) } });
  }
  const stop = () => new Promise(r => { server.removeAllListeners('exit'); if (server.exitCode !== null || server.signalCode !== null) return r(); server.once('exit', r); server.kill(); });
  const url = await new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); });
    server.on('exit', code => no(new Error(`the board's server stopped (${code}) before it was up: ${t.trim()}`)));
  });
  return { url, stop };
}
const find = (p, t) => (typeof t === 'string' ? p.getByText(t) : t.css ? p.locator(t.css) : t.label ? p.getByLabel(t.label, { exact: true })
  : t.text ? p.getByText(t.text, { exact: true }) : p.getByRole(t.role, { name: t.name, exact: true })).first();
async function step(p, s, phone) {
  if (s.on && (s.on === 'phone') !== phone) return;
  if (s.click) await (phone ? find(p, s.click).tap() : find(p, s.click).click());
  else if (s.hover) await find(p, s.hover).hover();
  else if (s.waitFor) await find(p, s.waitFor).waitFor();
  else if (s.centre) { await find(p, s.centre).waitFor(); await centre(p, find(p, s.centre)); }
  else if (s.type) await find(p, s.type.into).fill(s.type.text);
  else if (s.press) await p.keyboard.press(s.press);
  else if (s.station !== undefined) await details(p, s.station);
  else if (s.add) await openAdd(p, s.add, l => (phone ? l.tap() : l.click()));
  else await p.waitForTimeout(s.wait);
}
// capture.mjs's: every card fully drawn, the arrivals and morphs still running waited out (an endless one aside)
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await p.waitForTimeout(150); };

/** One picture: its own board and page, the steps, the file. Throws with the frame and step it stopped at. */
async function shoot(browser, { frame, width, height, mode, phone, file: name }) {
  const b = await board(), said = [];
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  let where = 'opening the page';
  fs.rmSync(path.join(out, name), { force: true }); // an earlier run's picture never stands in for one that failed
  try {
    const p = await ctx.newPage(), threw = [];
    p.setDefaultTimeout(10_000);
    p.on('pageerror', e => { threw.push(e.message); said.push(`page error: ${e.message}`); });
    p.on('console', m => { if (m.type() === 'error') said.push(`console: ${m.text()}`); });
    if (state?.recordedAt) await p.clock.setFixedTime(new Date(state.recordedAt));
    for (const [at, json] of Object.entries(recipe.replies ?? {})) await p.route(u => u.pathname === at, r => r.fulfill({ json }));
    const to = new URL(`${b.url}/${recipe.query}`);
    if (!to.searchParams.has('mode')) to.searchParams.set('mode', mode);
    await p.goto(String(to), { waitUntil: real ? 'load' : 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    if (!real) await mapUp(p);
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(800);
    if (await p.evaluate(() => document.documentElement.classList.contains('dark')) !== (mode === 'dark')) throw new Error(`the page is not in ${mode} mode`);
    for (const [i, s] of frame.steps.entries()) { where = `step ${i + 1} (${stepWords(s)})`; await step(p, s, phone); }
    where = 'taking the picture';
    await settled(p);
    if (threw.length) throw new Error('the page threw an error');
    const to2 = path.join(out, name), how = { path: to2, animations: 'disabled', caret: 'hide' };
    await (frame.clip ? p.locator(frame.clip).first().screenshot(how) : p.screenshot({ ...how, fullPage: !!frame.full }));
    console.log(to2);
  } catch (e) {
    throw new Error(`${name}: frame "${frame.name}", ${where}: ${e.message.split('\n').slice(0, 6).join(' | ')}${said.length ? `\n  what the page said:\n${[...new Set(said)].map(l => `    ${l}`).join('\n')}` : ''}`);
  } finally { await ctx.close().catch(() => {}); await b.stop(); }
}

fs.mkdirSync(out, { recursive: true });
const failed = [];
let browser;
try {
  browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
  for (const s of shots) try { await shoot(browser, s); } catch (e) { failed.push(e.message); console.error(`FAILED ${e.message}`); }
} finally { await browser?.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(failed.length ? `${failed.length} of ${shots.length} pictures failed and were not saved (${flags.side}, ${root})` : `${shots.length} pictures in ${out} (${flags.side}, ${root})`);
process.exit(failed.length ? 1 : 0);
