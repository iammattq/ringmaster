#!/usr/bin/env node
// Pool members' slot windows (T103): each pool member has one window that stays open, running core/slot.sh, which
// takes one assignment at a time and runs its Claude there. The files live in STATE/slots/ (slot.sh's header lists
// them); this module writes the assignment and reads what the loop and its Claude are doing.
//
//   node core/slots.mjs assign <name> <cwd> <branch> <brief> <sid> <model> -- <command…>
//                          write the assignment (exit 3 when one is already waiting: never replaced) (the environment carried over: PATH, RINGMASTER_PROJECT, and
//                          RINGMASTER_SLOT=<name> for the member's hooks)
//   node core/slots.mjs shell <file>       the assignment as shell assignments for slot.sh to eval (cd, exports, cmd, branch)
//   node core/slots.mjs dir               the slots folder
//   node core/slots.mjs open <name>        exit 0 when the slot's loop runs (its window is open), 1 when not
//   node core/slots.mjs claude <name>      the running task's Claude pid, or exit 1
//   node core/slots.mjs unit <name>        the systemd unit the slot's loop runs in (its .scope), or slot-<name> (T428)
import fs from "node:fs";
import { STATE } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { cgroupOf, proc } from "./proc.mjs";

export const SLOTS = STATE + "/slots";
export const assignFile = (name) => `${SLOTS}/${name}.json`;
export const pidFile = (name) => `${SLOTS}/${name}.pid`;
export const stateFile = (name) => `${SLOTS}/${name}.state.json`;

/** A process's start time (core/proc.mjs), or null when there is no such process. */
const procStart = (pid) => proc.start(pid);

/** The slot's loop: { loop, state: "free" | "running", since } while it runs (checked by start time against pid reuse),
 *  else null (never opened, or its window was closed). */
export function slotLoop(name) {
  const s = readJson(stateFile(name), null);
  if (!s?.loop || procStart(s.loop) !== String(s.start)) return null;
  return s;
}

/** The slot's pid file: { pid, start } (start: the start time recorded at launch; null in an older file), or null. */
export function slotPid(name) {
  let pid, start;
  try { [pid, start] = fs.readFileSync(pidFile(name), "utf8").trim().split(/\s+/); } catch { return null; }
  return Number(pid) ? { pid: Number(pid), start: start ?? null } : null;
}

/** The running task's Claude pid in the slot (the process recorded at launch, by its start time), or null. */
export function slotClaude(name) {
  const p = slotPid(name);
  if (!p || !slotLoop(name)) return null;
  const now = procStart(p.pid);
  if (!now || (p.start !== null && now !== p.start)) return null;
  return p.pid;
}

/** The systemd unit a slot's loop runs in, from its cgroup (T428: team.sh re-registers a running slot the registry
 *  lost under it), or `slot-<name>` when the loop isn't seen or runs under no unit of its own. `root`: /proc, in tests
 *  a scratch folder. */
export function slotUnit(name, root = undefined) {
  const s = slotLoop(name);
  const cg = s ? cgroupOf(s.loop, root) : "";
  const leaf = cg.trim().split("\n").pop()?.split("/").pop() ?? "";
  return /\.(scope|service)$/.test(leaf) ? leaf : `slot-${name}`;
}

/** An assignment waiting for the loop to take it, or one it has just taken whose Claude hasn't started yet. */
export const pending = (name) => fs.existsSync(assignFile(name)) || (fs.existsSync(`${SLOTS}/${name}.run.json`) && !fs.existsSync(pidFile(name)) && Boolean(slotLoop(name)));

/** Writes the assignment, whole, so the loop never reads half of one. Returns false, writing nothing, when one is
 *  already waiting: a hard link can't replace a file, so two at once can't both land. */
export function assign(name, a) {
  fs.mkdirSync(SLOTS, { recursive: true });
  const tmp = `${assignFile(name)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ at: new Date().toISOString(), ...a }, null, 2) + "\n");
  try { fs.linkSync(tmp, assignFile(name)); return true; }
  catch (e) { if (e.code === "EEXIST") return false; throw e; }
  finally { fs.rmSync(tmp, { force: true }); }
}

const q = (s) => "'" + String(s).replace(/'/g, `'\\''`) + "'";
/** An assignment as shell lines: cd to its folder, export its environment, cmd=(…) and branch=…. */
export function shell(a) {
  if (!Array.isArray(a?.cmd) || !a.cmd.length || !a.cwd) throw new Error("no command or folder");
  const env = Object.entries(a.env ?? {}).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
  return [`cd -- ${q(a.cwd)} || exit 1`, ...env.map(([k, v]) => `export ${k}=${q(v)}`), `cmd=(${a.cmd.map(q).join(" ")})`, `branch=${q(a.branch ?? "")}`].join("\n");
}

if (isMain(import.meta.url)) {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "assign") {
    const dd = a.indexOf("--");
    const [name, cwd, branch, brief, sid, model] = a.slice(0, dd);
    const command = a.slice(dd + 1);
    if (dd < 0 || !name || !cwd || !command.length) { console.error("usage: slots.mjs assign <name> <cwd> <branch> <brief> <sid> <model> -- <command…>"); process.exit(2); }
    const env = { RINGMASTER_SLOT: name };
    for (const k of ["PATH", "RINGMASTER_PROJECT", "RINGMASTER_HARNESS"]) if (process.env[k]) env[k] = process.env[k];
    if (!assign(name, { cwd, branch, brief, sid, model, cmd: command, env })) { console.error(`slots: ${name} already has an assignment waiting (${assignFile(name)}); not replaced. ringmaster close ${name} --force drops it.`); process.exit(3); }
  } else if (cmd === "shell") {
    try { console.log(shell(JSON.parse(fs.readFileSync(a[0], "utf8")))); } catch (e) { console.error(`slots: ${a[0]}: ${e.message}`); process.exit(1); }
  } else if (cmd === "dir") console.log(SLOTS);
  else if (cmd === "open") process.exit(slotLoop(a[0]) ? 0 : 1);
  else if (cmd === "unit") console.log(slotUnit(a[0]));
  else if (cmd === "claude") { const p = slotClaude(a[0]); if (!p) process.exit(1); console.log(p); }
  else { console.error("usage: slots.mjs assign … | shell <file> | open <name> | claude <name> | unit <name>"); process.exit(2); }
}
