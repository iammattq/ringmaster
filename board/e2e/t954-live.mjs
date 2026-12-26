// T954, live: Start the PM pressed on the real board server (a scratch project), at 1440 and at 390, both pages open on it.
// The launcher is the real core/open-window with a stand-in for systemd-run: it notes the window's command, and 3 s later a
// stand-in PM session is live, as `ringmaster pm` would have one. No terminal and no Claude runs. No pictures.
//   node board/e2e/t954-live.mjs <built board/dist>      (t954-pc.sh runs it)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't954-live-')), repo = dir + '/proj';
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v), { mode }); };
const machine = more => put(dir + '/machine.json', { designer: 'Sam', projects: [repo], ...more });
const windows = () => { try { return fs.readFileSync(dir + '/windows', 'utf8').trim().split('\n'); } catch { return []; } };
put(repo + '/.ringmaster/config.json', { name: 'proj' });
put(repo + '/.ringmaster/team-status.json', { updated: new Date().toISOString(), people: [], done: [] });
fs.mkdirSync(dir + '/sessions');
machine({});
const pm = spawn('sleep', ['120'], { stdio: 'ignore' }), begun = fs.readFileSync(`/proc/${pm.pid}/stat`, 'utf8').split(') ')[1].split(' ')[19];
put(dir + '/session.json', { pid: pm.pid, procStart: begun, sessionId: 's1', cwd: repo, name: 'pm-proj', startedAt: 1, status: 'idle', statusUpdatedAt: Date.now() });
put(dir + '/systemd-run', `#!/bin/sh\necho "$@" >> ${dir}/windows\n(sleep 3; cp ${dir}/session.json ${dir}/sessions/${pm.pid}.json) >/dev/null 2>&1 &\n`, 0o755);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [root + '/core/board/server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_CLAUDE_SESSIONS: dir + '/sessions', RINGMASTER_CLAUDE_PROJECTS: dir + '/transcripts', OPEN_WINDOW_SYSTEMD_RUN: dir + '/systemd-run', RINGMASTER_USAGE_DIR: dir + '/usage', RINGMASTER_PM_TMUX_BIN: 'none' } });
let b;
try {
  const url = await new Promise((res, rej) => { srv.stdout.on('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', c => rej(new Error('server exited ' + c))); });
  b = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });
  const [desk, phone] = await Promise.all([1440, 390].map(async width => {
    const small = width < 500, ctx = await b.newContext({ viewport: { width, height: 860 }, colorScheme: 'dark', isMobile: small, hasTouch: small }), p = await ctx.newPage(), press = async l => { await (small ? l.tap() : l.click()); await p.waitForTimeout(400); };
    p.setDefaultTimeout(12000);
    p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
    await p.goto(url + '?mode=dark&tab=project', { waitUntil: 'load' });
    await p.locator('#rm-startup').waitFor({ state: 'detached' });
    // a project with no task has no Kanban and Flow switch (T960), and Build and Deploy is Kanban
    assert.equal(await p.locator('[data-flow-switch]').count(), 0);
    if (small) await press(p.locator('[data-pill="In progress"]').first());
    const strip = p.locator('[data-kanban-strip] [data-pm-log]').first();
    return { p, ctx, press, strip, start: strip.getByRole('button', { name: 'Start the PM', exact: true }), at: s => strip.locator(`[data-pm-start="${s}"]`).waitFor() };
  }));
  await phone.press(phone.start);
  await phone.at('stopped');
  assert.match(await phone.strip.innerText(), /The machine config has no terminal/);
  assert.match(await phone.strip.innerText(), /ringmaster pm/);
  assert.deepEqual(windows(), []);
  console.log('ok   no terminal: the phone says why, with the command; no window');
  // a PM started by hand since, then ended: the old refusal is over
  put(`${dir}/sessions/${pm.pid}.json`, fs.readFileSync(dir + '/session.json', 'utf8'));
  await phone.strip.locator('[data-pm-vitals="idle"]').waitFor();
  fs.rmSync(`${dir}/sessions/${pm.pid}.json`);
  await phone.at('offer');
  console.log('ok   a PM ran since the refused press: once it ends, the phone offers the start again, without the old reason');
  machine({ terminal: 'ghostty' });
  // the reply is lost on the way (nothing that reads comes back)
  await phone.p.route('**/api/action*', r => r.fulfill({ body: 'gone' }));
  await phone.press(phone.start);
  await phone.at('stopped');
  assert.match(await phone.strip.innerText(), /The PM may not have started\s+Nothing heard from the board, so the PM may be starting/);
  assert.equal(await phone.strip.locator('[data-command-block]').count(), 0);
  await phone.p.unroute('**/api/action*');
  console.log('ok   a lost reply: the phone says it may be starting, with no command');
  // no network: said at once, and nothing sent
  await phone.ctx.setOffline(true);
  await phone.press(phone.start);
  await phone.strip.getByText('This screen is offline, so nothing was sent to the board').waitFor();
  await phone.ctx.setOffline(false);
  assert.deepEqual(windows(), []);
  console.log('ok   no network: the phone says nothing was sent; no window');
  // both pages press at once
  await Promise.all([desk, phone].map(x => x.press(x.start)));
  await Promise.all([desk, phone].map(x => x.at('starting')));
  assert.equal(windows().length, 1);
  assert.match(windows()[0], /ghostty .* -e \S+\/core\/pm-window\.sh \S+ \S+ \S+\/bin\/ringmaster pm$/);
  console.log('ok   both pages pressed at once: one window, both say starting');
  await Promise.all([desk, phone].map(async x => { await x.strip.locator('[data-pm-vitals="idle"]').waitFor(); assert.equal(await x.strip.locator('[data-pm-start]').count(), 0); }));
  assert.equal(windows().length, 1);
  console.log('ok   the PM is live: both pages show its vitals, the start gone');
} finally { await b?.close(); srv.kill(); pm.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
