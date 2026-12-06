// Progression (specs/BOARD.md, "Progression: one code, visible stages", D277, D286, T33): every work card keeps one code
// and shows its stage, each read from a harness fact, never from how the PM words a line:
//   Queued       the card is in next.json, or taken with nothing further yet
//   Briefed      its brief is in the data folder: tasks/<code>-*.md
//   Building     a member carries the code (below); n/m: its inbox's "<code> step n" progress lines over the brief's
//                `## Steps` count
//   Review       a `done` line in an inbox, led by the code; a later send-back in its member's inbox (`ringmaster reply
//                --back`: an `answer` line with `back: true`; a plain answer, an ack or a ping, isn't one) makes it
//                Building again, its steps counted from the progress lines after the send-back and `since` the first
//                send-back's time, until the member's next `done` (or `rebased`, after a rebase notice: T85) (T72). A member's codes are one piece of work: its done
//                led by any of them counts for all ("T57 review fix")
//   Checks       in Review, and its branch's pull request is open (STATE/prs.json, core/pr.mjs) with the code in its
//                `codes`, at the branch's head now, and no send-back in its member's inbox since the PR reached that head
//                (its suite's start there, else its opening) (T494). Its checks: running (the ones still to pass),
//                passed, or failed (which)
//   For you      a decide or look item naming the code (in its id, title, question, what or blocks), or a look whose
//                branch carries it (feature/t33-progression)
//   Merged       a merge commit on main naming the code in its final parenthetical ("Merge t57-fold: … (T57, T56)")
// The furthest stage reached wins. A member carries the codes of the brief `ringmaster team` opened it with (the session
// registry): its file name's run (T50-T63-….md) and its title's head, before the colon ("# T57 (+ T56): …"); plus the
// run of codes its `now` starts with ("T23 · T29: …"). Codes later in a line don't count ("# T65: … (T64, D348)" is
// T65's alone), and the PM's own line is left out. A member whose `now` is cleared carries nothing, but still owns its
// brief's codes: their cards show it, never PM. A code no member owns that way (a bundle named only in a `now` that's
// since been cleared) falls to the registered member whose inbox has a line led by it, since that member's brief
// started (T72). A card taken from the queue (taken.json) stays listed, as started, until it finishes: its taken entry
// has `finished: {by, at}` (written by `ringmaster merge` and `ringmaster done` on the cards they name, T114), a merge
// on main names it, or the PM closed it (`ringmaster next close`, its entry's `closed`). A done line on the board no
// longer finishes a card by itself: an old line ending with a reused code would finish a fresh card (T114).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { taskIds } from "../stats.mjs";
import { stateFor } from "../paths.mjs";
import { REQUIRED } from "../publish.mjs";

export const STAGES = ["queued", "briefed", "building", "review", "checks", "you", "merged"];
const CODE = String.raw`[A-Z]{1,4}\d+[a-z]?`;
const word = (code) => new RegExp(String.raw`(^|[^A-Za-z0-9])${code}(?![A-Za-z0-9])`);
const notTask = (id) => /^(D|F|Q)\d+$/.test(id);

/** Whether a decide or look item names `code` (For you): in its id, title, question, what or blocks, or its branch
 *  carries it (feature/t33-progression). The waiting box (core/board/waiting.mjs, T187) reads the same rule. */
export function namesCode(it, code) {
  return word(code).test([it?.id, it?.title, it?.q, it?.what, it?.blocks].filter(Boolean).join(" ")) || (!!it?.branch && String(it.branch).toLowerCase().split(/[/_-]/).includes(code.toLowerCase()));
}

/** The task codes in a line's final parenthetical: "Fix: … pinned to levain's T80 (T70, D358)" → [T70]; none without one. */
export function finalCodes(line) {
  const m = /\(([^()]*)\)[\s.]*$/.exec(String(line ?? ""));
  return m ? taskIds(m[1]) : [];
}

/** Marks the taken cards `codes` names finished (`finished: {by, at}`, T114): `ringmaster merge` and `ringmaster done`
 *  write it, and progression reads it. A card already finished or closed is left as it is. Returns the ids marked. */
export function markFinished(taken, codes, by, at = new Date().toISOString()) {
  const want = new Set(codes);
  const marked = [];
  for (const t of taken) {
    if (!t.id || !want.has(t.id) || t.finished || t.closed) continue;
    t.finished = { by, at };
    marked.push(t.id);
  }
  return marked;
}

/** A brief's own codes: its file name's run ("T50-T63-restart.md" → [T50, T63]) and its title's head, before the colon
 *  ("# T57 (+ T56): …" → [T57, T56]; D/F/Q numbers aren't tasks). */
export function briefCodes(file, text) {
  const out = [];
  let rest = path.basename(String(file ?? ""));
  for (let m = new RegExp(`^(${CODE})-`).exec(rest); m; m = new RegExp(`^(${CODE})-`).exec(rest)) { out.push(m[1]); rest = rest.slice(m[0].length); }
  const title = /^#\s+([^:\n]*):/m.exec(String(text ?? "").split("\n").find(l => /^#\s/.test(l)) ?? "")?.[1] ?? "";
  for (const m of title.matchAll(new RegExp(String.raw`(?<![A-Za-z0-9])(${CODE})(?![A-Za-z0-9])`, "g"))) out.push(m[1]);
  return [...new Set(out)].filter(c => !notTask(c));
}

/** The codes a line starts with: "T23 · T29: the dialog" → [T23, T29]; "T31 PM vitals" → [T31]. */
export function leadingCodes(text) {
  const out = [];
  const re = new RegExp(String.raw`^(?:\s*(?:[·,+&/]|and)?\s*)(${CODE})(?![A-Za-z0-9])`);
  let rest = String(text ?? "");
  for (let m = re.exec(rest); m; m = re.exec(rest)) { out.push(m[1]); rest = rest.slice(m[0].length); }
  return out;
}

/** A brief's step count: the numbered lines under its `## Steps` heading (blank lines between them allowed). */
export function stepCount(brief) {
  const lines = String(brief ?? "").split("\n");
  const at = lines.findIndex(l => /^##\s+Steps\b/.test(l));
  if (at < 0) return null;
  let n = 0;
  for (const l of lines.slice(at + 1)) {
    if (/^\d+\.\s/.test(l)) n++;
    else if (l.trim()) break;
  }
  return n || null;
}

/** The highest step a progress line names: "T31 step 2: …" → 2, "HF1 steps 1-3 committed" → 3. */
const stepOf = (text) => {
  const m = /\bsteps?\s+(\d+)(?:\s*[-–+]\s*(\d+))?/i.exec(text);
  return m ? Math.max(Number(m[1]), Number(m[2] ?? 0)) : null;
};

/** A PR record's checks as a card shows them (T494): { state: running | passed | failed, failed: names, pending: names }.
 *  GitHub's read when it's on the PR's head; before it, the suite's result there and the required checks still to come. */
export function checksOf(r) {
  const SUITE = "Test suite"; // pr.mjs's SUITE (not imported: pr.mjs → origins.mjs → here would be a cycle)
  const c = r?.checks && (!r.checks.head || r.checks.head === r.head) ? r.checks : null;
  const suite = r?.suite?.head === r?.head ? r.suite.state : null;
  const failed = c ? (c.failed ?? []).map(x => x.name).filter(Boolean) : [];
  if (suite === "red" && !failed.includes(SUITE)) failed.push(SUITE);
  const pending = (c ? c.pending ?? [] : REQUIRED.filter(n => !(n === SUITE && suite === "green"))).filter(n => !failed.includes(n));
  const state = failed.length || c?.state === "fail" ? "failed" : c?.state === "pass" ? "passed" : "running";
  return { state, failed, pending: state === "passed" ? [] : pending };
}

/**
 * The stages, the started cards and each member's codes, from the facts (all plain data, so the tests give their own):
 * @param {{
 *   next: {id?: string}[], taken: {id: string, text: string, at: string, closed?: {why: string, at: string}}[],
 *   people: {who: string, now?: string}[],
 *   registry: {name: string, task?: string, started?: number}[],
 *   inbox: Record<string, {kind: string, text: string, at?: string, back?: boolean}[]>,
 *   queue: {decide?: object[], look?: object[]},
 *   briefs: Record<string, string> | ((code: string) => string | null),
 *   merges: string[],
 *   prs?: Record<string, {head?: string, codes?: string[], state?: string, opened?: string, suite?: object, checks?: object}>,
 *   heads?: (branch: string) => string | null,
 * }} f   `briefs`: each brief's text by its code (or a function giving it, null for none); `merges`: main's merge commit
 *        subjects; `prs`: STATE/prs.json by branch; `heads`: a branch's head commit now (null when it's gone)
 */
export function progression(f) {
  const briefOf = typeof f.briefs === "function" ? f.briefs : (c) => f.briefs?.[c] ?? null;
  const tag = (who) => String(who).split(" ")[0];
  // each member on the board's codes: its brief's, then its now's run. `members` (carrying, so Building) are those with a
  // now; a member whose now is cleared (done, waiting on review) still owns its brief's codes: the card shows it, not PM
  const owners = {}, members = {};
  for (const p of f.people ?? []) {
    const who = tag(p.who);
    if (who === "PM") continue;
    const reg = (f.registry ?? []).find(r => r.name === who);
    const named = reg?.task ? briefCodes(reg.task, "") : [];
    const fromBrief = named.length ? briefCodes(reg.task, briefOf(named[0])) : [];
    const codes = [...new Set([...fromBrief, ...(p.now ? leadingCodes(p.now) : [])])];
    if (!codes.length) continue;
    owners[who] = codes;
    if (p.now) members[who] = codes;
  }
  // every inbox line's leading codes, read once for this call (T421): code → its lines [{l, who, i}] in file order, then
  // each inbox's own order (i is the line's position there); a line leading with a code twice is listed once
  const index = new Map(), backs = {};
  for (const [who, ls] of Object.entries(f.inbox ?? {})) {
    ls.forEach((l, i) => {
      if (!l) return;
      for (const c of new Set(leadingCodes(l.text))) {
        if (!index.has(c)) index.set(c, []);
        index.get(c).push({ l, who, i });
      }
      if (l.kind === "answer" && l.back === true) (backs[who] ??= []).push(i);
    });
  }
  const ledBy = (code) => index.get(code) ?? [];
  // a rebase after a merge's notice (report.sh rebased, T85) hands the work back as a done does
  const isDone = (l) => l.kind === "done" || l.kind === "rebased";
  const items = [...(f.queue?.decide ?? []), ...(f.queue?.look ?? [])];
  // the open PR carrying `code` at its branch's head now, with no send-back to `by` since it reached that head (T494)
  const prOf = (code, by) => {
    for (const [branch, r] of Object.entries(f.prs ?? {})) {
      if (r?.state !== "open" || !r.head || !(r.codes ?? []).includes(code) || f.heads?.(branch) !== r.head) continue;
      const from = Date.parse(r.suite?.head === r.head && r.suite.at ? r.suite.at : r.opened ?? "");
      const own = by ? f.inbox?.[by] ?? [] : [];
      if ((backs[by] ?? []).some(i => !Number.isFinite(from) || !own[i].at || Date.parse(own[i].at) > from)) continue;
      return r;
    }
    return null;
  };
  const codes = new Set([...(f.next ?? []).map(x => x.id), ...(f.taken ?? []).map(x => x.id), ...Object.values(members).flat()].filter(Boolean));
  const stages = {};
  for (const code of codes) {
    const led = ledBy(code);
    let stage = "queued";
    const brief = briefOf(code);
    if (brief !== null) stage = "briefed";
    const by = Object.entries(members).find(([, c]) => c.includes(code))?.[0] ?? Object.entries(owners).find(([, c]) => c.includes(code))?.[0]
      ?? (f.registry ?? []).find(r => r.started && led.some(e => e.who === r.name && e.l.at && Date.parse(e.l.at) >= r.started))?.name;
    if (by && members[by]) stage = "building";
    // a member's codes are one piece of work: its done led by any of them ("T57 review fix: …") covers them all
    const own = by ? f.inbox?.[by] ?? [] : [];
    const bundle = [...new Set([...(by ? owners[by] ?? [] : []), code])];
    // the member's last done (or rebased) led by any bundle code, by its position in the member's inbox
    const lastDone = by ? Math.max(-1, ...bundle.flatMap(c => ledBy(c).filter(e => e.who === by && isDone(e.l)).map(e => e.i))) : -1;
    if (led.some(e => isDone(e.l)) || lastDone >= 0) stage = "review";
    // sent back: a PM send-back (reply --back) in its member's inbox after the member's last done for it
    const back = lastDone < 0 ? -1 : (backs[by] ?? []).find(i => i > lastDone) ?? -1;
    if (back >= 0) stage = "building";
    const pr = stage === "review" ? prOf(code, by) : null;
    if (pr) stage = "checks";
    if (items.some(it => namesCode(it, code))) stage = "you";
    if ((f.merges ?? []).some(s => finalCodes(s).includes(code))) stage = "merged";
    const s = { stage };
    if (by) s.who = by;
    if (stage === "checks") s.checks = { ...checksOf(pr), ...(pr.number ? { pr: pr.number } : {}) };
    if (stage === "building") {
      const counted = back >= 0 ? led.filter(e => e.who === by && e.i > back) : led;
      const steps = stepCount(brief), n = Math.max(0, ...counted.filter(e => e.l.kind === "progress").map(e => stepOf(e.l.text) ?? 0));
      if (steps) s.steps = steps;
      if (n) s.step = steps ? Math.min(n, steps) : n;
      if (back >= 0 && own[back].at) s.since = own[back].at;
    }
    stages[code] = s;
  }
  const waiting = new Set((f.next ?? []).map(x => x.id));
  const started = (f.taken ?? []).filter(t => t.id && !t.closed && !t.finished && !waiting.has(t.id) && stages[t.id]?.stage !== "merged");
  return { stages, started, members };
}

/** Every line of each member's inbox, by name. */
function inboxAll(dir) {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files) {
    try { out[f.slice(0, -6)] = fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }); } catch {}
  }
  return out;
}

/** A brief's text by its code, from the tasks folder (tasks/<code>-*.md), read only when asked; null for none. */
function briefsIn(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".md")); } catch {}
  return (code) => {
    const f = files.find(x => x.startsWith(code + "-"));
    if (!f) return null;
    try { return fs.readFileSync(path.join(dir, f), "utf8"); } catch { return null; }
  };
}

/** A branch's head commit in repo `root`, or null when it's gone. */
const headIn = (root) => (branch) => {
  try { return execFileSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { return null; }
};

/** Progression for a project: `p` from projectPaths, its board, queue, next and taken as read, and git (gitFor); its
 *  PRs from its state folder's prs.json (core/pr.mjs). */
export function progressFor(p, { work, queue, next, taken, registry, git, prs = readPrsIn(stateFor(p.name)) }) {
  return progression({
    next, taken, people: work.people, registry, queue,
    inbox: inboxAll(p.inbox), briefs: briefsIn(p.tasks), merges: git.merges?.() ?? [],
    prs, heads: git.head ?? headIn(p.project),
  });
}

/** STATE/prs.json's records by branch; {} for none or a broken file. */
function readPrsIn(dir) {
  try { const r = JSON.parse(fs.readFileSync(path.join(dir, "prs.json"), "utf8")); return r && typeof r === "object" && !Array.isArray(r) ? r : {}; } catch { return {}; }
}
