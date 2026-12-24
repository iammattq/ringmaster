#!/usr/bin/env node
// Flaky tests (T490): code that both passed and failed the whole suite names its failing test files, and one item goes on
// the designer's To do list to fix or skip them, instead of members rerunning until green. Nothing is skipped,
// quarantined or queued here: the item is the designer's to start.
//
// - The runs: heavy's times (<state>/heavy-times.jsonl), whole-suite runs only (booked as a suite, the command one of
//   core/suite.mjs wholeSuiteCmds), on the PC, in the last DAYS days, with a `tree`. A tree with a pass (exit 0) and a
//   fail (a test failure: an exit from 1 to 123, not a lost link 76 or a stop at the limit 124 and up) is flaky.
// - The failing files: from that fail's saved output. Only the harness's own runs keep theirs: the PR suite
//   (<state>/pr-suite-<id>.log, core/pr.mjs), and main's suite before T517 (<state>/main-suite-<id>.log); the landing queue's runs (T517) name theirs through its reruns (pr-reruns.jsonl); a
//   member's own run streams to its terminal and keeps none, so its fail counts but names no file. A log is a run's when
//   it ended within LOG_WINDOW of the run and its result line names the run's commit red ("… at <sha>: red").
// - A PR suite's reruns (T514, <state>/pr-reruns.jsonl, core/pr.mjs): a file that failed the PR's suite and passed
//   when its failed files reran on their own is flaky too, as a fail of that commit (rerunTrees).
// - Noise: a fail naming more than LOADED files is a run under load; a file it names counts only when another flaky fail
//   names it too. The item names such runs in one line.
// - The item holds the files that fit the to-do's 2000 characters (the most fails first); only those are recorded.
// - The record (<data>/flaky.json): { scanned: <iso>, files: { <file>: { raised, last } } }. A file is raised once; it
//   counts as fixed DAYS days after its last flaky fail (`last`), when it leaves the record and may be raised again.
// - The check-in runs it (run), at most once a day (`scanned`), one at a time (<data>/flaky.json.lock, made with wx); the item goes on To do through the board's own path, the
//   add menu's Save for later (core/board/actions.mjs apply, kind "todo").
//
//   node core/flaky.mjs --dry-run   every registered project: what it would raise now, writing nothing
import fs from "node:fs";
import path from "node:path";
import { MACHINE, namedRoots, projectPaths, stateFor } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";

export const DAYS = 7;
const DAY_MS = 24 * 3600 * 1000;
/** How far a log's last write may be from its run's end in heavy's times: the runner posts the PR's checks after heavy. */
const LOG_WINDOW_MS = 15 * 60 * 1000;
const LOG_NAME = /^(?:pr|main)-suite-[\w-]+\.log$/;
const recordFile = (data) => path.join(data, "flaky.json");

const passed = (r) => r.code === 0;
/** A test failure, not the run going wrong: a lost link (76), a stop at the limit (124), unrun (126, 127), a signal. */
const failed = (r) => Number.isInteger(r.code) && r.code > 0 && r.code < 124 && r.code !== 76;
const cmdOf = (c) => String(c ?? "").trim().replace(/^--\s+/, "");

/** The trees in `runs` (heavy's times, oldest first) that passed and failed the whole suite on the PC since `since` (ms)
 *  (only a PC run ran the very tree it records; since T517 the whole suite runs in the landing queue, core/suite.mjs,
 *  so these are mostly its runs):
 *  [{ tree, passes, fails }], each list the runs themselves. `cmds`: the project's whole-suite commands. */
export function flakyTrees(runs, cmds, since) {
  const by = new Map();
  for (const r of runs ?? []) {
    if (r?.kind !== "suite" || r.machine !== "pc" || !r.tree || !cmds.includes(cmdOf(r.cmd)) || !(Date.parse(r.at) >= since)) continue;
    if (!by.has(r.tree)) by.set(r.tree, []);
    by.get(r.tree).push(r);
  }
  return [...by].map(([tree, rs]) => ({ tree, passes: rs.filter(passed), fails: rs.filter(failed) })).filter((t) => t.passes.length && t.fails.length);
}

/** The test files a vitest run's output names as failing ("FAIL  test/x.test.ts > …"), each once, in order. */
export function failedFiles(text) {
  const out = new Set();
  for (const m of String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "").matchAll(/^\s*FAIL\s+(\S+\.[cm]?[jt]sx?)\b/gm)) out.add(m[1]);
  return [...out];
}

/** The saved suite logs in `state` written since `since` (ms): [{ file, mtime }]. */
export function suiteLogs(state, since) {
  let names = [];
  try { names = fs.readdirSync(state).filter((f) => LOG_NAME.test(f)); } catch {}
  return names.flatMap((f) => {
    const file = path.join(state, f);
    try { const mtime = fs.statSync(file).mtimeMs; return mtime >= since ? [{ file, mtime }] : []; } catch { return []; }
  });
}

/** Whether `run` is the harness's own suite run (the PR suite's or main's), the only runs whose output is saved. */
export const harnessRun = (run) => /^(?:pr suite|main suite|landing) /.test(String(run?.label ?? ""));
/** The saved output of fail `run` among `logs` (suiteLogs), as text, or null: the log nearest its end whose result line
 *  names its commit red. Only for the harness's own runs (harnessRun): a member's run at the same commit, with changes
 *  on top, never takes the PR suite's log. `read` reads a file. */
export function logOf(run, logs, read = (f) => fs.readFileSync(f, "utf8")) {
  const end = Date.parse(run.at);
  if (!harnessRun(run) || !run.commit || !Number.isFinite(end)) return null;
  const near = logs.filter((l) => Math.abs(l.mtime - end) <= LOG_WINDOW_MS).sort((a, b) => Math.abs(a.mtime - end) - Math.abs(b.mtime - end));
  for (const l of near) {
    let text;
    try { text = read(l.file); } catch { continue; }
    const shas = [...text.matchAll(/ at ([0-9a-f]{7,40})(?::| \() ?red\b/g)].map((m) => m[1]);
    if (shas.some((s) => run.commit.startsWith(s))) return text;
  }
  return null;
}

/** A red PR suite's reruns (T514, core/pr.mjs RERUNS: <state>/pr-reruns.jsonl) since `since` (ms), as flaky trees: one
 *  per commit, each rerun a fail whose files are those that passed only on the rerun (they needed it to pass). Reruns
 *  where nothing passed are left out. [{ tree: <sha>, passes: [], fails: [{ run: { label, at, commit }, files }], rerun: true }] */
export function rerunTrees(state, since) {
  let lines = [];
  try { lines = fs.readFileSync(path.join(state, "pr-reruns.jsonl"), "utf8").split("\n").filter(Boolean); } catch { return []; }
  const by = new Map();
  for (const l of lines) {
    let x;
    try { x = JSON.parse(l); } catch { continue; }
    if (!x?.sha || !(Date.parse(x.at) >= since)) continue;
    const files = Object.entries(x.results ?? {}).filter(([, v]) => v === "pass").map(([f]) => f);
    if (!files.length) continue;
    if (!by.has(x.sha)) by.set(x.sha, { tree: x.sha, passes: [], fails: [], rerun: true });
    by.get(x.sha).fails.push({ run: { label: `pr suite ${x.branch ?? ""}`.trim(), at: x.at, commit: x.sha }, files });
  }
  return [...by.values()];
}

/** A fail naming more than this many files is a run under load (a slow PC, timeouts): its files count only when they
 *  fail in another flaky run too. */
export const LOADED = 3;

/**
 * The project's flaky trees in the last DAYS days, each fail's files read from its saved output, and its PR suites'
 * reruns (rerunTrees, T514: a file that passed only on its rerun):
 * { trees: [{ tree, passes, fails: [{ run, files: [..] | null }] }], files: { <file>: { flips, last, trees: [tree] } },
 *   loaded: [{ tree, label, files: n }] }.
 * `flips`: how many fails named the file; `last`: the newest of them (iso). A fail with no saved output has files null.
 * A fail naming more than LOADED files is `loaded`: a file it names counts only when another fail names it too.
 */
export function scan({ runs, cmds, state, now = Date.now(), days = DAYS, read }) {
  const since = now - days * DAY_MS;
  const logs = suiteLogs(state, since - LOG_WINDOW_MS);
  const trees = [...flakyTrees(runs, cmds, since).map((t) => ({
    ...t,
    fails: t.fails.map((run) => {
      const text = logOf(run, logs, read);
      return { run, files: text === null ? null : failedFiles(text) };
    }),
  })), ...rerunTrees(state, since)];
  const named = new Map(); // file -> how many fails name it
  for (const t of trees) for (const x of t.fails) for (const f of x.files ?? []) named.set(f, (named.get(f) ?? 0) + 1);
  const files = {}, loaded = [];
  for (const t of trees) for (const { run, files: names } of t.fails) {
    const heavy = (names?.length ?? 0) > LOADED;
    if (heavy) loaded.push({ tree: t.tree, label: treeLabel(t), files: names.length });
    for (const f of names ?? []) {
      if (heavy && named.get(f) < 2) continue;
      const x = (files[f] ??= { flips: 0, last: run.at, trees: [] });
      x.flips++;
      if (run.at > x.last) x.last = run.at;
      if (!x.trees.includes(t.tree)) x.trees.push(t.tree);
    }
  }
  return { trees, files, loaded };
}

/** A tree's name for the designer: the branch its PR suite ran for, else its first fail's label. */
function treeLabel(t) {
  const labels = [...t.fails.map((x) => x.run ?? x), ...t.passes].map((r) => String(r.label ?? ""));
  return labels.find((l) => l.startsWith("pr suite "))?.slice(9) ?? labels[0];
}

/** What to raise from `found` (scan's files) against `record` (flaky.json), at `now`: { raise: [file], record } with the
 *  record moved on: a file DAYS days past its last flaky fail is fixed and leaves; a file not in it is raised and added;
 *  each found file's `last` moves to its newest fail. */
export function plan(record, found, now = Date.now(), days = DAYS) {
  const keep = {};
  for (const [f, x] of Object.entries(record?.files ?? {})) if (Date.parse(x?.last) >= now - days * DAY_MS) keep[f] = x;
  let raise = [];
  for (const [f, x] of Object.entries(found)) {
    if (!keep[f]) { raise.push(f); keep[f] = { raised: new Date(now).toISOString(), last: x.last }; }
    else if (x.last > keep[f].last) keep[f] = { ...keep[f], last: x.last };
  }
  // the most flips first: the item names them first, and a long list is cut at its end
  raise = raise.sort((a, b) => found[b].flips - found[a].flips);
  return { raise, record: { ...(record ?? {}), files: keep } };
}

const short = (tree) => String(tree).slice(0, 8);
/** A test file's short name: "test/heavy-limit.test.ts" is "heavy-limit". */
export const shortFile = (f) => String(f).replace(/^test\//, "").replace(/\.(?:test|spec)\.[cm]?[jt]sx?$/, "");
/** The To do item's limit (core/board/actions.mjs MAX.todo). */
const MAX_TEXT = 2000;

/** The words for `raise` (files, in order) from `found` (scan's files), `trees` and `loaded` (scan's): files grouped
 *  under each tree once, a file failing more than once marked "×n". */
function words(raise, found, trees, loaded) {
  const n = raise.length, them = n === 1 ? "it" : "them";
  const groups = trees.flatMap((t) => {
    const names = raise.filter((f) => found[f].trees.includes(t.tree)).map((f) => `${shortFile(f)}${found[f].flips > 1 ? ` ×${found[f].flips}` : ""}`);
    const label = treeLabel(t);
    return names.length ? [`${short(t.tree)}${label ? ` (${label})` : ""}: ${names.join(", ")}`] : [];
  });
  const load = loaded.length ? ` Plus ${loaded.length === 1 ? "1 run" : `${loaded.length} runs`} under load failed ${loaded.map((l) => l.files).join(" and ")} files (${loaded.map((l) => `${short(l.tree)}${l.label ? ` ${l.label}` : ""}`).join(", ")}); their files count only where they fail elsewhere too.` : "";
  return `Flaky tests: ${n === 1 ? "this test file fails" : `these ${n} test files fail`} at random in the last ${DAYS} days: on the same code that passes the whole suite, or failing a PR's suite and passing when it reran them. Fix ${them} or skip ${them}, so nobody reruns the suite until it's green. By tree (×n: failed n times): ${groups.join("; ")}.${load}`;
}

/** The To do item for `raise` (files, most flips first): { text, named }, `named` the files the text holds. Files are
 *  dropped from the end until it fits the to-do's limit, so a file left out isn't recorded as raised. */
export function itemText(raise, found, trees, loaded = []) {
  for (let k = raise.length; k > 0; k--) {
    const text = words(raise.slice(0, k), found, trees, loaded);
    if (text.length <= MAX_TEXT) return { text, named: raise.slice(0, k) };
  }
  return { text: "", named: [] };
}

/** The whole-suite commands of the project at `p` (projectPaths): its config's suite, its package script's body. */
async function suiteCmds(p) {
  const { wholeSuiteCmds } = await import("./suite.mjs");
  const scripts = readJson(path.join(p.project, "package.json"), {})?.scripts ?? {};
  return wholeSuiteCmds(p.config.suite || "pnpm test", scripts);
}
function readRuns(state) {
  try { return fs.readFileSync(path.join(state, "heavy-times.jsonl"), "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch { return []; }
}

/**
 * The project at `root`, once: its flaky files raised as one To do item. At most once a day (the record's `scanned`),
 * unless `dry`. `dry`: reads and returns what it would raise, writes nothing. `state`: heavy's state folder.
 * Returns { skipped } (not a day since the last scan), or { trees, files, raise, text }.
 */
export async function run(root, { dry = false, now = Date.now(), state, add } = {}) {
  const p = projectPaths(root);
  if (dry) return scanned(p, readJson(recordFile(p.data), null), { now, state });
  // one scan at a time: two check-ins at once would raise two items
  const lock = recordFile(p.data) + ".lock";
  if (!takeLock(lock)) return { skipped: "locked" };
  try {
    const rec = readJson(recordFile(p.data), null);
    if (Date.parse(rec?.scanned) > now - DAY_MS) return { skipped: rec.scanned };
    const r = await scanned(p, rec, { now, state });
    // the record first, then the item: a kill in between loses the item, never raises it twice. An add that fails or
    // throws puts the previous record back, so the next scan raises the files again
    writeJson(recordFile(p.data), { ...r.record, scanned: new Date(now).toISOString() });
    if (r.text) {
      let why;
      try {
        const apply = add ?? (await import("./board/actions.mjs")).apply;
        why = apply(root, { kind: "todo", text: r.text });
      } catch (e) { why = e.message; }
      if (why) {
        if (rec) writeJson(recordFile(p.data), rec); else fs.rmSync(recordFile(p.data), { force: true });
        throw new Error(`flaky: the To do item wasn't added: ${why}`);
      }
    }
    return r;
  } finally { fs.rmSync(lock, { force: true }); }
}

/** The scan of project `p` against record `rec`: scan's result with { raise, text, record }, `raise` the files the
 *  item names and `record` the record with only those added. */
async function scanned(p, rec, { now, state }) {
  const st = state ?? stateFor(p.name);
  const got = scan({ runs: readRuns(st), cmds: await suiteCmds(p), state: st, now });
  const next = plan(rec, got.files, now);
  const { text, named } = next.raise.length ? itemText(next.raise, got.files, got.trees, got.loaded) : { text: "", named: [] };
  for (const f of next.raise) if (!named.includes(f)) delete next.record.files[f];
  return { ...got, raise: named, text, record: next.record };
}

/** The scan's lock file, made with wx; one left by a scan killed over LOCK_STALE_MS ago is taken over. */
const LOCK_STALE_MS = 10 * 60 * 1000;
function takeLock(file) {
  for (let i = 0; i < 2; i++) {
    try { fs.closeSync(fs.openSync(file, "wx")); return true; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let old = false;
      try { old = fs.statSync(file).mtimeMs < Date.now() - LOCK_STALE_MS; } catch { continue; }
      if (!old) return false;
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}

/** The dry run's table over `projects` (roots): one row per project, the badly named left out (namedRoots). */
export async function dryRun(projects = MACHINE.projects ?? [], now = Date.now()) {
  const rows = [];
  for (const root of namedRoots(projects)) {
    if (!fs.existsSync(root)) { rows.push({ name: path.basename(root), missing: true }); continue; }
    const r = await run(root, { dry: true, now });
    const fails = r.trees.flatMap((t) => t.fails);
    rows.push({ name: projectPaths(root).name, trees: r.trees.length, fails: fails.length, unsaved: fails.filter((f) => f.files === null).length, files: Object.keys(r.files).length, raise: r.raise, text: r.text });
  }
  return rows;
}

if (isMain(import.meta.url)) {
  if (process.argv[2] !== "--dry-run") { console.error("usage: node core/flaky.mjs --dry-run"); process.exit(2); }
  console.log("| Project | Flaky trees | Their fails | Fails with no saved output | Failing files | Would raise |");
  console.log("|---|---|---|---|---|---|");
  const rows = await dryRun();
  for (const r of rows) console.log(r.missing ? `| ${r.name} | missing | | | | |` : `| ${r.name} | ${r.trees} | ${r.fails} | ${r.unsaved} | ${r.files} | ${r.raise.length ? r.raise.join(", ") : "nothing"} |`);
  for (const r of rows) if (r.text) console.log(`\n${r.name}'s item:\n${r.text}`);
}
