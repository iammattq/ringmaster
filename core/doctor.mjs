#!/usr/bin/env node
// `ringmaster doctor`: which version everything runs. The harness copy (and its last sync), the board service and its
// server's version, each open page's, and each registered project's doorbell. Anything behind current is marked.
// `gather()` finds it all, `plainLines()` says it as doctor's text (read by scripts and tests: keep it word for word), and
// `versionRows()` as the rows of `ringmaster setup --doctor`'s versions group (T277).
//   ringmaster doctor [--plain]   on a terminal with no flags, bin/ringmaster opens `ringmaster setup --doctor` instead
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { HARNESS, MACHINE, projectPaths, stateFor } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { currentVersion } from "./version.mjs";
import { doorbellStatus } from "./doorbell-check.mjs";

/** The board's /api/version on `port` (2 s at most), or null when nothing answers. */
export function boardVersion(port) {
  return new Promise((resolve) => {
    const r = http.get({ host: "127.0.0.1", port, path: "/api/version", headers: { host: `localhost:${port}` }, timeout: 2000 }, (res) => {
      let t = ""; res.on("data", (d) => (t += d)); res.on("end", () => { try { resolve(JSON.parse(t)); } catch { resolve(null); } });
    });
    r.on("error", () => resolve(null));
    r.on("timeout", () => { r.destroy(); resolve(null); });
  });
}

/** The board's port: RINGMASTER_BOARD_PORT, else the machine config's, else 4777. */
export const boardPort = (env = process.env, machine = MACHINE) => Number(env.RINGMASTER_BOARD_PORT || machine.port || 4777);

/** Everything doctor reports, found now. */
export async function gather() {
  const current = currentVersion();
  const sync = readJson(`${HARNESS}/sync.json`, null);
  // macOS (T272): launchd agents (core/launchd.mjs) where Linux has systemd units; RINGMASTER_OS stands in (tests)
  const MAC = (process.env.RINGMASTER_OS || process.platform) === "darwin";
  const launchd = MAC ? await import("./launchd.mjs") : null;
  const unit = MAC ? launchd.status("board").state
    : spawnSync("systemctl", ["--user", "is-active", "ringmaster-board.service"], { encoding: "utf8" }).stdout?.trim() || "unknown";
  const port = boardPort();
  const version = await boardVersion(port);
  // the board on the phone (RM3)
  const { phoneLine, serveStatus } = await import("./phone.mjs");
  const phone = phoneLine(MACHINE.remoteHost ?? "", port, MACHINE.remoteHost ? serveStatus(MACHINE.tailscale) : undefined);
  // notifications (T59): the laptop's desktop ones
  const { desktopLine, notifier } = await import("./board/desktop.mjs");
  const n = notifier();
  const notify = desktopLine(n?.cmd ?? "", n?.kind);
  // the installed units' PATH must reach node (both) and pnpm (sync's laptop build of the board page); a Mac's agents' too
  const files = MAC ? ["watchdog", "board"].map(n => ({ unit: launchd.label(n), file: `${launchd.agentsDir()}/${launchd.label(n)}.plist`, path: launchd.plistPath }))
    : ["ringmaster-watchdog.service", "ringmaster-board.service"].map(unit => ({ unit, file: `${process.env.RINGMASTER_UNITS || os.homedir() + "/.config/systemd/user"}/${unit}`, path: (t) => /^Environment=PATH=(.*)$/m.exec(t)?.[1] ?? "" }));
  const units = [];
  for (const { unit, file, path } of files) {
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    const dirs = path(text).split(":").filter(Boolean);
    const missing = ["node", "pnpm"].filter(t => !dirs.some(d => { try { fs.accessSync(`${d}/${t}`, fs.constants.X_OK); return true; } catch { return false; } }));
    units.push({ unit, missing });
  }
  const doorbells = (MACHINE.projects ?? []).map(root => {
    const name = projectPaths(root).name;
    return { name, ...doorbellStatus(stateFor(name)) };
  });
  return { current, sync, unit, port, version, phone, notify, units, doorbells };
}

/** A version as doctor marks it against `current`. */
const marker = (current) => (v) => (!v ? "(from a checkout)" : v === current ? v : `${v}  BEHIND (current ${current})`);

/** doctor's text, a line each, exactly as it has always printed it. */
export function plainLines(d) {
  const mark = marker(d.current);
  const out = [];
  out.push(`harness   current ${d.current ?? "none (run ringmaster install)"}` + (d.sync ? `; last sync ${d.sync.at}${d.sync.ok ? "" : `, FAILED: ${d.sync.error}`}${d.sync.ok && d.sync.error ? ` (${d.sync.error})` : ""}` : ""));
  out.push(`board     service ${d.unit}; ` + (d.version ? `server ${mark(d.version.version)} on port ${d.port}` : `no server answering on port ${d.port}`));
  for (const p of d.version?.pages ?? []) out.push(`  page    ${p.project}: ${mark(p.v)}`);
  out.push(d.phone);
  out.push(d.notify);
  for (const { unit, missing } of d.units) if (missing.length) out.push(`units     ${unit} can't find ${missing.join(" or ")} on its PATH: run ringmaster install again${missing.includes("pnpm") ? " (pnpm: the board page builds on the laptop only when the PC can't)" : ""}`);
  for (const b of d.doorbells) out.push(`doorbell  ${b.name}: ${b.version === null ? "no PM seen yet, or from a checkout" : mark(b.version)}`);
  return out;
}

/**
 * The same, as the setup's rows (T277): `{ id, label, state, found }`, with `why` and `steps` on a fail. Behind is a
 * warn (a sync, a reload or a restart moves it on); a unit that can't find node or pnpm fails, with the command to run.
 */
export function versionRows(d) {
  const mark = marker(d.current);
  const behind = (v) => !!v && !!d.current && v !== d.current;
  const rows = [];
  const sync = d.sync ? `; last sync ${d.sync.at}${d.sync.ok ? "" : ` FAILED: ${d.sync.error}`}` : "";
  rows.push(!d.current
    ? { id: "harness", label: "harness copy", state: "fail", found: "none", why: "There's no harness copy: Ringmaster isn't installed on this machine.", steps: [{ cmd: "ringmaster install", note: "then r" }] }
    : { id: "harness", label: "harness copy", state: d.sync && !d.sync.ok ? "warn" : "ok", found: `${d.current}${sync}` });
  rows.push(d.version
    ? { id: "board", label: "board server", state: behind(d.version.version) ? "warn" : "ok", found: `${mark(d.version.version)} on port ${d.port}` }
    : { id: "board", label: "board server", state: "warn", found: `no server answering on port ${d.port}` });
  for (const p of d.version?.pages ?? []) rows.push({ id: `page:${p.project}`, label: `page, ${p.project}`, state: behind(p.v) ? "warn" : "ok", found: behind(p.v) ? `${mark(p.v)}: reload it` : mark(p.v) });
  // doctor's own words for the phone and the notifications, after its column of names
  const words = (l) => l.replace(/^\S+\s+/, "");
  rows.push({ id: "phone", label: "phone", state: /→ the board/.test(d.phone) ? "ok" : /not set up/.test(d.phone) ? "skip" : "warn", found: words(d.phone) });
  rows.push({ id: "notify", label: "notifications", state: / off/.test(d.notify) ? "warn" : "ok", found: words(d.notify) });
  for (const { unit, missing } of d.units) if (missing.length) rows.push({
    id: `units:${unit}`, label: unit, state: "fail", found: `can't find ${missing.join(" or ")} on its PATH`,
    why: `${unit} can't find ${missing.join(" or ")} on its PATH, so it can't run. The install writes its PATH again from the node and pnpm it runs with:`,
    steps: [{ cmd: "ringmaster install", note: "then r" }],
  });
  for (const b of d.doorbells) rows.push(b.version === null
    ? { id: `doorbell:${b.name}`, label: `doorbell, ${b.name}`, state: "skip", found: "no PM seen yet, or from a checkout" }
    : { id: `doorbell:${b.name}`, label: `doorbell, ${b.name}`, state: b.behind ? "warn" : "ok", found: b.behind ? `${b.version}  BEHIND (current ${d.current}): restart its PM` : b.version });
  return rows;
}

if (isMain(import.meta.url)) for (const l of plainLines(await gather())) console.log(l);
