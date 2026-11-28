#!/usr/bin/env node
// setsid -f without util-linux (T269: macOS has no setsid): starts a command in a session of its own, with no
// terminal, and returns at once, so the command outlives whatever ran this.
//
//   node core/detach.mjs <command> [args…]
//
// The command keeps this process's cwd and environment; its stdin, stdout and stderr go to /dev/null (every caller
// threw them away). Exits 0 once the command has started, 127 when it can't be found, 126 when it can't be run.
import { spawn } from "node:child_process";

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) { process.stderr.write("usage: detach.mjs <command> [args…]\n"); process.exit(2); }
const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
child.on("error", (e) => { process.stderr.write(`detach.mjs: ${cmd}: ${e.message}\n`); process.exit(e.code === "ENOENT" ? 127 : 126); });
child.on("spawn", () => { child.unref(); process.exit(0); });
