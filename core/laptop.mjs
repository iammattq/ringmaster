#!/usr/bin/env node
// `ringmaster laptop <command…>`: runs a command in the laptop's one slot (T298), the same slot a `ringmaster heavy` job
// takes there (heavy.lock in HEAVY_LOCK_DIR, its waiting line included), so every session of every project takes its
// turn: typechecks and lint always, and while the PC is down test runs, suites, builds and captures too (the tool guard
// refuses them bare; see core/tool-guard.mjs). A run that has to wait says so once, naming what holds the slot. It leaves
// a job card while it waits and runs (heavy.mjs noteJob, kind "check"), so the watchdog reads a member waiting its turn
// as busy, not silent. Exits with the command's code (127 when there is no such program, 75 when the wait gives up:
// HEAVY_WAIT, default 1800 s).
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import { acquire, memberSuiteRefusal, noteJob } from "./heavy.mjs";
import { isMain } from "./queue-lib.mjs";

/** The card's label: the command, cut short. */
export const labelOf = (cmd) => { const s = cmd.join(" "); return s.length > 60 ? s.slice(0, 59) + "…" : s; };

async function main() {
  const cmd = process.argv.slice(2);
  if (!cmd.length) { console.error("usage: ringmaster laptop <command…>   (a typecheck or lint; while the PC is down, any test run or heavy job)"); process.exit(2); }
  // a heavy job inside would wait for the slot this run holds, behind itself (T298 review; the tool guard refuses it too)
  if (cmd.some((w, i) => w === "heavy" && /(^|\/)ringmaster$/.test(cmd[i - 1] ?? ""))) { console.error("ringmaster laptop: not around ringmaster heavy: it takes the laptop's slot itself; run it on its own"); process.exit(2); }
  // the whole suite once per card (T487): while the PC is down a member's whole suite would come here
  let top = "";
  try { top = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  const no = await memberSuiteRefusal(cmd, top);
  if (no) { console.error(`ringmaster laptop: ${no.replace("ringmaster heavy <label> --kind suite --on pc ", "ringmaster laptop ")}`); process.exit(2); }
  const label = labelOf(cmd);
  let card = "";
  try { card = noteJob({ tree: top || process.cwd(), label, kind: "check", machine: "laptop", state: "waiting" }); } catch {}
  process.on("exit", () => { if (card) try { fs.rmSync(card); } catch {} });
  const got = await acquire(["laptop"], () => 1, label, false, { once: true })
    .catch((e) => { if (e.gaveUp) { console.error("ringmaster laptop: gave up waiting for the laptop's slot"); process.exit(75); } throw e; });
  try { noteJob({ state: "running" }); } catch {}
  process.on("SIGINT", () => {}); process.on("SIGTERM", () => {});
  const code = await new Promise((resolve) => {
    const p = spawn(cmd[0], cmd.slice(1), { stdio: "inherit", env: { ...process.env, HEAVY_MACHINE: "laptop" } });
    p.on("error", (e) => { console.error(`ringmaster laptop: ${e.message}`); resolve(127); });
    p.on("exit", (c, sig) => resolve(c ?? (sig ? 128 + (({ SIGINT: 2, SIGTERM: 15, SIGKILL: 9 })[sig] ?? 1) : 1)));
  });
  got.release();
  process.exit(code);
}

if (isMain(import.meta.url)) main();
