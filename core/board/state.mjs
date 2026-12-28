// The board's state for one project (core/types.d.ts, BoardState), read from its data files.
import { readCategories } from "../categories.mjs";
import { hiddenOf } from "./screen.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { HARNESS, MACHINE_FILE, lookAt, projectPaths, stateFor, wellNamed } from "../paths.mjs";
import { gateFor } from "../looks.mjs";
import { dropsShown } from "./idea-drop.mjs";
import { droppedAlone, droppedIds, droppedStays, previewBases, readArchived, readOutcomes, splitArchived, studiesIndex } from "../previews.mjs";
import { doorbellStatus } from "../doorbell-check.mjs";
import { localIso, notDismissed, openItems, readJson, withQueueLock, writeJson } from "../queue-lib.mjs";
import { completed, completedFor, gitFor } from "./completed.mjs";
import { numberAll } from "./ids.mjs";
import { askOf, latestLine } from "./asks.mjs";
import { contextRuns } from "../context-warning.mjs";
import { cardTitles } from "./card-titles.mjs";
import { briefsIn, cardCode, namesCode, openedIn, progressFor, withNamed } from "./progress.mjs";
import { originsFor } from "./origins.mjs";
import { oneCard } from "./onecard.mjs";
import { poolAnswered, poolSlots } from "./pool-slots.mjs";
import { readInboxes } from "../tiers.mjs";
import { poolWhy, queueCards } from "./pool-why.mjs";
import { briefTitle } from "../pr.mjs";
import { withPageCards } from "./idea-links.mjs";
import { ideasOf } from "./ideas.mjs";
import { summaries } from "../idea-summary.mjs";
import { readBoard } from "./normalize.mjs";
import { liveSessions } from "../sessions.mjs";
import { pmVitals } from "./pm.mjs";
import { detectHarnesses, featureDefault, pmConfigOf, workerHarnessOf } from "../pm-config.mjs";
import { pmLogFile, readPmLog } from "../pm-log.mjs";
import { joinsOf, topOf } from "./idea-joins.mjs";
import { lastJoin } from "./idea-join.mjs";
import { decidesOf, ideasFile, marksOf, questionsFor, settleIdeas } from "./questions.mjs";
import { bell, shownRevs, isViewed, pruneViewed, readViewed, viewedFile } from "./actions.mjs";
import { poolNames, poolSize, poolSource } from "../pool.mjs";
import { askedFor, readAsked, releasesFor, releaseWarning } from "../release.mjs";
import { landingLine, landingProgress } from "../landing-line.mjs";
import { prsFor, withPrs } from "./prs.mjs";
import { waitsOf } from "./waiting.mjs";
import { workersFor } from "./worker.mjs";
import { holdersFor } from "./holder.mjs";
import { reviewsByCard } from "./review-state.mjs";
import { isLanding, nowLine, usualSecs } from "./now-line.mjs";
import { estimatesFor } from "./estimate.mjs";
import { readRepeat } from "./notify.mjs";
import { versionCompare } from "../eval/score.mjs";
import { cardChats } from "../card-chat.mjs";
import { withBuilders } from "../card-note.mjs";
import { releaseNotes } from "../knowledge.mjs";
import { nowLine as commitLine } from "../commit-hook.mjs";

/**
 * The team as the board has it (MP1): the board file's people, with every pool member (eng1…eng<pool>) in it, and the
 * members outside the pool only while they have something: a task (`now`), their own queued lines (`next`), or a
 * window in the registry. A finished one drops off. The PM always stays. A worker with a name of its own is on its brief's
 * card while its session is open, with no row in the file (withNamed, T1089).
 */
export function teamOf(work, p, inboxes = readInboxes(p.inbox)) {
  const pool = poolNames(poolSize(poolSource(p.data, p.config), () => {}));
  const members = readJson(stateFor(p.name) + "/sessions.json", {})?.members ?? [];
  const open = new Set(members.map(e => e.name)), briefs = briefsIn(p.tasks);
  const all = withNamed(work.people, members, { had: openedIn(p.name), inbox: (who) => inboxes[who], say: (codes, commit) => {
    const brief = { id: codes.join(" · "), title: briefTitle(briefs(codes[0]) ?? "") || "started" };
    return commit ? commitLine(brief, commit) : `${brief.id}: ${brief.title}`;
  } });
  const name = (x) => x.who.split(" ")[0];
  const people = all.filter(x => name(x) === "PM" || pool.includes(name(x)) || x.now || x.next?.length || open.has(name(x)));
  const have = new Set(people.map(name));
  return { ...work, people: [...people, ...pool.filter(n => !have.has(n)).map(who => ({ who }))] };
}

/** The machine file, read fresh each time (it's small): a project registered while the board runs shows without a restart.
 *  One that holds no settings (T975: `null`, a list) counts as none, as one that can't be read does. */
export const machine = () => { const m = readJson(MACHINE_FILE, {}); return m && typeof m === "object" && !Array.isArray(m) ? m : {}; };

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

/**
 * Done groups (`doneGroups`, T535's field) with `notes` filled in (T536): the slug a group's version's release notes
 * open by ("releases/v0.38.0", for /api/knowledge) when project `p` has that file; a group with no version, or no
 * file, is left as it is.
 */
export const withNotes = (p, groups) => (groups ?? []).map(g => { const notes = g?.version ? releaseNotes(p, g.version) : ""; return notes ? { ...g, notes } : g; });
/** The ideas' part of the state (T535, ideasOf) with its Done groups' notes filled in (T536). */
export const withIdeaNotes = (p, part) => ({ ...part, doneGroups: withNotes(p, part.doneGroups) });

/** The pages the designer has answered as studies (T1026), by name: one with an outcome (`outcomes`), and one a mark of
 *  ideas.json (`marks`) is on or gives a verdict on. */
export const answeredStudies = (outcomes, marks) => [...Object.keys(outcomes),
  ...Object.entries(marks ?? {}).flatMap(([id, m]) => [id.startsWith("study:") ? id.slice(6) : "", m?.verdict?.study]).filter(n => typeof n === "string" && n)];

/** The board's studies (T400): { studies, studiesArchived, studiesDecided }, split by the project's archive and (T406) its
 *  outcomes: the open ones, the archived, and the ones Go ahead or Drop decided; only this project's (T403). */
export function studiesOf(p, looks = { decide: [], look: [], run: [], ...readJson(p.queue, {}) }.look) {
  const outcomes = readOutcomes(p.data);
  // one a Drop left in the project's own folder is listed no more (T1028)
  const gone = droppedStays(p.data);
  const { studies, archived, decided } = splitArchived(studiesIndex({ looks, known: answeredStudies(outcomes, readJson(`${p.data}/ideas.json`, {})), projects: projects(), project: p.name }).filter(s => !gone.has(s.name)), readArchived(p.data), outcomes);
  return { studies, studiesArchived: archived, studiesDecided: decided };
}

/** The registered projects that have a config, as { name, root }: none while the machine's list of them isn't one (T975). */
export function projects() {
  const listed = machine().projects;
  return (Array.isArray(listed) ? listed : []).filter(p => fs.existsSync(`${p}/.ringmaster/config.json`)).map(root => ({ name: projectPaths(root).name, root })).filter(wellNamed);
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
function forYou(p, readOnly) {
  const queue = { decide: [], look: [], run: [], ...readJson(p.queue, {}) };
  const seen = stateFor(p.name) + "/look-screenshots.json";
  const shots = (Array.isArray(queue.look) ? queue.look : []).map(l => lookAt(String(l.screenshot ?? ""), p.project));
  const key = [p.queue, p.answers, seen, viewedFile(p.name), stateFor(p.name) + "/held-merges.json", ...shots].map(stamp).join(",") + "|" + shots.join(",") + (readOnly ? "|read-only" : ""); // its count tidied nothing (T912)
  const had = stacks.get(p.project);
  if (had?.key === key) return had.n;
  const answers = readJson(p.answers, {}), bad = gateFor(p, queue);
  const open = (l) => (Array.isArray(l) ? l : []).filter(x => !(x.id in answers));
  const decides = open(queue.decide), looks = open(queue.look).filter(l => !(l.id in bad)), runs = open(queue.run);
  const ids = new Set(decides.map(d => d.id)), paired = new Set();
  const alone = looks.filter(l => { if (l.for && ids.has(l.for) && !paired.has(l.for)) { paired.add(l.for); return false; } return true; });
  const viewed = readOnly ? readViewed(p.name) : pruneViewed(p, queue); // read-only, its file isn't tidied (T912)
  const n = [...decides.filter(d => !paired.has(d.id)), ...looks, ...runs].filter(x => !isViewed(viewed, x)).length;
  stacks.set(p.project, { key, n });
  return n;
}

/**
 * The alarms the board shows (T296): the watchdog's (watch.json) and the PM's own (context-warning.mjs), less those the
 * designer said Not now to (queue-lib.mjs notDismissed; core/board/actions.mjs "dismiss" writes them). For you's
 * warning cards (through readState's `watch`) and alerts()'s red mark read this one list, so a dismissal clears both at
 * the board's next poll, not at the watchdog's next pass.
 */
function shownAlarms(p, watch = readJson(p.watch, null)) {
  return notDismissed([...(watch?.runs ?? []), ...contextRuns(stateFor(p.name))], readJson(p.dismissed, []));
}

/**
 * A project's alert marks for the switcher. Waiting (the blue mark, T76/T95) is the items in its For you stack the
 * designer hasn't viewed (T252, D-T252: Decide, Look and Run slots not yet answered, a look that passes the gate and
 * answers a decide in one slot with it; forYou). Only for another project: the shown one's stack is on the page
 * (`stack: false`, 0). A member waiting on the designer (a question unanswered 15 minutes, or at a permission prompt)
 * no longer lights it: that isn't a For you card. Blocked (the red mark) is the people blocked plus the alarms shown
 * (shownAlarms: not the dismissed ones).
 */
export function alerts(root, { stack = true, readOnly = false } = {}) {
  try {
    const p = projectPaths(root), lines = inbox(p.inbox);
    const waiting = stack ? forYou(p, readOnly) : 0;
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
    if (pmVitals(p, { usage: false })?.state === "working") return true;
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
  const v = {}, bases = [];
  let lines = [];
  try { lines = git("config", "--get-regexp", String.raw`^branch\..*\.ringmasterbase$`).split("\n").filter(Boolean); } catch {}
  for (const l of lines) {
    const m = /^branch\.(.+)\.ringmasterbase\s+(\S+)$/i.exec(l.trim());
    if (m) bases.push([m[1], m[2]]);
  }
  // every base at once (T912: one git each took most of a second after a restart)
  let open = new Set();
  if (bases.length) try { open = new Set(git("for-each-ref", "--no-merged=refs/heads/main", "--format=%(refname)", ...new Set(bases.map(([, base]) => `refs/heads/${base}`))).split("\n")); } catch {}
  for (const [branch, base] of bases) if (open.has(`refs/heads/${base}`)) v[branch] = base;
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

export { openItems };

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

const gits = new Map();
const gitOf = (root) => { if (!gits.has(root)) gits.set(root, gitFor(root)); return gits.get(root); };
/** The categories (T213) and each Queued or In progress card's, by its code: the label's menu and its value. */
function categoriesOf(p, next, taken) {
  const of = {};
  const started = Array.isArray(taken) ? taken : [];
  // by the card's real code (cardCode, T581): one taken under a sentence keeps its category under its `was`
  for (const x of [...started, ...next]) if (x?.id && x.category) of[cardCode(x) ?? x.id] = x.category;
  // the started cards a pick can change (the category action's own test, which finds them by code too): a
  // hand-assigned card isn't one
  const open = started.filter(t => t?.id && !t.closed && !t.finished).map(t => cardCode(t) ?? t.id);
  return { list: readCategories(p.data), of, open };
}

/** Done lines looked up in git between two turns of the loop. */
const WARM_LINES = 10;
/**
 * Does ahead what makes a project's first state slow (T912), a piece at a time with the loop free in between: what git
 * answers about its history, branches and looks, and its workers, each kept by its own reader. Writes
 * nothing `readOnly`, and else no more than readState. A piece that fails is left to readState. `run(name, piece)` runs each piece.
 */
export async function warmUp(root, { run = (_name, fn) => fn(), readOnly = false } = {}) {
  const p = projectPaths(root), git = gitOf(root), done = readBoard(p.board).done ?? [];
  const pieces = [
    ["pool", () => poolSlots(p, poolSize(poolSource(p.data, p.config), () => {}), {})],
    ["looks", () => gateFor(p, { decide: [], look: [], run: [], ...readJson(p.queue, {}) })],
    ["stacks", () => stackedBranches(root)],
    ["merges", () => git.merges()],
    ["main log", () => git.mainLog()],
    ...Array.from({ length: Math.ceil(done.length / WARM_LINES) }, (_, i) => ["done lines", () => completed(done.slice(i * WARM_LINES, (i + 1) * WARM_LINES), git)]),
    ...projects().flatMap(x => [["alerts", () => alerts(x.root, { stack: x.name !== p.name, readOnly })], ["working", () => working(x.root)]]),
    ["PM", () => pmVitals(p)], // starts reading its cost, which the first state goes without: the next pulse has it
  ];
  for (const [name, piece] of pieces) {
    await new Promise(go => setImmediate(go));
    try { run(name, piece); } catch {}
  }
  await poolAnswered(p);
}

/** Lifts the Done of the ideas that something brought back (ideasOf's `back`), so they stay Active once that is over: a look
 *  answered or withdrawn since would else put one back in Done, which only the designer does (T1027); one with no Done
 *  mark was in Done by the rules before it. A Done, Park or Drop pressed since stands. A held lock or a failure never stops
 *  the board's look: the next one does it. */
function keepBack(p, back = []) {
  if (!back.length) return;
  try {
    withQueueLock(p.data, () => {
      const marks = marksOf(p), at = new Date().toISOString(), due = back.filter(({ id, done }) => (marks[id]?.done?.at ?? null) === done && (done || !(marks[id]?.parked || marks[id]?.dropped)));
      if (due.length) writeJson(ideasFile(p), { ...marks, ...Object.fromEntries(due.map(({ id }) => { const { done: _d, ...rest } = marks[id] ?? {}; return [id, { ...rest, back: at }]; })) });
    });
  } catch {}
}

/** The last runs in a project's record of its jobs (heavy-times.jsonl): its end, as the whole file is megabytes. */
const RUNS_BYTES = 512 << 10;
function latestRuns(name) {
  let fd;
  try {
    fd = fs.openSync(path.join(stateFor(name), "heavy-times.jsonl"), "r");
    const { size } = fs.fstatSync(fd), from = Math.max(0, size - RUNS_BYTES), b = Buffer.alloc(size - from);
    return b.toString("utf8", 0, fs.readSync(fd, b, 0, b.length, from)).split("\n").slice(from ? 1 : 0)
      .flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
const usuals = new Map();
/** How long a running job usually takes, asked once a job: a run that ends beside it doesn't move its time. */
function usualOf(j) {
  const key = [j.project, j.pid, j.startedAt].join("\0");
  if (!usuals.has(key)) {
    if (usuals.size > 200) usuals.clear();
    usuals.set(key, usualSecs(latestRuns(j.project), j));
  }
  return usuals.get(key);
}
const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
/**
 * Every project's jobs on this board's PC (T1062), from core/heavy.mjs's cards, with whose each is. It only reads: heavy's
 * own jobs() takes a dead job's card down. A project with a PC of its own has its jobs there, not on this one.
 * @returns {import("./now-line").PcJob[]}
 */
export function pcJobs(p, known = projects(), dir = path.join(process.env.HEAVY_LOCK_DIR || `/tmp/claude-${process.getuid?.()}`, "heavy-jobs")) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const real = (d) => { try { return fs.realpathSync(d); } catch { return d && path.resolve(d); } }; // a job names its folder as git does
  const owners = known.map(x => { const q = projectPaths(x.root); return { name: q.name, root: real(x.root), team: real(q.team), pc: q.config?.heavy?.pc ?? "" }; });
  const pc = p.config?.heavy?.pc ?? "", under = (tree, d) => !!d && (tree === d || tree.startsWith(d + path.sep));
  return names.flatMap((n) => {
    const pid = Number(/^(\d+)\.json$/.exec(n)?.[1]), j = pid ? readJson(path.join(dir, n), null) : null;
    if (typeof j?.tree !== "string" || j.machine !== "pc" || !running(pid)) return [];
    const of = owners.find(o => under(j.tree, o.team)) ?? owners.find(o => under(j.tree, o.root));
    if (of && of.pc !== pc) return [];
    // `since` is its card's last change, so a wait that goes on in the PC's line would start over: it began with its card
    const began = Math.min(fs.statSync(path.join(dir, n), { throwIfNoEntry: false })?.birthtimeMs || Infinity, Date.parse(j.since) || Infinity);
    const main = of?.root === j.tree, job = { ...j, ...(Number.isFinite(began) ? { since: localIso(new Date(began)) } : {}), pid, project: of?.name ?? null, main, ...(of && !main && under(j.tree, of.team) ? { member: path.relative(of.team, j.tree).split(path.sep)[0] } : {}) };
    return [{ ...job, usual: of && j.startedAt ? usualOf(job) : null }];
  });
}
/** `start`: when the first run of the landing that began at `at` started on the PC, moved on by what its later runs waited
 *  there, so its clock leaves every wait out; `end`: when its last run ended. By the record of the project's runs, each
 *  written at its end, with how long it ran apart from its waits. Undefined while it has none. */
export function runsSince(runs, at) {
  const [first, ...rest] = runs.filter(r => /^landing\b/.test(r.label ?? "") && Date.parse(r.at) > Date.parse(at));
  const waited = rest.reduce((n, r) => n + (r.waitSecs ?? 0), 0);
  return first && { start: new Date(Date.parse(first.at) + (waited - (first.runSecs ?? first.secs ?? 0)) * 1000).toISOString(), end: (rest.at(-1) ?? first).at };
}
const begun = new Map();
/** The same for a project's landing, its record read once for each of its steps and runs (`pid`: the run going). */
function landingRuns(name, { at, stepAt }, pid) {
  const key = [at, stepAt, pid].join("\0");
  if (begun.get(name)?.key !== key) {
    const runs = runsSince(latestRuns(name), at);
    if (!runs) return undefined;
    begun.set(name, { key, runs });
  }
  return begun.get(name).runs;
}
/** The landing (landing.json) with its clock from when its first tests started on the PC, through all its steps, and its
 *  step's from when that step's did: no wait there, before or between them, is time over. While it waits, or when that start isn't
 *  known, it has no usual time to be over (T1062). For all that shows the clock. `runs`: runsSince's answer. */
export function fromItsStart(landing, jobs, runs = () => undefined) {
  if (landing?.state !== "running") return landing;
  const own = jobs.filter(isLanding), run = own.find(j => j.startedAt), started = run?.startedAt, later = Date.parse(landing.stepAt) > Date.parse(landing.at);
  const past = later || !own.length ? runs((run ?? own[0])?.pid) : { start: started };
  let first = past?.start;
  // the run going waited too, and isn't in the record yet: since its step began, or the run before it ended. Its card can't
  // say, its times are written again as it starts
  if (later && past && run) first = new Date(Date.parse(first) + Math.max(0, Date.parse(started) - Math.max(Date.parse(landing.stepAt), Date.parse(past.end)))).toISOString();
  const at = first ?? landing.at, step = later ? landing.stepAt : at;
  const waits = own.length > 0 && !started;
  return { ...landing, at, stepAt: started && Date.parse(started) > Date.parse(step) ? started : step,
    ...(waits || (later && !first) ? { about: null } : {}), ...(waits ? { stepAbout: null } : {}) };
}

/** The cards whose Good or Merge waits for the PM's turn to end (T1080), each with when it was pressed: { code: at }, of
 *  `codes`, from the acts the doorbell holds (`pending`, bell-pending.json: [{ act: { branch?, id, answers }, at }]). One
 *  whose answer has changed, was taken back or is cleared since (`given`: the board's answers) is no approval any more. The
 *  act's id or branch names the card; the title of its item (`items`, the queue's) only when they don't, since a title
 *  may mention other cards. Anything in it that can't be read is no card's. */
export function goingCards(pending, items, codes, given) {
  const out = {};
  for (const e of Array.isArray(pending) ? pending : []) {
    const act = e?.act, said = Array.isArray(act?.answers) ? act.answers : [];
    if (!said.some(a => a?.[1] === "Good" || a?.[1] === "Merge") || !Number.isFinite(Date.parse(e.at))) continue;
    if (!said.every(a => String(given?.[a?.[0]] ?? "").trim() === a?.[1])) continue;
    const own = codes.filter(c => namesCode({ id: act.id, branch: act.branch }, c)), title = items.find(i => i?.id === act.id)?.title;
    for (const c of own.length ? own : codes.filter(c => namesCode({ title }, c))) out[c] ??= e.at;
  }
  return out;
}

/** The whole board for the project at `root`. Numbers new cards first (the server is the files' one writer), unless
 *  `readOnly`: then nothing is written and the numbers hold for this look only. What takes long to find is given as last
 *  known, and `later` is called when its new answer differs (T912). */
export function readState(root, { readOnly = false, later } = {}) {
  const p = projectPaths(root);
  // a Make an idea reply the doorbell saved becomes its idea (T105), a Make a task reply its queued card (T251, rung to
  // the PM as a queued card), before anything is read
  if (!readOnly) settleIdeas(p, undefined, lines => bell(p, ...lines));
  const { ids, todo, next } = numberAll(p, { write: !readOnly });
  const queue = { decide: [], look: [], run: [], ...readJson(p.queue, {}) };
  // a look that fails the gate (core/looks.mjs gateFor, the PM guard's rule too) isn't shown: the board says why instead
  const bad = gateFor(p, queue), asked = { ...queue };
  if (Object.keys(bad).length) { queue.hidden = bad; queue.look = queue.look.filter(l => !(l.id in bad)); }
  // each merge card's PR (T321)
  Object.assign(queue, withPrs(queue, stateFor(p.name)));
  const inboxes = readInboxes(p.inbox); // read once, for the team, the stages and what each held card waits for
  const board = readBoard(p.board), work = teamOf(board, p, inboxes);
  const pool = poolSize(poolSource(p.data, p.config), () => {});
  const taken = readJson(p.taken, []);
  const completed = completedFor(p, gitOf(root), ids.done);
  // PRs and releases per day, week and month (T321), shown in Releases
  const prs = prsFor(p, stateFor(p.name), (completed.releases ?? []).map(r => r.date));
  if (prs) completed.prs = prs;
  // the release plan (T44), and its caution past 10 unreleased lines (T635: the map's Release count, amber; no
  // longer a warning in Your work), with the "Prep next release" ask it remembers (T61)
  const releases = releasesFor(p, gitOf(root), completed.lines);
  const warning = releaseWarning(releases, askedFor(releases, readAsked(stateFor(p.name))));
  const sync = readJson(HARNESS + "/sync.json", null);
  const answers = readJson(p.answers, {});
  const watched = readJson(p.watch, null), runs = shownAlarms(p, watched);
  const watch = watched || runs.length ? { ...watched, runs } : watched;
  const sessions = readJson(stateFor(p.name) + "/sessions.json", {}) ?? {};
  const landingState = readJson(`${stateFor(p.name)}/landing.json`, null), heldMerges = [].concat(readJson(`${stateFor(p.name)}/held-merges.json`, []) ?? []);
  const { titles, ...progress } = progressFor(p, { inbox: inboxes, titleOf: briefTitle, held: heldMerges, landing: landingState, work, queue, answers, next, taken, registry: sessions.members ?? [], git: gitOf(root) });
  // the approvals that wait for the PM's turn to end, for the card's status line (T1080)
  const going = goingCards(readJson(`${stateFor(p.name)}/bell-pending.json`, []), [asked.decide, asked.look].flatMap(l => Array.isArray(l) ? l : []), Object.keys(progress.stages), answers);
  for (const [code, at] of Object.entries(going)) progress.facts[code] = { ...progress.facts[code], going: at };
  // what each member in progress waits on (T187), and the alerts silenced now
  const codes = progress.members ?? {};
  const lines = inbox(p.inbox);
  const open = openItems(queue, answers);
  const waiting = waitsOf(work.people, { inbox: lines, watch, codes, open, parked: parkedItems(queue, answers, readJson(stateFor(p.name) + "/parked-answers.json", {})), stacks: stacksFor(stackedBranches(root), watch, codes) });
  const silences = Object.fromEntries(Object.entries(readRepeat(p.name)?.silences ?? {}).filter(([, t]) => t > Date.now()).map(([k, t]) => [k, new Date(t).toISOString()]));
  const questions = questionsFor(p), unqueued = readJson(`${p.data}/unqueued.json`, []), pages = studiesOf(p, queue.look);
  // each page with its card (T1026), so an idea lists the pages its cards wrote; ideasOf gets them as they were recorded
  const studies = withPageCards(pages, { todo, next, taken, unqueued, completed });
  const joins = joinsOf(p);
  const { back, ...ideas } = withIdeaNotes(p, ideasOf({ questions, todo, next, taken, unqueued, ...pages, queue, answers, progress, completed, releases, marks: readJson(`${p.data}/ideas.json`, {}), decides: decidesOf(p), joins, summaries: summaries(p) }));
  // T1031: a join that can still be taken back says so; and where the id of one that was joined leads
  for (const i of ideas.ideas) if (i.joins && !i.dropped) { const { join, error } = lastJoin(p, i); if (join && !error) i.joins.at(-1).undo = true; }
  const joined = Object.fromEntries(joins.filter(j => j.kind !== "decide").map(j => [j.from, topOf(joins, j.from)]));
  if (!readOnly) keepBack(p, back);
  const workers = workersFor(progress, sessions, watch, code => readJson(`${stateFor(p.name)}/codex/activity/${code}.json`, null));
  const slots = poolSlots(p, pool, { sessions, progress, inReview: ideas.inReview, people: work.people, inbox: lines, watch, open, waiting, workers }, later);
  const pm = pmVitals(p), pmConfig = pmConfigOf(p.data, machine());
  // An unreadable CLI config must not take down the board. A send will
  // repeat resolution and surface the error without starting a chat.
  let featurePick;
  try { featurePick = featureDefault(pm, pmConfig); } catch {}
  const jobs = pcJobs(p), down = readJson(`${stateFor(p.name)}/pc-down.json`, null)?.since;
  const landingSeen = fromItsStart(landingState, jobs.filter(j => j.project === p.name), pid => landingRuns(p.name, landingState, pid));
  const holders = holdersFor({ progress, waiting, watch, inbox: lines, landing: landingSeen, held: heldMerges, prs: readJson(`${stateFor(p.name)}/prs.json`, {}) ?? {}, reviews: reviewsByCard(stateFor(p.name)) });
  const waitFacts = { taken, questions, answers, stages: progress.stages, inbox: inboxes };
  // one card per code (T127): started cards go to In progress, the PM's line drops what a card there shows
  return oneCard({
    project: { name: p.name, root: p.project },
    projects: projects().map(x => ({ ...x, ...alerts(x.root, { stack: x.name !== p.name, readOnly }), working: working(x.root) })),
    designer: machine().designer || "the designer",
    boardTheme: machine().boardTheme ?? null,
    environments: Array.isArray(p.config.environments) ? p.config.environments : [],
    pool,
    poolSlots: slots,
    poolWhy: slots?.free ? poolWhy(next, open, waitFacts) : undefined,
    // each queued card's brief title and what it waits for (T1051): the Flow map's Queued
    queueCards: queueCards(next.filter(t => !progress.started.some(x => x.id === t.id)), open, waitFacts, titles),
    // the same titles for the cards at its other stops, the landed ones too (T1064)
    cardTitles: cardTitles(p.tasks, { titles, shown: [...progress.started, ...ideas.inReview ?? []].map(t => t.id).concat(...Object.values(progress.members), landingSeen?.cards ?? []), lines: completed.lines, busy: [...next, ...progress.started].map(t => t.id), stages: progress.stages }),
    workerHarness: workerHarnessOf(p.data),
    queue,
    answers,
    work,
    todo,
    next,
    questions,
    // the ideas joined to another, and which one each is part of now (T1031)
    joined,
    // each card's chat in brief (T451): the threads themselves come from GET /api/card-chat
    // and its builder (T452): who, its state, whether it's on the card, a Wake's price, the held notes
    cardChats: withBuilders(p, cardChats(p), { readOnly }),
    // this project's studies (T399, T403): the previews folder's pages recorded as its (or a study look on its queue
    // links), the built apps left out, and the studies kept inside it (T400); the ones this board archived apart
    ...studies,
    // the ideas (T535, core/board/ideas.mjs): read from the Brainstorms, notes and studies where they lie; park, drop and
    // pick up kept in <data>/ideas.json; each Done group's release notes (T536) when the project has that version's file
    ...ideas,
    // what a Drop deleted (T1028): a link to one says so
    dropped: droppedIds(p.data),
    droppedAlone: droppedAlone(p.data),
    // where a study's page is served: a link anywhere else names none
    previews: previewBases(),
    // the Drops going on, or that couldn't be done and why, by idea
    drops: dropsShown(p),
    ids: { last: ids.last, done: ids.done },
    inbox: lines,
    workers,
    watch,
    sync,
    release: releaseOf(sync?.commit),
    // the landing queue's line (T517, core/landing-line.mjs): "" with nothing landing
    landing: landingLine(landingSeen, heldMerges),
    landingProgress: landingProgress(landingSeen),
    // who has each card now (T570, core/board/holder.mjs): the line on its card
    holders,
    // what's happening, for the sentence over the Flow map and its stations' "Waiting for …" (T1062, core/board/now-line.mjs)
    nowLine: nowLine({ project: p.name, progress, next, inReview: ideas.inReview, waiting, holders, watch: watched, landing: landingState, held: heldMerges, isBase: gitOf(root).isBase, jobs,
      away: down ? localIso(new Date(down)) : null, asks: !!(open.length || runs.length), any: !!(next.length || todo.length || taken.length || completed.lines?.length) }),
    // how long a card usually stays at each stage (T834, core/board/estimate.mjs): the Flow map moves its cards by it
    estimates: estimatesFor(p, stateFor(p.name), taken),
    doorbell: doorbellStatus(stateFor(p.name), HARNESS),
    completed,
    releases: warning ? { ...releases, warning } : releases,
    pm, pmConfig, featureDefault: featurePick,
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
    // each question as this state shows it (T782 round 6, T803): the page sends it back with the answer. From the queue
    // with its hidden looks: the server reads them too, and a decide's commit can be its look's
    cardRevs: shownRevs(asked, { next, taken, todo }, p.ledger),
    at: new Date().toISOString(),
  });
}
