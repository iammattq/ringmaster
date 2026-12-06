#!/usr/bin/env node
// Every merge goes through a checked pull request on the project's private dev repository (T321, D-T321gh, D-T321ci):
// config `devRemote` (its URL, e.g. https://github.com/<owner>/<name>-dev), a remote of the project's own git config.
//
//   ringmaster pr open <branch> [--codes T1,T2] [--title '<words>']
//       pushes the branch's head to the dev repo (the push check, T306: there only keys, secrets and strangers'
//       addresses are refused), opens its PR to main, or updates the open one (title, body), and prints its URL. The
//       body is built from the cards' briefs and reports (Target, Done =, the report) and the branch's commits. Then the
//       whole suite runs on the PC on that head (ringmaster heavy, HEAVY_COMMIT) in the background, and its result is
//       posted on the PR as the "Test suite" commit status (pending until it ends). The "Private-data scan" runs on
//       GitHub (.github/workflows/private-data-scan.yml, main's copy: T486). A rerun at the same head keeps a suite running or passed there.
//       In a project with a public copy (`publicRepo`, D-T505scope), it refuses a branch that brings a private
//       project's name onto main (T505: the release's name check, on the laptop, before anything is pushed;
//       core/pre-push.mjs branchNames), naming file:line and the fix.
//       With the config's `suiteOncePerCard` on and a `devRemote` (T487, suiteOnce), it refuses a branch with no review pass recorded at its head
//       (`ringmaster reviewed <branch> <head>`, core/reviewed.mjs), before pushing anything: the whole suite runs
//       once per card, after review (reviewRefusal).
//   ringmaster pr review <branch> <file>   posts the review in <file> on the PR as a review comment (the PM and the
//                                          designer share one GitHub account, which can't approve its own PR: the
//                                          designer's board answer is the approval, which the merge records on it)
//   ringmaster pr close <branch> [--why '<words>']   closes the PR unmerged
//   ringmaster pr status [<branch>]        the PRs recorded here, their checks as last seen, and each open PR's (or the
//                                          named branch's) open CodeRabbit findings, asked of GitHub (T486)
//
// `ringmaster merge` (core/merge.mjs) asks `gate` before merging: the branch's PR is open at the commit being merged
// and both required checks passed (asked of GitHub once, then). After the local --no-ff merge it comments the approval
// on the PR and pushes main to the dev repo (`landed`), which GitHub marks as the PR merged.
// The check-in (core/checkin.mjs) reads each open PR's checks into the record, which the board shows.
//
// Record: STATE/prs.json { <branch>: { number, url, head, codes, title, opened, state: open | merged | closed,
// suite?: { head, state: running | green | red | unrun, at, log }, checks?: { state, failed, pending, at, head, passedAt? },
// findings?: { at, head, list: [{ id, kind?, file, line, severity, title, commit, older, outdated, at, url }] } } }
// (`findings`: CodeRabbit's open ones, as the check-in last read them, T486: its unresolved threads, then the ones only in
// its review bodies, `kind` "outside the diff" or "architecture"; cleared when the branch gets another PR).
// `checks.head` is the head they were read on; `passedAt`, when they were first read passed on it (T387, checksRecord):
// the watchdog's passed-PR alarm counts its 30 minutes from there (stuckPrItems).
// Metrics: a `pr` event per PR opened, merged and closed (core/metrics-events.mjs).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, DATA, MACHINE, PROJECT, STATE, TASKS, harnessEnv, needProject, suiteOnce } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { ghRepo, prChecks } from "./publish.mjs";
import { checker, mask } from "./private-check.mjs";
import { branchNames, namesRefusal, optionsFor, repoKey } from "./pre-push.mjs";
import { append, refused } from "./metrics-events.mjs";
import { reviewOf } from "./reviewed.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const USAGE = "ringmaster pr open <branch> [--codes T1,T2] [--title '<words>'] | review <branch> <file> | close <branch> [--why '<words>'] | status [<branch>]";
export const SUITE = "Test suite";
const gh = () => process.env.RINGMASTER_GH || "gh";
const git = (...a) => execFileSync("git", ["-C", PROJECT, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim();
const tryGit = (...a) => { try { return git(...a); } catch { return ""; } };

export const FILE = () => `${STATE}/prs.json`;
/** The check-in's GitHub reads (T486 round 3): each gh call's limit, and how far into the check-in findings are still
 *  read. The ring check-in (doorbell/hooks/routine.ts) is killed at 50 s, with every alert it would have said. */
export const GH_CALL_MS = 8000, FINDINGS_BUDGET_MS = 25000;
export const readPrs = () => { const r = readJson(FILE(), {}); return r && typeof r === "object" && !Array.isArray(r) ? r : {}; };
/** Merges `patch` into branch's record, read and written under prs.json's lock (`patch` may be a function of the
 *  record as it is then, returning the patch, or null to leave it alone and return null) (a folder made exclusively; one older
 *  than a minute is a dead writer's), so the background suite's write can't undo a close's or a merge's. */
/** What `pr open` clears on a branch's record `was` for PR `number` at `sha`: a new PR (another number, or the old one not
 *  open) starts over, its suite, checks and CodeRabbit findings (T486 round 2) belonging to the PR before; a new head on
 *  the same PR clears only the checks. The findings stay on a new head: the check-in's next read replaces them. */
export function openReset(was, number, sha) {
  const fresh = !was || was.number !== number || was.state !== "open";
  return { ...(fresh ? { opened: new Date().toISOString(), suite: undefined, findings: undefined } : {}), ...(fresh || was.head !== sha ? { checks: undefined } : {}) };
}

export function setPr(branch, patch) {
  fs.mkdirSync(STATE, { recursive: true });
  const lock = FILE() + ".lock", until = Date.now() + 10_000;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 60_000) { fs.rmdirSync(lock); continue; } } catch {}
      if (Date.now() > until) throw new Error(`prs.json is locked (${lock}); try again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const all = readPrs();
    const p = typeof patch === "function" ? patch(all[branch]) : patch;
    if (!p) return null;
    all[branch] = { ...(all[branch] ?? {}), ...p };
    writeJson(FILE(), all);
    return all[branch];
  } finally { try { fs.rmdirSync(lock); } catch {} }
}

/** The checks as recorded (T387): GitHub's read `c`, when it was read, the head they ran on, and `passedAt`, when they
 *  were first read passed on that head (kept while they stay passed there): the watchdog's 30 minutes count from it. */
export function checksRecord(prev, c, head, now = new Date().toISOString()) {
  const passedAt = c.state !== "pass" ? undefined : prev?.state === "pass" && prev.head === head && prev.passedAt ? prev.passedAt : now;
  return { ...c, at: now, ...(head ? { head } : {}), ...(passedAt ? { passedAt } : {}) };
}

/** The dev repository (config `devRemote`) and the local remote that pushes to it: { url, repo: "owner/name", remote }.
 *  Throws, naming the fix, when either is missing. */
export function devOf(config = CONFIG, root = PROJECT) {
  const url = typeof config?.devRemote === "string" ? config.devRemote.trim() : "";
  if (!url) throw new Error(`no dev repository: set "devRemote" (its URL) in .ringmaster/config.json`);
  const key = repoKey(url);
  const lines = (() => { try { return execFileSync("git", ["-C", root, "config", "--get-regexp", "^remote\\..*\\.url$"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n"); } catch { return []; } })();
  const remote = lines.map(l => /^remote\.(.+)\.url (.+)$/.exec(l)).find(m => m && repoKey(m[2]) === key)?.[1];
  if (!remote) throw new Error(`no git remote here points at the dev repository ${url}: git remote add dev ${url}`);
  return { url, repo: ghRepo(url), remote };
}

/** Runs gh; its stdout trimmed, or throws with its first line of complaint. */
function ghOk(what, args) {
  const r = spawnSync(gh(), args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
  if (r.error) throw new Error(`gh ${what} failed (${r.error.message})`);
  if (r.status !== 0) throw new Error(`gh ${what} failed: ${(r.stderr || r.stdout || "").trim().split("\n")[0]}`);
  return r.stdout.trim();
}

/** A brief's or report's section: the text after a line starting `head` (a "## " heading or a "Label:" line) up to the
 *  next heading or label line, trimmed; "" for none. */
export function section(text, head) {
  const lines = String(text ?? "").split("\n");
  const i = lines.findIndex(l => l.replace(/^#+\s*/, "").startsWith(head));
  if (i < 0) return "";
  const first = lines[i].replace(/^#+\s*/, "").slice(head.length).replace(/^[\s:=]+/, "");
  const out = first ? [first] : [];
  for (const l of lines.slice(i + 1)) {
    if (/^#{1,6}\s/.test(l) || /^[A-Z][A-Za-z ]{1,30}(?: =|:)(?:\s|$)/.test(l)) break;
    out.push(l);
  }
  return out.join("\n").trim();
}

const cap = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
/** Card `code`'s brief and report in tasks folder `tasks`: { brief, report, briefPath, reportPath } ("" for missing). */
export function cardFiles(code, tasks = TASKS) {
  let brief = "", briefPath = "";
  try {
    const f = fs.readdirSync(tasks).filter(n => n === `${code}.md` || n.startsWith(`${code}-`)).sort()[0];
    if (f) { briefPath = `${tasks}/${f}`; brief = fs.readFileSync(briefPath, "utf8"); }
  } catch {}
  const reportPath = `${tasks}/reports/${code}.md`;
  let report = "";
  try { report = fs.readFileSync(reportPath, "utf8"); } catch {}
  return { brief, report, briefPath, reportPath: report ? reportPath : "" };
}

/** A brief's title: its first "# " line, its leading "T321: " taken off; "" for none. */
export const briefTitle = (brief) => (/^#\s+(.+)$/m.exec(String(brief ?? ""))?.[1] ?? "").replace(/^[A-Z]{1,4}\d+[a-z]?(?:\s*[,+&]\s*[A-Z]{1,4}\d+[a-z]?)*:\s*/, "").trim();

/**
 * The PR's title and body for `codes` on `branch` at `sha`: a summary (each card's title and Target), its Done =, each
 * report, and the branch's commits. `files(code)` gives a card's brief and report (cardFiles); `commits` the subjects.
 */
export function prText({ codes, branch, sha, title, commits = [], files = cardFiles }) {
  const cards = codes.map(c => ({ code: c, ...files(c) }));
  const named = cards.map(c => briefTitle(c.brief)).find(Boolean) ?? "";
  const t = title || `${codes.length ? codes.join(", ") + ": " : ""}${named || branch}`;
  const out = ["## Summary", ""];
  for (const c of cards) {
    out.push(`- **${c.code}**: ${briefTitle(c.brief) || "(no brief found)"}`);
    const target = section(c.brief, "Target");
    if (target) out.push("", cap(target, 2000), "");
  }
  const done = cards.map(c => ({ c, d: section(c.brief, "Done =") })).filter(x => x.d);
  if (done.length) {
    out.push("", "## Done =", "");
    for (const { c, d } of done) out.push(...(done.length > 1 ? [`### ${c.code}`, ""] : []), cap(d, 3000), "");
  }
  const reports = cards.filter(c => c.report);
  out.push("", "## Results", "");
  if (!reports.length) out.push("No report yet.", "");
  for (const c of reports) out.push(`<details><summary>${c.code}'s report</summary>`, "", cap(c.report.trim(), Math.floor(30000 / reports.length)), "", "</details>", "");
  out.push("", "## Branch", "", `\`${branch}\` at \`${sha.slice(0, 10)}\`, ${commits.length} commit${commits.length === 1 ? "" : "s"}:`, "");
  for (const s of commits.slice(0, 50)) out.push(`- ${s}`);
  if (commits.length > 50) out.push(`- … and ${commits.length - 50} more`);
  out.push("", "## Checks", "", `- **${SUITE}**: the whole suite on the PC at this head (ringmaster heavy), posted as a commit status`,
    "- **Private-data scan**: GitHub Actions (keys, secrets, strangers' addresses)",
    "", "The designer's Merge (or Good) on the board approves it; `ringmaster merge` merges it once both checks pass.");
  return { title: t, body: out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n" };
}

/** Posts the "Test suite" status on `sha` in `repo` (pending, success or failure), with `description`. */
export function postStatus(repo, sha, state, description) {
  ghOk("api (status)", ["api", "-X", "POST", `repos/${repo}/statuses/${sha}`, "-f", `state=${state}`, "-f", `context=${SUITE}`, "-f", `description=${cap(description, 140)}`]);
}

/** A `pr` event on the metrics log (T321): { kind: "pr", action, branch, number, url, codes }. */
const prEvent = (action, branch, r) => append(DATA, { kind: "pr", action, branch, number: r.number, url: r.url, codes: r.codes ?? [] });

/** Why `pr open` refuses `branch` at `sha` (its full id) with `suiteOncePerCard` on and a `devRemote` (T487), or "": no review pass recorded,
 *  or one at another head (the branch moved since, or the pass is older). */
export function reviewRefusal(branch, sha, { on = suiteOnce(), review = reviewOf(branch) } = {}) {
  if (!on) return "";
  const fix = `run the reviewer on it, then ringmaster reviewed ${branch} <head>, then pr open again (T487: the whole suite, the PR's check, runs once per card, after review)`;
  if (!review?.head) return `${branch} has no review pass recorded: ${fix}`;
  if (review.head !== sha) return `${branch} is at ${sha.slice(0, 10)}, but its review pass is at ${String(review.head).slice(0, 10)}: ${fix}`;
  return "";
}

/** The release's name check (T505) on what `sha` brings onto main: "" when clean (or the project has no publicRepo,
 *  D-T505scope), else the refusal (each hit as
 *  file:line, then the fix), logged as a refused event (rule "pr-private-name"). `what`: what wasn't done. */
export function namesAt(branch, sha, what = `${branch} not pushed, no PR opened or updated`) {
  const hits = branchNames(PROJECT, sha);
  if (!hits.length) return "";
  refused(DATA, "pm", "pm", "pr-private-name");
  return namesRefusal(what, hits);
}

/** `pr open`: see the header. Returns the record. */
export function open(branch, { codes: given, title, log = console.log } = {}) {
  const dev = devOf();
  const sha = tryGit("rev-parse", "-q", "--verify", `refs/heads/${branch}^{commit}`);
  if (!sha) throw new Error(`no branch ${branch}`);
  const unreviewed = reviewRefusal(branch, sha);
  if (unreviewed) throw new Error(unreviewed);
  const named = namesAt(branch, sha);
  if (named) throw new Error(named);
  const codes = given?.length ? given : branchCodes(branch);
  const commits = tryGit("log", "--reverse", "--format=%s", `main..${sha}`).split("\n").filter(Boolean);
  if (!commits.length) throw new Error(`${branch} has nothing main doesn't (at ${sha.slice(0, 10)}): no PR to open`);
  const text = prText({ codes, branch, sha, title, commits });
  // the body goes to the dev repo too: the push check's test (keys, secrets, strangers' addresses) on each line
  const test = checker(optionsFor(PROJECT, MACHINE, {}, dev.remote));
  const hits = text.body.split("\n").flatMap((l, i) => test(l).map(h => `line ${i + 1}: ${h.kind}${h.secret ? "" : ` "${h.found}"`}: ${mask(l)}`));
  if (hits.length) throw new Error(`the PR's body holds private things, so nothing was pushed: ${hits.slice(0, 5).join("; ")}`);

  // the head, pushed as the dev repo's branch (forced: a rerun after a rebase replaces it); the pre-push hook checks it
  const p = spawnSync("git", ["-C", PROJECT, "push", "-q", dev.remote, `+${sha}:refs/heads/${branch}`], { encoding: "utf8" });
  if (p.status !== 0) throw new Error(`git push ${dev.remote} ${branch} failed: ${(p.stderr || p.stdout).trim()}`);
  log(`push: ${branch} at ${sha.slice(0, 10)} to ${dev.remote} (${dev.repo})`);

  const f = `${STATE}/pr-body-${process.pid}.md`;
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(f, text.body);
  let pr;
  try {
    const list = JSON.parse(ghOk("pr list", ["pr", "list", "--repo", dev.repo, "--head", branch, "--state", "open", "--json", "number,url"]) || "[]");
    if (list[0]) {
      pr = list[0];
      ghOk("pr edit", ["pr", "edit", String(pr.number), "--repo", dev.repo, "--title", text.title, "--body-file", f]);
      log(`pr: #${pr.number} updated (${pr.url})`);
    } else {
      const url = ghOk("pr create", ["pr", "create", "--repo", dev.repo, "--base", "main", "--head", branch, "--title", text.title, "--body-file", f]).split("\n").pop();
      pr = { number: Number(/\/pull\/(\d+)/.exec(url)?.[1]), url };
      log(`pr: #${pr.number} opened (${pr.url})`);
    }
  } finally { fs.rmSync(f, { force: true }); }
  const was = readPrs()[branch];
  const fresh = !was || was.number !== pr.number || was.state !== "open";
  const rec = setPr(branch, { number: pr.number, url: pr.url, repo: dev.repo, head: sha, codes, title: text.title, state: "open", ...openReset(was, pr.number, sha) });
  if (fresh) prEvent("opened", branch, rec);

  // the suite on the PC at this head, unless one is running or passed there already
  const s = rec.suite;
  if (s?.head === sha && (s.state === "running" || s.state === "green")) log(`suite: ${s.state === "green" ? "passed" : "running"} at this head already (${s.log})`);
  else startSuite(branch, sha, dev.repo, log);
  return readPrs()[branch];
}

/** Starts the PC suite on `sha` in the background and marks the PR's "Test suite" pending. */
function startSuite(branch, sha, repo, log) {
  const id = Date.now().toString(36);
  const logFile = `${STATE}/pr-suite-${id}.log`;
  postStatus(repo, sha, "pending", "the whole suite, running on the PC");
  setPr(branch, { suite: { head: sha, state: "running", at: new Date().toISOString(), log: logFile } });
  const out = fs.openSync(logFile, "w");
  const env = harnessEnv();
  spawn("node", [`${here}/pr.mjs`, "_suite", branch, sha], { detached: true, stdio: ["ignore", out, out], env, cwd: PROJECT }).unref();
  log(`suite: started on the PC at ${sha.slice(0, 10)} (its output: ${logFile}); its result goes on the PR as "${SUITE}"`);
}

/** The background run: the suite at `sha` through ringmaster heavy, its result posted and recorded (only while the
 *  record is still at that head: a newer push's run owns it). */
function runSuite(branch, sha) {
  const on = process.env.RINGMASTER_SUITE_ON || "pc";
  const cmd = CONFIG.suite || "pnpm test";
  const t0 = Date.now();
  const r = spawnSync("node", [`${here}/heavy.mjs`, `pr suite ${branch}`, "--kind", "suite", "--on", on, "sh", "-c", cmd], { cwd: PROJECT, env: { ...harnessEnv(), HEAVY_COMMIT: sha }, encoding: "utf8", maxBuffer: 256 << 20 });
  process.stdout.write(r.stdout ?? ""); process.stdout.write(r.stderr ?? "");
  const unrun = /ringmaster heavy: asked for the pc, but/.test(r.stderr ?? "");
  const state = r.status === 0 ? "green" : unrun ? "unrun" : "red";
  // the head check and the write in one locked step: a pr open at a newer head in between owns the record
  const rec = setPr(branch, (x) => (x?.suite?.head === sha ? { suite: { ...x.suite, state, ended: new Date().toISOString(), code: r.status } } : null));
  if (!rec) { console.log(`pr suite: ${branch} moved on; this run at ${sha.slice(0, 10)} (${state}) is left out`); return; }
  const mins = Math.round((Date.now() - t0) / 60000);
  try {
    if (state === "green") postStatus(rec.repo, sha, "success", `passed on the PC in ${mins} min`);
    else if (state === "red") postStatus(rec.repo, sha, "failure", `failed on the PC (exit ${r.status}): ${rec.suite.log}`);
    else postStatus(rec.repo, sha, "pending", "not run: the PC was down; rerun ringmaster pr open");
  } catch (e) { console.error(`pr suite: the status wasn't posted (${e.message})`); }
  // the checks as GitHub has them now, for the board
  try { const c = prChecks(gh(), rec.repo, rec.number); setPr(branch, x => ({ checks: checksRecord(x?.checks, c, x?.head) })); } catch {}
  console.log(`pr suite: ${branch} at ${sha.slice(0, 10)}: ${state}`);
}

/** `pr review`: the file's text as a review comment on the branch's PR. */
export function review(branch, file, log = console.log) {
  const rec = readPrs()[branch];
  if (!rec?.number || rec.state !== "open") throw new Error(`${branch} has no open PR: ringmaster pr open ${branch}`);
  if (!fs.existsSync(file)) throw new Error(`no file ${file}`);
  ghOk("pr review", ["pr", "review", String(rec.number), "--repo", rec.repo, "--comment", "--body-file", file]);
  log(`review: posted on #${rec.number} (${rec.url})`);
}

/** `pr close`: closes the branch's PR unmerged. */
export function close(branch, why = "", log = console.log) {
  const rec = readPrs()[branch];
  if (!rec?.number || rec.state !== "open") throw new Error(`${branch} has no open PR`);
  ghOk("pr close", ["pr", "close", String(rec.number), "--repo", rec.repo, ...(why ? ["--comment", why] : [])]);
  prEvent("closed", branch, setPr(branch, { state: "closed", closed: new Date().toISOString() }));
  log(`pr: #${rec.number} closed (${rec.url})`);
}

/** The check-in's read of each open PR's checks (T321): written into the record; { <branch>: { pr, url, head, state, failed } }.
 *  gh is asked only while a PR is open. */
export function pollChecks(ghBin = gh(), { start = Date.now() - process.uptime() * 1000, budget = FINDINGS_BUDGET_MS, ms = GH_CALL_MS } = {}) {
  const out = {};
  for (const [b, r] of Object.entries(readPrs())) {
    if (r.state !== "open" || !r.number) continue;
    let c = { state: "unknown", failed: [], pending: [] };
    try { const got = prChecks(ghBin, r.repo, r.number, undefined, ms); c = got; setPr(b, x => ({ checks: checksRecord(x?.checks, got, x?.head) })); } catch {}
    // CodeRabbit's open findings (T486), kept on the record with when they were read; gh failing keeps the last read, and
    // so does a check-in already `budget` ms in (round 3): the ring check-in is killed at 50 s, its alerts unsaid
    let f = r.findings;
    if (Date.now() - start < budget) try { const got = findings(r.repo, r.number, ghBin, ms); f = { at: new Date().toISOString(), ...got }; setPr(b, { findings: f }); } catch {}
    // the head the checks ran on (T387): a new head passing after an earlier one passed is a new result
    out[b] = { pr: r.number, url: r.url, head: r.head, state: c.state, failed: c.failed.map(f => f.name),
      ...(f ? { findings: f.list.map(x => ({ id: x.id, text: findingLine(x) })) } : {}) };
  }
  return out;
}

/** CodeRabbit's review threads on a PR (T486), with what tells an open finding: resolved, outdated, where, and its first
 *  comment. GitHub's REST comments have no resolved state (on ringmaster-dev #123, 3 of 4 were resolved), so GraphQL.
 *  The threads come 100 a page, `$cursor` the page after (round 2); the reviews, whose bodies hold the findings with no
 *  thread (outside the diff, architecture), are read from the first page, the last 100. */
const FINDINGS_QUERY = `query($owner: String!, $name: String!, $n: Int!, $cursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) {
  headRefOid reviewThreads(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { isResolved isOutdated path line originalLine
    comments(first: 1) { nodes { databaseId author { login } body createdAt url originalCommit { oid } } } } }
  reviews(last: 100) { nodes { author { login } body submittedAt url commit { oid } } } } } }`;
const CODERABBIT = /^coderabbitai(?:\[bot\])?$/;
const SEVERITIES = ["Critical", "Major", "Minor", "Trivial", "Nitpick", "Info"];
/** A CodeRabbit comment's severity and title (T486): the severity from its first bold line ("**<img…> Major** · **…**",
 *  or the older "_⚠️ Potential issue_ | _🟠 Major_"), the title from the first line that is all bold after it. */
export function findingText(body) {
  const lines = String(body ?? "").split("\n").map(l => l.trim()).filter(l => l && !/^<!--.*-->$/.test(l));
  let severity = "", title = "", at = -1;
  for (let i = 0; i < Math.min(lines.length, 4) && !severity; i++) {
    const words = lines[i].replace(/<[^>]*>/g, " ");
    // the last severity word in an emphasis on the line: the older format's first one is the kind ("_🧹 Nitpick_ | _🔵 Trivial_")
    const m = [...words.matchAll(new RegExp(`(?:\\*\\*|_)[^*_]*?(?<![A-Za-z])(${SEVERITIES.join("|")})(?![A-Za-z])`, "gi"))].pop();
    if (m) { severity = SEVERITIES.find(s => s.toLowerCase() === m[1].toLowerCase()); at = i; }
  }
  for (const l of lines.slice(at + 1)) {
    const m = /^\*\*([^*][\s\S]*?)\*\*$/.exec(l);
    if (m && !/<[^>]+>/.test(m[1]) && !/\*\*\s*·\s*\*\*/.test(l)) { title = m[1].trim(); break; }
  }
  return { severity: severity || "?", title: title || cap((lines[at + 1] ?? lines[0] ?? "").replace(/[*_`]/g, ""), 120) };
}

/** The open CodeRabbit findings in a findings query's answer `data` (T486): one per unresolved thread CodeRabbit began,
 *  { id, file, line, severity, title, commit (made at), older (made at a commit other than the head), outdated, at, url }. */
export function parseFindings(data) {
  const p = data?.data?.repository?.pullRequest ?? data?.repository?.pullRequest;
  const head = p?.headRefOid ?? "";
  const out = [];
  for (const t of p?.reviewThreads?.nodes ?? []) {
    const c = t?.comments?.nodes?.[0];
    if (!c || t.isResolved || !CODERABBIT.test(c.author?.login ?? "")) continue;
    const commit = c.originalCommit?.oid ?? "";
    out.push({ id: c.databaseId, file: t.path ?? "", line: t.line ?? t.originalLine ?? null, ...findingText(c.body),
      commit, older: !!(commit && head && commit !== head), outdated: !!t.isOutdated, at: c.createdAt ?? "", url: c.url ?? "" });
  }
  // the findings only in CodeRabbit's review bodies (round 2), from its latest review only (round 3): with no resolved
  // state, an older review's would stay listed after they're fixed
  const seen = new Set(out.map(f => f.id));
  const latest = (p?.reviews?.nodes ?? []).filter(r => CODERABBIT.test(r?.author?.login ?? ""))
    .reduce((a, r) => (!a || String(r.submittedAt ?? "") >= String(a.submittedAt ?? "") ? r : a), null);
  for (const r of latest ? [latest] : []) {
    const commit = r.commit?.oid ?? "";
    for (const b of reviewFindings(r.body)) {
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      out.push({ ...b, commit, older: !!(commit && head && commit !== head), outdated: false, at: r.submittedAt ?? "", url: r.url ?? "" });
    }
  }
  return { head, list: out };
}

const unhtml = (t) => String(t).replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** The findings in a CodeRabbit review's body that have no review thread (T486 round 2): its "Actionable comments" list,
 *  one `<details>` per severity (the badge's alt), less the items that point at an inline thread (`actionable-inline`,
 *  read from the threads, resolved or not). An outside-diff item has its title bold, then the file and lines as code;
 *  an architecture row is one paragraph, its first sentence the title. GitHub keeps no resolved state for these:
 *  { id ("body:" and a hash of severity, place and title), kind, file, line, severity, title }. */
export function reviewFindings(body) {
  const text = String(body ?? "");
  const start = text.search(/^## Actionable comments/m);
  if (start < 0) return [];
  const rest = text.slice(start);
  const end = rest.search(/^---$|<!-- autofix_checkbox_start -->/m);
  const section = end < 0 ? rest : rest.slice(0, end);
  const out = [];
  const heads = [...section.matchAll(/<summary>(?:(?!<\/summary>)[\s\S])*?review-finding-badges(?:(?!<\/summary>)[\s\S])*?alt="([^"]+)"[\s\S]*?<\/summary>/g)];
  heads.forEach((h, i) => {
    const severity = SEVERITIES.find(s => s.toLowerCase() === h[1].toLowerCase()) ?? h[1];
    const part = section.slice(h.index + h[0].length, heads[i + 1]?.index ?? section.length);
    for (const [, item] of part.matchAll(/<li>([\s\S]*?)<\/li>/g)) {
      if (/<!-- actionable-inline:/.test(item)) continue;
      let f;
      if (/<!-- actionable-architecture-row:start -->/.test(item)) {
        const words = unhtml(/<div>([\s\S]*?)<\/div>/.exec(item)?.[1] ?? item);
        f = { kind: "architecture", file: "", line: null, title: cap(/^[\s\S]*?[.?!](?=\s|$)/.exec(words)?.[0] ?? words, 160) };
      } else {
        const title = unhtml(/<strong>([\s\S]*?)<\/strong>/.exec(item)?.[1] ?? "");
        if (!title) continue;
        const file = unhtml(/<code>([\s\S]*?)<\/code>/.exec(item)?.[1] ?? "");
        const line = Number(/lines? <code>(\d+)/.exec(item)?.[1]) || null;
        f = { kind: "outside the diff", file, line, title };
      }
      const id = "body:" + crypto.createHash("sha256").update(`${severity}\n${f.file}:${f.line ?? ""}\n${f.title}`).digest("hex").slice(0, 16);
      out.push({ id, ...f, severity });
    }
  });
  return out;
}

/** The PR's open CodeRabbit findings, asked of GitHub (T486): { head, list } (parseFindings), every page of the review
 *  threads (round 2), each gh call limited to `ms`. Throws when gh fails on any page, so a caller keeps its last whole read. */
export function findings(repo, number, ghBin = gh(), ms = 30000) {
  const [owner, name] = ghRepo(repo).split("/");
  let first = null, cursor = null;
  const threads = [];
  for (let page = 0; page < 50; page++) {
    const r = spawnSync(ghBin, ["api", "graphql", "-f", `query=${FINDINGS_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `n=${number}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: ms });
    if (r.error) throw new Error(`gh api graphql (findings on #${number}) failed (${r.error.message})`);
    let data = null;
    try { data = JSON.parse(r.stdout || "null"); } catch {}
    const p = data?.data?.repository?.pullRequest;
    if (r.status !== 0 || !p) throw new Error(`gh api graphql (findings on #${number}) failed: ${(r.stderr || r.stdout || "").trim().split("\n")[0]}`);
    first ??= p;
    threads.push(...(p.reviewThreads?.nodes ?? []));
    const info = p.reviewThreads?.pageInfo;
    if (!info?.hasNextPage || !info.endCursor || info.endCursor === cursor) break;
    cursor = info.endCursor;
  }
  return parseFindings({ data: { repository: { pullRequest: { ...first, reviewThreads: { nodes: threads } } } } });
}

/** A finding in one line (T486): "Major core/x.mjs:305 Title (made at e876a1df, before the head; outdated)". */
export function findingLine(f) {
  const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : f.kind ?? "?";
  const notes = [f.kind ? "in the review body" : "", f.older ? `made at ${String(f.commit).slice(0, 8)}, before the head` : f.commit ? `made at ${String(f.commit).slice(0, 8)}` : "", f.outdated ? "outdated" : ""].filter(Boolean);
  return `${f.severity} ${where} ${f.title}${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

/** `pr status`'s lines for `prs` (T486): each PR, its checks, then its open CodeRabbit findings, asked of GitHub now
 *  (`ask(rec)`, findings) and else as last recorded, said so. */
export function statusLines(prs, ask = (r) => findings(r.repo, r.number)) {
  const out = [];
  for (const [b, r] of Object.entries(prs)) {
    out.push(`${b}: #${r.number} ${r.state} at ${String(r.head).slice(0, 10)}; suite ${r.suite?.state ?? "none"}; checks ${r.checks?.state ?? "unread"} (${r.url})`);
    if (!r.repo || !r.number) continue;
    let f = null, note = "";
    try { f = ask(r); } catch (e) { f = r.findings ?? null; note = f ? ` (as last read ${f.at}; GitHub not answering: ${e.message})` : ` unknown (${e.message})`; }
    if (!f) { if (note) out.push(`  CodeRabbit findings:${note}`); continue; }
    out.push(`  ${f.list.length} open CodeRabbit finding${f.list.length === 1 ? "" : "s"}${note}${f.list.length ? ":" : ""}`);
    for (const x of f.list) out.push(`    ${findingLine(x)}`);
  }
  return out;
}

/** How long a merge PR may sit passed with nothing on the designer's board before the watchdog says so (T387). */
export const STUCK_MIN = 30;
/** The watchdog's alarms for finished work nobody was shown (T387): an open PR whose checks passed on its current head
 *  STUCK_MIN minutes ago or more, with no decide or look on the queue naming its branch. One per branch, W-pr-<branch>;
 *  gone once an item names it, or the PR is merged, closed or moves to a new head. On 2026-11-30 PR #42 sat passed for
 *  55 minutes with nothing asked, until the designer noticed.
 *  Not while the work is back with its member (T428; two false alarms on 2026-12-04): a branch whose card reads Building
 *  (`building`, sentBackBranches), or one sent back (`backAt`: the branch's latest send-back, ms) at or after its passed
 *  head was made (`headAt(sha)`: the commit's time in ms, or null when unknown). */
export function stuckPrItems(prs, queue, now = Date.now(), { building = new Set(), backAt = {}, headAt = () => null } = {}) {
  const items = [...(Array.isArray(queue?.decide) ? queue.decide : []), ...(Array.isArray(queue?.look) ? queue.look : [])];
  const asks = items.map(i => JSON.stringify(i ?? {}));
  // the card-code fields of each item (D-prsbfollow): only id, title and for, never q/what text; an item with its own other branch is about another PR
  const heads = items.map(i => ({ branch: typeof i?.branch === "string" && i.branch ? i.branch : "", text: [i?.id, i?.title, i?.for].filter(v => typeof v === "string").join("\n") }));
  const out = [];
  for (const [branch, r] of Object.entries(prs ?? {})) {
    const c = r?.checks;
    if (r?.state !== "open" || c?.state !== "pass" || !c.head || c.head !== r.head) continue;
    const since = Date.parse(c.passedAt);
    if (!Number.isFinite(since) || now - since < STUCK_MIN * 60_000) continue;
    const named = new RegExp(`(^|[^\\w/.-])${branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w/-])`);
    if (asks.some(t => named.test(t))) continue;
    // a review question for the same card may carry no branch: its id, title or for holds a card code as a whole token
    const codes = (Array.isArray(r.codes) ? r.codes : []).filter(c => typeof c === "string" && c);
    if (codes.some(c => { const re = new RegExp(`(^|[^A-Za-z0-9])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`, "i"); return heads.some(h => (!h.branch || h.branch === branch) && re.test(h.text)); })) continue;
    if (building.has(branch)) continue;
    const made = headAt(c.head);
    if (Number.isFinite(backAt[branch]) && Number.isFinite(made) && backAt[branch] >= made) continue;
    const card = (Array.isArray(r.codes) && r.codes[0]) || branch;
    const mins = Math.floor((now - since) / 60_000);
    out.push({
      id: `W-pr-${branch}`,
      // fixed words (review 1): the check-in rings an alarm whenever its title changes, so the minutes go in `what`
      title: `${card}: checks passed over ${STUCK_MIN} min ago, nothing on the designer's board`,
      what: `${card}'s PR #${r.number} (${branch}) passed its checks ${mins} minutes ago, and no decide or look on the designer's board names its branch, so the finished work is waiting on nobody. PM: post its merge decide or look, or close the PR if it isn't going in.`,
      commands: [],
      // one Not now holds while this PR stays passed and unasked
      snooze: `${branch} passed, nothing asked`,
      auto: "watchdog",
    });
  }
  return out;
}

/** The branches whose cards read Building again after a send-back (T428; the board's rule, core/board/progress.mjs): in
 *  some member's inbox, a send-back (an answer with back: true) after its latest done naming the branch, and no done
 *  or rebased since. `inbox`: { <member>: lines[] }. */
export function sentBackBranches(inbox) {
  const out = new Set();
  for (const lines of Object.values(inbox ?? {})) {
    let branch = "", back = false;
    for (const l of Array.isArray(lines) ? lines : []) {
      if (l?.kind === "done" || l?.kind === "rebased") { branch = l.kind === "done" ? (l.branch ?? "") : branch; back = false; }
      else if (l?.kind === "answer" && l.back === true && branch) back = true;
    }
    if (back && branch) out.add(branch);
  }
  return out;
}

/** Each branch's latest send-back from the metrics events (T179's {kind: "back", branch, at}), in ms. */
export function backTimes(events) {
  const out = {};
  for (const e of events ?? []) if (e?.kind === "back" && e.branch && !e.notice) { const t = Date.parse(e.at); if (Number.isFinite(t) && !(out[e.branch] >= t)) out[e.branch] = t; }
  return out;
}

/** A commit's time in ms, or null (T428: when a passed head was made). */
export const commitTime = (sha) => { const t = Number(tryGit("log", "-1", "--format=%ct", sha, "--")); return t ? t * 1000 : null; };

/** A record's checks in one word for the board: "pass", "fail", or "pending" (running, or not read yet). */
export const checksWord = (r) => (r?.checks?.state === "pass" || r?.checks?.state === "fail" ? r.checks.state : r?.suite?.state === "red" && r.suite.head === r.head ? "fail" : "pending");

/**
 * The merge's gate (T321): with a dev repository set, the PR for `branch` is open at `sha` (the full id of the commit being merged)
 * and its required checks passed, asked of GitHub now. Returns null when the project has no dev repository (no gate),
 * else the record. Throws an Error naming what's missing.
 */
export function gate(branch, sha, config = CONFIG) {
  if (!(typeof config?.devRemote === "string" && config.devRemote.trim())) return null;
  const rec = readPrs()[branch];
  if (!rec?.number || rec.state !== "open") throw new Error(`${branch} has no open PR: ringmaster pr open ${branch}, then merge once its checks pass`);
  if (rec.head !== sha) throw new Error(`${branch}'s PR #${rec.number} is at ${String(rec.head).slice(0, 10)}, not the ${sha.slice(0, 10)} being merged: ringmaster pr open ${branch} again, then merge once its checks pass`);
  // GitHub's head too: a push to the branch there that this record never saw
  let on;
  try { on = JSON.parse(execFileSync(gh(), ["pr", "view", String(rec.number), "--repo", rec.repo, "--json", "headRefOid,state"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })); }
  catch (e) { throw new Error(`${branch}'s PR #${rec.number} couldn't be read (${String(e.stderr || e.message).trim().split("\n").pop()})`); }
  if (on.state && on.state !== "OPEN") throw new Error(`${branch}'s PR #${rec.number} is ${String(on.state).toLowerCase()} on GitHub (${rec.url}): ringmaster pr open ${branch} again`);
  if (on.headRefOid !== sha) throw new Error(`${branch}'s PR #${rec.number} is at ${String(on.headRefOid).slice(0, 10)} on GitHub, not the ${sha.slice(0, 10)} being merged (${rec.url}): ringmaster pr open ${branch} again, then merge once its checks pass`);
  let c;
  try { c = prChecks(gh(), rec.repo, rec.number); }
  catch (e) { throw new Error(`${branch}'s PR #${rec.number}: its checks couldn't be read (${e.message})`); }
  setPr(branch, x => ({ checks: checksRecord(x?.checks, c, x?.head) }));
  if (c.state === "fail") throw new Error(`${branch}'s PR #${rec.number} failed ${c.failed.map(f => f.name).join(", ")} (${rec.url}): fix it, ringmaster pr open ${branch} again`);
  if (c.state !== "pass") throw new Error(`${branch}'s PR #${rec.number} has checks still to pass: ${c.pending.join(", ")} (${rec.url})`);
  return rec;
}

/**
 * After the local merge (T321): the approval as a comment on the PR (`approval`'s words), then main pushed to the dev
 * repo, which GitHub marks as the PR merged; the record and a `pr` merged event. Returns the lines to say; never throws
 * (the merge stands): a failure is said, with what to run.
 */
export function landed(branch, approval) {
  const rec = readPrs()[branch];
  if (!rec?.number) return [];
  const out = [];
  const f = `${STATE}/pr-approval-${process.pid}.md`;
  try {
    fs.writeFileSync(f, approval + "\n");
    ghOk("pr comment", ["pr", "comment", String(rec.number), "--repo", rec.repo, "--body-file", f]);
    out.push(`pr: approval on #${rec.number}: ${approval}`);
  } catch (e) { out.push(`pr: the approval comment wasn't posted on #${rec.number} (${e.message})`); }
  finally { fs.rmSync(f, { force: true }); }
  let remote = "";
  try { remote = devOf().remote; } catch (e) { out.push(`pr: main not pushed (${e.message})`); }
  if (remote) {
    const p = spawnSync("git", ["-C", PROJECT, "push", "-q", remote, "main"], { encoding: "utf8" });
    if (p.status === 0) out.push(`pr: main pushed to ${remote}: #${rec.number} merged (${rec.url})`);
    else out.push(`pr: main not pushed to ${remote}: ${(p.stderr || p.stdout).trim().split("\n").pop()}; push it by hand (git push ${remote} main) to close #${rec.number}`);
  }
  prEvent("merged", branch, setPr(branch, { state: "merged", merged: new Date().toISOString() }));
  return out;
}

if (isMain(import.meta.url)) {
  needProject();
  const [cmd, ...rest] = process.argv.slice(2);
  const take = (flag) => { const i = rest.indexOf(flag); if (i < 0) return undefined; const v = rest[i + 1]; rest.splice(i, 2); if (v === undefined) throw new Error(`${flag} needs a value`); return v; };
  try {
    if (cmd === "_suite") runSuite(rest[0], rest[1]);
    else if (cmd === "open") {
      const codes = take("--codes"), title = take("--title");
      if (rest.length !== 1) throw new Error(`usage: ${USAGE}`);
      open(rest[0], { codes: codes ? codes.split(/[,\s]+/).filter(Boolean) : undefined, title });
    } else if (cmd === "review") {
      if (rest.length !== 2) throw new Error(`usage: ${USAGE}`);
      review(rest[0], rest[1]);
    } else if (cmd === "close") {
      const why = take("--why");
      if (rest.length !== 1) throw new Error(`usage: ${USAGE}`);
      close(rest[0], why);
    } else if (cmd === "status") {
      const shown = Object.entries(readPrs()).filter(([b]) => !rest[0] || b === rest[0]);
      // findings asked of GitHub for the open PRs, and for a branch named here whatever its state (T486)
      for (const l of statusLines(Object.fromEntries(shown), (r) => (rest[0] || r.state === "open" ? findings(r.repo, r.number) : r.findings ?? null))) console.log(l);
    } else throw new Error(`usage: ${USAGE}`);
  } catch (e) { console.error(`ringmaster pr: ${e.message}`); process.exit(String(e.message).startsWith("usage") ? 2 : 1); }
}
