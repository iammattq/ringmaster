#!/usr/bin/env node
// timeout(1) without coreutils (T269: macOS has none): runs a command and stops it if it runs too long.
//
//   node core/timeout.mjs [-k <kill after>] <duration> <command> [args…]
//
// Durations are seconds, or a number with s, m, h or d, as timeout(1) takes them. At <duration> the command's whole
// process group gets TERM (it starts as a group of its own, as timeout(1) makes one, so a `sh -c 'a && b'`'s children
// stop too); with -k, KILL <kill after> later if it's still running. Exit codes as timeout(1)'s: the command's own; 124
// when it timed out; 137 when it took KILL to stop it; 128+n when a signal n ended it otherwise. TERM, INT and HUP sent
// to this process go on to the command's group. stdin, stdout and stderr are the command's own.
import { spawn } from "node:child_process";
import os from "node:os";

const usage = () => { process.stderr.write("usage: timeout.mjs [-k <duration>] <duration> <command> [args…]\n"); process.exit(125); };
/** A duration in seconds, or NaN. */
function seconds(s) {
  const m = /^(\d+(?:\.\d+)?|\.\d+)([smhd]?)$/.exec(String(s ?? ""));
  return m ? Number(m[1]) * { "": 1, s: 1, m: 60, h: 3600, d: 86400 }[m[2]] : NaN;
}

const args = process.argv.slice(2);
let killAfter = null;
if (args[0] === "-k" || args[0] === "--kill-after") { args.shift(); killAfter = seconds(args.shift()); if (Number.isNaN(killAfter)) usage(); }
else if (args[0]?.startsWith("--kill-after=")) { killAfter = seconds(args.shift().slice(13)); if (Number.isNaN(killAfter)) usage(); }
const limit = seconds(args.shift());
if (Number.isNaN(limit) || !args.length) usage();

let child;
try { child = spawn(args[0], args.slice(1), { stdio: "inherit", detached: true }); }
catch (e) { process.stderr.write(`timeout.mjs: ${args[0]}: ${e.message}\n`); process.exit(126); }
let timedOut = false, killed = false;
const group = (sig) => { try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* gone */ } } };
child.on("error", (e) => { process.stderr.write(`timeout.mjs: ${args[0]}: ${e.message}\n`); process.exit(e.code === "ENOENT" ? 127 : 126); });
const timers = [];
// a zero duration means no limit, as timeout(1)'s
if (limit > 0) timers.push(setTimeout(() => {
  timedOut = true;
  group("SIGTERM");
  if (killAfter !== null) timers.push(setTimeout(() => { killed = true; group("SIGKILL"); }, killAfter * 1000));
}, limit * 1000));
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => group(sig));
child.on("exit", (code, signal) => {
  for (const t of timers) clearTimeout(t);
  if (killed && signal === "SIGKILL") process.exit(137);
  if (timedOut) process.exit(124);
  process.exit(signal ? 128 + (os.constants.signals[signal] ?? 0) : code ?? 0);
});
