#!/usr/bin/env node
// `ringmaster doctor`: which version everything runs. The harness copy (and its last sync), the board service and its
// server's version, each open page's, and each registered project's doorbell. Anything behind current is marked.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { HARNESS, MACHINE, projectPaths, stateFor } from "./paths.mjs";
import { readJson } from "./queue-lib.mjs";
import { currentVersion } from "./version.mjs";
import { doorbellStatus } from "./doorbell-check.mjs";

const current = currentVersion();
const mark = (v) => (!v ? "(from a checkout)" : v === current ? v : `${v}  BEHIND (current ${current})`);
const sync = readJson(`${HARNESS}/sync.json`, null);
console.log(`harness   current ${current ?? "none (run ringmaster install)"}` + (sync ? `; last sync ${sync.at}${sync.ok ? "" : `, FAILED: ${sync.error}`}${sync.ok && sync.error ? ` (${sync.error})` : ""}` : ""));

const unit = spawnSync("systemctl", ["--user", "is-active", "ringmaster-board.service"], { encoding: "utf8" }).stdout?.trim() || "unknown";
const port = Number(process.env.RINGMASTER_BOARD_PORT || MACHINE.port || 4777);
const version = await new Promise((resolve) => {
  const r = http.get({ host: "127.0.0.1", port, path: "/api/version", headers: { host: `localhost:${port}` }, timeout: 2000 }, (res) => {
    let t = ""; res.on("data", (d) => (t += d)); res.on("end", () => { try { resolve(JSON.parse(t)); } catch { resolve(null); } });
  });
  r.on("error", () => resolve(null));
  r.on("timeout", () => { r.destroy(); resolve(null); });
});
console.log(`board     service ${unit}; ` + (version ? `server ${mark(version.version)} on port ${port}` : `no server answering on port ${port}`));
for (const p of version?.pages ?? []) console.log(`  page    ${p.project}: ${mark(p.v)}`);

// the board on the phone (RM3)
{
  const { phoneLine, serveStatus } = await import("./phone.mjs");
  console.log(phoneLine(MACHINE.remoteHost ?? "", port, MACHINE.remoteHost ? serveStatus(MACHINE.tailscale) : undefined));
}

// notifications (T59): the laptop's desktop ones
{
  const { desktopLine, notifySendPath } = await import("./board/desktop.mjs");
  console.log(desktopLine(notifySendPath()));
}

// the installed units' PATH must reach node (both) and pnpm (sync's laptop build of the board page)
for (const unit of ["ringmaster-watchdog.service", "ringmaster-board.service"]) {
  let text = "";
  try { text = fs.readFileSync(`${process.env.RINGMASTER_UNITS || os.homedir() + "/.config/systemd/user"}/${unit}`, "utf8"); } catch { continue; }
  const dirs = (/^Environment=PATH=(.*)$/m.exec(text)?.[1] ?? "").split(":").filter(Boolean);
  const missing = ["node", "pnpm"].filter(t => !dirs.some(d => { try { fs.accessSync(`${d}/${t}`, fs.constants.X_OK); return true; } catch { return false; } }));
  if (missing.length) console.log(`units     ${unit} can't find ${missing.join(" or ")} on its PATH: run ringmaster install again${missing.includes("pnpm") ? " (pnpm: the board page builds on the laptop only when the PC can't)" : ""}`);
}

for (const root of MACHINE.projects ?? []) {
  const name = projectPaths(root).name;
  const d = doorbellStatus(stateFor(name));
  console.log(`doorbell  ${name}: ${d.version === null ? "no PM seen yet, or from a checkout" : mark(d.version)}`);
}
