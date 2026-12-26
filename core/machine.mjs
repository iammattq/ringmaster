#!/usr/bin/env node
// The machine's settings, ~/.config/ringmaster/config.json (RINGMASTER_CONFIG):
//   { "designer": "<name the board shows>", "terminal": "ghostty", "workspace": "2", "promptStates": "<folder>",
//     "source": "<Ringmaster checkout the harness syncs from>", "projects": ["<project main checkout>", …],
//     "boardTheme": "<the board's levain theme: its name, as levain lists it, or its index>" }
//   `projectsFolder` (T1058): the folder projects are kept in, "~/…" or a full path (~/Projects when unset): the board's Add
//   a project looks in it, and sets it; terminal setup starts from it.
//   `terminal` opens the team's and the PM's windows through core/open-window (T271): ghostty, or any command that
//   opens a window running its arguments in the current folder (xdg-terminal-exec; the eval's tmux opener).
//   `memberWindows` (T289): "hidden" (the default) runs each member in a detached tmux session, no window on the screen
//   (core/open-window --tmux; the board's Watch shows it); "windows" opens a terminal window per member, as before. With
//   no tmux installed, members open in windows whatever it says (`ringmaster doctor` offers to install tmux). On a Mac
//   `ringmaster setup` asks which once and writes it (T393), then checks only that one's tool: tmux or Ghostty.
//   `mac` (T776): the SSH host of the Mac that runs `ringmaster heavy --on mac --kind ios`: an alias or a user@host, whose
//   user is the one the builds run as (macHost; RINGMASTER_MAC overrides).
//
//   node core/machine.mjs get <key>              print a value ("" if unset)
//   node core/machine.mjs set-default <key> <v>  set a value unless it is set already
//   node core/machine.mjs register <dir>         add a project (once)
//   node core/machine.mjs projects               print the registered projects, one a line
//   node core/machine.mjs member-windows         print "hidden" or "windows" (memberWindows, its default filled in)
import fs from "node:fs";
import path from "node:path";
import { MACHINE_FILE, badName } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";

export const read = () => readJson(MACHINE_FILE, {});
/** Writes the settings, keeping the file's permissions: one closed to other users stays closed. */
export const write = (m) => { let mode; try { mode = fs.statSync(MACHINE_FILE).mode & 0o777; } catch {} writeJson(MACHINE_FILE, m, mode); };
/** Sets one value in the machine's settings, keeping the rest. */
export const set = (key, value) => write({ ...read(), [key]: value });
/** How members run (T289): "windows" only when the config says so, else "hidden". */
// MACHINE_MEMBER_WINDOWS overrides the machine's (the test config sets "windows": the older tests are of windows)
export const memberWindows = (m = read()) => ((process.env.MACHINE_MEMBER_WINDOWS || m.memberWindows) === "windows" ? "windows" : "hidden");
/** The only user iOS builds run as on the Mac (T776): an account with nothing of the designer's in it. */
export const MAC_USER = "builder";
/** The Mac's SSH host for iOS builds (T776), or "". */
export const macHost = (m = read()) => process.env.RINGMASTER_MAC ?? m.mac ?? "";
/** The tmux server a project's hidden members run in, and a member's session on it (tmux turns . and : into _). */
export const tmuxServer = (project) => `ringmaster-${project}`;
export const tmuxSession = (project, name) => `${project}-${name}`.replace(/[.:]/g, "_");

if (isMain(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  const m = read();
  if (cmd === "get" && a) console.log(m[a] ?? "");
  else if (cmd === "set-default" && a && b !== undefined) { if (m[a] === undefined) { m[a] = b; write(m); } }
  else if (cmd === "register" && a) {
    const dir = path.resolve(a), bad = badName(dir);
    if (bad) { console.error(`machine.mjs register: ${bad}. Nothing was changed`); process.exit(2); }
    m.projects = [...new Set([...(m.projects ?? []), dir])];
    write(m);
  } else if (cmd === "projects") { for (const p of m.projects ?? []) if (fs.existsSync(p)) console.log(p); }
  else if (cmd === "member-windows") console.log(memberWindows(m));
  else { console.error("usage: machine.mjs get <key> | set-default <key> <value> | register <dir> | projects | member-windows"); process.exit(2); }
}
