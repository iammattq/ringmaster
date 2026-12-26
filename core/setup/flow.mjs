// The setup's steps (T256), behind the opening: welcome, the checks live (a fix asks yes first; a failure shows the
// commands only you can run), then install, the first project and the board. Each step is a page (ui.mjs) the flow
// changes as things happen; frames are drawn while anything moves, and nothing is drawn while the page sits still.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { undoCommands as undoAgents } from '../launchd.mjs';
import { checks as machineChecks, run as runQuietly } from './checks.mjs';
import { chosen, commitCommand, nameProblem, networkNames, runsOn, suggestion, usedNames } from './computer.mjs';
import { byWhen, PROJECTS_FOLDER, repoCommands } from './projects.mjs';
import { shPath, shq } from './quote.mjs';
import { clock, diff, later, SLOW } from './term.mjs';
import { clockText, moving, render, rowRoom, scrolled, wrap } from './ui.mjs';
export { shPath };

/** The least time a check shows as running, so the eye can follow the list even when every check is instant. */
const MIN_RUN = 80;

/**
 * Drives pages on `term` (term.mjs's open). `io` stands in for the machine in tests: `exec`, `spawn`, `read`, `env`,
 * `platform`, `home`, `now`, `size` (`{ cols, rows }`), `sleep`.
 */
export function pages(term, caps, io = {}) {
  const now = io.now ?? clock;
  const size = io.size ?? (() => ({ cols: process.stdout.columns, rows: process.stdout.rows }));
  let page = { rows: [] }, prev = null, timer = null, waiting = null, quitting = null;
  const draw = () => {
    const { cols, rows } = size(), t = now();
    const cells = render(page, t, cols, rows, { reduced: caps.reduced });
    term.frame(diff(prev && prev.length === cells.length ? prev : null, cells, cols, caps.colour));
    prev = cells;
    timer = moving(page, t) && !caps.reduced ? setTimeout(draw, 16 * SLOW) : null;
  };
  const kick = () => { if (!timer) draw(); };
  let editing = null;
  // ↑↓ a row, PgUp PgDn a boxful: a box with more rows than room scrolls (the doctor's, T277), whatever the page waits for
  const SCROLL = { '\x1b[A': -1, '\x1bOA': -1, '\x1b[B': 1, '\x1bOB': 1, '\x1b[5~': -1e3, '\x1b[6~': 1e3 };
  const scroll = k => {
    const { cols, rows } = size();
    const page1 = Math.max(1, rowRoom(page, cols, rows) - 2);
    const to = scrolled(page, Math.sign(SCROLL[k]) * (Math.abs(SCROLL[k]) === 1 ? 1 : page1), cols, rows);
    if (to) { page.scroll = to; kick(); }
  };
  term.keys(k => {
    if (editing) { editing(k); return; }
    if (k.startsWith('\x1b') && k.length > 1) { for (const one of k.match(/\x1b(?:\[[0-9;]*[A-Za-z~]|O.)/g) ?? []) if (one in SCROLL) scroll(one); return; }
    if (k === 'q' && !waiting?.keys.includes('q')) { quitting?.(); return; }
    const key = k === '\r' || k === '\n' ? 'enter' : k === '\x1b' ? 'esc' : k.toLowerCase();
    if (waiting && waiting.keys.includes(key)) { const w = waiting; waiting = null; w.resolve(key); }
  });
  return {
    get page() { return page; },
    /** Shows a new page: its box traces in from now. */
    show(p) { page = { ...p, shownAt: now() }; kick(); return page; },
    /** Redraws after the flow changed the page. */
    update() { kick(); },
    /** Waits for one of `keys` ('enter', 'esc', or a letter). */
    key(keys) { return new Promise(resolve => { waiting = { keys, resolve }; }); },
    /**
     * Edits a line: every key goes to it (q types a q), printable keys and backspace change `value`, tab asks
     * `complete(value)` for a longer one; `change(value)` hears each change. Resolves `{ key: 'enter' | 'esc', value }`.
     */
    line(value, { change = () => {}, complete = v => v } = {}) {
      return new Promise(resolve => {
        const set = v => { value = v; change(v); };
        // one read can hold several keys (a paste, or keys typed fast): each is taken in turn; arrows are ignored
        editing = input => {
          for (const k of input.match(/\x1b\[[0-9;]*[A-Za-z~]|\x1bO.|[\s\S]/gu) ?? []) {
            if (k === '\r' || k === '\n') { editing = null; resolve({ key: 'enter', value }); return; }
            if (k === '\x1b') { editing = null; resolve({ key: 'esc', value }); return; }
            if (k === '\t') set(complete(value));
            else if (k === '\x7f' || k === '\b') set([...value].slice(0, -1).join(''));
            else if (k === '\x15') set(''); // ctrl-u
            else if (k.length === 1 || !k.startsWith('\x1b')) { if (!/[\x00-\x1f\x7f]/.test(k)) set(value + k); }
          }
        };
      });
    },
    /** What to do on q (and when nothing waits for q itself); returns what it did before. */
    onQuit(fn) { const was = quitting; quitting = fn; return was; },
    redraw() { prev = null; kick(); },
    stop() { clearTimeout(timer); timer = null; },
    now,
  };
}

/** Runs `cmd` in bash, each line of its output to `onLine`; resolves its exit code. */
export function runCommand(cmd, onLine, { env = process.env, spawnFn = spawn, onChild = () => {} } = {}) {
  return new Promise(res => {
    const child = spawnFn('bash', ['-c', cmd], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    onChild(child);
    let part = '';
    const take = buf => {
      const lines = (part + buf.toString('utf8')).replace(/\r(?!\n)/g, '\n').split('\n');
      part = lines.pop();
      for (const l of lines) onLine(l.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''));
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('error', () => res(127));
    child.on('close', code => { if (part) onLine(part); res(code ?? 1); });
  });
}

const WELCOME = mac => [
  { text: 'Check what this machine has', right: mac ? 'macOS, Homebrew, Claude Code, git …' : 'Linux, Claude Code, node, git …', at: 36 },
  { text: "Fix what's missing", right: 'only after you say yes', at: 36 },
  { text: 'Install Ringmaster', right: 'ringmaster install', at: 36 },
  { text: 'Add your first project', right: 'ringmaster init, in a folder', at: 36 },
  { text: 'Open the board', right: 'http://localhost:4777', at: 36 },
].map(l => ({ ...l, text: `·  ${l.text}`, at: l.at + 3 }));

/**
 * The welcome and the checks. Resolves `{ ok, env, changes }`: whether every need is met (or skipped), the
 * environment the next steps run with (a skip can set RINGMASTER_NO_TIMER), and every change made, with its undo.
 */
export async function checkMachine(ui, io = {}) {
  const env = { ...(io.env ?? process.env) };
  const home = io.home ?? homedir();
  // where the fixes put things, without sudo; last, so what's already on PATH wins
  if (!(env.PATH ?? '').split(':').includes(`${home}/.local/bin`)) env.PATH = `${env.PATH ?? ''}:${home}/.local/bin`;
  const sleep = io.sleep ?? later;
  const changes = [];
  const mac = (io.platform ?? (env.RINGMASTER_OS || process.platform)) === 'darwin';
  ui.show({ step: '', title: 'what happens', pad: true, lines: WELCOME(mac), body: [
    { text: 'Nothing changes on this machine without a yes from you. Every change is listed at the end, with how to undo it.' },
  ], keys: 'enter begin · q quit' });
  await ui.key(['enter']);

  const list = machineChecks({ ...io, env, home });
  const rows = list.map(c => ({ label: c.label, state: 'todo' }));
  ui.show({ step: '1 of 4 · checks', title: 'this machine', rows, keys: 'q quit' });
  if (!(await runChecks(ui, list, rows, { env, changes, sleep, spawn: io.spawn }))) return { ok: false, env, changes };
  return { ok: true, env, changes };
}

/** The doctor's versions (core/doctor.mjs) as checks: what it found first, found again on an r. */
export function versionChecks(gather, rowsOf) {
  return gather().then(first => rowsOf(first).map(v => ({
    id: v.id, label: v.label,
    async run(tries) { return tries ? (rowsOf(await gather()).find(x => x.id === v.id) ?? { state: 'ok', found: 'gone' }) : v; },
  })));
}

/**
 * `ringmaster setup --doctor` (T277): one screen, three groups, check-only. This machine (the setup's own checks),
 * versions (what `ringmaster doctor` reports) and running (running.mjs). A fix is offered as the setup offers it, run
 * only after a yes; anything not put right is left as it is (enter goes on), so one run shows everything. Then it
 * stops, the changes listed with their undo. `io`: as checkMachine's, and `versions` (a promise of the versions'
 * checks, versionChecks above), `running` (the running checks). Resolves `{ ok, failed, changes, said }`.
 */
export async function doctor(ui, io = {}) {
  const env = { ...(io.env ?? process.env) };
  const home = io.home ?? homedir();
  if (!(env.PATH ?? '').split(':').includes(`${home}/.local/bin`)) env.PATH = `${env.PATH ?? ''}:${home}/.local/bin`;
  const sleep = io.sleep ?? later;
  const changes = [];
  // the versions are found alongside the machine's checks (the board's answer can take 2 s)
  const versions = io.versions ?? Promise.resolve([]);
  versions.catch(() => {});
  const groups = [
    { head: 'this machine', list: machineChecks({ ...io, env, home, doctor: true }) },
    { head: 'versions', list: null, wait: 'finding them' },
    { head: 'running', list: io.running ?? [] },
  ];
  const rows = [];
  for (const g of groups) {
    if (rows.length) rows.push({ gap: true });
    rows.push({ head: g.head });
    g.rows = g.list ? g.list.map(c => ({ label: c.label, state: 'todo' })) : [{ label: g.wait, state: 'todo' }];
    rows.push(...g.rows);
  }
  ui.show({ step: 'doctor · check only', title: 'this install', rows, keys: 'q quit' });
  for (const g of groups) {
    if (!g.list) {
      g.rows[0].state = 'run'; ui.update();
      g.list = await versions;
      const fresh = g.list.map(c => ({ label: c.label, state: 'todo' }));
      rows.splice(rows.indexOf(g.rows[0]), 1, ...fresh);
      g.rows = fresh;
      ui.update();
    }
    if (!(await runChecks(ui, g.list, g.rows, { env, changes, sleep, spawn: io.spawn, doctor: true }))) break;
  }
  const failed = rows.filter(r => r.state === 'fail' || r.state === 'need');
  const summary = failed.length ? `${failed.length === 1 ? '1 thing' : `${failed.length} things`} to put right: ${failed.map(r => r.label).join(', ')}.` : 'Everything is ok.';
  const undo = changes.flatMap(c => [{ text: `✓ ${c.what}` }, ...(c.undo ? [{ kind: 'cmd', text: `undo: ${c.undo}` }] : [])]);
  Object.assign(ui.page, {
    body: [{ text: summary, cream: true }, { kind: 'gap' }, ...(changes.length ? [{ text: 'Changed, with how to undo it:' }, ...undo] : [{ text: 'Nothing was changed.' }])],
    keys: 'enter close',
  });
  ui.update();
  await ui.key(['enter']);
  const said = [summary, ...changes.flatMap(c => [`  ✓ ${c.what}`, ...(c.undo ? [`      undo: ${c.undo}`] : [])])];
  return { ok: !failed.length, failed: failed.map(r => r.label), changes, said };
}

/**
 * Runs `list` (checks.mjs's shape) into `rows` on the page showing: each row turns as its check runs, a fix asks yes
 * first (its change, with its undo, goes in `changes`), a failure shows what only you can run and waits for r. The
 * doctor (T277) goes on past what isn't put right (enter), so one run shows everything; the setup waits until it is.
 * A check's `run(tries)` hears how many times it has run before. An `optional` one (Codex) is never waited on or
 * failed for: a no, or going on past it, is its `skip`. A question (where members run, T393) shows its options and
 * waits for one. A skip whose `then()` names a check runs the list again from that check (the other choice's tool).
 * Resolves false when a final failure was quit at.
 */
async function runChecks(ui, list, rows, { env, changes, sleep, spawn, doctor = false }) {
  const goOn = doctor ? ['enter go on'] : [];
  // a skip: its env, then its `then()`; a check it names runs again, and the ones after it, from their rows' todo
  const skipped = (row, r, i) => {
    Object.assign(env, r.skip.env); row.state = 'skip'; row.found = r.skip.note; row.at = ui.now();
    const back = list.findIndex(c => c.id === r.skip.then?.());
    if (back >= 0) for (let j = back; j <= i; j++) Object.assign(rows[j], { state: 'todo', found: '' });
    ui.update();
    return back >= 0 ? back - 1 : i;
  };
  for (let i = 0; i < list.length; i++) {
    const row = rows[i];
    for (let tries = 0; ; tries++) {
      row.state = 'run'; row.found = ''; ui.update();
      const t0 = ui.now();
      const r = await list[i].run(tries);
      const left = MIN_RUN - (ui.now() - t0);
      if (left > 0) await sleep(left);
      row.found = r.found; row.at = ui.now();
      if (r.state === 'ok' || r.state === 'warn' || r.state === 'skip') { row.state = r.state; ui.update(); break; }
      if (r.state === 'ask') {
        row.state = 'need';
        Object.assign(ui.page, { body: [{ text: r.why }, { kind: 'gap' }, ...r.options.map(o => ({ text: `${o.key}. ${o.text}` }))], keys: [...r.options.map(o => `${o.key} ${o.short}`), 'q quit'].join(' · ') });
        ui.update();
        const k = await ui.key(r.options.map(o => o.key));
        Object.assign(ui.page, { body: [], keys: 'q quit' });
        const a = r.answer(k);
        row.state = a.state; row.found = a.found; row.at = ui.now(); ui.update();
        break;
      }
      if (r.state === 'fix') {
        row.state = 'need';
        // what it would do, when the command doesn't ask itself (Homebrew's dry run), before the question
        const list = r.list ? [{ text: 'It would do this:' }, ...r.list.map(l => ({ text: `  ${l}` })), { kind: 'gap' }] : [];
        Object.assign(ui.page, { body: [{ text: r.why }, { kind: 'gap' }, { kind: 'cmd', text: r.cmd }, { kind: 'gap' }, ...list, { text: `Run it?  y yes · n no, ${r.optional ? 'skip it' : "I'll do it"}`, kind: 'ask' }], keys: 'y yes · n no · q quit' });
        ui.update();
        const k = await ui.key(['y', 'n']);
        if (k === 'y') {
          row.state = 'run'; row.found = r.cmd;
          Object.assign(ui.page, { log: [], logRows: 6, body: [], keys: 'q quit' });
          ui.update();
          const code = await runCommand(r.cmd, l => { ui.page.log.push(l); ui.update(); }, { env, spawnFn: spawn });
          const tail = ui.page.log.slice(-6);
          Object.assign(ui.page, { log: undefined, body: [] });
          if (code === 0) { changes.push({ what: r.did ?? `Ran ${r.cmd}`, undo: r.undo }); continue; } // checked again
          row.state = 'fail'; row.found = `the command failed (exit ${code})`; row.at = ui.now();
          Object.assign(ui.page, { log: tail, logRows: 6 });
        } else if (r.optional) { row.state = 'skip'; row.found = r.skip.note; row.at = ui.now(); ui.update(); break; } // an optional no is a skip
        else { row.state = 'fail'; row.found = 'not fixed'; row.at = ui.now(); }
        // a fix that can be gone without (an old git) or that has another way (tmux or Ghostty on a Mac) offers that too
        Object.assign(ui.page, { body: [{ text: 'Run it yourself, in another terminal, then check again:' }, { kind: 'gap' }, { kind: 'cmd', text: r.cmd }], keys: ['r check again', ...goOn, r.skip ? `s ${r.skip.label} (${r.skip.note})` : '', 'q quit'].filter(Boolean).join(' · ') });
        ui.update();
        const again = await ui.key([...(doctor ? ['enter'] : []), 'r', ...(r.skip ? ['s'] : [])]);
        Object.assign(ui.page, { body: [], log: undefined, keys: 'q quit' });
        if (again === 's' || (again === 'enter' && r.optional)) { i = skipped(row, r, i); break; }
        if (again === 'enter') { ui.update(); break; }
        continue;
      }
      // a fail: what only you can do
      row.state = 'fail'; ui.update();
      const keys = doctor ? ['enter', ...(r.final ? [] : ['r']), ...(r.skip ? ['s'] : [])] : r.final ? ['q'] : r.skip ? ['r', 's'] : ['r'];
      Object.assign(ui.page, {
        body: [{ text: r.why }, ...(r.steps.length ? [{ kind: 'gap' }] : []), ...r.steps.map(s => ({ kind: 'cmd', text: s.cmd, note: s.note }))],
        keys: [r.final ? '' : 'r check again', ...goOn, r.skip ? `s ${r.skip.label} (${r.skip.note})` : '', 'q quit'].filter(Boolean).join(' · '),
      });
      ui.update();
      const k = await ui.key(keys);
      Object.assign(ui.page, { body: [], keys: 'q quit' });
      if (k === 'q') return false;
      if (k === 'enter' && !r.optional) { ui.update(); break; }
      if (k === 's' || k === 'enter') { i = skipped(row, r, i); break; }
    }
  }
  return true;
}

/** `ringmaster install`'s steps, by the name its sync writes to SYNC_STEP as each starts, then the two it does after. */
const INSTALL = [
  { step: "the harness's source checkout", label: 'Record this checkout as the source' },
  { step: 'the new harness copy', label: 'Copy main into the harness', also: 'the check of the new harness copy' },
  { step: "the harness's packages", label: "Install the harness's packages" },
  { step: 'the switch to the new harness copy', label: 'Switch to the new copy' },
  { step: 'the board page build', label: 'Build the board page', slow: true },
  { label: 'Start the board, previews and watchdog' },
  { label: 'Link ringmaster into ~/.local/bin' },
];
const UNITS = ['ringmaster-watchdog.service', 'ringmaster-watchdog.timer', 'ringmaster-board.service', 'ringmaster-previews.service'];
/** The install's undo: its units stopped and their files gone (when it made them; a Mac's launchd agents, T272), the
 *  link, the harness. */
export const undoInstall = ({ units = true, platform = process.env.RINGMASTER_OS || process.platform } = {}) => [
  ...(units && platform === 'darwin' ? undoAgents() : units ? [
    'systemctl --user disable --now ringmaster-watchdog.timer ringmaster-board ringmaster-previews',
    `rm ${UNITS.map(u => `~/.config/systemd/user/${u}`).join(' ')}`,
    'systemctl --user daemon-reload',
  ] : []),
  'rm ~/.local/bin/ringmaster', 'rm -r ~/.local/share/ringmaster',
].join('; ');
const MACHINE_LEFT = 'this machine\'s settings in ~/.config/ringmaster/config.json';
const tilde = (p, home) => (p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);

/**
 * Runs `ringmaster install` from the checkout at `root`, its steps as rows (from the step file its sync writes), its
 * output in a window under them. q stops it cleanly. Resolves `{ ok, changes }`.
 */
export async function installRingmaster(ui, { env, root, home = homedir(), io = {} }) {
  // a harness here already (an earlier install, or setup run again): installing again changes nothing to undo
  const had = (io.exists ?? existsSync)(join(home, '.local', 'share', 'ringmaster', 'current'));
  const stepFile = join(io.tmp ?? tmpdir(), `ringmaster-setup-${process.pid}.step`);
  const noUnits = !!env.RINGMASTER_NO_TIMER;
  for (;;) {
    const rows = INSTALL.map(r => ({ label: r.label, state: 'todo' }));
    if (noUnits) Object.assign(rows[5], { state: 'skip', found: 'you run `ringmaster board` yourself' });
    ui.show({ step: '2 of 4 · install', title: 'ringmaster install', rows, labelW: 42, log: [], logRows: 6, keys: 'q quit (the install stops cleanly; run setup again to carry on)' });
    let current = -1, child = null, stopped = false;
    const reach = (k, found) => {
      for (let i = 0; i < k; i++) if (rows[i].state === 'run' || rows[i].state === 'todo') {
        rows[i].state = 'ok'; rows[i].at = ui.now(); rows[i].since = undefined;
      }
      if (k < rows.length && rows[k].state !== 'skip') { rows[k].state = 'run'; if (found) rows[k].found = found; if (INSTALL[k].slow) rows[k].since = ui.now(); }
      current = k; ui.update();
    };
    reach(0, tilde(root, home));
    const poll = setInterval(() => {
      let text = '';
      try { text = readFileSync(stepFile, 'utf8').trim(); } catch { return; }
      const k = INSTALL.findIndex(r => r.step && (text.startsWith(r.step) || (r.also && text.startsWith(r.also))));
      if (k > current) reach(k, k === 1 ? text.match(/\((.*)\)/)?.[1] : '');
    }, 100);
    const quitWas = ui.onQuit(() => { stopped = true; child?.kill('SIGTERM'); });
    const code = await runCommand(`${shq(`${root}/bin/ringmaster`)} install`, l => { if (l.trim()) { ui.page.log.push(l); ui.update(); } }, {
      env: { ...env, SYNC_STEP: stepFile }, spawnFn: io.spawn, onChild: c => { child = c; },
    });
    clearInterval(poll);
    ui.onQuit(quitWas);
    try { rmSync(stepFile, { force: true }); } catch {}
    if (stopped) { quitWas?.(); return { ok: false, changes: [] }; }
    const build = rows[4];
    if (code === 0) {
      if (build.since != null) build.found = `built in ${clockText(ui.now() - build.since)}`;
      rows[5].found ||= (env.RINGMASTER_OS || process.platform) === 'darwin' ? 'launchd agents, loaded' : 'systemd user units, enabled';
      rows[6].found = '~/.local/bin/ringmaster';
      // what its sync didn't need to do (the copy was current already), then the units and the link, in quick order
      for (let k = current + 1; k <= rows.length; k++) {
        if (INSTALL[k]?.step && !rows[k].found) rows[k].found = 'already current';
        reach(k);
        await (io.sleep ?? later)(90);
      }
      // the page's build, as sync.json has it: a failed one keeps the last good page, and a new machine has none
      let sync = {};
      try { sync = JSON.parse((io.read ?? (p => readFileSync(p, 'utf8')))(join(home, '.local', 'share', 'ringmaster', 'sync.json'))); } catch {}
      if (sync.page === 'failed') {
        Object.assign(build, { state: 'warn', found: 'failed', at: ui.now() });
        ui.page.body = [{ text: `The board page didn't build, so the board shows a note in its place. Why: ${tilde(join(home, '.local', 'share', 'ringmaster', 'releases', sync.hash ?? '*', 'board-build.log'), home)}. \`ringmaster sync\` builds it again.` }];
      } else if (sync.page === 'building') build.found = 'builds in the background';
      Object.assign(ui.page, { keys: 'enter go on · q quit' });
      ui.update();
      await ui.key(['enter']);
      return { ok: true, changes: had ? [] : [{ what: 'Installed Ringmaster', undo: undoInstall({ units: !noUnits }), left: MACHINE_LEFT }] };
    }
    const row = rows[Math.max(0, current)];
    Object.assign(row, { state: 'fail', found: `stopped (exit ${code})`, at: ui.now(), since: undefined });
    Object.assign(ui.page, {
      body: [{ text: "ringmaster install stopped; its last lines are above. Put right what they say, then run it again (it carries on from where it got to)." }],
      keys: 'r run it again · q quit',
    });
    ui.update();
    await ui.key(['r']);
  }
}

/** `~/x` as a path, and a path as `~/x`. */
const expand = (p, home) => (p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p);

/** What's at `dir`: `{ kind: 'new' | 'file' | 'plain' | 'repo', top, branch, dirty, setUp }` (git through `exec`). */
export async function folderState(dir, exec, fs = { existsSync, statSync }) {
  if (!dir.startsWith('/')) return { kind: 'relative' };
  if (!fs.existsSync(dir)) return { kind: 'new' };
  if (!fs.statSync(dir).isDirectory()) return { kind: 'file' };
  const top = await exec('git', ['-C', dir, 'rev-parse', '--show-toplevel']);
  if (top.code !== 0) return { kind: 'plain' };
  const branch = (await exec('git', ['-C', dir, 'branch', '--show-current'])).out || 'a detached HEAD';
  const dirty = (await exec('git', ['-C', dir, 'status', '--porcelain'])).out.split('\n').filter(Boolean).length;
  return { kind: 'repo', top: top.out, branch, dirty, setUp: fs.existsSync(join(top.out, '.ringmaster', 'config.json')) };
}

/** The lines under the folder: what it is, and what happens next. */
function folderLines(st, home) {
  const L = (state, mark, text) => ({ state, mark, text });
  const init = L('todo', '·', "ringmaster init will add .ringmaster/ and the project's data folder");
  const own = L('todo', ' ', '(it adds missing files only; never touches your own)');
  if (st.kind === 'relative') return [L('fail', '✗', 'a full path, please: /… or ~/…')];
  if (st.kind === 'file') return [L('fail', '✗', "that's a file, not a folder")];
  if (st.kind === 'new') return [L('warn', '!', 'a new folder: the setup makes it, runs git init and makes a first save (asked first)'), init, own];
  if (st.kind === 'plain') return [L('warn', '!', 'not a git repo: the setup runs git init in it and makes a first save (asked first)'), init, own];
  const where = st.top ? tilde(st.top, home) : '';
  const head = L('ok', '✓', `a git repo, on ${st.branch}, ${st.dirty ? `${st.dirty} file${st.dirty === 1 ? '' : 's'} changed` : 'clean'}${where && st.top !== st.dir ? `  (${where})` : ''}`);
  if (st.setUp) return [head, L('ok', '✓', 'set up for Ringmaster already: init adds only what is missing'), own];
  return [head, init, own];
}

/** Tab: the folder names that go on from what's typed. */
export function completeFolder(value, home, fs = { readdirSync }) {
  const full = expand(value, home);
  const cut = full.lastIndexOf('/') + 1, dir = full.slice(0, cut) || '/', part = full.slice(cut);
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && d.name.startsWith(part) && (part.startsWith('.') || !d.name.startsWith('.'))).map(d => d.name); } catch {}
  if (!names.length) return { value, options: [] };
  let common = names[0];
  for (const n of names) while (!n.startsWith(common)) common = common.slice(0, -1);
  const done = names.length === 1 ? `${common}/` : common;
  return { value: value.slice(0, value.length - part.length) + done, options: names.length > 1 ? names.sort() : [] };
}

/**
 * The first project: a folder (typed, tab completes), `git init` asked for one that isn't a repo, then
 * `ringmaster init` in it. Resolves `{ ok, dir, changes }`.
 */
export async function firstProject(ui, { env, root, home = homedir(), cwd = process.cwd(), io = {} }) {
  const exec = io.exec ?? ((c, a) => runQuiet(c, a, env));
  const fs = io.fs ?? { existsSync, statSync, readdirSync };
  const here = await exec('git', ['-C', cwd, 'rev-parse', '--show-toplevel']);
  const start = here.code === 0 && here.out !== root ? tilde(here.out, home) : PROJECTS_FOLDER;
  let value = start;
  const changes = [];
  for (;;) {
    const page = ui.show({ step: '3 of 4 · project', title: 'your first project', pad: true, lines: [], keys: 'enter use this folder · tab complete · esc start over' });
    let asked = 0, options = [], completed = null;
    const look = async v => {
      const n = ++asked, dir = expand(v.replace(/\/+$/, '') || '/', home);
      const st = { ...(await folderState(dir, exec, fs)), dir };
      if (n !== asked) return null; // typed on since
      page.lines = [
        { text: 'Which folder? A git repo, or a folder to make one in.' }, { text: '' }, { field: v }, { text: '' },
        ...(options.length ? [{ text: `   ${fit(options.join('  '), 70)}`, dim: true }] : folderLines(st, home)),
      ];
      ui.update();
      return st;
    };
    page.lines = [{ text: 'Which folder? A git repo, or a folder to make one in.' }, { text: '' }, { field: value }, { text: '' }];
    let st = await look(value);
    const r = await ui.line(value, {
      change: v => { if (v !== completed) options = []; completed = null; value = v; page.lines[2] = { field: v }; ui.update(); look(v); },
      complete: v => { const c = completeFolder(v, home, fs); options = c.options; completed = c.value; return c.value; },
    });
    if (r.key === 'esc') { value = start; continue; } // start over
    value = r.value;
    st = await look(value);
    if (!st || ['relative', 'file'].includes(st.kind)) continue;
    const dir = st.dir;
    if (st.kind === 'new' || st.kind === 'plain') {
      // the repo starts on main with an empty first save (T282): `ringmaster team` branches from main, so a member can
      // start without a hand-made commit, and no file is added behind the user's back
      const who = await gitIdentity(ui, page, exec);
      if (!who) continue;
      const g = `git -C ${shq(dir)}`;
      const cmd = [
        ...(st.kind === 'new' ? [`mkdir -p ${shq(dir)}`] : []),
        `${g} init -b main`,
        ...(who.name ? [`${g} config user.name ${shq(who.name)}`] : []),
        ...(who.email ? [`${g} config user.email ${shq(who.email)}`] : []),
        `${g} commit --allow-empty -m 'Start the project'`,
      ].join(' && ');
      Object.assign(page, { body: [{ text: st.kind === 'new' ? `${tilde(dir, home)} doesn't exist yet. Make it, as a git repo:` : `${tilde(dir, home)} isn't a git repo. Make it one:` }, { kind: 'gap' }, { kind: 'cmd', text: cmd }, { kind: 'gap' }, { text: 'It starts on main with an empty first save (no files added), so members can branch from it.' }, { kind: 'gap' }, { text: 'Run it?  y yes · n no, pick another folder', kind: 'ask' }], keys: 'y yes · n no · q quit' });
      ui.update();
      if ((await ui.key(['y', 'n'])) === 'n') continue;
      const out = [];
      const code = await runCommand(cmd, l => out.push(l), { env, spawnFn: io.spawn });
      if (code !== 0) {
        Object.assign(page, { body: [{ text: `That stopped (exit ${code}): ${out.slice(-2).join(' ')}` }], keys: 'enter pick another folder · q quit' });
        ui.update();
        await ui.key(['enter']);
        continue;
      }
      changes.push({ what: `Made ${tilde(dir, home)} a git repo, with a first save on main`, undo: st.kind === 'new' ? `rm -r ${shPath(dir, home)}` : `rm -r ${shPath(join(dir, '.git'), home)}` });
    }
    // init sets up the repo's top folder (a subfolder of a repo too), so the undo and the registration are about it.
    // Another computer's project (T961) is set up only after a yes; for a new one, this computer is named, once,
    // and again only when its name can't be saved in a repo any more (a computer on the network has it now, say)
    const proj = st.kind === 'repo' && st.top ? st.top : dir, machine = machineSettings(env, home, io.read);
    const away = runsOn(proj, machine);
    let flags = '';
    if (away) {
      if (!(await setUpAnyway(ui, page, away, tilde(proj, home)))) continue;
      flags = ' --anyway';
    } else if (!fs.existsSync(join(proj, '.ringmaster', 'config.json'))) {
      const names = await (io.network ?? networkNames)(machine), kept = chosen(machine), wrong = kept ? nameProblem(kept, machine, names) : '';
      if (!kept || wrong) {
        const name = await computerName(ui, page, machine, home, names, wrong);
        if (!name) continue;
        flags = ` --computer ${shq(name)}`;
      }
    }
    const theirs = repoCommands(proj, machine.projects ?? [], undefined, machine.agreed);
    if (theirs.odd) {
      Object.assign(page, { lines: [{ text: tilde(proj, home), cream: true, bold: true }, { text: '' }, { state: 'fail', mark: '✗', text: 'One of its settings is blank or isn\'t plain text' }],
        body: [{ text: `What "${theirs.odd}" in its .ringmaster/config.json would run can't be shown. Nothing was changed.` }], keys: 'enter pick another folder · q quit' });
      ui.update();
      await ui.key(['enter']);
      continue;
    }
    if (theirs.commands.length) {
      if (!(await runTheirs(ui, page, theirs.commands, tilde(proj, home)))) continue;
      flags += ` --agree ${theirs.agree}`;
    }
    // ringmaster init, in the folder; its added files listed as they come
    const added = [];
    let own = false;
    Object.assign(page, { body: [], log: [], logRows: 6, keys: '' });
    page.lines = [{ text: tilde(dir, home), cream: true, bold: true }, { text: '' }];
    ui.update();
    const { RINGMASTER_PROJECT, ...clean } = env;
    if (env.RINGMASTER_CONFIG) clean.RINGMASTER_CONFIG = resolve(env.RINGMASTER_CONFIG); // the same file from the project's folder (T975)
    // what was there before, so the undo removes only what init adds: a new top folder whole, else its new files
    const before = new Set(fs.existsSync(proj) ? fs.readdirSync(proj) : []);
    const registered = machineProjects(env, home, io.read).includes(proj);
    const code = await runCommand(`cd ${shq(dir)} && ${shq(`${root}/bin/ringmaster`)} init${flags}`, l => {
      const m = l.match(/^\s*added (.+)$/);
      if (m) { added.push(m[1]); page.lines.push({ state: 'ok', mark: '✓', text: `added ${m[1]}` }); }
      else if (l.startsWith('  runs on ')) own = true; // its last lines, how to commit: the page says that itself
      else if (l.trim() && !own) page.log.push(l);
      ui.update();
    }, { env: clean, spawnFn: io.spawn });
    if (code !== 0) {
      Object.assign(page, { body: [{ text: `ringmaster init stopped (exit ${code}); its last lines are above.` }], keys: 'enter pick another folder · q quit' });
      ui.update();
      await ui.key(['enter']);
      continue;
    }
    if (!added.length) page.lines.push({ state: 'ok', mark: '✓', text: 'set up already: nothing to add' });
    page.lines.push({ state: 'ok', mark: '✓', text: 'registered with this machine, so the watchdog looks at it' });
    const commit = added.includes('.ringmaster/config.json') ? commitCommand(proj, home) : '';
    Object.assign(page, { log: undefined, body: commit ? [{ text: COMMIT }, { kind: 'cmd', text: commit }] : [], keys: 'enter go on · q quit' });
    ui.update();
    await ui.key(['enter']);
    if (added.length || !registered) {
      const tops = [...new Set(added.map(f => f.split('/')[0]))];
      const undo = tops.flatMap(t => (before.has(t) ? added.filter(f => f.split('/')[0] === t).map(f => `rm ${shPath(join(proj, f), home)}`) : [`rm -r ${shPath(join(proj, t), home)}`])).join('; ');
      changes.push({ what: `Set up ${tilde(proj, home)}`, ...(undo && { undo }), ...(!registered && { left: `its line in projects, in ~/.config/ringmaster/config.json` }), ...(commit && { commit }) });
    }
    return { ok: true, dir, changes };
  }
}

/**
 * The name and email git saves under (T282). Set already: `{}`, nothing asked. Missing: asked for here, with the other
 * questions, and returned to set in the new project's own git settings (its undo removes them with .git); null on esc.
 */
async function gitIdentity(ui, page, exec) {
  // read outside any repo: what a new one sees
  const has = async k => { const r = await exec('git', ['-C', '/', 'config', '--get', k]); return r.code === 0 && r.out.trim() !== ''; };
  const want = [['user.name', 'Your name'], ['user.email', 'Your email']];
  const missing = [];
  for (const [k, label] of want) if (!(await has(k))) missing.push([k, label]);
  if (!missing.length) return {};
  const who = {}, lines = page.lines;
  for (const [k, label] of missing) {
    for (;;) {
      const ask = v => [
        { text: "Git doesn't know who you are yet. The project's first save needs a name and an email;" },
        { text: "they go in this project's git settings only." }, { text: '' }, { text: `${label}:` }, { field: v },
      ];
      Object.assign(page, { lines: ask(''), body: [], keys: 'enter go on · esc pick another folder' });
      ui.update();
      const r = await ui.line('', { change: v => { page.lines = ask(v); ui.update(); } });
      if (r.key === 'esc') return null;
      if (r.value.trim()) { who[k === 'user.name' ? 'name' : 'email'] = r.value.trim(); break; }
    }
  }
  page.lines = lines;
  return who;
}
/** The page for a project that runs on another computer (T961): whether to set it up here too. */
async function setUpAnyway(ui, page, away, folder) {
  page.lines = [{ text: folder, cream: true, bold: true }, { text: '' }, { state: 'warn', mark: '!', text: `Already runs on ${away}` }];
  Object.assign(page, {
    body: [
      { text: `It's set up there, with its own board and PM. To carry on where you left off, connect to ${away} instead. To find its board's address, run this on ${away}:` },
      { kind: 'cmd', text: 'ringmaster phone' }, { kind: 'gap' },
      { text: 'Setting it up here too makes a second board and a second PM. Neither would know what the other is doing.' }, { kind: 'gap' },
      { text: 'Set it up here anyway?  y yes · n no, pick another folder', kind: 'ask' },
    ], keys: 'y yes · n no · q quit',
  });
  ui.update();
  return (await ui.key(['y', 'n'])) === 'y';
}
/** The page for a repo that brings commands of its own (T975): whether Ringmaster may run them. Every one is whole, in rows
 *  that scroll. A letter past the Latin ones goes by its code: a wide one takes two columns, and would push a row's end
 *  off the screen. */
async function runTheirs(ui, page, commands, folder) {
  const rows = byWhen(commands).flatMap(([when, runs]) => [{ head: when }, ...runs.flatMap(run => run.replace(/[^\x20-\x7e\xa1-\u024f]/gu, c => `\\u{${c.codePointAt(0).toString(16)}}`).match(/.{1,64}/gu).map((text, i) => ({ text: `${i ? '  ' : ''}${text}` })))]);
  Object.assign(page, {
    rows: [{ text: folder }, ...rows], scroll: undefined, lines: undefined,
    body: [
      { text: `This repo brings ${commands.length === 1 ? 'a command of its own, and Ringmaster would run it' : `${commands.length} commands of its own, and Ringmaster would run them`}. Go on only if you trust where the repo came from.` }, { kind: 'gap' },
      { text: `Set it up with ${commands.length === 1 ? 'this command' : 'these commands'}?  y yes · n no, pick another folder`, kind: 'ask' },
    ], keys: 'y yes · n no · q quit',
  });
  ui.update();
  const yes = (await ui.key(['y', 'n'])) === 'y';
  Object.assign(page, { rows: undefined, scroll: undefined, lines: [] });
  return yes;
}
/** This computer's name (T961), asked before its first new project: the name, or null on esc. `names`: networkNames';
 *  `wrong`: why the name it had can't be saved, when that's why it's asked. */
async function computerName(ui, page, machine, home, names, wrong) {
  let value = suggestion(machine, names, { used: usedNames(machine, expand(PROJECTS_FOLDER, home)) });
  for (;;) {
    const ask = v => [
      { text: 'Name this computer. Setting the project up on another one then says where it' }, { text: 'already runs, so give each of your computers its own name.' }, { text: '' },
      { text: "It's saved in the project's settings: anyone with the repo can read it." }, { text: '' },
      { field: v }, ...(wrong ? [{ text: '' }, { state: 'fail', mark: '✗', text: wrong }] : []),
    ];
    Object.assign(page, { lines: ask(value), body: [], keys: 'enter go on · esc pick another folder' });
    ui.update();
    const r = await ui.line(value, { change: v => { wrong = ''; page.lines = ask(v); ui.update(); } });
    if (r.key === 'esc') return null;
    value = r.value.trim();
    wrong = nameProblem(value, machine, names);
    if (!wrong) return value;
  }
}
const COMMIT = 'Commit this, then push, so your other computers know:';
/** This machine's settings (~/.config/ringmaster/config.json, or RINGMASTER_CONFIG), and the projects registered in them. */
const machineSettings = (env, home, read = p => readFileSync(p, 'utf8')) => {
  try { return JSON.parse(read(env.RINGMASTER_CONFIG || join(home, '.config', 'ringmaster', 'config.json'))) ?? {}; } catch { return {}; }
};
const machineProjects = (...a) => machineSettings(...a).projects ?? [];
const fit = (t, n) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);
const runQuiet = (c, a, env) => runQuietly(c, a, { env });

/**
 * Done: every change and its undo, then the board opens in the browser (when its unit runs it) and the ring in the
 * header lights once. Stays until enter, so the list can be read or copied. Returns the page's words as plain lines
 * (`said`), for the terminal once the setup's screen has gone: so the undos and what's next stay in its scrollback.
 */
export async function handOff(ui, { changes, dir, env, home = homedir(), io = {} }) {
  let port = 4777;
  try { port = JSON.parse((io.read ?? (p => readFileSync(p, 'utf8')))(join(home, '.config', 'ringmaster', 'config.json'))).port || port; } catch {}
  const url = `http://localhost:${port}`;
  const lines = changes.length ? changes.flatMap(c => [
    { state: 'ok', mark: '✓', text: c.what },
    // undo: hangs, so a long one reads as one command (66 columns fit the box at 80 x 24)
    ...(c.undo ? wrap(c.undo, 60).map((text, i) => ({ text: `${i ? '      ' : 'undo: '}${text}`, indent: 4 })) : []),
    ...(c.left ? wrap(`leaves ${c.left}`, 66).map(text => ({ text, indent: 4, dim: true })) : []),
  ]) : [{ state: 'ok', mark: '✓', text: 'Nothing needed changing.' }];
  const open = async () => (await runCommand(`${(env.RINGMASTER_OS || process.platform) === 'darwin' ? 'open' : 'xdg-open'} ${url}`, () => {}, { env, spawnFn: io.spawn })) === 0;
  const board = env.RINGMASTER_NO_TIMER ? null : await open();
  const where = board ? `The board is open at ${url}` : board === false ? `The board is at ${url}: open it in your browser.` : `Start the board with \`ringmaster board\`, then open ${url}.`;
  const next = `cd ${shPath(dir, home)} && ringmaster pm`;
  const said = ['Ringmaster is set up.', ...changes.flatMap(c => [`  ✓ ${c.what}`, ...(c.undo ? [`      undo: ${c.undo}`] : []), ...(c.left ? [`      leaves ${c.left}`] : []), ...(c.commit ? [`      ${COMMIT}`, `        ${c.commit}`] : [])]), '', where, `Next, in your project:  ${next}`];
  const page = ui.show({
    step: '4 of 4 · done', title: 'done', lines, pad: true,
    body: [
      { text: where, cream: true },
      { kind: 'gap' },
      { kind: 'next', text: 'Next, in your project:', cmd: next },
    ],
    keys: board == null ? 'enter close' : 'enter close · o open the board again',
  });
  page.doneAt = page.shownAt + TIMING_DONE;
  ui.update();
  for (;;) {
    const k = await ui.key(board == null ? ['enter'] : ['enter', 'o']);
    if (k === 'enter') return { said };
    await open();
  }
}
const TIMING_DONE = 600; // the ring lights once the list is in
