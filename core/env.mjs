#!/usr/bin/env node
// The project's paths and config for the shell scripts, as assignments to eval:
//   eval "$(node core/env.mjs)"              project, project_name, pm_name, data, inbox, tasks, team, harness, state, trailer
//   eval "$(node core/env.mjs <member>)"     the same, plus that member's role file, the install command, the allowed
//                                           tools (a bash array), memberMcp (1/0), and the machine's terminal and workspace
// Exits 2 (printing nothing) when there is no project.
import path from "node:path";
import { CONFIG, DATA, HARNESS, INBOX, MACHINE, NAME, PM_NAME, PROJECT, STATE, TASKS, TEAM } from "./paths.mjs";

if (!PROJECT) process.exit(2);
const q = s => "'" + String(s).replace(/'/g, `'\\''`) + "'";
const vars = { project: PROJECT, project_name: NAME, pm_name: PM_NAME, data: DATA, inbox: INBOX, tasks: TASKS, team: TEAM, harness: HARNESS, state: STATE, trailer: CONFIG.commitTrailer ?? "" };
const member = process.argv[2];
const lines = Object.entries(vars).map(([k, v]) => `${k}=${q(v)}`);
if (member) {
  const roles = CONFIG.roles ?? {};
  // a member's role: by name, else "*", else the playbook's member rules
  const role = roles[member] ?? roles["*"] ?? `${HARNESS}/current/playbook/MEMBER.md`;
  lines.push(`role=${q(role.startsWith("/") ? role : path.normalize(role))}`);
  lines.push(`install=${q(CONFIG.install ?? "")}`);
  lines.push(`extra_tools=(${(CONFIG.allowedTools ?? []).map(q).join(" ")})`);
  lines.push(`read_first=(${(CONFIG.readFirst ?? []).map(q).join(" ")})`);
  lines.push(`member_mcp=${CONFIG.memberMcp === true ? 1 : 0}`);
  lines.push(`terminal=${q(MACHINE.terminal ?? "")}`, `workspace=${q(MACHINE.workspace ?? "")}`);
}
console.log(lines.join("\n"));
