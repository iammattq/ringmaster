#!/usr/bin/env node
// The machine's settings, ~/.config/ringmaster/config.json (RINGMASTER_CONFIG):
//   { "designer": "<name the board shows>", "terminal": "ghostty", "workspace": "2", "promptStates": "<folder>",
//     "source": "<Ringmaster checkout the harness syncs from>", "projects": ["<project main checkout>", …],
//     "boardTheme": "<the board's levain theme: its name, as levain lists it, or its index>" }
//
//   node core/machine.mjs get <key>              print a value ("" if unset)
//   node core/machine.mjs set-default <key> <v>  set a value unless it is set already
//   node core/machine.mjs register <dir>         add a project (once)
//   node core/machine.mjs projects               print the registered projects, one a line
import fs from "node:fs";
import path from "node:path";
import { MACHINE_FILE } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";

export const read = () => readJson(MACHINE_FILE, {});

if (isMain(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  const m = read();
  if (cmd === "get" && a) console.log(m[a] ?? "");
  else if (cmd === "set-default" && a && b !== undefined) { if (m[a] === undefined) { m[a] = b; writeJson(MACHINE_FILE, m); } }
  else if (cmd === "register" && a) {
    const dir = path.resolve(a);
    m.projects = [...new Set([...(m.projects ?? []), dir])];
    writeJson(MACHINE_FILE, m);
  } else if (cmd === "projects") { for (const p of m.projects ?? []) if (fs.existsSync(p)) console.log(p); }
  else { console.error("usage: machine.mjs get <key> | set-default <key> <value> | register <dir> | projects"); process.exit(2); }
}
