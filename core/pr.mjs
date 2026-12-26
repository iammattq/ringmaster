#!/usr/bin/env node
// Every merge goes through a checked pull request on the project's private dev repository (T321, D-T321gh, D-T321ci):
// config `devRemote` (its URL, e.g. https://github.com/<owner>/<name>-dev), a remote of the project's own git config.
//
//   ringmaster pr open <branch> [--codes T1,T2] [--title '<words>']
//       pushes the branch's head to the dev repo (the push check, T306: there only keys, secrets and strangers'
//       addresses are refused), opens its PR to main, or updates the open one (title, body), and prints its URL. The
//       body is built from the cards' briefs and reports (Target, Done =, the report) and the branch's commits. Then the
//       PR's check runs on the PC on that head (ringmaster heavy, HEAVY_COMMIT) in the background, and its result is
//       posted on the PR as the "Test suite" commit status (pending until it ends): the touched tests and the project's
//       fast checks (T515, prCheck), never the whole suite, which runs once, in the landing queue before main (T517, core/suite.mjs).
//       A red check naming 1 to 10 failed test files reruns those once, on their own: all passing makes it green
//       (T514; each rerun logged in STATE/pr-reruns.jsonl, which core/flaky.mjs reads). The "Private-data scan" runs on GitHub (.github/workflows/private-data-scan.yml, main's copy: T486). A rerun at
//       the same head keeps a check running or passed there.
//       The PM opens it at the member's first done (T515), so the reviewer and the checks run side by side: no review
//       pass is needed first (T487's refusal is gone).
//       In a project with a public copy (`publicRepo`, D-T505scope), it refuses a branch that brings a private
//       project's name onto main (T505: the release's name check, on the laptop, before anything is pushed;
//       core/pre-push.mjs branchNames), naming file:line and the fix.
//       A card's first PR is refused before the push when the "Private-data scan" would fail on it (T980): the same scan of
//       the branch's commits (core/release-scan.mjs), so a hit is known before the PR and its checks, not after them.
//       D-T508save: a concept branch knowledge/<slug> (`ringmaster concept save` makes it) with the designer's Save
//       recorded at its head (<data>/concepts.json, core/knowledge.mjs saveAt) and a diff against main of that one plain
//       file (conceptOnly) runs no check: "Test suite" is posted passed as "a concept only" (the Save is the go). Its name
//       check and the GitHub scan run as on any PR. Any other branch, a concept file with anything beside it, or one
//       changing a knowledge file with no Save, is an ordinary branch.
//       D-T536pub: a release's notes branch release-notes/<version> (`ringmaster release tagged` makes it) recorded at
//       its head (<data>/release-notes.json, core/knowledge.mjs notesDiff) and changing only that record's notes files
//       under knowledge/releases/ runs no check the same way (the designer's Release is the go).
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
// The PM hears of a PR's checks ending at once: the background run that posts "Test suite" then watches the PR's
// checks to their end (watchChecks) and asks for the check-in now (STATE/checkin-kick.json), starting the landing queue
// on a pass. Unwatched, left to the 10-minute check-in as before: a concept-only PR and a release's notes PR (neither
// has a run to watch from), and a watch that gave up.
//
// Record: STATE/prs.json { <branch>: { number, url, head, codes, title, opened, state: open | merged | closed,
// suite?: { head, state: running | green | red | unrun, at, log?, skipped?: "concept" (D-T508save: no run), rerun?: { files, results, code, green }, why?, firstUnrun?, retried?, ring?: { why, retried }, pid? }, checks?: { state, failed, pending, at, head, passedAt?, failedAt? },
// findings?: { at, head, list: [{ id, kind?, file, line, severity, title, commit, older, outdated, at, url }] } } }
// (`findings`: CodeRabbit's open ones, as the check-in last read them, T486: its unresolved threads, then the ones only in
// its review bodies, `kind` "outside the diff" or "architecture"; cleared when the branch gets another PR).
// (`suite.firstUnrun`: the why of the first not-run check at its head, kept through a restart at that head, so the check-in
// rings it once per head; `retried`: when the check-in started it again for that, once per head, T543; `ring`: the not-run
// check the PM is rung for, once per head: after its retry also didn't run, or at once when no retry is possible, T592;
// `pid`: the background run's process, so a "running" record whose process is gone is stale, T592.)
// `checks.head` is the head they were read on; `passedAt`, when they were first read passed on it (T387, checksRecord):
// the watchdog's passed-PR alarm counts its 30 minutes from there (stuckPrItems).
// Metrics: a `pr` event per PR opened, merged and closed (core/metrics-events.mjs).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANSWERS, CONFIG, DATA, HARNESS, MACHINE, PROJECT, STATE, TASKS, harnessEnv, needProject } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { handoffs } from "./board/progress.mjs";
import { branchCodes } from "./board/origins.mjs";
import { ghRepo, ghTimeout, prChecks, REQUIRED } from "./publish.mjs";
import { checker, mask } from "./private-check.mjs";
import { branchNames, namesRefusal, optionsFor, repoKey } from "./pre-push.mjs";
import { scan } from "./release-scan.mjs";
import { append, refused } from "./metrics-events.mjs";
import { failedFiles } from "./flaky.mjs";
import { conceptDiff, notesDiff, saveAt } from "./knowledge.mjs";
import { pcDown, runHeavy } from "./heavy.mjs";
import { liveBase } from "./notices.mjs";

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
 *  were first read passed on that head (kept while they stay passed there): the watchdog's 30 minutes count from it.
 *  `failedAt` likewise, when first read failed on that head (T510: a card's "Checks failed · 3 min ago"). */
export function checksRecord(prev, c, head, now = new Date().toISOString()) {
  const first = (state, key) => c.state !== state ? undefined : prev?.state === state && prev.head === head && prev[key] ? prev[key] : now;
  const passedAt = first("pass", "passedAt"), failedAt = first("fail", "failedAt");
  return { ...c, at: now, ...(head ? { head } : {}), ...(passedAt ? { passedAt } : {}), ...(failedAt ? { failedAt } : {}) };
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

/** How long one of `pr open`'s gh calls may take before it's given up (ghOk). */
export const GH_TIMEOUT_MS = 120_000;
/** Runs gh; its stdout trimmed, or throws with its first line of complaint. */
function ghOk(what, args) {
  const r = spawnSync(gh(), args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: GH_TIMEOUT_MS });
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
  out.push("", "## Checks", "", `- **${SUITE}**: the touched tests and the project's fast checks on the PC at this head (ringmaster heavy), posted as a commit status; the whole suite runs once, in the landing queue, before the card lands on main`,
    ...(localChecks().some(c => c.name === SCAN) ? [] : ["- **Private-data scan**: GitHub Actions (keys, secrets, strangers' addresses)"]),
    ...localChecks().map(c => `- **${c.name}** runs on the ${c.where}`),
    "", "The designer's Merge (or Good) on the board approves it; `ringmaster merge` merges it once " + (localChecks().length ? "all" : "both") + " checks pass.");
  return { title: t, body: out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n" };
}

/** Posts a named status on `sha` in `repo` (pending, success or failure), with `description`. */
export function postStatus(repo, sha, state, description, name = SUITE) {
  ghOk("api (status)", ["api", "-X", "POST", `repos/${repo}/statuses/${sha}`, "-f", `state=${state}`, "-f", `context=${name}`, "-f", `description=${cap(description, 140)}`]);
}

const SCAN = "Private-data scan";
function localChecks(config = CONFIG) {
  const checks = config?.localChecks ?? [];
  if (!Array.isArray(checks)) throw new Error("localChecks must be an array");
  const used = new Set([SUITE.toLowerCase(), "coderabbit"]);
  return checks.map(c => {
    const { name, run, where } = c ?? {};
    if (typeof name !== "string" || !name.trim() || name !== name.trim() || used.has(name.toLowerCase()))
      throw new Error(`localChecks needs distinct, non-reserved names (got ${name})`);
    used.add(name.toLowerCase());
    if (name === SCAN && run === undefined && (where === undefined || where === "laptop")) return { name, where: "laptop" };
    if (name.toLowerCase() === SCAN.toLowerCase()) throw new Error(`use { "name": "${SCAN}" } for the built-in laptop scan`);
    if (typeof run !== "string" || !run.trim() || !["pc", "laptop"].includes(where))
      throw new Error(`localChecks: ${name} needs run and where (pc or laptop)`);
    return { name, run, where };
  });
}
function devChecks(bin, rec, config = CONFIG, ms, deadline) {
  const names = localChecks(config).map(c => c.name);
  return prChecks(bin, rec.repo, rec.number, [...new Set([...REQUIRED, ...names])], ms, { names, head: rec.head, deadline: names.length ? deadline : undefined });
}
const checkKey = c => crypto.createHash("sha256").update(JSON.stringify(c)).digest("hex");

// Only the installed scanner executes. The checkout supplies the trusted project config and Git objects.
function scanHead(sha) {
  const base = git("merge-base", "refs/heads/main", sha);
  const r = spawnSync(process.execPath, [`${HARNESS}/current/core/release-scan.mjs`, base, sha],
    { cwd: PROJECT, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status === 0) return { ok: true, description: "Private-data scan passed on the laptop" };
  const hits = r.status === 1 ? r.stderr.split("\n").filter(l => /^  [a-f0-9]{9} /.test(l)) : [];
  return { ok: false, description: hits.length ? mask(hits.join(" ").trim()) : "Private-data scan could not run on the laptop" };
}

function startLocal(branch, rec, log) {
  const checks = localChecks(), { head, repo, number } = rec;
  if (!checks.length) return;
  // Local statuses have no target URL. Linked workflow failures can remain visible after switching.
  try {
    for (const f of prChecks(gh(), repo, number).failed) {
      if (f.link && checks.some(c => c.name === f.name))
        log(`warning: GitHub also failed "${f.name}" (${f.link}). Disable its workflow. Ringmaster uses the local status for this name.`);
    }
  } catch (e) { log(`warning: couldn't check for duplicate GitHub runs (${e.message})`); }
  for (const c of checks) {
    const key = checkKey(c), id = crypto.randomUUID();
    const file = `${STATE}/pr-local-${id}.log`;
    const claimed = setPr(branch, x => {
      const prev = x?.local?.[c.name];
      if (x?.head !== head || x.number !== number || (prev?.key === key && (prev.state === "green" || suiteLive(prev)))) return null;
      return { local: { ...x.local, [c.name]: { key, id, state: "running", at: new Date().toISOString(), pid: process.pid } } };
    });
    if (!claimed) continue;
    try {
      postStatus(repo, head, "pending", `Running on the ${c.where}`, c.name);
      if (c.name === SCAN) {
        runLocal(branch, head, id);
      } else {
        const out = fs.openSync(file, "w");
        try {
          const child = spawn(process.execPath, [`${here}/pr.mjs`, "_local", branch, head, id],
            { detached: true, stdio: ["ignore", out, out], env: harnessEnv(), cwd: PROJECT });
          child.unref();
          markLocal(branch, c.name, id, { pid: child.pid, log: file });
          log(`${c.name} started on the ${c.where} (output in ${file})`);
        } finally { fs.closeSync(out); }
      }
    } catch (e) { markLocal(branch, c.name, id, { state: "red" }); throw e; }
  }
}

function markLocal(branch, name, id, patch) {
  return setPr(branch, x => x?.local?.[name]?.id === id
    ? { local: { ...x.local, [name]: { ...x.local[name], ...patch } } } : null);
}

function runLocal(branch, sha, id) {
  const rec = readPrs()[branch];
  if (rec?.head !== sha) return;
  const c = localChecks().find(check => rec.local?.[check.name]?.id === id && rec.local[check.name].key === checkKey(check));
  if (!c) return;
  let result;
  try {
    if (c.name === SCAN) result = scanHead(sha);
    else {
      const r = runHeavy(`pr ${c.name} ${branch}`, c.run, { commit: sha, on: c.where, cwd: PROJECT, env: harnessEnv() });
      console.log(r.text);
      const ok = r.state === "green";
      result = { ok, unrun: r.state === "unrun", description: `${ok ? "Passed" : "Failed"} on the ${c.where}` };
    }
  } catch (e) { console.error(e.message); result = { ok: false, unrun: c.name !== SCAN, description: "Check could not run" }; }
  if (readPrs()[branch]?.local?.[c.name]?.id !== id) return;
  if (result.unrun) {
    postStatus(rec.repo, sha, "pending", `Not run on the ${c.where}, rerun ringmaster pr open`, c.name);
    markLocal(branch, c.name, id, { state: "unrun" });
    return;
  }
  postStatus(rec.repo, sha, result.ok ? "success" : "failure", result.description, c.name);
  markLocal(branch, c.name, id, { state: result.ok ? "green" : "red" });
}

/** A `pr` event on the metrics log (T321): { kind: "pr", action, branch, number, url, codes }. */
const prEvent = (action, branch, r) => append(DATA, { kind: "pr", action, branch, number: r.number, url: r.url, codes: r.codes ?? [] });

/** The release's name check (T505) on what `sha` brings onto main: "" when clean (or the project has no publicRepo,
 *  D-T505scope), else the refusal (each hit as
 *  file:line, then the fix), logged as a refused event (rule "pr-private-name"). `what`: what wasn't done. */
export function namesAt(branch, sha, what = `${branch} not pushed, no PR opened or updated`) {
  const hits = branchNames(PROJECT, sha);
  if (!hits.length) return "";
  refused(DATA, "pm", "pm", "pr-private-name");
  return namesRefusal(what, hits);
}

/** The "Private-data scan" on what `sha` brings onto main, before the branch's first PR (T980): "" when clean, else the
 *  refusal (each hit as commit file:line), logged as a refused event (rule "pr-private-data"). It needs no list of this
 *  machine's names. A scan that can't run throws: nothing is pushed unchecked. */
export function scanAt(branch, sha) {
  let hits;
  try { hits = scan(PROJECT, git("merge-base", "refs/heads/main", sha), sha); }
  catch (e) { throw new Error(`${branch} not pushed, no PR opened: the private-data scan couldn't run (${String(e.message).split("\n")[0]})`); }
  if (!hits.length) return "";
  refused(DATA, "pm", "pm", "pr-private-data");
  const max = 40, lines = hits.slice(0, max).map(h => `  ${h.commit} ${h.file}${h.line ? `:${h.line}` : ""}: ${h.kind}${h.found ? ` "${h.found}"` : ""}: ${h.text}`);
  if (hits.length > max) lines.push(`  … and ${hits.length - max} more`);
  return `${branch} not pushed, no PR opened: the private-data scan finds ${hits.length} private thing${hits.length === 1 ? "" : "s"} in its commits, and would fail on the PR:\n${lines.join("\n")}\n`
    + "The scan reads each commit, so a new commit that takes a line out doesn't clear the commit that added it. Send it back to its member. With no review, look or go on the branch yet, they amend the commit named. With one, its commits stay as they are: they put the work, without the private thing, in new commits on a new branch from main, and that is reviewed. "
    + 'A deliberate exception goes in "pushAllow" in .ringmaster/config.json (a path glob, or "/regex/" tested on what was found).';
}

/** `pr open`: see the header. Returns the record. */
export function open(branch, { codes: given, title, log = console.log } = {}) {
  const dev = devOf();
  const sha = tryGit("rev-parse", "-q", "--verify", `refs/heads/${branch}^{commit}`);
  if (!sha) throw new Error(`no branch ${branch}`);
  // a concept only (D-T508save): a concept branch with the designer's Save at this head, changing its one plain file;
  // the suite skips it. Any other branch, even one changing a knowledge file alone, is ordinary
  const save = saveAt(DATA, branch, sha);
  const concept = save && conceptDiff(PROJECT, `main...${sha}`) === `knowledge/${save[1].slug}.md` ? `knowledge/${save[1].slug}.md` : "";
  // a release's notes only (D-T536pub): its branch recorded at this head, changing that record's notes files alone
  const notes = concept ? [] : notesDiff(PROJECT, DATA, branch, sha);
  const doc = concept ? { file: concept, what: "a concept only", skipped: "concept", by: "D-T508save" }
    : notes.length ? { file: notes.length === 1 ? notes[0] : `${notes.length} files under knowledge/releases/`, what: "release notes only", skipped: "notes", by: "D-T536pub" } : null;
  const named = namesAt(branch, sha);
  if (named) throw new Error(named);
  // the first PR only: a branch whose PR is open is scanned by its check after each push, as before (T980)
  const found = readPrs()[branch]?.state === "open" ? "" : scanAt(branch, sha);
  if (found) throw new Error(found);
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
  const rec = setPr(branch, { number: pr.number, url: pr.url, repo: dev.repo, head: sha, codes, title: text.title, state: "open", ...openReset(was, pr.number, sha), ...(fresh || was.head !== sha ? { local: undefined } : {}) });
  if (fresh) prEvent("opened", branch, rec);

  startLocal(branch, rec, log);
  // the suite on the PC at this head, unless one is running or passed there already (startSuite checks it under the lock)
  if (doc) skipSuite(branch, sha, dev.repo, doc, log);
  else startSuite(branch, sha, dev.repo, log);
  return readPrs()[branch];
}

/**
 * CodeRabbit once per release (T515; .coderabbit.yaml has auto_review off): the release's whole diff as one PR on the
 * dev repo, `review/<v>` (main, or tag <v> once it exists) onto `review/<v>-base` (the tag before it), with
 * "@coderabbitai full review" asked on it. Recorded in prs.json as `review/<v>` with `review: true`: the check-in reads
 * its findings as any open PR's (pollChecks), and nothing merges it (the watchdog's passed-PR alarm skips it). The PM
 * puts the findings in one cleanup card, then closes it (`close: true`: the PR closed, both branches deleted).
 * Returns the record.
 */
export function releaseReview(v, { close: closing = false, log = console.log } = {}) {
  if (!/^v\d+\.\d+\.\d+$/.test(String(v))) throw new Error(`usage: ringmaster release review <v> [--close] (a version like v0.30.0, not "${v}")`);
  const dev = devOf();
  const head = `review/${v}`, base = `${head}-base`;
  if (closing) {
    const rec = readPrs()[head];
    if (!rec?.number) throw new Error(`${v} has no release review PR`);
    if (rec.state === "open") ghOk("pr close", ["pr", "close", String(rec.number), "--repo", rec.repo, "--comment", "Release review done: its findings are in one cleanup card."]);
    const p = spawnSync("git", ["-C", PROJECT, "push", "-q", dev.remote, `:refs/heads/${head}`, `:refs/heads/${base}`], { encoding: "utf8" });
    log(p.status === 0 ? `push: ${head} and ${base} deleted on ${dev.remote}` : `push: the review branches weren't deleted (${(p.stderr || p.stdout).trim().split("\n").pop()}): git push ${dev.remote} :${head} :${base}`);
    const r = setPr(head, { state: "closed", closed: new Date().toISOString() });
    log(`pr: #${rec.number} closed (${rec.url})`);
    return r;
  }
  const tagged = tryGit("rev-parse", "-q", "--verify", `refs/tags/${v}^{commit}`);
  const sha = tagged || tryGit("rev-parse", "-q", "--verify", "main^{commit}");
  const prev = tryGit("describe", "--tags", "--abbrev=0", "--match", "v*", tagged ? `${sha}^` : sha);
  if (!prev) throw new Error(`no v* tag before ${v}: nothing to diff the release against`);
  const from = tryGit("rev-parse", `${prev}^{commit}`);
  if (from === sha) throw new Error(`${tagged ? v : "main"} is at ${prev}: the release has nothing to review yet`);
  const p = spawnSync("git", ["-C", PROJECT, "push", "-q", dev.remote, `+${from}:refs/heads/${base}`, `+${sha}:refs/heads/${head}`], { encoding: "utf8" });
  if (p.status !== 0) throw new Error(`git push ${dev.remote} ${base} ${head} failed: ${(p.stderr || p.stdout).trim()}`);
  log(`push: ${base} at ${prev} (${from.slice(0, 10)}) and ${head} at ${sha.slice(0, 10)} to ${dev.remote} (${dev.repo})`);
  const n = tryGit("rev-list", "--count", "--first-parent", "--merges", `${from}..${sha}`);
  const title = `Release review ${v}: ${prev}..${tagged ? v : "main"}`;
  const body = `The whole diff of ${v} since ${prev} (${n || "?"} merges), for one CodeRabbit review (T515: per-PR auto review is off). Never merged: its findings go into one cleanup card, then ringmaster release review ${v} --close.\n`;
  const f = `${STATE}/pr-body-${process.pid}.md`;
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(f, body);
  let pr;
  try {
    const list = JSON.parse(ghOk("pr list", ["pr", "list", "--repo", dev.repo, "--head", head, "--state", "open", "--json", "number,url"]) || "[]");
    if (list[0]) { pr = list[0]; log(`pr: #${pr.number} is open already (${pr.url})`); }
    else {
      const url = ghOk("pr create", ["pr", "create", "--repo", dev.repo, "--base", base, "--head", head, "--title", title, "--body-file", f]).split("\n").pop();
      pr = { number: Number(/\/pull\/(\d+)/.exec(url)?.[1]), url };
      log(`pr: #${pr.number} opened (${pr.url})`);
    }
    fs.writeFileSync(f, "@coderabbitai full review\n");
    ghOk("pr comment", ["pr", "comment", String(pr.number), "--repo", dev.repo, "--body-file", f]);
    log(`pr: asked CodeRabbit for a full review on #${pr.number}; its findings come in through the check-in (ringmaster pr status ${head})`);
  } finally { fs.rmSync(f, { force: true }); }
  const was = readPrs()[head];
  return setPr(head, { number: pr.number, url: pr.url, repo: dev.repo, head: sha, base: from, title, state: "open", review: true, codes: [], ...openReset(was, pr.number, sha) });
}

/** A test file's name (T515): `*.test.*` or `*.spec.*`, a JS or TS module. */
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const stem = (f) => path.basename(f).replace(/\.(?:test|spec)\.[cm]?[jt]sx?$/, "").replace(/\.[^.]+$/, "");
/**
 * The test files a branch touches (T515): of `changed` (paths changed since the merge base with main), each test file
 * still at the head, then each test file in `all` (the head's files) named for a changed source file: its stem, alone or
 * as a whole dash-separated part ("pr" names pr.test.ts, pr-merge.test.ts and t486-pr-gaps.test.ts; "pm-guard" names
 * harness-core-pm-guard.test.ts); and, told from `text` ({ test file: its text at the head }), each test that reads a
 * changed file as text (T1036, readsChanged). Sorted, each once.
 */
export function touchedTests(changed, all, text = {}) {
  const tests = all.filter(f => TEST_FILE.test(f));
  const out = new Set(changed.filter(f => TEST_FILE.test(f) && tests.includes(f)));
  const stems = [...new Set(changed.filter(f => !TEST_FILE.test(f)).map(stem).filter(x => x.length > 1))];
  for (const t of tests) {
    const ts = stem(t);
    if (stems.some(x => ts === x || ts.startsWith(`${x}-`) || ts.endsWith(`-${x}`) || ts.includes(`-${x}-`))) out.add(t);
  }
  const reads = readsChanged(changed);
  for (const t of tests) if (!out.has(t) && text[t] && reads(text[t])) out.add(t);
  return [...out].sort();
}

/**
 * Whether a test's text says it reads a changed file (T1036): it names one by its whole path in quotes ("core/team.sh",
 * ROOT + "/core/team.sh", or in pieces, path.join(ROOT, "core", "team.sh"); not where it imports it, and not a root
 * file, whose name any made-up project has), or it goes through a folder that holds one: a listing call with the folder,
 * or a glob under it, in quotes on the same line; the folder with a name put after it (`../board/src/${f}`,
 * "../board/src/" + f); or, where the line can't tell, a comment of its own, `// reads: board/src core/settings`, naming
 * folders or files (`.` is the whole repo). A path put on a folder constant (CORE + "/settings/x.json") is one of those:
 * resolving the constant would pick every test that runs a script that way.
 */
function readsChanged(changed) {
  const files = changed.filter(f => !TEST_FILE.test(f) && f.includes("/"))
    .map(f => [f, new RegExp(`["'\`/}]${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`)]);
  const above = (f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  const folders = new Set(changed.flatMap(above));
  const quoted = (line) => [...line.matchAll(/["'`]([^"'`]*)["'`]/g)]
    .map(m => m[1].replace(/^\$\{[^}]*\}/, "").replace(/^(?:\.{0,2}\/)+/, "").replace(/\/[^/]*\*.*$/, "").replace(/\/$/, ""));
  return (text) => {
    const body = text.replace(/\b(?:from|import)\s*\(?\s*(["'`])[^"'`\n]*\1/g, "")
      .replace(/\b(?:join|resolve)\(([^()\n]*)\)/g, (call, args) => {
        const parts = [...args.matchAll(/["'`]([^"'`]*)["'`]/g)].map(m => m[1].replace(/^(?:\.{1,2}(?:\/|$))+/, "")).filter(Boolean);
        return parts.length ? `${call} "/${parts.join("/")}${/,\s*\w+\s*$/.test(args) ? "/${" : ""}"` : call; // a variable last: a name put after the folder
      });
    if (files.some(([f, re]) => body.includes(f) && re.test(body))) return true;
    for (const m of body.matchAll(/["'`](?:\$\{\w+\}\/|(?:\.{1,2}\/)+|\/)?(\w[\w./-]*)\/(?:\$\{|["'`]\s*\+)/g)) if (folders.has(m[1])) return true;
    return body.split("\n").some(line => {
      const said = /^\s*\/\/ reads: (.+)$/.exec(line)?.[1].trim().split(/\s+/);
      if (said) return said.some(d => (d === "." ? changed.length > 0 : folders.has(d.replace(/\/$/, "")) || changed.includes(d)));
      return /\b(?:readdir|readdirSync|opendirSync|glob|globSync)\s*\(/.test(line) && quoted(line).some(d => folders.has(d));
    });
  };
}

/** The text of `files` at `sha`, { file: text }, read in one git call; {} when git can't. */
function textAt(sha, files) {
  const out = {};
  if (!files.length) return out;
  try {
    const raw = execFileSync("git", ["-C", PROJECT, "cat-file", "--batch"], { input: files.map(f => `${sha}:${f}\n`).join(""), maxBuffer: 1 << 29, stdio: ["pipe", "pipe", "ignore"] });
    let i = 0;
    for (const f of files) {
      const end = raw.indexOf(10, i), size = Number(/ blob (\d+)$/.exec(raw.toString("utf8", i, end))?.[1] ?? NaN);
      i = end + 1;
      if (Number.isNaN(size)) continue; // "<name> missing": a line with no body
      out[f] = raw.toString("utf8", i, i + size);
      i += size + 1;
    }
  } catch {}
  return out;
}

/**
 * The PR's check (T515; T517: never the whole suite, which runs once, in the landing queue, core/suite.mjs): its shell
 * command and what it runs, { cmd, words }, or { cmd: "" } when there is nothing to run (no touched tests, no fast
 * checks). The touched tests go to `config.touchedTests` (the runner that takes files, e.g. "pnpm exec vitest run"),
 * else to the runner the suite's package script names (`pnpm test` whose script is "vitest run" runs `pnpm exec vitest
 * run <files>`); `config.fastChecks` (e.g. "pnpm typecheck") runs first. A project whose runner can't be told (a
 * compound suite, no touchedTests) runs only its fast checks, said in `words`.
 */
export function prCheck(files, { config = CONFIG, scripts = {}, base = "" } = {}) {
  const fast = typeof config?.fastChecks === "string" ? config.fastChecks.trim() : "";
  const q = (f) => (/^[\w./@+-]+$/.test(f) ? f : `'${f.replace(/'/g, `'\\''`)}'`);
  const custom = typeof config?.prTestsCmd === "string" ? config.prTestsCmd.trim() : "";
  if (custom) {
    const resolved = custom.replace(/\{base\}/g, () => q(base || "main"));
    const parts = [fast, resolved].filter(Boolean);
    const what = [fast ? "the fast checks" : "", "the changed tests"].filter(Boolean).join(" and ");
    return { cmd: parts.join(" && "), words: what };
  }
  const runner = filesRunner(config, scripts);
  const ran = runner && files.length;
  const parts = [fast, ran ? `${runner} ${files.map(q).join(" ")}` : ""].filter(Boolean);
  const what = [fast ? "the fast checks" : "", ran ? `${files.length} touched test file${files.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  const n = `${files.length} touched test file${files.length === 1 ? "" : "s"}`;
  const unrun = !runner && files.length ? `${n} not run (no runner for touched tests: set "touchedTests" in the config; the landing queue runs the whole suite)` : "";
  return { cmd: parts.join(" && "), words: [what, unrun].filter(Boolean).join("; ") || "no touched tests" };
}

/** The runner that takes test files (T515): `config.touchedTests`, else the body of the package script the suite names
 *  when it is a plain command (`pnpm test` whose script is "vitest run": "pnpm exec vitest run"); "" when it can't be told. */
export function filesRunner(config = CONFIG, scripts = {}) {
  const set = typeof config?.touchedTests === "string" ? config.touchedTests.trim() : "";
  if (set) return set;
  const m = (config?.suite || "pnpm test").match(/^(?:pnpm(?: run)?|npm run|yarn(?: run)?) ([\w:.-]+)$/);
  const body = m && typeof scripts?.[m[1]] === "string" ? scripts[m[1]].trim() : "";
  return body && !/[;&|<>`$()\\"']/.test(body) && !/^\w+=/.test(body) ? `pnpm exec ${body}` : "";
}

/** The command that runs just `files` (T514's rerun, T517's culprit runs): the files runner (filesRunner), else the suite
 *  as configured with the files after it (rerunCmd). */
export function filesCmd(files, scripts = {}, config = CONFIG) {
  const runner = filesRunner(config, scripts);
  if (runner) return `${runner} ${files.map(sq).join(" ")}`;
  return rerunCmd([config?.suite || "pnpm test"], files);
}

/** The PR check for `sha`: prCheck on its touched tests and changed files (git, against main's merge base) and its package.json. */
function checkAt(sha) {
  const base = tryGit("merge-base", "main", sha);
  const changed = tryGit("diff", "--name-only", "--no-renames", `${base || "main"}`, sha).split("\n").filter(Boolean);
  const all = tryGit("ls-tree", "-r", "--name-only", sha).split("\n").filter(Boolean);
  let scripts = {};
  try { scripts = JSON.parse(tryGit("show", `${sha}:package.json`) || "{}")?.scripts ?? {}; } catch {}
  // the tests' text is read only where its answer is used: not when the project picks its own tests, or none can be run
  const text = !CONFIG?.prTestsCmd && filesRunner(CONFIG, scripts) ? textAt(sha, all.filter(f => TEST_FILE.test(f))) : {};
  return prCheck(touchedTests(changed, all, text), { scripts, base: base || "main" });
}

/** D-T508save, D-T536pub: a concept-only or release-notes-only head's "Test suite", passed with no run, and the record
 *  green with `skipped`. `doc`: { file, what, skipped, by }. */
function skipSuite(branch, sha, repo, doc, log) {
  postStatus(repo, sha, "success", `${doc.what} (${doc.file}): no suite, ${doc.by}`);
  setPr(branch, { suite: { head: sha, state: "green", at: new Date().toISOString(), skipped: doc.skipped } });
  log(`suite: not run: ${branch} changes ${doc.file} only (${doc.by}); "${SUITE}" posted passed`);
}

/** Whether a "running" suite record is still running (T592): its background run's process (`pid`) is alive. One with
 *  no pid is live only for its first STALE_NO_PID_MS: between the mark and the spawn startSuite posts the pending status,
 *  a gh call of up to GH_TIMEOUT_MS, so the window outlasts it (a gh hang never lets a second run claim the head); after
 *  that, a run killed there (or one from before pids were kept) is stale, so `pr open` starts it again instead of
 *  refusing forever. */
export const STALE_NO_PID_MS = GH_TIMEOUT_MS + 60_000;
export function suiteLive(s, now = Date.now()) {
  if (s?.state !== "running") return false;
  if (!s.pid) return now - Date.parse(s.at) < STALE_NO_PID_MS;
  try { process.kill(s.pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

/** Starts the PR's check on `sha` on the PC in the background and marks the PR's "Test suite" pending, unless one is
 *  running (suiteLive) or passed at that head already: the check and the running mark in one locked step (T592), so a
 *  `pr open` racing the check-in's retry starts one run, not two. Returns whether it started. A check that ended not
 *  run at this head before keeps that on its new record (T543: `firstUnrun`, its why, and `retried`; T592: `ring`), so
 *  the PM is rung once per head and the check-in retries it once per head, however often it is started again. */
function startSuite(branch, sha, repo, log) {
  const id = Date.now().toString(36);
  const logFile = `${STATE}/pr-suite-${id}.log`;
  let was = null, prev;
  const rec = setPr(branch, (x) => {
    prev = x?.suite;
    const s = x?.suite?.head === sha ? x.suite : {};
    if (s.state === "green" || suiteLive(s)) { was = s; return null; }
    const keep = Object.fromEntries(["firstUnrun", "retried", "ring"].filter((k) => s[k]).map((k) => [k, s[k]]));
    return { suite: { head: sha, state: "running", at: new Date().toISOString(), log: logFile, ...keep } };
  });
  if (!rec) { log(`suite: ${was?.state === "green" ? "passed" : "running"} at this head already (${was?.log})`); return false; }
  let child;
  try {
    postStatus(repo, sha, "pending", "the touched tests, running on the PC");
    const out = fs.openSync(logFile, "w");
    child = spawn("node", [`${here}/pr.mjs`, "_suite", branch, sha], { detached: true, stdio: ["ignore", out, out], env: harnessEnv(), cwd: PROJECT });
    child.unref();
    fs.closeSync(out);
  } catch (e) {
    // nothing started (gh down, no log file): the record goes back to what it was, never a "running" with no run
    setPr(branch, (x) => (x?.suite?.log === logFile ? { suite: prev } : null));
    throw e;
  }
  if (child.pid) notePid(branch, logFile, child.pid);
  log(`suite: the touched tests started on the PC at ${sha.slice(0, 10)} (its output: ${logFile}); its result goes on the PR as "${SUITE}"`);
  return true;
}

/** Records a started run's `pid` on its record (T592), while the record is still that run's (`logFile`) and running.
 *  Never throws: prs.json locked (setPr's 10 s wait) is tried `tries` times, then logged. startSuite calls it after the
 *  spawn, and the run itself as it starts (runSuite), so a write that failed here is made there. Returns whether written. */
export function notePid(branch, logFile, pid, { set = setPr, tries = 3, log = (l) => console.error(l) } = {}) {
  for (let i = 1; i <= tries; i++) {
    try { set(branch, (x) => (x?.suite?.log === logFile && x.suite.state === "running" && x.suite.pid !== pid ? { suite: { ...x.suite, pid } } : null)); return true; }
    catch (e) { if (i === tries) log(`pr suite: ${branch}'s run (pid ${pid}) wasn't recorded on its record (${e.message})`); }
  }
  return false;
}

/** Whether the check-in retries a not-run check by itself (T592): only with a PC set up (heavy's host: RINGMASTER_PC,
 *  the project's heavy.pc, the machine's pc) and the check run there, not on the laptop (RINGMASTER_SUITE_ON); else the
 *  PM is rung at once, with just `ringmaster pr open`. */
export const retries = () => Boolean(process.env.RINGMASTER_PC || CONFIG.heavy?.pc || MACHINE.pc) && process.env.RINGMASTER_SUITE_ON !== "laptop";

/** The most failed files a red PR suite reruns (T514): more is a real break, which stays red at once. */
export const RERUN_MAX = 10;
/** The log of every rerun (T514): one line each, { at, branch, sha, files, results: { <file>: "pass" | "fail" }, code,
 *  green, log }. core/flaky.mjs reads it: a file that passed only on its rerun is flaky. */
export const RERUNS = () => `${STATE}/pr-reruns.jsonl`;

/** The files a red PR suite reruns (T514): the failing test files its output names (core/flaky.mjs failedFiles), when
 *  it ended on a test failure (exit 1 to 123: not 76, heavy's LOST_PC, its exit when the link to the PC dropped mid-job
 *  (a run that lost it is unrun since T530, so a red 76 is the command's own, and still not a test failure); not a stop
 *  at the limit 124 and up, nor unrun 126/127) and
 *  names 1 to RERUN_MAX of them; else none (no rerun). Also none when it failed some other way too: an Unhandled
 *  Errors section (vitest), a coverage threshold, or a summary counting other failed files than it names (a global
 *  teardown, --bail): rerunning the named files couldn't clear those. */
export function rerunFiles(text, code) {
  if (!(Number.isInteger(code) && code > 0 && code < 124 && code !== 76)) return [];
  const plain = String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "");
  // Vitest prints slow passing tests by title, including our own test about unhandled errors (T724).
  const diagnostics = plain.replace(/^[ \t]*(?:✓|√|PASS)[ \t]+.*$/gm, "");
  if (/Unhandled (?:Errors?|Rejection)/i.test(diagnostics) || /coverage threshold|does not meet (?:the )?global threshold/i.test(diagnostics)) return [];
  const files = failedFiles(text);
  // the summary's failed-file count: vitest "Test Files  2 failed | …", jest "Test Suites: 2 failed, …"
  const counted = [...plain.matchAll(/^\s*Test (?:Files|Suites):?\s+(\d+) failed/gm)].map((m) => Number(m[1]));
  if (counted.some((n) => n !== files.length)) return [];
  return files.length <= RERUN_MAX ? files : [];
}
/** The test files a run's output shows as passed: vitest "✓ test/x.test.ts (3 tests)", jest "PASS test/x.test.ts". */
export function passedFiles(text) {
  const out = new Set();
  for (const m of String(text ?? "").replace(/\x1b\[[0-9;]*m/g, "").matchAll(/^\s*(?:✓|√|PASS)\s+(\S+\.[cm]?[jt]sx?)\b/gm)) out.add(m[1]);
  return [...out];
}
/** Each rerun file's result (T514): a file passes only when the output shows it passed and doesn't name it failing,
 *  on exit 0 or a test failure (1 to 123, not 76: heavy's LOST_PC, the link to the PC dropped mid-job); any other end
 *  fails them all. A file the rerun never ran (a runner
 *  that took it as some other argument, or passWithNoTests) isn't shown as passed, so it fails: never a wrong green. */
export function rerunResults(files, text, code) {
  const ran = code === 0 || (Number.isInteger(code) && code > 0 && code < 124 && code !== 76);
  const failing = failedFiles(text), passed = passedFiles(text);
  return Object.fromEntries(files.map((f) => [f, ran && passed.includes(f) && !failing.includes(f) ? "pass" : "fail"]));
}
const sq = (s) => /^[\w@%+=:,./-]+$/.test(s) ? s : "'" + String(s).replace(/'/g, "'\\''") + "'";
/** The rerun's command (T514): the suite's runner with the files: the package script's body when core/suite.mjs
 *  wholeSuiteCmds takes it (`pnpm test` whose script is `vitest run`: `pnpm exec vitest run <files>`), else the suite
 *  as configured with the files after it. */
export function rerunCmd(cmds, files) {
  const runner = cmds.length > 2 ? cmds[4] : cmds[0];
  return `${runner} ${files.map(sq).join(" ")}`;
}

/** The background run: the suite at `sha` through ringmaster heavy, its result posted and recorded (only while the
 *  record is still at that head: a newer push's run owns it). A red run on a test failure naming 1 to RERUN_MAX files
 *  reruns those files once, on their own (T514, D-pcload2): all passing makes the suite green; each rerun is logged
 *  (RERUNS). */
async function runSuite(branch, sha) {
  // this run's own pid on its record (T592), in case startSuite's write after the spawn didn't land
  const mine = readPrs()[branch]?.suite;
  if (mine?.head === sha && mine.state === "running") notePid(branch, mine.log, process.pid);
  const on = process.env.RINGMASTER_SUITE_ON || "pc";
  const { cmd, words } = checkAt(sha);
  console.log(`pr suite: ${branch} at ${sha.slice(0, 10)} runs ${words}${cmd ? `: ${cmd}` : ""}`);
  const t0 = Date.now();
  // the verdict from heavy's result file (T530, runHeavy): red only for a run that ran to its end; any other ending is
  // unrun, never a failure
  const heavy = (label, c) => runHeavy(label, c, { commit: sha, on, cwd: PROJECT, env: harnessEnv() });
  // nothing to run (no touched tests, no fast checks): passed at once; the landing queue runs the whole suite
  const r = cmd ? heavy(`pr suite ${branch}`, cmd) : { state: "green", code: 0, stdout: "", stderr: "", text: "" };
  process.stdout.write(r.stdout); process.stdout.write(r.stderr);
  let state = r.state, why = r.why;
  let rerun = null;
  const files = state === "red" ? rerunFiles(r.text, r.code) : [];
  if (files.length) {
    console.log(`pr suite: ${branch} at ${sha.slice(0, 10)} failed ${files.length} file${files.length > 1 ? "s" : ""}; rerunning ${files.length > 1 ? "them" : "it"} once: ${files.join(" ")}`);
    let scripts = {}, rr;
    try { scripts = JSON.parse(tryGit("show", `${sha}:package.json`) || "{}")?.scripts ?? {}; } catch {}
    // a rerun that can't start leaves the suite red, never stuck running
    // the files runner with just those files (T515: no fast checks)
    try { rr = heavy(`pr rerun ${branch}`, filesCmd(files, scripts)); }
    catch (e) { console.error(`pr suite: the rerun couldn't start (${e.message})`); rr = { state: "unrun", why: `the rerun couldn't start (${e.message})`, code: null, stdout: "", stderr: String(e.message), text: "" }; }
    process.stdout.write(rr.stdout); process.stdout.write(rr.stderr);
    const results = rerunResults(files, rr.text, rr.code);
    const green = rr.state === "green" && Object.values(results).every((x) => x === "pass");
    rerun = { files, results, code: rr.code, green, ...(rr.state === "unrun" ? { unrun: rr.why } : {}) };
    try { fs.mkdirSync(STATE, { recursive: true }); fs.appendFileSync(RERUNS(), JSON.stringify({ at: new Date().toISOString(), branch, sha, files, results, code: rr.code, green, log: readPrs()[branch]?.suite?.log ?? null }) + "\n"); } catch (e) { console.error(`pr suite: the rerun wasn't logged (${e.message})`); }
    console.log(`pr suite: the rerun ${green ? "passed" : "failed"}: ${files.map((f) => `${f} ${results[f]}`).join(", ")}`);
    if (green) state = "green";
    // a rerun that didn't run to its end leaves the check not run, never failed (T530)
    else if (rr.state === "unrun") { state = "unrun"; why = `the rerun of its failed files didn't run: ${rr.why}`; }
  }
  // the head check and the write in one locked step: a pr open at a newer head in between owns the record
  // T543: the first not-run at this head is kept (`firstUnrun`); the check-in retries it once. T592: the PM is rung
  // (`ring`, once per head) when the retry didn't run either, or at once when there's no retry (retries())
  const rec = setPr(branch, (x) => {
    if (x?.suite?.head !== sha) return null;
    const unrun = state === "unrun", ring = unrun && !x.suite.ring && (x.suite.retried || !retries());
    return { suite: { ...x.suite, state, ended: new Date().toISOString(), code: r.code, ...(unrun && why ? { why } : {}), ...(unrun && !x.suite.firstUnrun ? { firstUnrun: why ?? "the PC was down" } : {}),
      ...(ring ? { ring: { why: why ?? "the PC was down", retried: Boolean(x.suite.retried) } } : {}), ...(rerun ? { rerun } : {}) } };
  });
  if (!rec) { console.log(`pr suite: ${branch} moved on; this run at ${sha.slice(0, 10)} (${state}) is left out`); return; }
  const mins = Math.round((Date.now() - t0) / 60000);
  const n = rerun?.files.length;
  try {
    if (state === "green") postStatus(rec.repo, sha, "success", cmd ? `${words}: passed on the PC in ${mins} min` + (rerun ? `, ${n} failed file${n > 1 ? "s" : ""} passing on a rerun` : "") : "no touched tests; the landing queue runs the whole suite");
    else if (state === "red") postStatus(rec.repo, sha, "failure", `failed on the PC (exit ${r.code})${rerun ? ", and on a rerun of its failed files" : ""}: ${rec.suite.log}`);
    else postStatus(rec.repo, sha, "pending", `not run: ${why ?? "the PC was down"}; ${rec.suite.retried || !retries() ? "rerun ringmaster pr open" : `it reruns by itself ${pcDown() ? "once the PC answers" : "at the next check-in"}, or ringmaster pr open`}`.slice(0, 140));
  } catch (e) { console.error(`pr suite: the status wasn't posted (${e.message})`); }
  console.log(`pr suite: ${branch} at ${sha.slice(0, 10)}: ${state}`);
  // the checks as GitHub has them, for the board, watched to their end; an unrun suite stays pending: one read, no wait
  // RINGMASTER_PR_NO_WATCH (the tests whose own steps start the landing queue): that one read only, nobody asked
  const ended = await watchChecks(branch, sha, process.env.RINGMASTER_PR_NO_WATCH ? { limit: 0, ask: false } : state === "unrun" ? { limit: 0 } : {});
  if (ended) console.log(`pr suite: ${branch}'s checks ${ended === "pass" ? "passed" : "failed"}: the PM's check-in is asked for now`);
}

/** The open PRs whose check ended not run at their head (T543: the PC down, a rerun that didn't start) and wasn't
 *  retried there: each started again (startSuite), once per head, while the PC answers (`down`: heavy's pcDown, which
 *  the watchdog's probe clears within a tick of the PC answering), and only where a retry is possible (retries(), T592).
 *  The check-in calls it. The retry is claimed on the record before it starts, so a start that fails (gh down) is never
 *  tried again at that head: the PM is rung for it then, with `ringmaster pr open` (T592). Returns the branches retried. */
export function retryUnrun({ down = pcDown(), log = console.log } = {}) {
  // no retry from here: the run (another process, whose env may have said a retry was coming) set no ring, so a not-run
  // check at its head is marked to ring now, once, else nothing ever rings (T595)
  if (!retries()) {
    for (const [b, r] of Object.entries(readPrs())) {
      if (r.state !== "open" || r.suite?.state !== "unrun" || r.suite.head !== r.head || r.suite.ring) continue;
      setPr(b, (x) => (x?.suite?.head === r.head && x.suite.state === "unrun" && !x.suite.ring ? { suite: { ...x.suite, ring: { why: x.suite.why ?? "the PC was down", retried: Boolean(x.suite.retried) } } } : null));
    }
    return [];
  }
  if (down) return [];
  const out = [];
  for (const [b, r] of Object.entries(readPrs())) {
    if (r.state !== "open" || !r.number || !r.repo || r.suite?.state !== "unrun" || r.suite.head !== r.head || r.suite.retried) continue;
    const claimed = setPr(b, (x) => (x?.suite?.state === "unrun" && x.suite.head === r.head && !x.suite.retried ? { suite: { ...x.suite, retried: new Date().toISOString() } } : null));
    if (!claimed) continue;
    try { if (startSuite(b, r.head, r.repo, log)) { out.push(b); log(`suite: ${b}'s check didn't run at ${r.head.slice(0, 10)} (${r.suite.why ?? "the PC was down"}); the PC answers, so it runs again, once`); } }
    catch (e) {
      console.error(`pr suite: ${b}'s not-run check wasn't started again (${e.message}); ringmaster pr open ${b}`);
      setPr(b, (x) => (x?.suite?.head === r.head && x.suite.state === "unrun" && !x.suite.ring ? { suite: { ...x.suite, ring: { why: `its retry couldn't start (${e.message})`, retried: true } } } : null));
    }
  }
  return out;
}

/** The check-in asked for now (the checks watcher's): { at, why }. The doorbell (doorbell/hooks/routine.ts checkinDue;
 *  core/pm-interactive.mjs) runs `checkin --ring` on its first idle poll after `at` changes, not at the next 10-minute
 *  slot. The check-in says what's new and rings as ever, so nothing rings twice. */
export const KICK = () => `${STATE}/checkin-kick.json`;
/** How often the watcher asks GitHub (RINGMASTER_PR_WATCH_EVERY_MS, the tests'; never under a second, T546: a typo
 *  can't hammer GitHub), and how long it waits for the checks to end before leaving them to the timer. */
const WATCH_EVERY_MS = Math.max(1000, Number(process.env.RINGMASTER_PR_WATCH_EVERY_MS) || 10_000), WATCH_MS = 10 * 60_000;

/** The checks watcher: after the PR's own check ends, the PR's checks are read every `every` ms (each read kept on the
 *  record, for the board) until they pass or fail, for `limit` ms at most. Then the PM hears at once, not at the next
 *  10-minute check-in: the check-in is asked for now (KICK), and on a pass the landing queue is started (a Merge given
 *  while they ran is held there, and the check-in runs only while the PM is idle). Stops quietly, the timer's check-in
 *  the backstop, when the PR is closed or at another head, or gh fails. Returns "pass" or "fail" when it asked, else null.
 *  `ask: false` is one read for the board and nothing more: no check-in asked for, no runner started. */
export async function watchChecks(branch, sha, { every = WATCH_EVERY_MS, limit = WATCH_MS, ask = true } = {}) {
  const until = Date.now() + limit;
  for (;;) {
    const rec = readPrs()[branch];
    if (!rec?.number || rec.state !== "open" || rec.head !== sha) return null;
    let c;
    try { c = devChecks(gh(), rec); } catch { return null; }
    setPr(branch, x => (x?.head === sha ? { checks: checksRecord(x?.checks, c, x?.head) } : null));
    if (!ask) return null;
    if (c.state === "pass" || c.state === "fail") {
      writeJson(KICK(), { at: new Date().toISOString(), why: `${branch}: PR #${rec.number}'s checks ${c.state === "pass" ? "passed" : "failed"}` });
      // suite.mjs imports this file: loaded here, when needed
      if (c.state === "pass") try { (await import("./suite.mjs")).kickLanding(); } catch (e) { console.error(`pr suite: the landing queue's runner wasn't started (${e.message})`); }
      return c.state;
    }
    if (Date.now() + every > until) return null;
    await new Promise((r) => setTimeout(r, every));
  }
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
 *  Without local checks, keep the original checks read even past the findings budget.
 *  With local checks, both reads must fit the budget or the verdict stays unknown. */
export function pollChecks(ghBin = gh(), { start = Date.now() - process.uptime() * 1000, budget = FINDINGS_BUDGET_MS, ms = GH_CALL_MS } = {}) {
  const out = {};
  for (const [b, r] of Object.entries(readPrs())) {
    if (r.state !== "open" || !r.number) continue;
    let c = { state: "unknown", failed: [], pending: [] };
    try { const got = devChecks(ghBin, r, CONFIG, ms, start + budget); c = got; setPr(b, x => ({ checks: checksRecord(x?.checks, got, x?.head) })); } catch {}
    // CodeRabbit's open findings (T486), kept on the record with when they were read; gh failing keeps the last read, and
    // so does a check-in already `budget` ms in (round 3): the ring check-in is killed at 50 s, its alerts unsaid
    let f = r.findings;
    if (Date.now() - start < budget) try { const got = findings(r.repo, r.number, ghBin, ms, start + budget); f = { at: new Date().toISOString(), ...got }; setPr(b, { findings: f }); } catch {}
    // the head the checks ran on (T387): a new head passing after an earlier one passed is a new result
    // the not-run check at this head the PM is rung for (T543, T592: after its retry, or with no retry): once per head
    const unrun = r.suite?.head && r.suite.head === r.head && r.suite.ring ? { unrun: { head: r.head, why: r.suite.ring.why, retried: Boolean(r.suite.ring.retried) } } : {};
    out[b] = { pr: r.number, url: r.url, head: r.head, state: c.state, failed: c.failed.map(f => f.name), ...unrun,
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
export function findings(repo, number, ghBin = gh(), ms = 30000, deadline) {
  const [owner, name] = ghRepo(repo).split("/");
  let first = null, cursor = null;
  const threads = [];
  for (let page = 0; page < 50; page++) {
    const r = spawnSync(ghBin, ["api", "graphql", "-f", `query=${FINDINGS_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `n=${number}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: ghTimeout(ms, deadline) });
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
 *  The PM's alone (T571, D-idlewait3): the watchdog keeps them in watch.json's `pm`, off the designer's board, with no
 *  Not now; the Stop guard refuses every stop while one stands (pmAlarmReason). Each carries its `branch`, `codes` and
 *  `since` (when it first stood: the pass plus STUCK_MIN). Not for a branch in the landing queue (`landing`, T517): its
 *  go is given and the harness lands it.
 *  Not while the work is back with its member (T428; two false alarms on 2026-12-04): a branch whose card reads Building
 *  (`building`, sentBackBranches), or one sent back (`backAt`: the branch's latest send-back, ms) at or after its passed
 *  head was made (`headAt(sha)`: the commit's time in ms, or null when unknown).
 *  Not for a card stacked on an unmerged one that waits on the designer (T917, D-rev067: 6 wait-only questions in a day):
 *  its base (`stackedOn(branch)`, liveBase: "" once merged) has a decide or look on the queue with no answer yet
 *  (`given`, the designer's answers by id). Only its direct base counts. */
export function stuckPrItems(prs, queue, now = Date.now(), { building = new Set(), backAt = {}, headAt = () => null, landing = new Set(), answered = [], stackedOn = (b) => liveBase(b), given = readJson(ANSWERS, {}) ?? {}, known = prs } = {}) {
  const items = [...(Array.isArray(queue?.decide) ? queue.decide : []), ...(Array.isArray(queue?.look) ? queue.look : [])];
  const asks = items.map(i => JSON.stringify(i ?? {}));
  // the card-code fields of each item (D-prsbfollow): only id, title and for, never q/what text; an item with its own other branch is about another PR
  const heads = items.map(i => ({ branch: typeof i?.branch === "string" && i.branch ? i.branch : "", text: [i?.id, i?.title, i?.for].filter(v => typeof v === "string").join("\n") }));
  const out = [];
  for (const [branch, r] of Object.entries(prs ?? {})) {
    const c = r?.checks;
    // a release review's PR (T515) is never merged: nothing waits on it
    if (r?.review || r?.state !== "open" || c?.state !== "pass" || !c.head || c.head !== r.head) continue;
    const since = Date.parse(c.passedAt);
    if (!Number.isFinite(since) || now - since < STUCK_MIN * 60_000) continue;
    const named = new RegExp(`(^|[^\\w/.-])${branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w/-])`);
    if (asks.some(t => named.test(t))) continue;
    // a review question for the same card may carry no branch: its id, title or for holds a card code as a whole token
    const codes = (Array.isArray(r.codes) ? r.codes : []).filter(c => typeof c === "string" && c);
    if (codes.some(c => { const re = new RegExp(`(^|[^A-Za-z0-9])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`, "i"); return heads.some(h => (!h.branch || h.branch === branch) && re.test(h.text)); })) continue;
    if (building.has(branch) || landing.has(branch)) continue;
    if (heldByAnswer(answered, branch, codes, since, c.head, headAt)) continue;
    const made = headAt(c.head);
    if (Number.isFinite(backAt[branch]) && Number.isFinite(made) && backAt[branch] >= made) continue;
    const base = stackedOn(branch);
    if (base && items.some(i => !String(given[i?.id] ?? "").trim() && asksAbout(i, base, known?.[base]?.codes ?? branchCodes(base)))) continue;
    const card = (Array.isArray(r.codes) && r.codes[0]) || branch;
    const mins = Math.floor((now - since) / 60_000);
    out.push({
      id: `W-pr-${branch}`,
      // fixed words (review 1): the check-in rings an alarm whenever its title changes, so the minutes go in `what`
      title: `${card}: checks passed over ${STUCK_MIN} min ago, nothing on the designer's board`,
      what: `${card}'s PR #${r.number} (${branch}) passed its checks ${mins} minutes ago, and no decide or look on the designer's board names its branch, so the finished work is waiting on nobody. PM: post its merge decide or look, or close the PR if it isn't going in.`,
      commands: [],
      branch,
      codes: Array.isArray(r.codes) ? r.codes.filter(c => typeof c === "string" && c) : [],
      since: new Date(since + STUCK_MIN * 60_000).toISOString(),
      auto: "watchdog",
    });
  }
  return out;
}

/** Whether a decide or look is about the card on `branch` (T917): its own `branch`, or with none, a card code of `codes` in
 *  its id or `for`; its title counts only when those name no card, so "T899 waits for T873" (D-T899wait) isn't T873's. */
function asksAbout(item, branch, codes) {
  if (item?.branch) return item.branch === branch;
  const mine = (Array.isArray(codes) ? codes : []).filter(c => /^[A-Za-z]+\d+[a-z]?$/i.test(c));
  const names = (t, code) => new RegExp(`(?<![A-Za-z0-9])${code}(?!\\d)`, "i").test(t);
  const own = `${item?.id ?? ""} ${item?.for ?? ""}`, letters = (c) => c.replace(/\d.*/, "");
  if (mine.some(c => names(own, c))) return true;
  return !mine.some(c => names(own, `${letters(c)}\\d+`)) && mine.some(c => names(String(item?.title ?? ""), c));
}

/** Whether the designer answered, since this head passed (`since`, ms), a decide or look about the branch without
 *  approving it (T571 send-back 1: a Hold or Not yet, a Needs work): `ringmaster answer` takes it off the queue, but the
 *  designer has seen the work and said wait, so the alarm stays cleared until the head moves (new commits pass again
 *  with a later passedAt; an answer stamped with its asked `head` holds that head only). `answered`: the metrics log's `answered` events,
 *  timed by when the answer was cleared (`cleared`; `answered` on a line from before T605, when the two were one). One names the branch by its `branch`, or,
 *  with none (a stacked branch's branchless decide, or a line from before the field), by its card `code`. */
export function heldByAnswer(answered, branch, codes, since, head = "", headAt = () => null) {
  // an answer stamped with the head it was asked at (a decide with branch, or a look) holds only that head; one with no
  // head (a stacked card's branchless decide, or a line from before the field) holds only when it came after this head
  // was made (`headAt`, ms, as stuckPrItems'), and never while the head or its time is unknown: it fails toward the alarm
  const made = head ? headAt(head) : null;
  const same = (h, at) => !head ? false : h ? head.startsWith(h) || h.startsWith(head) : Number.isFinite(made) && at >= made;
  return (Array.isArray(answered) ? answered : []).some(e => e?.kind === "answered" && e.approved !== true && Date.parse(e.cleared ?? e.answered) >= since && same(e.head, Date.parse(e.cleared ?? e.answered))
    && (e.branch ? e.branch === branch : codes.some(c => String(c).toLowerCase() === String(e.code ?? "").toLowerCase())));
}

/** The PM's passed-PR alarms (watch.json `pm`) that still stand now (T571): each one's PR re-read against the queue and
 *  prs.json as they are at this stop, so a decide or look posted, or the PR closed, since the watchdog's tick clears it at
 *  once. A `ringmaster say` note changes neither: it never clears one. `opts` as stuckPrItems'. */
export function standingPrAlarms(alarms, prs, queue, now = Date.now(), opts = {}) {
  const mine = {};
  for (const a of Array.isArray(alarms) ? alarms : []) if (a?.branch && prs?.[a.branch]) mine[a.branch] = prs[a.branch];
  return stuckPrItems(mine, queue, now, { known: prs, ...opts }); // the base's record too, alarmed or not (T917)
}

/** The Stop guard's words for the standing alarms (T571), or "". */
export function pmAlarmReason(items) {
  if (!items.length) return "";
  const named = items.map(i => `${(i.codes ?? [])[0] ?? i.branch} (${i.branch})`);
  return `Finished work is waiting on nobody: ${named.join(", ")} passed ${items.length === 1 ? "its" : "their"} checks over ${STUCK_MIN} min ago and nothing on the designer's board names ${items.length === 1 ? "it" : "them"}. Post each one's merge decide or look (naming the branch; a stacked branch whose base can't merge yet takes a decide with no branch whose id names the card, e.g. D-T537plan), or close its PR (ringmaster pr close <branch> --why "<why>"). A note on the card doesn't clear this: you are sent back at every stop until one of those.`;
}

/** How long the PM may end no turn while a passed-PR alarm of its stands before the designer hears (T571). */
export const PM_IDLE_MIN = 15;
/** The designer's item when the PM sits on its passed-PR alarms (`items`, stuckPrItems') with no turn for PM_IDLE_MIN
 *  minutes (T571): counted from the later of its last turn's end (`turn`, STATE/pm-turn.json) and the first alarm's
 *  `since`. null otherwise. One per spell: its Not now key is the last turn's end, and the next turn's end clears it. */
export function pmIdleItem(items, turn, now = Date.now()) {
  if (!items?.length) return null;
  const end = Date.parse(turn?.end) || 0;
  const first = Math.min(...items.map(i => Date.parse(i.since)).filter(Number.isFinite));
  const from = Math.max(end, Number.isFinite(first) ? first : now);
  const mins = Math.floor((now - from) / 60_000);
  if (mins < PM_IDLE_MIN) return null;
  const cards = items.map(i => (i.codes ?? [])[0] ?? i.branch);
  return {
    id: "W-pm-idle",
    title: "The PM isn't responding",
    what: `Finished work is waiting on the PM: ${cards.join(", ")} passed ${cards.length === 1 ? "its" : "their"} checks and nothing about ${cards.length === 1 ? "it" : "them"} is on your board, and the PM hasn't ended a turn for ${mins} minutes${end ? ` (since ${new Date(end).toTimeString().slice(0, 5)})` : ""}. Check its window: it may be stuck at a prompt, at a usage limit, or not running.`,
    commands: [],
    cards,
    snooze: `pm idle ${turn?.end ?? "never"}`,
    auto: "watchdog",
  };
}

/** Branches awaiting a fix or conflict resolution, including earlier assignments in a reused slot. */
export function sentBackBranches(inbox) {
  const out = new Set();
  for (const lines of Object.values(inbox ?? {})) {
    if (!Array.isArray(lines)) continue;
    for (const [branch, h] of handoffs(lines).branches) if (!h.ready) out.add(branch);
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
export function gate(branch, sha, config = CONFIG, carriedHead = null) {
  if (!(typeof config?.devRemote === "string" && config.devRemote.trim())) return null;
  const rec = readPrs()[branch];
  if (!rec?.number || rec.state !== "open") throw new Error(`${branch} has no open PR: ringmaster pr open ${branch}, then merge once its checks pass`);
  if (rec.head !== sha) throw new Error(`${branch}'s PR #${rec.number} is at ${String(rec.head).slice(0, 10)}, not the ${sha.slice(0, 10)} being merged: ringmaster pr open ${branch} again, then merge once its checks pass`);
  // GitHub's head too: a push to the branch there that this record never saw
  let on;
  try { on = JSON.parse(execFileSync(gh(), ["pr", "view", String(rec.number), "--repo", rec.repo, "--json", "headRefOid,state"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })); }
  catch (e) { throw new Error(`${branch}'s PR #${rec.number} couldn't be read (${String(e.stderr || e.message).trim().split("\n").pop()})`); }
  // Pushing the carrier to dev can mark the base merged before its own finish.
  // Only the carried preflight may accept that state. Head and checks still apply.
  const alreadyMerged = on.state === "MERGED" && carriedHead === sha && on.headRefOid === sha;
  if (on.state && on.state !== "OPEN" && !alreadyMerged) throw new Error(`${branch}'s PR #${rec.number} is ${String(on.state).toLowerCase()} on GitHub (${rec.url}): ringmaster pr open ${branch} again`);
  if (on.headRefOid !== sha) throw new Error(`${branch}'s PR #${rec.number} is at ${String(on.headRefOid).slice(0, 10)} on GitHub, not the ${sha.slice(0, 10)} being merged (${rec.url}): ringmaster pr open ${branch} again, then merge once its checks pass`);
  let c;
  try { c = devChecks(gh(), rec, config); }
  catch (e) { throw new Error(`${branch}'s PR #${rec.number}: its checks couldn't be read (${e.message})`); }
  setPr(branch, x => ({ checks: checksRecord(x?.checks, c, x?.head) }));
  if (c.state === "fail") throw Object.assign(new Error(`${branch}'s PR #${rec.number} failed ${c.failed.map(f => f.name).join(", ")} (${rec.url}): fix it, ringmaster pr open ${branch} again`), { failed: true });
  // `pending` (T515): an approved card waits in the landing queue for its checks, not refused (core/merge.mjs, T517)
  if (c.state !== "pass") throw Object.assign(new Error(`${branch}'s PR #${rec.number} has checks still to pass: ${c.pending.join(", ")} (${rec.url})`), { pending: true });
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
    // not awaited: the rerun's import of core/suite.mjs reaches back to this module (through board/actions and
    // release.mjs), which a top-level await would leave mid-evaluation, so the import would never settle
    if (cmd === "_local") runLocal(...rest);
    else if (cmd === "_suite") runSuite(rest[0], rest[1]).catch((e) => { console.error(`ringmaster pr: ${e.message}`); process.exit(1); });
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
