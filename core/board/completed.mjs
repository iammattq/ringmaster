// The Completed tab: each `done` line placed in the release it shipped in, and the releases'
// stats.
//   1. A line naming a real commit goes in the first `v*` tag that contains it ("by hash").
//   2. Any other line, including a commit in no tag, goes under the nearest known release line above it
//      ("by position"). The list is newest first. Above every release line it stays unreleased.
//   3. A release whose deploy failed (<data>/releases/not-shipped.json, `replacedBy`) hands its lines to the one that
//      replaced it.
// A release no line was placed in folds into the next newer one, which reads "<tag> and earlier".
// A line whose task has stats (<data>/stats/<ID>.json, core/stats.mjs) carries them; each release, and the lines not
// released yet, total them, counting a task once, at its newest line.
// The designer's decisions (decided.md, T42) are placed by time: each in the first release tagged at or after it was
// answered (its time from the board's bell line, else the ledger's date), after the newest release: not released. Each
// release, and the lines not released, count them by how they stood to the PM's rec (with, against, own; none: no rec).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { isLookNote, isUnknown, readLedger } from "../ledger.mjs";
import { marked } from "../memo.mjs";
import { readJson } from "../queue-lib.mjs";
import { refStamp } from "../ref-stamp.mjs";
import { taskIds } from "../stats.mjs";
import { readBoard } from "./normalize.mjs";

/** Git, for one project; the tests pass their own. */
export function gitFor(root) {
  const git = (...a) => { try { return execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
  const bases = new Map(), firstTag = new Map(), commits = new Set(), had = marked();
  // asked again only once a ref here moved (T880); the mark is read before git, so a move meanwhile is asked again
  const ask = (key, fn) => had(key, refStamp(root), fn);
  // a run's lines; undefined when git failed, so it isn't kept
  const lines = (out) => out?.split("\n").filter(Boolean);
  return {
    /** The release tags, oldest first: [{ tag, date, at }] (at: the tag's time, ISO). */
    tags: () => ask("tags", () => lines(git("for-each-ref", "--sort=creatordate", "--format=%(refname:short)%09%(creatordate:short)%09%(creatordate:iso-strict)", "refs/tags/v*"))
      ?.map(l => { const [tag, date, at] = l.split("\t"); return { tag, date: date || null, ...(at ? { at } : {}) }; })) ?? [],
    /** Main's merge commit subjects, newest first (progress.mjs: a merge naming a card's code is its Merged stage). */
    merges: () => ask("merges", () => lines(git("log", "--merges", "--format=%s", "-n", "2000", "main") ?? git("log", "--merges", "--format=%s", "-n", "2000"))) ?? [],
    /** Main's own line, newest first (first parent: a branch's commits come in with their merge): [{ hash, subject }].
     *  release.mjs finds the commit a version's Cut tags in it. */
    mainLog: () => ask("mainLog", () => lines(git("log", "--first-parent", "--format=%H%x09%s", "-n", "2000", "main"))
      ?.map(l => { const i = l.indexOf("\t"); return { hash: l.slice(0, i), subject: l.slice(i + 1) }; })) ?? [],
    /** Whether a hex token names a commit here. A yes is kept; a no is asked again once a ref moved, or a
     *  minute on (a fetched commit moves none). */
    isCommit: (h) => {
      if (commits.has(h)) return true;
      const yes = ask(`commit ${h}`, () => git("cat-file", "-e", `${h}^{commit}`) !== null);
      if (yes) commits.add(h);
      return yes;
    },
    /** The first release tag containing a commit, or null. A tagged answer is kept; a commit can be tagged later. */
    firstTag: (h) => {
      if (firstTag.has(h)) return firstTag.get(h);
      const t = ask(`tag ${h}`, () => { const l = lines(git("tag", "--contains", h, "--sort=v:refname", "--list", "v*")); return l && (l[0] ?? null); }) ?? null;
      if (t) firstTag.set(h, t);
      return t;
    },
    /** Whether commit `a` is in `b`'s history. Kept once git has both: neither's history changes. */
    isBase: (a, b) => {
      const key = `${a} ${b}`;
      if (!bases.has(key)) {
        const at = git("merge-base", a, b);
        if (at === null) return false;
        bases.set(key, at === a);
      }
      return bases.get(key);
    },
  };
}

const vkey = (t) => t.replace(/^v/, "").split(/[.-]/).map(n => n.padStart(6, "0")).join(".");
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const localDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** Whether a decision answered at `d` ({ at?, date }) came no later than a tag ({ at?, date }): by time when both have
 *  one, else by day. */
const notAfter = (d, t) => (d.at && t.at ? Date.parse(d.at) <= Date.parse(t.at) : (d.at ? localDay(d.at) : d.date) <= (t.at ? localDay(t.at) : t.date ?? ""));
const countOf = (ds) => { const c = { with: 0, against: 0, own: 0, none: 0 }; for (const d of ds) c[d.bucket ?? "none"]++; return c; };

/**
 * @param {string[]} done  the board's `done`, newest first
 * @param {{ tags: () => {tag: string, date: string|null}[], isCommit: (h: string) => boolean, firstTag: (h: string) => string|null }} git
 * @param {{ ids?: Record<string, string>, notShipped?: { version: string, replacedBy?: string }[], stats?: Record<string, any>, decisions?: { id: string, date: string, at?: string, bucket?: string }[] }} [o]
 */
export function completed(done, git, { ids = {}, notShipped = [], stats = {}, decisions = [] } = {}) {
  const tags = git.tags();
  const known = new Set(tags.map(t => t.tag));
  const replaced = new Map(notShipped.filter(n => n.replacedBy).map(n => [`v${n.version}`.replace(/^vv/, "v"), `v${n.replacedBy}`.replace(/^vv/, "v")]));
  const ship = (t) => { let x = t, n = 0; while (x && replaced.has(x) && n++ < 10) x = replaced.get(x); return x; };
  const lines = [];
  // the harness closing a window is housekeeping, not a feature or fix: old lines of it stay out of the release notes
  done = done.filter(t => !/^\S+'s window closed( by the harness\b|$)/.test(t.trim()));
  let above = null; // the release line nearest above, walking down the newest-first list
  for (const text of done) {
    const rel = /^(v\d+\.\d+\.\d+)\b/.exec(text.trim())?.[1];
    if (rel && known.has(rel)) above = rel;
    const hash = (text.match(/\b[0-9a-f]{7,40}\b/g) ?? []).find(h => /[a-f]/.test(h) && git.isCommit(h));
    const tag = hash && git.firstTag(hash);
    const release = ship(tag ?? above);
    const by = tag ? "hash" : "position";
    const task = taskIds(text).find(t => stats[t]);
    lines.push({ text, ...(ids[text] ? { id: ids[text] } : {}), ...(hash ? { hash } : {}), release, by: release ? by : "none", ...(task ? { stats: stats[task] } : {}) });
  }
  // The groups, newest first. A tag no line was placed in folds into the next newer tag that has lines: lines placed by
  // position under a release line may have shipped in any tag back to the previous release line, so that group reads
  // "<tag> and earlier" and lists the tags it holds. Tags older than the oldest group with lines aren't shown.
  const counts = new Map();
  for (const l of lines) if (l.release) counts.set(l.release, (counts.get(l.release) ?? 0) + 1);
  const shipped = tags.filter(t => !replaced.has(t.tag)).sort((a, b) => vkey(a.tag).localeCompare(vkey(b.tag)));
  const groups = [];
  let held = [];
  for (const t of shipped) {
    if (!counts.has(t.tag)) { held.push(t.tag); continue; }
    groups.push({ t, includes: groups.length ? held : [] });
    held = [];
  }
  // tags newer than the newest group with lines: shown, empty
  for (const tag of held) if (groups.length) groups.push({ t: shipped.find(x => x.tag === tag), includes: [] });
  // each task's stats count once, in the group of its newest line
  const counted = new Set(), totals = new Map();
  for (const l of lines) {
    if (!l.stats || counted.has(l.stats.id)) continue;
    counted.add(l.stats.id);
    const key = l.release ?? "", t = totals.get(key) ?? { tasks: 0, wallMs: 0, activeMs: 0, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, cost: 0, costUnknown: 0 };
    t.tasks++; t.wallMs += l.stats.wallMs ?? 0; t.activeMs += l.stats.activeMs ?? 0;
    for (const k of Object.keys(t.tokens)) t.tokens[k] += l.stats.tokens?.[k] ?? 0;
    if (typeof l.stats.cost === "number") t.cost = Math.round((t.cost + l.stats.cost) * 1e6) / 1e6; else t.costUnknown++;
    totals.set(key, t);
  }
  const totalOf = (tags) => {
    const ts = tags.map(x => totals.get(x)).filter(Boolean);
    if (!ts.length) return null;
    return ts.reduce((a, b) => ({ tasks: a.tasks + b.tasks, wallMs: a.wallMs + b.wallMs, activeMs: a.activeMs + b.activeMs,
      tokens: Object.fromEntries(Object.keys(a.tokens).map(k => [k, a.tokens[k] + b.tokens[k]])), cost: Math.round((a.cost + b.cost) * 1e6) / 1e6, costUnknown: a.costUnknown + b.costUnknown }));
  };
  // each decision in the oldest shipped release tagged at or after its answer; past the newest, not released
  const placedDecisions = decisions.map(d => ({ ...d, release: shipped.find(t => notAfter(d, t))?.tag ?? null }));
  const decisionsOf = (tags) => { const ds = placedDecisions.filter(d => tags.includes(d.release ?? "")); return ds.length ? countOf(ds) : null; };
  const releases = groups.map((g, i) => ({
    tag: g.t.tag, date: g.t.date,
    ...(g.includes.length ? { label: `${g.t.tag} and earlier`, includes: g.includes } : {}),
    count: counts.get(g.t.tag) ?? 0,
    gapDays: i > 0 && groups[i - 1].t.date && g.t.date ? days(groups[i - 1].t.date, g.t.date) : null,
    ...(t => (t ? { totals: t } : {}))(totalOf([g.t.tag, ...g.includes])),
    ...(c => (c ? { decisions: c } : {}))(decisionsOf([g.t.tag, ...g.includes])),
  })).reverse();
  // a decision in a tag older than every group shown isn't shown either
  const shown = new Set(["", ...groups.flatMap(g => [g.t.tag, ...g.includes])]);
  // the overall stats count every release that shipped, from the oldest shown
  const span = groups.length ? shipped.slice(shipped.indexOf(groups[0].t)) : [];
  const allGaps = span.slice(1).map((t, i) => (span[i].date && t.date ? days(span[i].date, t.date) : null)).filter(g => g !== null);
  const unreleased = lines.filter(l => !l.release).length;
  const unreleasedTotals = totalOf([""]), unreleasedDecisions = decisionsOf([""]);
  return {
    releases, lines, ...(unreleasedTotals ? { unreleasedTotals } : {}),
    decisions: placedDecisions.filter(d => shown.has(d.release ?? "")), ...(unreleasedDecisions ? { unreleasedDecisions } : {}),
    stats: {
      releases: span.length,
      averageGapDays: allGaps.length ? Math.round((allGaps.reduce((a, b) => a + b, 0) / allGaps.length) * 10) / 10 : null,
      unreleased, placed: lines.length - unreleased, total: lines.length,
    },
  };
}

/** The Completed tab for a project (paths from projectPaths). */
export function completedFor(p, git = gitFor(p.project), ids = {}) {
  const work = readBoard(p.board);
  return completed(work.done ?? [], git, { ids, notShipped: readJson(p.data + "/releases/not-shipped.json", []), stats: readStats(p.data + "/stats"), decisions: readDecisions(p.ledger, p.bell) });
}

/** The designer's decisions, oldest first: each ledger line answered (a backfilled "answer unknown" isn't one), with
 *  its time from the newest bell answer line for its ID when there is one. */
export function readDecisions(ledger, bell) {
  const at = new Map();
  let text = "";
  try { text = fs.readFileSync(bell, "utf8"); } catch {}
  for (const raw of text.split("\n")) {
    try { const l = JSON.parse(raw); if (l.kind === "answer" && l.id && l.at) at.set(l.id, l.at); } catch {}
  }
  return readLedger(ledger).flatMap(s => s.entries.filter(e => !isUnknown(e) && !isLookNote(e)).map(e => ({
    id: e.id, date: e.date, title: e.title, answer: e.answer,
    ...(e.rec ? { rec: e.rec } : {}), ...(e.bucket ? { bucket: e.bucket } : {}), ...(at.has(e.id) ? { at: at.get(e.id) } : {}),
  }))).sort((a, b) => (a.at ?? a.date).localeCompare(b.at ?? b.date));
}

/** The task stats core/stats.mjs kept, by task ID. */
export function readStats(dir) {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".json")); } catch {}
  for (const f of files) { const s = readJson(`${dir}/${f}`, null); if (s?.id) out[s.id] = s; }
  return out;
}
