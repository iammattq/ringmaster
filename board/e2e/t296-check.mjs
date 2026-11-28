#!/usr/bin/env node
// T296: a warning the designer dismissed (Not now) leaves the project menu's red mark at the board's next poll, not at the
// watchdog's next pass. The real board server (core/board/server.mjs, read-only) on a machine of three invented projects:
//   sample-app   the shown one, nothing raised
//   sample-site  one watchdog alarm, dismissed (watch-dismissed.json holds it; watch.json not yet rewritten by the watchdog)
//   sample-api   one watchdog alarm, not dismissed
// At 1440 wide (laptop), dark: open the menu, check sample-site's row has no red mark and sample-api's has one, and
// capture the header with the menu open into <out>/menu-<tag>.png (tag: T296_TAG, default "after"; the "before" run
// is this script against main's core). PASS/FAIL per check; exits non-zero on a FAIL, unless T296_EXPECT=before (main
// still marks the dismissed alarm: the check then expects the mark, so the pair shows the difference).
// On the PC (a browser), after the page is built into board/dist:  node e2e/t296-check.mjs <out>
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't296-out'), tag = process.env.T296_TAG || 'after', before = process.env.T296_EXPECT === 'before';
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't296-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const alarm = { id: 'W-eng5', title: 'eng5 silent 15 min: check its window', what: 'eng5 has written nothing for 15 minutes.' };
const project = (name, runs, dismissed) => {
  const root = path.join(tmp, name), data = path.join(root, '.ringmaster');
  fs.mkdirSync(path.join(data, 'inbox'), { recursive: true });
  const put = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v));
  put('config.json', { name });
  put('watch.json', { at: new Date().toISOString(), runs });
  if (dismissed) put('watch-dismissed.json', dismissed);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first']);
  return root;
};
const roots = [project('sample-app', []), project('sample-site', [alarm], [{ id: alarm.id, title: alarm.title }]), project('sample-api', [alarm])];
fs.writeFileSync(path.join(tmp, 'machine.json'), JSON.stringify({ projects: roots, designer: 'the designer' }));
Object.assign(process.env, {
  RINGMASTER_CONFIG: path.join(tmp, 'machine.json'), RINGMASTER_STATE_ROOT: path.join(tmp, 'state'), RINGMASTER_HARNESS: path.join(tmp, 'h'),
  RINGMASTER_PROJECT: path.join(tmp, 'none'), RINGMASTER_USAGE_DIR: path.join(tmp, 'usage'), RINGMASTER_BOARD_DIST: path.join(here, '..', 'dist'),
});
const { start } = await import('../../core/board/server.mjs');
const { port, close } = await start({ readOnly: true, port: 0, usage: null, notifyMs: 3_600_000 });

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`);
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto(`http://localhost:${port}/?project=sample-app&mode=dark`, { waitUntil: 'networkidle' });
  await pause(1500);
  await p.locator('header .switcher-button').click();
  await pause(1000);
  const rows = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('[role="option"]')].map(e => [e.dataset.project,
    { red: !!e.querySelector('[data-slot="blocked"] svg.st[data-status="blocked"]'), label: e.querySelector('.marks')?.getAttribute('aria-label') ?? '' }])));
  check('the menu lists the three projects', ['sample-app', 'sample-site', 'sample-api'].every(n => n in rows), rows);
  if (before) check('main: sample-site (its alarm dismissed) still has the red mark', rows['sample-site']?.red === true, rows['sample-site']);
  else check('sample-site (its alarm dismissed) has no red mark', rows['sample-site']?.red === false, rows['sample-site']);
  check('sample-api (its alarm not dismissed) keeps the red mark, "1 blocked"', rows['sample-api']?.red === true && rows['sample-api'].label === '1 blocked', rows['sample-api']);
  await p.screenshot({ path: `${out}/menu-${tag}.png`, clip: { x: 0, y: 0, width: 720, height: 360 } });
  for (const e of errors) check(`page error: ${e}`, false);
} finally { await b.close(); await close(); }
fs.writeFileSync(path.join(out, `results-${tag}.txt`), results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
