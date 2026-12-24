// What `ringmaster setup --doctor` checks is running (T277), in the checks' shape (checks.mjs: ok, warn, fix, fail,
// and here skip, for what this machine doesn't have). Each only looks: a command that asks, a file read, the board's
// /api/version. A fix (starting a stopped service) runs only after a yes, through the setup's ask path, with its undo.
//   services   the board, the previews and the watchdog: systemd user units on Linux (as `ringmaster install` writes
//              them), launchd agents on a Mac (core/launchd.mjs, as install and doctor read them)
//   board      answers on its address
//   doorbells  each registered project's: no designer's answer left unrung past the watchdog's 5 minutes (its W-unrung
//              alarm), and, when its doorbell.json names a pid, that process still running
//   PC         answers over SSH, when the machine config names one (skipped when it doesn't)
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { boardPort, boardVersion } from '../doctor.mjs';
import { UNRUNG_MIN, unrungAnswers } from '../doorbell-check.mjs';
import { agentsDir, label as agentLabel, status as agentStatus } from '../launchd.mjs';
import { badName, projectPaths, stateFor } from '../paths.mjs';
import { localIso } from '../queue-lib.mjs';
import { run } from './checks.mjs';

const UNITS = [
  { name: 'board', unit: 'ringmaster-board.service', label: 'board service' },
  { name: 'previews', unit: 'ringmaster-previews.service', label: 'previews service' },
  { name: 'watchdog', unit: 'ringmaster-watchdog.timer', label: 'watchdog timer' },
];
/** How often, and how far apart, the board is asked before it counts as down (a service just started takes a moment). */
const BOARD_TRIES = 4, BOARD_GAP = 500;

/**
 * The running checks, in order: `{ id, label, run() }`. `io` stands in for the machine: `exec` (as checks.mjs's),
 * `read(path)` (text or null), `env`, `platform`, `home`, `machine` (the machine config), `version(port)` (the board's
 * /api/version or null), `agent(name)` (launchd's `{ state }`), `alive(pid, start)`, `paths(root)` and
 * `stateFor(name)` (a project's files and state folder), `now()`, `sleep(ms)`.
 */
export function runningChecks(io = {}) {
  const { env = process.env, home = homedir() } = io;
  const mac = (io.platform ?? (env.RINGMASTER_OS || process.platform)) === 'darwin';
  const exec = io.exec ?? ((c, a) => run(c, a, { env }));
  const read = io.read ?? (p => { try { return readFileSync(p, 'utf8'); } catch { return null; } });
  const json = p => { try { return JSON.parse(read(p) ?? 'null'); } catch { return null; } };
  const machine = io.machine ?? json(env.RINGMASTER_CONFIG || join(home, '.config', 'ringmaster', 'config.json')) ?? {};
  const sleep = io.sleep ?? (ms => new Promise(r => setTimeout(r, ms)));
  const port = boardPort(env, machine);
  const url = `http://localhost:${port}`;

  const linuxService = ({ unit, label }) => ({
    id: `service:${unit}`, label,
    async run() {
      const r = await exec('systemctl', ['--user', 'is-active', unit]);
      const state = r.out.split('\n')[0];
      if (r.code === 0 && state === 'active') return { state: 'ok', found: 'active' };
      if (r.code === 127) return { state: 'warn', found: 'no systemctl: you run `ringmaster board` yourself' };
      if (/Failed to connect|bus/i.test(r.out)) return { state: 'warn', found: 'no user bus: you run `ringmaster board` yourself' };
      const file = (await exec('systemctl', ['--user', 'is-enabled', unit])).out.split('\n')[0];
      if (file === 'not-found' || file === '') return { state: 'fail', found: 'not installed', why: `${unit} isn't installed. \`ringmaster install\` writes and starts the units:`, steps: [{ cmd: 'ringmaster install', note: 'then r' }] };
      return {
        state: 'fix', found: state || 'stopped',
        why: `${unit} is ${state || 'stopped'}.${unit.endsWith('.service') ? ` Why it stopped: journalctl --user -u ${unit} -n 30.` : ''} systemd starts it again, no sudo:`,
        cmd: `systemctl --user start ${unit}`, did: `Started ${unit}`, undo: `systemctl --user stop ${unit}`,
      };
    },
  });
  const macAgent = ({ name, label }) => ({
    id: `agent:${name}`, label: label.replace(/ (service|timer)$/, ' agent'),
    async run() {
      const id = agentLabel(name), domain = 'gui/$(id -u)';
      const { state } = (io.agent ?? (n => agentStatus(n, env)))(name);
      // the watchdog runs every 5 minutes and is "not running" between: loaded is all it needs
      if (state === 'running' || (name === 'watchdog' && state !== 'not-loaded')) return { state: 'ok', found: name === 'watchdog' ? `loaded, every 5 minutes` : 'running' };
      if (state === 'not-loaded') {
        const plist = `${agentsDir(home, env)}/${id}.plist`;
        if (read(plist) == null) return { state: 'fail', found: 'not installed', why: `${id} isn't installed. \`ringmaster install\` writes and loads the agents:`, steps: [{ cmd: 'ringmaster install', note: 'then r' }] };
        return { state: 'fix', found: 'not loaded', why: `${id} isn't loaded. launchd loads it from its plist, no sudo:`, cmd: `launchctl bootstrap ${domain} ${plist.startsWith(`${home}/`) ? `~${plist.slice(home.length)}` : plist}`, did: `Loaded ${id}`, undo: `launchctl bootout ${domain}/${id}` };
      }
      return { state: 'fix', found: state, why: `${id} is loaded but ${state}. Why: ~/.local/share/ringmaster/logs/${name}.log. launchd starts it, no sudo:`, cmd: `launchctl kickstart ${domain}/${id}`, did: `Started ${id}`, undo: `launchctl kill SIGTERM ${domain}/${id}` };
    },
  });

  const board = {
    id: 'board', label: 'the board answers',
    async run() {
      for (let i = 0; i < BOARD_TRIES; i++) {
        if (i) await sleep(BOARD_GAP);
        const v = await (io.version ?? boardVersion)(port);
        if (v) return { state: 'ok', found: url };
      }
      const why = mac ? '~/.local/share/ringmaster/logs/board.log' : 'journalctl --user -u ringmaster-board -n 30';
      return { state: 'fail', found: `nothing answers on ${url}`, why: `Nothing answers on ${url}. If its service is running, its log says why: ${why}. Or start it by hand, in another terminal:`, steps: [{ cmd: 'ringmaster board', note: 'then r' }] };
    },
  };

  const doorbell = root => {
    const name = (io.paths ?? projectPaths)(root).name;
    return {
      id: `doorbell:${name}`, label: `${name}'s doorbell`,
      async run() {
        const bad = badName(root, name);
        if (bad) return { state: 'fail', found: "its name can't be used", why: `${bad}. Until then the board, doctor and the usage rows skip it.`, steps: [] };
        const p = (io.paths ?? projectPaths)(root), state = (io.stateFor ?? stateFor)(name);
        const running = json(`${state}/doorbell.json`);
        if (!running) return { state: 'warn', found: 'no PM seen yet' };
        if (running.pid && !(io.alive ?? (await import('../proc.mjs')).proc.alive)(running.pid, running.start)) {
          return { state: 'fail', found: 'not running: its PM has ended', why: `${name}'s doorbell.json names a process (${running.pid}) that has ended, so nothing rings its PM. Start the PM in the project:`, steps: [{ cmd: `cd ${root} && ringmaster pm --continue`, note: 'then r' }] };
        }
        const left = unrungAnswers({ answers: p.answers, queue: p.queue, bell: p.bell, state, now: (io.now ?? Date.now)() });
        if (left.length) {
          const n = left.length === 1 ? 'an answer' : `${left.length} answers`;
          return {
            state: 'fail', found: `${left.length === 1 ? '1 answer' : n} waiting over ${UNRUNG_MIN} min`,
            why: `The doorbell hasn't rung ${name}'s PM with ${n} (${left.map(a => a.id).join(', ')}) for over ${UNRUNG_MIN} minutes: its hooks may have unloaded, or the PM isn't running. Restart PM on the board, or in the PM's own window:`,
            steps: [{ cmd: `cd ${root} && ringmaster pm --continue`, note: 'then r' }],
          };
        }
        const at = Date.parse(running.at) ? `, loaded ${localIso(new Date(running.at)).slice(0, 16).replace('T', ' ')}` : '';
        return { state: 'ok', found: running.pid ? `running${at}` : `rings${at} (it names no pid to check)` };
      },
    };
  };

  const pc = {
    id: 'pc', label: 'the PC answers',
    async run() {
      const host = machine.pc;
      if (!host) return { state: 'skip', found: 'no PC in the machine config' };
      const r = await exec('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=2', host, 'true']);
      if (r.code === 0) return { state: 'ok', found: `${host}, over SSH` };
      return { state: 'fail', found: `${host} doesn't answer`, why: `${host} didn't answer over SSH in 2 seconds, so heavy jobs run on the laptop. Check it's on and signed in, then:`, steps: [{ cmd: `ssh ${host} uptime`, note: 'then r' }] };
    },
  };

  return [...UNITS.map(mac ? macAgent : linuxService), board, ...(machine.projects ?? []).map(doorbell), pc];
}
