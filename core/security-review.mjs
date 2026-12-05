#!/usr/bin/env node
// `ringmaster security-review`: Claude Code's built-in /security-review on a harness (H) card's branch, at done (T450,
// D-secreview). The member runs it once before reporting done; the PM reads its text with the report. It never blocks a
// merge by itself.
//
//   ringmaster security-review <ID>           review main...HEAD of the card's worktree (H cards only): the text goes to
//                                             <tasks>/reports/<ID>-security.md, a line {id, branch, head, at, costUsd, ms,
//                                             findings} to <data>/security-reviews.jsonl
//   ringmaster security-review <ID> --fixed N the member's count of findings fixed (a line {id, fixed, at}; the last wins)
//   ringmaster security-review --tally        cards, total and median cost, findings, how many fixed
//
// The built-in diffs against `origin/HEAD...`, which this repo has no remote for, and it reads the folder it runs in. So it
// runs in a scratch clone of the worktree (committed work only) whose origin/HEAD is main: the worktree is never touched.
// CLAUDE_BIN names the claude program (tests use a stand-in).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA, TAKEN, TASKS, needProject } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { takenCard } from "./tiers.mjs";

/** Under this many reviewed cards the tally says nothing yet. */
export const MIN_CARDS = 10;
/** How long `claude -p /security-review` may run before it's stopped (timeout.mjs's duration): real runs take minutes. */
export const LIMIT = "30m";
const TIMEOUT = fileURLToPath(new URL("./timeout.mjs", import.meta.url));
const file = (data = DATA) => path.join(data, "security-reviews.jsonl");
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Why this card can't be reviewed, or "": only an H card has one. */
export function refusal(id, taken) {
  const t = takenCard(id, taken);
  if (!t) return `${id} isn't a card taken on this board`;
  if (t.tier !== "H") return `${id} is tier ${t.tier ?? "untiered"}: the security review runs on harness (H) cards only`;
  return "";
}

/** The count of issues in /security-review's text: its "# Vuln N:" headings (the built-in's format), or "Finding" /
 *  "Issue" headings; 0 when it reports none. A plain numbered heading ("## 1. Scope") is a section, not a finding. */
export function countFindings(text) {
  return String(text ?? "").split("\n").filter(l => /^#{1,4}\s*(?:vuln(?:erability)?|finding|issue)\b/i.test(l)).length;
}

/** The jsonl's lines. */
export function readLines(data = DATA) {
  try { return fs.readFileSync(file(data), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
}

/** One row per card: its newest review, with the member's `fixed` count folded in. */
export function rows(lines) {
  const by = new Map();
  for (const l of lines) {
    const r = by.get(l.id) ?? { id: l.id };
    if ("costUsd" in l) Object.assign(r, l, { fixed: r.fixed });
    if ("fixed" in l && !("costUsd" in l)) r.fixed = l.fixed;
    by.set(l.id, r);
  }
  return [...by.values()].filter(r => "costUsd" in r);
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };
const usd = (n) => "$" + n.toFixed(2);

/** The tally text. */
export function tally(lines) {
  const rs = rows(lines);
  if (!rs.length) return "no security reviews yet";
  const costs = rs.map(r => r.costUsd ?? 0);
  const findings = rs.reduce((n, r) => n + (r.findings ?? 0), 0);
  const known = rs.filter(r => r.fixed !== undefined);
  const fixed = known.reduce((n, r) => n + r.fixed, 0);
  const out = [
    `cards reviewed: ${rs.length}`,
    `cost: ${usd(costs.reduce((a, b) => a + b, 0))} total, ${usd(median(costs))} median`,
    `findings: ${findings}`,
    `fixed: ${fixed}${known.length < rs.length ? ` (${rs.length - known.length} card${rs.length - known.length === 1 ? "" : "s"} with no answer recorded)` : ""}`,
  ];
  if (rs.length < MIN_CARDS) out.push(`too few to tell (${rs.length} of ${MIN_CARDS} cards)`);
  return out.join("\n");
}

/** Runs the review for a card in `cwd` (its worktree). Returns the row written. */
export function review(id, { cwd = process.cwd(), data = DATA, tasks = TASKS, claude = process.env.CLAUDE_BIN || "claude", now = new Date(), limit = LIMIT } = {}) {
  const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
  if (branch === "HEAD") throw new Error("the worktree is on a detached HEAD: check out the card's branch first");
  const head = git(cwd, "rev-parse", "HEAD");
  if (git(cwd, "status", "--porcelain")) throw new Error("the worktree has uncommitted changes: the review reads committed work only; commit first");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-secreview-"));
  try {
    const clone = path.join(scratch, "repo");
    execFileSync("git", ["clone", "-q", "--no-hardlinks", "--branch", branch, cwd, clone], { stdio: ["ignore", "ignore", "pipe"] });
    git(clone, "update-ref", "refs/remotes/origin/main", git(cwd, "rev-parse", "main"));
    git(clone, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    const t0 = Date.now();
    const p = spawnSync(process.execPath, [TIMEOUT, "-k", "10", limit, claude, "-p", "/security-review", "--output-format", "json"],
      { cwd: clone, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
    const ms = Date.now() - t0;
    if (p.status === 124 || p.status === 137) throw new Error(`the review timed out (after ${limit})`);
    let j;
    try { j = JSON.parse(p.stdout); } catch { throw new Error(`claude gave no JSON (exit ${p.status}): ${(p.stderr || p.stdout || "").slice(0, 300)}`); }
    if (j.is_error || p.status) throw new Error(`the review failed: ${String(j.result ?? p.stderr).slice(0, 300)}`);
    if (typeof j.total_cost_usd !== "number") throw new Error("claude's JSON has no total_cost_usd");
    const text = String(j.result ?? "");
    fs.mkdirSync(path.join(tasks, "reports"), { recursive: true });
    fs.writeFileSync(path.join(tasks, "reports", `${id}-security.md`), `# ${id} security review\n\nBranch ${branch} at ${head.slice(0, 8)} against main.\n\n${text.trim()}\n`);
    const row = { id, branch, head, at: now.toISOString(), costUsd: j.total_cost_usd, ms: j.duration_ms ?? ms, findings: countFindings(text) };
    fs.mkdirSync(data, { recursive: true });
    fs.appendFileSync(file(data), JSON.stringify(row) + "\n");
    return row;
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

function main(argv) {
  needProject();
  if (argv[0] === "--tally") { console.log(tally(readLines())); return 0; }
  const id = argv[0];
  if (!id || id.startsWith("-")) { console.error("usage: ringmaster security-review <ID> [--fixed <n>] | --tally"); return 2; }
  const why = refusal(id, readJson(TAKEN, []));
  if (why) { console.error(`ringmaster security-review: ${why}`); return 1; }
  if (argv[1] === "--fixed") {
    const n = Number(argv[2]);
    if (!Number.isInteger(n) || n < 0) { console.error("ringmaster security-review: --fixed takes a count"); return 2; }
    fs.appendFileSync(file(), JSON.stringify({ id, fixed: n, at: new Date().toISOString() }) + "\n");
    console.log(`${id}: ${n} fixed recorded`);
    return 0;
  }
  try {
    const r = review(id);
    console.log(`${id}: ${r.findings} finding${r.findings === 1 ? "" : "s"}, ${usd(r.costUsd)}, ${Math.round(r.ms / 1000)}s; text in ${path.join(TASKS, "reports", id + "-security.md")}`);
    return 0;
  } catch (e) { console.error(`ringmaster security-review: ${e.message}`); return 1; }
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
