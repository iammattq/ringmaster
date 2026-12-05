// The board's state for one project (core/types.d.ts, BoardState), read from its data files.
import { readCategories } from "../categories.mjs";
import { hiddenOf } from "./screen.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { HARNESS, MACHINE_FILE, lookAt, projectPaths, stateFor } from "../paths.mjs";
import { checkLooks } from "../looks.mjs";
import { readArchived, readOutcomes, splitArchived, studiesIndex } from "../previews.mjs";
import { doorbellStatus } from "../doorbell-check.mjs";
import { notDismissed, readJson } from "../queue-lib.mjs";
import { completedFor, gitFor } from "./completed.mjs";
import { numberAll } from "./ids.mjs";
import { askOf, latestLine } from "./asks.mjs";
import { contextRuns } from "../context-warning.mjs";
import { progressFor } from "./progress.mjs";
import { originsFor } from "./origins.mjs";
import { oneCard } from "./onecard.mjs";
import { readBoard } from "./normalize.mjs";
import { liveSessions } from "../sessions.mjs";
import { pmVitals } from "./pm.mjs";
import { detectHarnesses, pmConfigOf, workerHarnessOf } from "../pm-config.mjs";
import { pmLogFile, readPmLog } from "../pm-log.mjs";
import { questionsFor, settleIdeas } from "./questions.mjs";
import { bell, isViewed, pruneViewed, viewedFile } from "./actions.mjs";
import { poolNames, poolSize, poolSource } from "../pool.mjs";
import { askedFor, readAsked, readDismissed, releasesFor, warningRun } from "../release.mjs";
import { prsFor, withPrs } from "./prs.mjs";
import { waitsOf } from "./waiting.mjs";
import { readRepeat } from "./notify.mjs";
import { taskIds } from "../stats.mjs";
import { versionCompare } from "../eval/score.mjs";
import { readLedger } from "../ledger.mjs";
import { cardChats } from "../card-chat.mjs";
import { withBuilders } from "../card-note.mjs";

/**
 * The team as the board has it (MP1): the board file's people, with every pool member (eng1…eng<pool>) in it, and the
 * members outside the pool only while they have something: a task (`now`), their own queued lines (`next`), or a
 * window in the registry. A finished one drops off. The PM always stays.
 */
export function teamOf(work, p) {
  const pool = poolNames(poolSize(poolSource(p.data, p.config), () => {}));
  const open = new Set((readJson(stateFor(p.name) + "/sessions.json", {}).members ?? []).map(e => e.name));
  const name = (x) => x.who.split(" ")[0];
  const people = work.people.filter(x => name(x) === "PM" || pool.includes(name(x)) || x.now || x.next?.length || open.has(name(x)));
  const have = new Set(people.map(name));
  return { ...work, people: [...people, ...pool.filter(n => !have.has(n)).map(who => ({ who }))] };
}

/** The machine file, read fresh each time (it's small): a project registered while the board runs shows without a restart. */
const machine = () => readJson(MACHINE_FILE, {});

/** The release the running harness includes (T108): the newest v* tag behind sync.json's commit in the machine's source
 *  checkout ("v0.3.0"), or null (no tag behind it, no commit, no checkout). Cached per source and commit, as the board
 *  reads state often: each answer, a tag or none, is asked again after a minute, so a release cut later (even on that
 *  same commit) shows within one. A git that times out keeps the last answer rather than blanking the foot. */
const releases = new Map();
export function releaseOf(commit, source = machine().source) {
  if (typeof commit !== "string" || !/^[0-9a-f]{4,40}$/.test(commit) || typeof source !== "string" || !source) return null;
  const key = source + "\0" + commit;
  const had = releases.get(key);
  if (had && Date.now() - had.at < 60_000) return had.v;
  let v;
  try { v = execFileSync("git", ["-C", source, "describe", "--tags", "--abbrev=0", "--match", "v*", commit], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1000 }).trim() || null; }
  // git's own answer (an exit status: no tag, no such commit or checkout) is null; a timeout or a git that didn't run
  // (a signal, ETIMEDOUT, ENOENT: no status) keeps the last answer, asked again in a minute
  catch (e) { v = typeof e?.status === "number" ? null : had?.v ?? null; }
  releases.set(key, { v, at: Date.now() });
  return v;
}

/** The board's studies (T400): { studies, studiesArchived, studiesDecided }, split by the project's archive and (T406) its
 *  outcomes: the open ones, the archived, and the ones Go ahead or Drop decided; only this project's (T403). */
export function studiesOf(p, looks = { decide: [], look: [], run: [], ...readJson(p.queue, {}) }.look) {
  const { studies, archived, decided } = splitArchived(studiesIndex({ looks, projects: projects(), project: p.name }), readArchived(p.data), readOutcomes(p.data));
  return { studies, studiesArchived: archived, studiesDecided: decided };
}

/** The registered projects that have a config, as { name, root }. */
export function projects() {
  return (machine().projects ?? []).filter(p => fs.existsSync(`${p}/.ringmaster/config.json`)).map(root => ({ name: projectPaths(root).name, root }));
}

const stacks = new Map();
const stamp = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
/**
 * The For you slots the board shows (model.tsx `items`, pairs.ts) that the designer hasn't viewed yet (T252): the
 * queue's, minus answered and gate-failing looks, minus those viewed as they are now (viewed.json: the id and the
 * item's stamp; a pair by its look).
 * The gate (checkLooks) runs git and stats, and alerts() runs every poll, so a project's count is kept until the
 * mtime of its queue, its answers, the seen-screenshots file, the viewed file or any look's screenshot changes (as
 * `releases` is).
 */
function forYou(p) {
  const queue = { decide: [], look: [], run: [], ...readJson(p.queue, {}) };
  const seen = stateFor(p.name) + "/look-screenshots.json";
  const shots = (Array.isArray(queue.look) ? queue.look : []).map(l => lookAt(String(l.screenshot ?? ""), p.project));
  const key = [p.queue, p.answers, seen, viewedFile(p.name), ...shots].map(stamp).join(",") + "|" + shots.join(",");
  const had = stacks.get(p.project);
  if (had?.key === key) return had.n;
  const answers = readJson(p.answers, {}), { bad } = checkLooks(queue, { root: p.project, seen });
  const open = (l) => (Array.isArray(l) ? l : []).filter(x => !(x.id in answers));
  const decides = open(queue.decide), looks = open(queue.look).filter(l => !(l.id in bad)), runs = open(queue.run);
  const ids = new Set(decides.map(d => d.id)), paired = new Set();
  const alone = looks.filter(l => { if (l.for && ids.has(l.for) && !paired.has(l.for)) { paired.add(l.for); return false; } return true; });
  const viewed = pruneViewed(p, queue);
  const n = [...decides.filter(d => !paired.has(d.id)), ...looks, ...runs].filter(x => !isViewed(viewed, x)).length;
  stacks.set(p.project, { key, n });
  return n;
}

/**
 * The alarms the board shows (T296): the watchdog's (watch.json) and the PM's own (context-warning.mjs), less those the
 * designer said Not now to (queue-lib.mjs notDismissed; core/board/actions.mjs "dismiss" writes them). Your work's
 * warning cards, the In progress head (through readState's `watch`) and alerts()'s red mark all read this one list, so a
 * dismissal clears all three at the board's next poll, not at the watchdog's next pass.
 */
function shownAlarms(p, watch = readJson(p.watch, null)) {
  return notDismissed([...(watch?.runs ?? []), ...contextRuns(stateFor(p.name))], readJson(p.dismissed, []));
}

/**
 * A project's alert marks for the switcher. Waiting (the blue mark, T76/T95) is the items in its For you stack the
 * designer hasn't viewed (T252, D-T252: Decide, Look and Run slots not yet answered, a look that passes the gate and
 * answers a decide in one slot with it; forYou). Only for another project: the shown one's stack is on the page
 * (`stack: false`, 0). A member waiting on the designer (a question unanswered 15 minutes, or at a permission prompt)
 * no longer lights it: that isn't a Your work card (the In progress head still marks it). Blocked (the red mark) is as
 * the board's In progress head counts it: people blocked plus the alarms shown (shownAlarms: not the dismissed ones).
 */
export function alerts(root, { stack = true } = {}) {
  try {
    const p = projectPaths(root), lines = inbox(p.inbox);
    const waiting = stack ? forYou(p) : 0;
    let blocked = shownAlarms(p).length;
    for (const person of readJson(p.board, {}).people ?? []) {
      if (person.now && askOf(lines[String(person.who).split(" ")[0]]) === "blocked") blocked++;
    }
    return { waiting, blocked };
  } catch { return { waiting: 0, blocked: 0 }; }
}

/**
 * Whether a project is working now (T38, D293): its PM mid-turn (core/board/pm.mjs), or any member's live Claude session
 * busy or running a Bash call ("shell", T348: the status core/sessions.mjs reads, as the member card's Active ring does). A member is a live session whose
 * folder is in the project's team folder. No session or no data is idle, never a guess.
 */
export function working(root) {
  try {
    const p = projectPaths(root);
    if (pmVitals(p)?.state === "working") return true;
    const team = p.team ? p.team + "/" : "";
    return Boolean(team) && liveSessions().some(s => (s.status === "busy" || s.status === "shell") && path.resolve(s.cwd).startsWith(team));
  } catch { return false; }
}

/** Each person's latest inbox line, by name. */
function inbox(dir) {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files) {
    try {
      const lines = fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").filter(Boolean);
      // a harness notice (a rebase notice) never stands for the member's latest word (T65)
      const last = latestLine(lines.slice(-20).map(l => { try { return JSON.parse(l); } catch { return null; } }));
      if (last) out[f.slice(0, -6)] = last;
    } catch {}
  }
  return out;
}

const stackCache = new Map();
/**
 * The stacked branches here (T125: `ringmaster team --base` keeps the base in git config as
 * branch.<branch>.ringmasterBase) whose base isn't in main yet, as { branch: base }. A base whose branch is gone counts
 * as merged. Cached a minute per project, as the board reads state often.
 */
export function stackedBranches(root, now = Date.now()) {
  const had = stackCache.get(root);
  if (had && now - had.at < 60_000) return had.v;
  const git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 });
  const v = {};
  let lines = [];
  try { lines = git("config", "--get-regexp", String.raw`^branch\..*\.ringmasterbase$`).split("\n").filter(Boolean); } catch {}
  for (const l of lines) {
    const m = /^branch\.(.+)\.ringmasterbase\s+(\S+)$/i.exec(l.trim());
    if (!m) continue;
    let merged = true;
    try { git("merge-base", "--is-ancestor", m[2], "main"); } catch (e) { merged = e?.status !== 1; }
    if (!merged) v[m[1]] = m[2];
  }
  stackCache.set(root, { v, at: now });
  return v;
}

/** Each stacked member's base and the card on it, by name (T187): its branch (the watchdog's word) against
 *  stackedBranches; the card is the code of the member on the base's branch, else the branch's own (feature/t184-… T184). */
export function stacksFor(stacked, watch, codes) {
  const out = {}, people = Object.entries(watch?.people ?? {});
  for (const [who, w] of people) {
    const base = w?.branch ? stacked[w.branch] : undefined;
    if (!base) continue;
    const on = people.find(([, x]) => x?.branch === base)?.[0];
    const own = /(?:^|[/_-])t(\d+[a-z]?)(?=[/_-]|$)/i.exec(base);
    const card = (on && codes[on]?.[0]) || (own ? "T" + own[1] : undefined);
    out[who] = { base, ...(card ? { card } : {}) };
  }
  return out;
}

/** The answered items the PM parked (T286, `ringmaster answer --hold`) while the designer's words still stand, each with
 *  its kind, the answer and the park's reason. */
export function parkedItems(queue, answers, parked) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  return [["Decide", queue.decide], ["Look", queue.look], ["Run", queue.run]].flatMap(([kind, l]) =>
    arr(l).filter(x => x && typeof x.id === "string" && parked?.[x.id] && String(answers[x.id] ?? "").trim() !== "" && String(answers[x.id]).trim() === String(parked[x.id].text ?? "").trim())
      .map(x => ({ ...x, kind, answer: String(answers[x.id]).trim(), why: String(parked[x.id].why ?? "") })));
}

/** The unanswered Your work items a member's code can name (the waiting box's "you", T187): decides, looks that pass
 *  the gate (`queue` has the others taken out) and runs, each with its kind. */
export function openItems(queue, answers) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  return [["Decide", queue.decide], ["Look", queue.look], ["Run", queue.run]].flatMap(([kind, l]) =>
    arr(l).filter(x => x && typeof x.id === "string" && !(x.id in answers)).map(x => ({ ...x, kind })));
}

const SNAPSHOT = /^v(\d+)\.(\d+)\.(\d+)\.json$/;
const snapshots = new Map();
/**
 * Each release's metrics snapshot (T182): `<data>/metrics/v*.json` (core/metrics.mjs writes them at a tag, and its
 * backfill), oldest release first by version. Only v 1 snapshots naming their version are kept; a file that doesn't
 * parse is left out. Read again only when a file's name or mtime changes (the board reads state often; they change at
 * a release).
 */
/** The snapshot versions the board reads (T459): v2 (T376) only adds fields to v1's, so both read the same; v3 (T461)
 *  adds perCard.pmTurns, perCard.tokens, perCard.wakes and cardsPerDay, which the Metrics view reads as missing before
 *  it. A new version joins here on purpose, once its shape is checked against what the Metrics view reads. */
const SNAPSHOT_VERSIONS = new Set([1, 2, 3]);
export function readMetrics(dataDir) {
  const dir = path.join(dataDir, "metrics");
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => SNAPSHOT.test(f)); } catch { return []; }
  const key = files.map(f => f + ":" + stamp(path.join(dir, f))).sort().join(",");
  const had = snapshots.get(dir);
  if (had?.key === key) return had.list;
  const num = (f) => f.match(SNAPSHOT).slice(1).map(Number);
  const order = (a, b) => { const x = num(a), y = num(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
  const list = [...files].sort(order).map(f => readJson(path.join(dir, f), null))
    .filter(s => s && SNAPSHOT_VERSIONS.has(s.v) && typeof s.version === "string" && s.cards && s.perCard && s.breakages && s.ledger && Array.isArray(s.partial));
  snapshots.set(dir, { key, list });
  return list;
}

const EVAL = /^eval-(.+)\.json$/;
/**
 * The replay test (`ringmaster eval`, T461) as the Metrics view's line reads it: { latest, baseline }, each { version,
 * at, cards: [id], passed, usd, pmTurns, minutes } over the cards both evals ran (sums of each card's medians; a sum
 * is null when a card lacks it), `latest` the newest eval by its `at` and `baseline` the newest marked baseline (the
 * first eval, or one run with --baseline). Null when there is no eval.
 */
export function readEvals(dataDir) {
  const dir = path.join(dataDir, "metrics");
  let evals = [];
  try { evals = fs.readdirSync(dir).filter(f => EVAL.test(f)).map(f => readJson(path.join(dir, f), null)).filter(e => e && typeof e.version === "string" && e.cards && typeof e.cards === "object"); } catch { return null; }
  if (!evals.length) return null;
  // by when each ran (T461 send-back: "v0.34.0-cost" sorts before "v0.34.0-main" by version, yet ran after it); an eval
  // without `at` counts as oldest, and a tie goes by version
  const when = (e) => { const t = Date.parse(e.at); return Number.isNaN(t) ? -Infinity : t; };
  evals.sort((a, b) => (when(a) - when(b)) || versionCompare(a.version, b.version));
  const latest = evals.at(-1), baseline = evals.filter(e => e.baseline).at(-1) ?? latest;
  const shared = Object.keys(latest.cards).filter(id => id in baseline.cards).sort();
  const sum = (e, k) => { const xs = shared.map(id => e.cards[id]?.median?.[k]); return xs.length && xs.every(x => typeof x === "number") ? Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100 : null; };
  const of = (e) => ({ version: e.version, at: e.at ?? null, cards: shared, passed: shared.filter(id => e.cards[id]?.pass === true).length, usd: sum(e, "usd"), pmTurns: sum(e, "pmTurns"), minutes: sum(e, "minutes") });
  return { latest: of(latest), baseline: of(baseline) };
}

/** A line's final parenthetical, its words split ("(T406, D-T406s3, eng4)" → ["T406", "D-T406s3", "eng4"]). */
const finalWords = (line) => /\(([^()]*)\)[\s.]*$/.exec(String(line ?? ""))?.[1].split(/[\s,+&]+/).filter(Boolean) ?? [];
/** The card codes a line's final parenthetical names, each a whole word there ("(T406, D-T406s3)" → [T406], never the
 *  T406s3 inside a decision's id). */
const cardCodes = (line) => finalWords(line).filter(w => { const c = taskIds(w); return c.length === 1 && c[0] === w; });
/** The decision ids a line's final parenthetical names: a decide's (D358, D-T406s3, D-boardTidy) or a look's that merged
 *  it on Good (L-T251), decides first. */
const decisionIds = (line) => { const w = finalWords(line), is = (k) => (x) => new RegExp(`^${k}(\\d+[a-z]?|-[A-Za-z0-9][\\w-]*)$`).test(x); return [...w.filter(is("D")), ...w.filter(is("L"))]; };
/** A card's words, cut to a bound (the Releases page's search lists them): the first `n` characters on one line. */
const cut = (text, n) => { const t = String(text ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
export const PAST_TITLE = 160, PAST_WHY = 300;

/**
 * Every past card (T406 step 4), newest first: the cards that merged, were closed or left the queue unstarted, and why,
 * from what is already written (no field of its own):
 *   closed    taken.json's `closed: {why, at}` (`ringmaster next close`)
 *   merged    taken.json's `finished` (`ringmaster merge` / `ringmaster done`), or a merge on main naming the code in its
 *             final parenthetical (cards merged before `finished` existed), or a done line naming it there (a taken card
 *             with neither, and a card older than taken.json). Its decision is the D-id in its done line's final parenthetical (else its merge's),
 *             titled from decided.md; its release, the done line's (completed.lines); its time, `finished.at`, else
 *             the merge commit's
 *   unqueued  unqueued.json's `unqueued: {why, at}` (`ringmaster next unqueue`), unless the card was later taken or is
 *             queued again (next.json)
 *   unknown   a taken card marked finished that no merge or done line names
 * A taken card none of these finish is still in progress and isn't listed. Titles and whys are cut to PAST_TITLE and
 * PAST_WHY characters, so the list stays bounded.
 * @param {{ taken?: any[], unqueued?: any[], next?: any[], done?: string[], merges?: {subject: string, at?: string}[], lines?: {text: string, release: string|null}[], decisions?: {id: string, title: string}[] }} f
 * @returns {import("../types").PastCard[]}
 */
export function pastCards({ taken = [], unqueued = [], next = [], done = [], merges = [], lines = [], decisions = [] }) {
  const doneOf = new Map(), mergeOf = new Map();
  for (const l of done) for (const c of cardCodes(l)) if (!doneOf.has(c)) doneOf.set(c, l);
  for (const m of merges) for (const c of cardCodes(m.subject)) if (!mergeOf.has(c)) mergeOf.set(c, m);
  const releaseOf = new Map(lines.map(l => [l.text, l.release]));
  const titled = new Map(decisions.map(d => [d.id, d.title]));
  // a merge decide names its card in its title's final parenthetical ("Merge: … (T400)"): the newest one for a code
  const mergeDecision = new Map();
  for (const d of decisions) if (/^Merge\b/i.test(d.title)) for (const c of cardCodes(d.title)) mergeDecision.set(c, d.id);
  const plain = (line) => String(line).replace(/\s*\([^()]*\)[\s.]*$/, "");
  const merged = (code, title, finishedAt) => {
    const line = doneOf.get(code), merge = mergeOf.get(code);
    const id = [...decisionIds(line), ...decisionIds(merge?.subject)][0] ?? mergeDecision.get(code);
    const release = line ? releaseOf.get(line) : null;
    return {
      code, title: cut(line ? plain(line) : title, PAST_TITLE), outcome: "merged", at: finishedAt ?? merge?.at ?? null,
      ...(id ? { decision: { id, ...(titled.has(id) ? { title: cut(titled.get(id), PAST_TITLE) } : {}) } } : {}),
      ...(release ? { release } : {}),
    };
  };
  const out = new Map();
  for (const t of Array.isArray(taken) ? taken : []) {
    if (!t?.id) continue;
    if (t.closed) out.set(t.id, { code: t.id, title: cut(t.text, PAST_TITLE), outcome: "closed", at: t.closed.at ?? null, ...(t.closed.why ? { why: cut(t.closed.why, PAST_WHY) } : {}) });
    else if (t.finished || mergeOf.has(t.id) || doneOf.has(t.id)) {
      out.set(t.id, !mergeOf.has(t.id) && !doneOf.has(t.id)
        ? { code: t.id, title: cut(t.text, PAST_TITLE), outcome: "unknown", at: t.finished.at ?? null }
        : merged(t.id, t.text, t.finished?.at));
    }
  }
  const started = new Set((Array.isArray(taken) ? taken : []).map(t => t?.id));
  const queued = new Set((Array.isArray(next) ? next : []).map(n => n?.id).filter(Boolean));
  for (const u of Array.isArray(unqueued) ? unqueued : []) {
    if (!u?.id || started.has(u.id) || queued.has(u.id)) continue;
    out.set(u.id, { code: u.id, title: cut(u.text, PAST_TITLE), outcome: "unqueued", at: u.unqueued?.at ?? null, ...(u.unqueued?.why ? { why: cut(u.unqueued.why, PAST_WHY) } : {}) });
  }
  // cards older than taken.json: their done line is all there is
  for (const [code, line] of doneOf) if (!out.has(code) && !started.has(code)) out.set(code, merged(code, plain(line)));
  return [...out.values()].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
}

const mergeLogs = new Map();
/** Main's merges with their times, newest first ([{subject, at}]), for the past cards; cached a minute per project. */
function mergeLog(root, now = Date.now()) {
  const had = mergeLogs.get(root);
  if (had && now - had.at < 60_000) return had.v;
  let text = "";
  try { text = execFileSync("git", ["-C", root, "log", "--merges", "--format=%cI%x09%s", "-n", "2000", "main"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }); } catch {}
  const v = text.split("\n").filter(Boolean).map(l => { const i = l.indexOf("\t"); return { at: l.slice(0, i), subject: l.slice(i + 1) }; });
  mergeLogs.set(root, { v, at: now });
  return v;
}

/** The past cards for the project at `root` (pastCards), from its files, its merges and its Completed lines. Not in the
 *  board state (T406 step 4: ~390 cards on ringmaster's data, ~92 KB, on every push it would ride): the Releases page's search
 *  asks /api/past for them once, at its first letter. */
export function pastFor(root) {
  const p = projectPaths(root);
  if (!gits.has(root)) gits.set(root, gitFor(root));
  const done = readBoard(p.board).done ?? [];
  const decisions = readLedger(p.ledger).flatMap(s => s.entries).map(e => ({ id: e.id, title: e.title }));
  return pastCards({ taken: readJson(p.taken, []), unqueued: readJson(p.data + "/unqueued.json", []), next: readJson(p.next, []), done, merges: mergeLog(p.project), lines: completedFor(p, gits.get(root)).lines, decisions });
}

const gits = new Map();
/** The categories (T213) and each Queued or In progress card's, by its code: the label's menu and its value. */
function categoriesOf(p, next, taken) {
  const of = {};
  const started = Array.isArray(taken) ? taken : [];
  for (const x of [...started, ...next]) if (x?.id && x.category) of[x.id] = x.category;
  // the started cards a pick can change (the category action's own test): a hand-assigned card isn't one
  const open = started.filter(t => t?.id && !t.closed && !t.finished).map(t => t.id);
  return { list: readCategories(p.data), of, open };
}

/** The whole board for the project at `root`. Numbers new cards first (the server is the files' one writer), unless
 *  `readOnly`: then nothing is written and the numbers hold for this look only. */
export function readState(root, { readOnly = false } = {}) {
  const p = projectPaths(root);
  // a Make an idea reply the doorbell saved becomes its idea (T105), a Make a task reply its queued card (T251, rung to
  // the PM as a queued card), before anything is read
  if (!readOnly) settleIdeas(p, undefined, lines => bell(p, ...lines));
  const { ids, todo, next } = numberAll(p, { write: !readOnly });
  if (!gits.has(root)) gits.set(root, gitFor(root));
  const queue = { decide: [], look: [], run: [], ...readJson(p.queue, {}) };
  // a look that fails the gate (core/looks.mjs) isn't shown: the board says why instead
  const { bad } = checkLooks(queue, { root: p.project, seen: stateFor(p.name) + "/look-screenshots.json" });
  if (Object.keys(bad).length) { queue.hidden = bad; queue.look = queue.look.filter(l => !(l.id in bad)); }
  // each merge card's PR (T321)
  Object.assign(queue, withPrs(queue, stateFor(p.name)));
  const work = teamOf(readBoard(p.board), p);
  const taken = readJson(p.taken, []);
  const completed = completedFor(p, gits.get(root), ids.done);
  // PRs and releases per day, week and month (T321), shown in Releases
  const prs = prsFor(p, stateFor(p.name), (completed.releases ?? []).map(r => r.date));
  if (prs) completed.prs = prs;
  // the release plan (T44), and Your work's warning past 10 unreleased lines (its "Not now" and "Prep next release"
  // memories are its own, T61)
  const releases = releasesFor(p, gits.get(root), completed.lines);
  const warning = warningRun(releases, readDismissed(stateFor(p.name)), askedFor(releases, readAsked(stateFor(p.name)), queue.run));
  const sync = readJson(HARNESS + "/sync.json", null);
  const answers = readJson(p.answers, {});
  const watched = readJson(p.watch, null), runs = shownAlarms(p, watched);
  const watch = watched || runs.length ? { ...watched, runs } : watched;
  const progress = progressFor(p, { work, queue, next, taken, registry: readJson(stateFor(p.name) + "/sessions.json", {}).members ?? [], git: gits.get(root) });
  // what each member in progress waits on (T187), and the alerts silenced now
  const codes = progress.members ?? {};
  const lines = inbox(p.inbox);
  const waiting = waitsOf(work.people, { inbox: lines, watch, codes, open: openItems(queue, answers), parked: parkedItems(queue, answers, readJson(stateFor(p.name) + "/parked-answers.json", {})), stacks: stacksFor(stackedBranches(root), watch, codes) });
  const silences = Object.fromEntries(Object.entries(readRepeat(p.name)?.silences ?? {}).filter(([, t]) => t > Date.now()).map(([k, t]) => [k, new Date(t).toISOString()]));
  // one card per code (T127): started cards go to In progress, the PM's line drops what a card there shows
  return oneCard({
    project: { name: p.name, root: p.project },
    projects: projects().map(x => ({ ...x, ...alerts(x.root, { stack: x.name !== p.name }), working: working(x.root) })),
    designer: machine().designer || "the designer",
    boardTheme: machine().boardTheme ?? null,
    environments: Array.isArray(p.config.environments) ? p.config.environments : [],
    pool: poolSize(poolSource(p.data, p.config), () => {}),
    workerHarness: workerHarnessOf(p.data),
    queue,
    answers,
    work,
    todo,
    next,
    questions: questionsFor(p),
    // each card's chat in brief (T451): the threads themselves come from GET /api/card-chat
    // and its builder (T452): who, its state, whether it's on the card, a Wake's price, the held notes
    cardChats: withBuilders(p, cardChats(p)),
    // this project's studies (T399, T403): the previews folder's pages recorded as its (or a study look on its queue
    // links), the built apps left out, and the studies kept inside it (T400); the ones this board archived apart
    ...studiesOf(p, queue.look),
    ids,
    inbox: lines,
    watch: warning ? { ...watch, runs: [warning, ...(watch?.runs ?? [])] } : watch,
    sync,
    release: releaseOf(sync?.commit),
    doorbell: doorbellStatus(stateFor(p.name), HARNESS),
    completed,
    releases,
    pm: pmVitals(p),
    pmConfig: pmConfigOf(p.data, machine()),
    harnesses: detectHarnesses(),
    pmLog: readPmLog(pmLogFile(p.data)),
    progress,
    // the members running hidden in tmux (T289): their In progress cards get Watch
    hidden: Object.keys(hiddenOf(p.name)),
    waiting,
    silences,
    metrics: readMetrics(p.data),
    evals: readEvals(p.data),
    origins: originsFor(p, { queue, next, taken, work }),
    categories: categoriesOf(p, next, taken),
    at: new Date().toISOString(),
  });
}
