#!/usr/bin/env node
// `ringmaster doctor`: which version everything runs. The harness copy (and its last sync), the board service and its
// server's version, each open page's, and each registered project's doorbell. Anything behind current is marked.
// `gather()` finds it all, `plainLines()` says it as doctor's text (read by scripts and tests: keep it word for word), and
// `versionRows()` as the rows of `ringmaster setup --doctor`'s versions group (T277). Each registered project's
// whole-suite settings and member role docs are checked too (T513, suiteWarnings): warnings only, nothing refused.
//   ringmaster doctor [--plain]   on a terminal with no flags, bin/ringmaster opens `ringmaster setup --doctor` instead
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { MAC_USER } from "./machine.mjs";
import { HARNESS, MACHINE, namedRoots, projectPaths, stateFor, suiteOnce } from "./paths.mjs";
import { prCheck } from "./pr.mjs";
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

/** The Mac that takes `ringmaster heavy --on mac` (T776), from what core/heavy.mjs probeMac found: whether it answers, as
 *  which user, and what it lacks. */
export const macLine = (m) => "mac       " + (!m.configured ? 'not set up ("mac" in the machine config: an SSH host for iOS builds)'
  : !m.reachable ? `${m.host} doesn't answer over SSH`
  : `answers as ${m.user} (${m.host})` + (m.user !== MAC_USER ? `, not ${MAC_USER}, so it takes no jobs` : m.missing.length ? `, but it lacks ${m.missing.join(", ")}` : ""));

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
  // the Mac that builds iOS apps (T776)
  const { probeMac } = await import("./heavy.mjs");
  const mac = macLine(probeMac());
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
  const roots = namedRoots(MACHINE.projects ?? []);
  const doorbells = roots.map(root => {
    const name = projectPaths(root).name;
    return { name, ...doorbellStatus(stateFor(name)) };
  });
  const suite = roots.flatMap(root => {
    const p = projectPaths(root);
    // one project's odd config is its own warning, never doctor's failure
    let w;
    try { w = suiteWarnings(p.project, p.config); } catch (e) { w = [`couldn't check its whole-suite settings: ${e.message}`]; }
    return w.map(text => ({ name: p.name, text }));
  });
  return { current, sync, unit, port, version, phone, notify, mac, units, doorbells, suite };
}

/** The files a project's members read as their role (core/env.mjs): its `roles` map's files and `readFirst`, relative
 *  to `root`, and the playbook's MEMBER.md (`memberDoc`) unless a "*" role replaces it for everyone. */
export function roleDocs(root, config, memberDoc = `${HARNESS}/current/playbook/MEMBER.md`) {
  const roles = config.roles && typeof config.roles === "object" ? config.roles : {};
  const files = [...Object.values(roles), ...(Array.isArray(config.readFirst) ? config.readFirst : [])].filter(f => typeof f === "string" && f);
  if (!("*" in roles)) files.push(memberDoc);
  return [...new Set(files.map(f => path.resolve(root, f)))];
}

// a sentence that says not to (never, don't, no, refuses, denies…) isn't an instruction to run it
const NEGATED = /\b(never|not|no|don't|doesn't|won't|deny|denies|denied|refuse|refuses|refused|instead of)\b|n't\b/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// where a command's name ends: not before more of a name (`test:all-extra`, `test.x`); a sentence's full stop may follow
const END = "(?![\\w:-]|\\.\\w)";

/** Where a role doc's `text` tells members to run the whole suite (`suite` with no file after it) or a script in
 *  `scripts` (any arguments): [{ line, what }], a line once. Read sentence by sentence; one that says not to is skipped. */
export function suiteMentions(text, suite = "pnpm test", scripts = []) {
  // no suite (a config whose suite isn't a command line): only the scripts are looked for
  const whole = typeof suite === "string" && suite && new RegExp(`(?:^|[\\s\`"'(])${esc(suite)}${END}(?:\\s+(?:--\\s+)?(\\S+))?`, "g");
  const named = scripts.filter(x => typeof x === "string" && x).map(x => [x, new RegExp(`\\b(?:pnpm|npm|yarn|bun)(?:\\s+run)?\\s+${esc(x)}${END}`)]);
  const out = [];
  String(text).split("\n").forEach((l, i) => {
    for (const sentence of l.split(/(?<=[.!?])\s+/)) {
      if (NEGATED.test(sentence)) continue;
      const hit = named.find(([, r]) => r.test(sentence))?.[0]
        // the suite with a file, a folder or a placeholder after it (or after a `--`) is a partial run
        ?? (whole && [...sentence.matchAll(whole)].some(m => !m[1] || !/[\/<]|\.[mc]?[jt]sx?\b/.test(m[1])) ? suite : "");
      if (hit) { out.push({ line: i + 1, what: hit }); return; }
    }
  });
  return out;
}

/** What doctor warns about a project's whole-suite settings (T513, D-suite4x), as lines; [] when all is well. Refuses
 *  nothing. (a) a devRemote with suiteOncePerCard false; (b) any suiteAfter, mainSuite or suiteBatch (T517: no longer
 *  read, the landing queue replaced them); (b2) a devRemote with landing false (no whole run anywhere); (b3) landing on
 *  with no fingerprintIgnore (T517: the board's files, listed explicitly; none listed, a board commit reruns a tested
 *  batch); (c) a devRemote whose suite takes no test files, so each PR's check runs it whole (no touchedTests);
 *  (d) with the member refusal on, a member role doc (roleDocs) that tells members to run the whole suite or a
 *  wholeSuite.scripts script. */
export function suiteWarnings(root, config = {}, memberDoc) {
  const out = [];
  const cfg = path.join(root, ".ringmaster", "config.json");
  const dev = typeof config.devRemote === "string" && config.devRemote.trim() !== "";
  if (dev && config.suiteOncePerCard === false) out.push(`members may run the whole suite (suiteOncePerCard: false), on top of the landing queue's run; to refuse it, remove "suiteOncePerCard": false from ${cfg}`);
  // T517: the landing queue replaced main's suite after merges (suiteAfter, T515's mainSuite and suiteBatch)
  const gone = ["suiteAfter", "mainSuite", "suiteBatch"].filter(k => config[k] !== undefined);
  if (gone.length) out.push(`${gone.join(", ")} ${gone.length === 1 ? "is" : "are"} no longer read (T517: the go queues a card and the landing queue runs the whole suite once before main; "landing": true or false turns it on or off, on by default with a devRemote); remove ${gone.map(k => `"${k}"`).join(", ")} from ${cfg}`);
  // with a devRemote the PR runs only the touched tests, so the landing queue is the only whole run left
  if (dev && config.landing === false) out.push(`the landing queue is off ("landing": false) while each PR runs only its touched tests: nothing runs the whole suite; remove "landing": false from ${cfg}`);
  if ((config.landing ?? dev) === true && config.fingerprintIgnore === undefined) out.push(`the landing queue is on with no "fingerprintIgnore": list the board's own files (no test reads them; [] for none) in ${cfg}, so a board commit doesn't rerun a tested batch`);
  if (!suiteOnce(config)) return out;
  // T515: a PR's check runs the touched tests: a suite that takes no files runs whole on every PR
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))?.scripts ?? {}; } catch {}
  if (typeof config.suite === "string" || config.suite === undefined) {
    if (/whole suite/.test(prCheck(["test/x.test.ts"], { config, scripts: pkg }).words)) out.push(`the config's suite (${config.suite || "pnpm test"}) takes no test files, so each PR's check runs it whole; set "touchedTests" (the test runner, files go after it) and "fastChecks" (typecheck, lint) in ${cfg}`);
  }
  const scripts = Array.isArray(config.wholeSuite?.scripts) ? config.wholeSuite.scripts : [];
  let suite = config.suite || "pnpm test";
  if (typeof suite !== "string") { out.push(`the config's suite is ${JSON.stringify(suite)}, not a command line; set "suite" to one in ${cfg}`); suite = ""; }
  for (const f of roleDocs(root, config, memberDoc)) {
    let text;
    try { text = fs.readFileSync(f, "utf8"); } catch { out.push(`can't read ${f}, one of its member role docs (the config's roles and readFirst, or the playbook's MEMBER.md)`); continue; }
    for (const m of suiteMentions(text, suite, scripts)) out.push(`${f}:${m.line} tells members to run ${m.what === suite ? `the whole suite (${suite})` : m.what}, which ringmaster heavy refuses a member (T487, T517: PRs run the touched tests, the landing queue the whole suite)`);
  }
  return out;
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
  if (d.mac) out.push(d.mac);
  for (const { unit, missing } of d.units) if (missing.length) out.push(`units     ${unit} can't find ${missing.join(" or ")} on its PATH: run ringmaster install again${missing.includes("pnpm") ? " (pnpm: the board page builds on the laptop only when the PC can't)" : ""}`);
  for (const b of d.doorbells) out.push(`doorbell  ${b.name}: ${b.version === null ? "no PM seen yet, or from a checkout" : mark(b.version)}`);
  for (const w of d.suite ?? []) out.push(`suite     ${w.name}: ${w.text}`);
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
  if (d.mac) rows.push({ id: "mac", label: "mac", state: /not set up/.test(d.mac) ? "skip" : /doesn't answer|, but it lacks |, so it takes no jobs/.test(d.mac) ? "warn" : "ok", found: words(d.mac) });
  for (const { unit, missing } of d.units) if (missing.length) rows.push({
    id: `units:${unit}`, label: unit, state: "fail", found: `can't find ${missing.join(" or ")} on its PATH`,
    why: `${unit} can't find ${missing.join(" or ")} on its PATH, so it can't run. The install writes its PATH again from the node and pnpm it runs with:`,
    steps: [{ cmd: "ringmaster install", note: "then r" }],
  });
  for (const b of d.doorbells) rows.push(b.version === null
    ? { id: `doorbell:${b.name}`, label: `doorbell, ${b.name}`, state: "skip", found: "no PM seen yet, or from a checkout" }
    : { id: `doorbell:${b.name}`, label: `doorbell, ${b.name}`, state: b.behind ? "warn" : "ok", found: b.behind ? `${b.version}  BEHIND (current ${d.current}): restart its PM` : b.version });
  (d.suite ?? []).forEach((w, i) => rows.push({ id: `suite:${w.name}:${i}`, label: `whole suite, ${w.name}`, state: "warn", found: w.text }));
  return rows;
}

if (isMain(import.meta.url)) for (const l of plainLines(await gather())) console.log(l);
