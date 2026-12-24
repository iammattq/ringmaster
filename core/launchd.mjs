#!/usr/bin/env node
// The board, previews and watchdog on macOS (T272): launchd agents in ~/Library/LaunchAgents, where Linux has the
// systemd user units in systemd/. One agent per unit, the same commands:
//
//   com.ringmaster.board      `ringmaster board` at login, started again whenever it stops (it ends itself after a sync
//                             makes a newer harness current, and comes back as that version)
//   com.ringmaster.previews   `ringmaster previews`, the same way
//   com.ringmaster.watchdog   `ringmaster sync`, then `ringmaster watchdog`, every 5 minutes (the .timer's job)
//
//   node core/launchd.mjs install <tool dirs>   write the plists and load each agent (bin/ringmaster install, on a Mac)
//   node core/launchd.mjs uninstall             unload them and remove the plists
//   node core/launchd.mjs status <name>         "<state> <runs>" for board, previews or watchdog ("not-loaded 0" when
//                                               launchd doesn't have it)
//
// RINGMASTER_LAUNCHCTL (tests): the launchctl to run. RINGMASTER_LAUNCH_AGENTS (tests): the folder for the plists.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isMain } from "./queue-lib.mjs";

export const NAMES = ["watchdog", "board", "previews"];
export const label = (name) => `com.ringmaster.${name}`;
/** Where the plists go. */
export const agentsDir = (home = os.homedir(), env = process.env) => env.RINGMASTER_LAUNCH_AGENTS || `${home}/Library/LaunchAgents`;
/** Homebrew's bin on Apple Silicon and on Intel: flock, bash and git live there (T267 §4). */
export const BREW_DIRS = ["/opt/homebrew/bin", "/usr/local/bin"];

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** A plist value: a string, a number (an integer), a boolean, an array or a dictionary. */
function value(v, pad) {
  if (typeof v === "boolean") return `${pad}<${v}/>`;
  if (typeof v === "number") return `${pad}<integer>${v}</integer>`;
  if (Array.isArray(v)) return `${pad}<array>\n${v.map(x => value(x, pad + "\t")).join("\n")}\n${pad}</array>`;
  if (v && typeof v === "object") return `${pad}<dict>\n${Object.entries(v).map(([k, x]) => `${pad}\t<key>${xml(k)}</key>\n${value(x, pad + "\t")}`).join("\n")}\n${pad}</dict>`;
  return `${pad}<string>${xml(v)}</string>`;
}

/**
 * One agent's plist. `tools`: the folders of the node and pnpm that ran the install (the units' @TOOL_DIRS@), put before
 * Homebrew's and the system's on its PATH: launchd starts agents with a bare PATH (/usr/bin:/bin:/usr/sbin:/sbin).
 */
export function plist(name, { home = os.homedir(), tools = "", env = process.env } = {}) {
  const harness = env.RINGMASTER_HARNESS || `${home}/.local/share/ringmaster`;
  const rm = `${harness}/current/bin/ringmaster`;
  const PATH = [...tools.split(":"), ...BREW_DIRS, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].filter((d, i, a) => d && a.indexOf(d) === i).join(":");
  const log = `${harness}/logs/${name}.log`;
  const d = { Label: label(name) };
  if (name === "watchdog") Object.assign(d, {
    // a failed sync is recorded in sync.json (red on the board); the watchdog still runs from the last good copy
    ProgramArguments: ["/bin/sh", "-c", `${shq(rm)} sync; exec ${shq(rm)} watchdog`],
    // the timer's sync: it doesn't wait for the board page (built in the background, in a session of its own:
    // core/detach.mjs) and keeps the spacing of a failed page's retries
    EnvironmentVariables: { PATH, RINGMASTER_SYNC_TIMER: "1" },
    StartInterval: 300,
    // what the job started and left running (the page build is detached already) isn't killed when it ends
    AbandonProcessGroup: true,
  });
  else Object.assign(d, {
    ProgramArguments: [rm, name],
    EnvironmentVariables: { PATH },
    RunAtLoad: true,
    // started again whenever it stops, after a second (launchd's default is 10 s: a sync's handover would leave the
    // board down that long). It counts from the last start, so a board that ran longer comes back at once; systemd's
    // RestartSec=100ms counts from the stop (T908)
    KeepAlive: true,
    ThrottleInterval: 1,
  });
  // the journal's part on Linux: the board's page errors (core/board/client-error.mjs) and anything else it says
  Object.assign(d, { StandardOutPath: log, StandardErrorPath: log });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${value(d, "")}\n</plist>\n`;
}

/** The PATH a plist gives its agent ("" when it has none): doctor checks it still reaches node and pnpm. */
export const plistPath = (text) => /<key>PATH<\/key>\s*<string>([^<]*)<\/string>/.exec(text)?.[1]?.replace(/&amp;/g, "&") ?? "";

const launchctl = (args, env = process.env) => spawnSync(env.RINGMASTER_LAUNCHCTL || "launchctl", args, { encoding: "utf8", timeout: 10_000 });
const domain = () => `gui/${process.getuid?.() ?? os.userInfo().uid}`;

/** An agent as launchd has it: { state, runs } from `launchctl print` ("not-loaded", 0 when it hasn't). `runs` counts its
 *  starts since it was loaded: the watchdog logs its rise the way it logs the unit's NRestarts on Linux. */
export function status(name, env = process.env) {
  const r = launchctl(["print", `${domain()}/${label(name)}`], env);
  if (r.status !== 0) return { state: "not-loaded", runs: 0 };
  const out = String(r.stdout ?? "");
  return { state: /^\s*state = (\S+)/m.exec(out)?.[1] ?? "unknown", runs: Number(/^\s*runs = (\d+)/m.exec(out)?.[1] ?? 0) };
}

const POLL_MS = 100, GONE_MS = 5000, BOOTSTRAP_TRIES = 4;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Waits (GONE_MS at most) until launchd no longer has the agent; true when it went. */
function gone(name, env) {
  for (const end = Date.now() + GONE_MS; ; sleep(POLL_MS)) {
    if (status(name, env).state === "not-loaded") return true;
    if (Date.now() >= end) return false;
  }
}

/** Writes each plist and (re)loads an agent whose plist changed or that isn't loaded. Returns what it did, per agent. */
export function install({ home = os.homedir(), tools = "", env = process.env } = {}) {
  const dir = agentsDir(home, env);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(`${env.RINGMASTER_HARNESS || `${home}/.local/share/ringmaster`}/logs`, { recursive: true });
  const did = [];
  for (const name of NAMES) {
    const file = `${dir}/${label(name)}.plist`, text = plist(name, { home, tools, env });
    let was = null; try { was = fs.readFileSync(file, "utf8"); } catch {}
    if (was === text && status(name, env).state !== "not-loaded") { did.push(`${name}: as it was`); continue; }
    // bootstrap refuses an agent that's loaded: a changed plist is loaded again, so it starts with what it now says.
    // bootout returns before launchd has let the service go (a board slow to exit most of all), and a bootstrap then
    // fails with "5: Input/output error": wait until print no longer finds it, and retry a bootstrap that still fails with 5 a few times
    launchctl(["bootout", `${domain()}/${label(name)}`], env);
    gone(name, env);
    fs.writeFileSync(file, text);
    // a `launchctl disable` (by hand) would keep it from loading at all
    launchctl(["enable", `${domain()}/${label(name)}`], env);
    let r;
    for (let i = 0; ; i++) {
      r = launchctl(["bootstrap", domain(), file], env);
      if (r.status !== 5 || i >= BOOTSTRAP_TRIES - 1) break;
      sleep(POLL_MS * 5);
      gone(name, env);
    }
    if (r.status !== 0) throw new Error(`launchctl bootstrap ${label(name)} failed: ${String(r.stderr || r.stdout || `exit ${r.status}`).trim()}`);
    did.push(`${name}: loaded`);
  }
  return did;
}

/** Unloads each agent and removes its plist. */
export function uninstall({ home = os.homedir(), env = process.env } = {}) {
  for (const name of NAMES) {
    launchctl(["bootout", `${domain()}/${label(name)}`], env);
    fs.rmSync(`${agentsDir(home, env)}/${label(name)}.plist`, { force: true });
  }
}

/** The install's undo on a Mac, as commands for the designer (core/setup/flow.mjs undoInstall). */
export const undoCommands = () => [
  ...NAMES.map(n => `launchctl bootout gui/$(id -u)/${label(n)}`),
  `rm ${NAMES.map(n => `~/Library/LaunchAgents/${label(n)}.plist`).join(" ")}`,
];

if (isMain(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === "install") for (const l of install({ tools: arg ?? "" })) console.log(l);
    else if (cmd === "uninstall") uninstall();
    else if (cmd === "status" && NAMES.includes(arg)) { const s = status(arg); console.log(`${s.state} ${s.runs}`); }
    else { console.error("usage: launchd.mjs install <tool dirs> | uninstall | status board|previews|watchdog"); process.exit(2); }
  } catch (e) { console.error(`launchd.mjs: ${e.message}`); process.exit(1); }
}
