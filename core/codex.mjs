#!/usr/bin/env node
// `ringmaster codex`: Codex for a card, through the harness, on a budget (T195, D-codexbudget). A member on a card runs
//
//   ringmaster codex <card> [--effort low|medium|high|xhigh] -- <codex exec args>
//
// which runs `codex exec -c model_reasoning_effort=<effort> <args>` in the caller's folder, its output streamed. The card
// must have a brief in the tasks folder and be one of the caller's branch codes (cardRefusal). Under a lock (withLock),
// the checks below pass and a started line {run, card, member, at, effort, state} goes in <data>/codex/runs.jsonl, so
// runs started at once each count; on exit a {run, finished, exit, limitHit, resetsAt} line finishes it. The checks:
//   - the budget: the card's brief's `Codex:` line (`Codex: 3 runs, medium`; a bare `Codex: 5 runs` keeps medium), else
//     DEFAULT (3 runs at medium). A run past the budget is refused, and so is an effort above the brief's;
//   - the pick gate: after a card's first run, the next is refused until the PM runs `ringmaster codex go <card>` (after
//     the designer has picked from what the first run explored). One go opens the rest of the budget;
//   - the limit: a run that fails (non-zero exit) with Codex's usage-limit message on stderr ("You've hit your usage limit … try again at
//     6:15 PM.") is logged with that reset time (local), the member is told to stop and report, and every card's run is
//     refused until the time passes (the limit is the account's, not the card's). A run that hit the limit used no budget.
// The tool guard (core/tool-guard.mjs) refuses a bare `codex exec` / `codex e` in any session, naming this command.
//
//   ringmaster codex go <card>        the PM's: open the card's gate (refused outside the PM's session)
//   ringmaster codex status [card]    runs used, the budget, the gate and the last limit hit
//
// The board's card reads "Codex 1 of 3", or "Codex limit: resets 6:15 pm" while the limit holds: the watchdog puts
// summary() in watch.json (`codex`), the card's face shows it (board/src/ly1/faces.tsx).
// CODEX_BIN names the codex program (tests use a stand-in). Nothing here retries or waits out a limit.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DATA, TASKS, needProject } from "./paths.mjs";
import { isMain, localIso, readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";

export const EFFORTS = ["low", "medium", "high", "xhigh"];
export const DEFAULT = { runs: 3, effort: "medium" };
const CARD = /^[A-Z]+\d[A-Za-z0-9]*$/;
const dirOf = (data = DATA) => path.join(data, "codex");
const runsFile = (data) => path.join(dirOf(data), "runs.jsonl");
const goFile = (data) => path.join(dirOf(data), "go.json");

/** The card's budget: its brief's `Codex:` line, else DEFAULT. { runs, effort, from: "brief" | "default" }. */
export function budgetOf(card, tasks = TASKS) {
  let files = [];
  try { files = fs.readdirSync(tasks).filter(f => f.startsWith(card + "-") && f.endsWith(".md")); } catch {}
  for (const f of files) {
    const m = /^Codex:\s*(\d+)\s*runs?\b(?:\s*,?\s*(low|medium|high|xhigh)\b)?/im.exec(fs.readFileSync(path.join(tasks, f), "utf8"));
    if (m) return { runs: Number(m[1]), effort: m[2]?.toLowerCase() ?? DEFAULT.effort, from: "brief" };
  }
  return { ...DEFAULT, from: "default" };
}

/** Every logged run, oldest first. */
export function readRuns(data = DATA) {
  let lines = [];
  try { lines = fs.readFileSync(runsFile(data), "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
  // a run is logged as it starts ({run, card, …, state: "started"}), so runs started at once each count, and finished
  // by a later line ({run, finished, exit, limitHit, resetsAt}); one never finished (killed) still counts as used
  const out = [], byId = new Map();
  for (const l of lines) {
    if (l.finished && byId.has(l.run)) { const r = byId.get(l.run); delete r.state; Object.assign(r, { exit: l.exit, limitHit: l.limitHit, resetsAt: l.resetsAt }); continue; }
    if (l.finished) continue;
    const r = { ...l };
    if (r.run) byId.set(r.run, r);
    out.push(r);
  }
  return out;
}

/** Runs `fn` holding the runs log's lock (a folder made exclusively; one older than a minute is a dead run's, taken
 *  over), so a check and its started line can't interleave with another run's. */
export function withLock(fn, data = DATA) {
  const lock = path.join(dirOf(data), "lock");
  fs.mkdirSync(dirOf(data), { recursive: true });
  const until = Date.now() + 10_000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 60_000) { fs.rmdirSync(lock); continue; } } catch {}
      if (Date.now() > until) throw new Error(`the runs log is locked (${lock}); try again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch {} }
}

/** Why the caller may not run Codex on this card at all: the card has no brief in the tasks folder, or isn't one of the
 *  codes its branch starts with (feature/t195-… → T195). A sentence, or null. */
export function cardRefusal(card, { tasks = TASKS, branch = currentBranch() } = {}) {
  let brief = false;
  try { brief = fs.readdirSync(tasks).some(f => f.startsWith(card + "-") && f.endsWith(".md")); } catch {}
  if (!brief) return `${card} has no brief in the tasks folder: Codex runs only on a briefed card, your own.`;
  const codes = branchCodes(branch);
  if (!codes.includes(card)) return `${card} isn't your card: your branch ${branch || "(none)"} is for ${codes.join(", ") || "no card"}. Codex runs on your own card's budget.`;
  return null;
}
function currentBranch() {
  try { return execFileSync("git", ["branch", "--show-current"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
}
/** The cards whose gate the PM opened: { card: at }. */
export const readGates = (data = DATA) => readJson(goFile(data), {});

/** The newest limit hit whose reset time hasn't passed: its run, or null. A hit with no reset time holds nothing. */
export function limitHolds(runs, now = Date.now()) {
  const hit = [...runs].reverse().find(r => r.limitHit);
  return hit?.resetsAt && Date.parse(hit.resetsAt) > now ? hit : null;
}

/** A card's state: { used, budget, effort, from, gate: "none" | "closed" | "open", lastLimit }. Runs that hit the limit
 *  don't count as used. */
export function cardState(card, { runs = readRuns(), gates = readGates(), tasks = TASKS } = {}) {
  const mine = runs.filter(r => r.card === card), used = mine.filter(r => !r.limitHit).length, b = budgetOf(card, tasks);
  const gate = used === 0 ? "none" : gates[card] ? "open" : "closed";
  return { used, budget: b.runs, effort: b.effort, from: b.from, gate, lastLimit: [...mine].reverse().find(r => r.limitHit) ?? null };
}

/** The local time a reset reads as, for messages ("6:15 pm", or "Nov 26, 6:15 pm" on another day). */
export function resetWords(at, now = Date.now()) {
  const d = new Date(at), n = new Date(now);
  const h = d.getHours() % 12 || 12, time = `${h}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "am" : "pm"}`;
  if (d.toDateString() === n.toDateString()) return time;
  return `${d.toLocaleString("en-US", { month: "short" })} ${d.getDate()}, ${time}`;
}

/** Why this run may not start: a sentence naming what to do, or null. */
export function refusal(card, effort, { runs = readRuns(), gates = readGates(), tasks = TASKS, now = Date.now() } = {}) {
  const s = cardState(card, { runs, gates, tasks });
  const hold = limitHolds(runs, now);
  if (hold) return `Codex's usage limit holds until ${resetWords(hold.resetsAt, now)} (hit on ${hold.card}). Don't wait it out: report.sh question with what you have.`;
  if (EFFORTS.indexOf(effort) > EFFORTS.indexOf(s.effort)) return `${card}'s Codex budget is at ${s.effort} reasoning (${s.from === "brief" ? "its brief's Codex: line" : "the default"}); ${effort} is above it. Run at ${s.effort} or lower, or ask the PM to raise it in the brief.`;
  if (s.used >= s.budget) return `${card} has used its ${s.budget} Codex run${s.budget === 1 ? "" : "s"} (${s.from === "brief" ? "its brief's Codex: line" : "the default budget"}). Stop and report.sh question with what you have; only the PM raises the budget, with a Codex: line in the brief.`;
  if (s.gate === "closed") return `${card}'s first Codex run is done: stop for the designer's pick. Report what it explored (report.sh question); the PM runs ringmaster codex go ${card} once the designer has picked, and then you have ${s.budget - s.used} run${s.budget - s.used === 1 ? "" : "s"} left.`;
  return null;
}

/** Codex's usage-limit message in a failed run's stderr (never stdout: the model's answer could quote it): { limitHit, resetsAt } (resetsAt a local ISO time, or null when the
 *  message gives none). Codex says "You've hit your usage limit. … try again at 6:15 PM." on the same day, else
 *  "… try again at Nov 26th, 2026 6:15 PM.", in local time. */
export function limitOf(output, now = Date.now()) {
  const text = String(output ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  if (!/hit your usage limit|usage limit reached/i.test(text)) return { limitHit: false, resetsAt: null };
  const m = /try again at ([^\n]+?)\.?(?:\s*$|\.\s|\n)/im.exec(text);
  const at = m ? resetTime(m[1], now) : null;
  return { limitHit: true, resetsAt: at ? localIso(at) : null };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** A reset time as Codex prints it, as a Date: "6:15 PM" (today, or tomorrow if that has passed), or
 *  "Nov 26th, 2026 6:15 PM". null if it reads neither way. */
export function resetTime(words, now = Date.now()) {
  const w = String(words).trim(), hours = (h, ap) => (Number(h) % 12) + (/pm/i.test(ap) ? 12 : 0);
  let m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(w);
  if (m) {
    const d = new Date(now);
    d.setHours(hours(m[1], m[3]), Number(m[2]), 0, 0);
    if (d.getTime() < now - 60_000) d.setDate(d.getDate() + 1);
    return d;
  }
  m = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(w);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (m && month >= 0) return new Date(Number(m[3]), month, Number(m[2]), hours(m[4], m[6]), Number(m[5]));
  return null;
}

/** For the board (watch.json's `codex`): each card with runs, { used, budget }, and the limit while it holds. */
export function summary({ runs = readRuns(), gates = readGates(), tasks = TASKS, now = Date.now() } = {}) {
  const cards = {};
  for (const card of new Set(runs.map(r => r.card))) {
    const s = cardState(card, { runs, gates, tasks });
    if (s.used > 0 || s.lastLimit) cards[card] = { used: s.used, budget: s.budget };
  }
  const hold = limitHolds(runs, now);
  return { cards, ...(hold ? { limit: { resetsAt: hold.resetsAt, card: hold.card } } : {}) };
}

/** The member running it: its worktree's folder name, as report.sh names it (REPORT_NAME overrides). */
function member() {
  if (process.env.REPORT_NAME) return process.env.REPORT_NAME;
  try { return path.basename(execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()); } catch { return path.basename(process.cwd()); }
}

/** Runs codex exec, its output streamed through; the last 64 KB of its stderr is kept for the limit check (Codex prints
 *  its errors there; stdout carries the model's answer, which may say anything). */
function runCodex(effort, args) {
  return new Promise((resolve) => {
    const bin = process.env.CODEX_BIN || "codex";
    const child = spawn(bin, ["exec", "-c", `model_reasoning_effort=${effort}`, ...args], { stdio: ["inherit", "pipe", "pipe"] });
    let stderr = "";
    child.stdout.on("data", (chunk) => process.stdout.write(chunk));
    child.stderr.on("data", (chunk) => { process.stderr.write(chunk); stderr = (stderr + chunk.toString()).slice(-65536); });
    child.on("error", (e) => { process.stderr.write(`ringmaster codex: couldn't start ${bin}: ${e.message}\n`); resolve({ exit: 127, stderr }); });
    child.on("close", (code, signal) => resolve({ exit: code ?? (signal ? 128 : 1), stderr }));
  });
}

const USAGE = "usage: ringmaster codex <card> [--effort low|medium|high|xhigh] -- <codex exec args> | go <card> | status [card]";

function status(card) {
  const runs = readRuns(), gates = readGates(), hold = limitHolds(runs);
  const cards = card ? [card] : [...new Set(runs.map(r => r.card))];
  if (!cards.length) console.log("No Codex runs yet.");
  for (const c of cards) {
    const s = cardState(c, { runs, gates });
    const gate = s.gate === "none" ? "first run not yet made" : s.gate === "open" ? `open (codex go ${String(gates[c]).slice(0, 16)})` : `closed: waits for ringmaster codex go ${c}`;
    const limit = s.lastLimit ? `; last limit hit ${String(s.lastLimit.at).slice(0, 16)}${s.lastLimit.resetsAt ? `, resets ${resetWords(s.lastLimit.resetsAt)}` : ""}` : "";
    console.log(`${c}: ${s.used} of ${s.budget} runs at ${s.effort} (${s.from === "brief" ? "brief" : "default"}); gate ${gate}${limit}`);
  }
  if (hold) console.log(`Codex's limit holds until ${resetWords(hold.resetsAt)} (hit on ${hold.card}).`);
}

async function main(argv) {
  needProject();
  const [first, ...rest] = argv;
  if (!first || first === "-h" || first === "--help") { console.log(USAGE); return first ? 0 : 2; }
  if (first === "status") { status(rest[0]); return 0; }
  if (first === "go") {
    const card = rest[0];
    if (!card || !CARD.test(card)) { console.error("usage: ringmaster codex go <card>"); return 2; }
    if (process.env.RINGMASTER_PM !== "1") { console.error(`ringmaster codex: only the PM opens a card's gate, after the designer's pick. Report what the first run explored (report.sh question) and wait.`); return 2; }
    writeJson(goFile(), { ...readGates(), [card]: localIso() });
    const s = cardState(card);
    console.log(`${card}: gate open; ${s.budget - s.used} of ${s.budget} Codex runs left. Tell the member.`);
    return 0;
  }
  const card = first;
  if (!CARD.test(card)) { console.error(`ringmaster codex: "${card}" isn't a card's code (T195).\n${USAGE}`); return 2; }
  let effort = null, args = rest;
  while (args.length && args[0] !== "--") {
    if (args[0] === "--effort" && EFFORTS.includes(args[1])) { effort = args[1]; args = args.slice(2); continue; }
    console.error(`ringmaster codex: unexpected ${args[0]} before --.\n${USAGE}`);
    return 2;
  }
  args = args.slice(1);
  if (!args.length) { console.error(`ringmaster codex: nothing for codex exec after --.\n${USAGE}`); return 2; }
  if (args.some(a => /model_reasoning_effort/.test(a))) { console.error("ringmaster codex: the reasoning effort is set with --effort, within the card's budget; take model_reasoning_effort out of the codex args."); return 2; }
  const notYours = cardRefusal(card);
  if (notYours) { console.error(`ringmaster codex: refused. ${notYours}`); return 3; }
  effort ??= budgetOf(card).effort;
  // the check and the started line under one lock: runs started at once can't all pass it
  const run = `${Date.now().toString(36)}-${process.pid}`;
  const started = withLock(() => {
    const no = refusal(card, effort);
    if (no) return no;
    fs.appendFileSync(runsFile(), JSON.stringify({ run, card, member: member(), at: localIso(), effort, state: "started" }) + "\n");
    return null;
  });
  if (started) { console.error(`ringmaster codex: refused. ${started}`); return 3; }

  const s = cardState(card);
  console.error(`ringmaster codex: ${card} run ${s.used} of ${s.budget}, at ${effort} reasoning.`);
  const { exit, stderr } = await runCodex(effort, args);
  // a limit hit is Codex failing with its message on stderr; a run that exits 0 did its work, whatever it printed
  const { limitHit, resetsAt } = exit !== 0 ? limitOf(stderr) : { limitHit: false, resetsAt: null };
  fs.appendFileSync(runsFile(), JSON.stringify({ run, finished: localIso(), exit, limitHit, resetsAt }) + "\n");
  if (limitHit) {
    console.error(`Codex limit hit: resets ${resetsAt ? resetWords(resetsAt) : "at a time Codex didn't give"}. Stop and report.sh question with what you have.`);
    return exit || 3;
  }
  const after = cardState(card);
  const next = after.used >= after.budget ? "That was the last run of its budget." : after.gate === "closed" ? `Stop for the designer's pick: report what it explored (report.sh question); the PM runs ringmaster codex go ${card} after the pick.` : `${after.budget - after.used} run${after.budget - after.used === 1 ? "" : "s"} left.`;
  console.error(`ringmaster codex: ${card} has used ${after.used} of ${after.budget} Codex runs. ${next}`);
  return exit;
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).then(code => process.exit(code), (e) => { console.error(e); process.exit(1); });
