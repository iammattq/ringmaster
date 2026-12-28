#!/usr/bin/env node
// Starts the queued cards that can start now, by code: the PM used to be rung with the commands (D-T116, "show only").
// Run by the watchdog's tick and by each landing (core/suite.mjs).
//
//   ringmaster start-next [--dry]   takes and starts each card startable() names; --dry prints what it would do
//
// A card starts by itself when it has a number, a brief (tasks/<ID>-….md) and a tier: the queued card's own, else its
// brief's `Tier:` line (small, visual, logic or harness; the letters S, V, L, H still read). Its branch is feature/<the brief's name>; one whose blockers are done and not merged is
// stacked on their branch (team … --base). The PM's holds stand: a card held with a reason starts only once that hold's
// --after cards are done. The PM is rung once a card (STATE/start-asked.json) for one that can't start here: no brief,
// no tier, blockers on two branches, or a take or start that failed.
// First come the started cards the designer resumed with no one on them (taken.json `start: { at, branch? }`, set by the
// board's Resume, core/card-note.mjs): each starts on a free member, on its old branch if it had one, and waits for one
// otherwise.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECT, STATE, TAKEN, TASKS, harnessEnv, needProject, projectPaths } from "./paths.mjs";
import { isMain, readJson, updateJson, writeJson } from "./queue-lib.mjs";
import { bell } from "./board/actions.mjs";
import { startable } from "./suite.mjs";
import { TIERS, freeMembers } from "./tiers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ASKED = () => `${STATE}/start-asked.json`, LOCK = () => `${STATE}/start-next.lock`;
/** How long a run may hold the lock: a start installs the worktree's packages first. */
const LOCK_MS = 15 * 60_000;

/** A brief's tier, from its `Tier:` line: a word (small, visual, logic, harness) or its letter. */
const WORDS = { small: "S", visual: "V", logic: "L", harness: "H" };
export const tierOf = (text) => { const w = /^Tier:[ \t]*([a-z]+)\b/mi.exec(text)?.[1].toLowerCase() ?? ""; return WORDS[w] ?? (w.length === 1 ? w.toUpperCase() : undefined); };
const briefName = (id) => { try { return fs.readdirSync(TASKS).find(n => n.startsWith(id + "-") && n.endsWith(".md")) ?? ""; } catch { return ""; } };

/** What to do with each startable card: { starts: [{ id, tier, branch, brief, base }], asks: [{ id, why }] }. */
export function plan(cards = startable().cards) {
  const starts = [], asks = [];
  for (const { item, bases = [] } of cards) {
    const id = item?.id;
    if (!id) continue; // no number yet: the board gives it one
    const name = briefName(id);
    if (!name) { asks.push({ id, why: `it has no brief. Write it (ringmaster new-task ${id} <slug> "<title>") with a line "Tier: small|visual|logic|harness"` }); continue; }
    const brief = path.join(TASKS, name);
    const tier = item.tier ?? tierOf(fs.readFileSync(brief, "utf8"));
    if (!TIERS.includes(tier)) { asks.push({ id, why: `its brief ${name} has no tier. Add a line "Tier: small", "visual", "logic" or "harness"` }); continue; }
    if (bases.length > 1) { asks.push({ id, why: `its blockers are done on ${bases.join(" and ")}, and it can be built on only one. Start it: ringmaster next take ${id} --tier ${tier}, then ringmaster team auto <branch> ${name} --base <one of them>` }); continue; }
    starts.push({ id, tier, brief, branch: `feature/${name.slice(0, -3).toLowerCase()}`, base: bases[0] ?? "" });
  }
  return { starts, asks };
}

const rm = (args) => {
  const r = spawnSync(path.join(here, "../bin/ringmaster"), args, { cwd: PROJECT, encoding: "utf8", timeout: LOCK_MS - 60_000, env: { ...harnessEnv(), RINGMASTER_PROJECT: PROJECT, RINGMASTER_PM: "1" } });
  const said = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() || r.error?.message || `exit ${r.status}`;
  return { ok: r.status === 0, said: said.split("\n").filter(Boolean).at(-1) ?? "" };
};

/** One run at a time: the tick and a landing may both call. Returns the release, or null while another holds it. */
function lock() {
  fs.mkdirSync(STATE, { recursive: true });
  try { if (Date.now() - fs.statSync(LOCK()).mtimeMs > LOCK_MS) fs.rmSync(LOCK(), { force: true }); } catch { /* none */ }
  try { fs.writeFileSync(LOCK(), String(process.pid), { flag: "wx" }); } catch { return null; }
  return () => fs.rmSync(LOCK(), { force: true });
}

/** The started cards resumed with no one on them, oldest resume first. */
const resumed = () => (readJson(TAKEN, []) ?? []).filter(t => t?.id && t.start && !t.paused && !t.finished && !t.closed).sort((a, b) => String(a.start.at).localeCompare(String(b.start.at)));
const started = (id) => updateJson(TAKEN, [], (list) => (Array.isArray(list) ? list : []).map(t => { if (t?.id !== id) return t; const { start: _, ...rest } = t; return rest; }));

/** Starts what can start. `exec`: runs a ringmaster command as the PM, { ok, said }. Returns the lines it said. */
export function startNext({ dry = false, exec = rm, cards = undefined, again = resumed(), room = () => freeMembers().free.length } = {}) {
  const free = dry ? () => {} : lock();
  if (!free) return ["another start-next is running"];
  try {
    const out = [], early = [];
    let left = again.length ? room() : 0;
    for (const t of again) {
      const name = briefName(t.id);
      if (!name) { early.push({ id: t.id, why: `it was resumed, and it has no brief. Start it on a member yourself` }); continue; }
      if (left < 1) { out.push(`${t.id}: resumed, and waits for a free member`); continue; }
      const branch = t.start.branch || `feature/${name.slice(0, -3).toLowerCase()}`, team = ["team", "auto", branch, path.join(TASKS, name)];
      if (dry) { out.push(`${t.id}: would start again: ringmaster ${team.join(" ")}`); left--; continue; }
      const opened = exec(team);
      if (!opened.ok) { early.push({ id: t.id, why: `it was resumed, but its member didn't start: ${opened.said}. Start it: ringmaster ${team.join(" ")}` }); continue; }
      started(t.id); left--;
      out.push(`${t.id}: started again on ${branch}`);
    }
    const { starts, asks } = plan(cards);
    asks.unshift(...early);
    for (const s of starts) {
      const team = ["team", "auto", s.branch, s.brief, ...(s.base ? ["--base", s.base] : [])];
      if (dry) { out.push(`${s.id}: would start: ringmaster next take ${s.id} --tier ${s.tier}, then ringmaster ${team.join(" ")}`); continue; }
      const took = exec(["next", "take", s.id, "--tier", s.tier]);
      if (!took.ok) { asks.push({ id: s.id, why: `its take was refused: ${took.said}` }); continue; }
      const opened = exec(team);
      if (!opened.ok) { asks.push({ id: s.id, why: `it was taken, but its member didn't start: ${opened.said}. Start it: ringmaster ${team.join(" ")}` }); continue; }
      out.push(`${s.id}: started on ${s.branch}${s.base ? `, built on ${s.base}` : ""}`);
    }
    // once a card and reason; a card that started, or left the list, is asked about afresh next time
    const before = readJson(ASKED(), {}) ?? {}, now = {};
    for (const a of asks) {
      now[a.id] = a.why;
      out.push(`${a.id}: not started: ${a.why}`);
      if (!dry && before[a.id] !== a.why) bell(projectPaths(PROJECT), { kind: "held-merge", id: a.id, text: `${a.id} can start, but not by itself: ${a.why}. It starts by itself once that is done.` });
    }
    if (!dry) writeJson(ASKED(), now);
    return out;
  } finally { free(); }
}

if (isMain(import.meta.url)) {
  needProject();
  const args = process.argv.slice(2);
  if (args.some(a => a !== "--dry")) { console.error("usage: ringmaster start-next [--dry]"); process.exit(2); }
  try { for (const line of startNext({ dry: args.includes("--dry") })) console.log(line); }
  catch (e) { console.error(`ringmaster start-next: ${e.message}`); process.exit(1); }
}
