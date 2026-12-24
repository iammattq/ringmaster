#!/usr/bin/env node
// Release planning (T44, D318, D319): the PM forecasts releases, the board warns past 10 (T197), the designer says go.
//
// Unreleased: the done lines Completed hasn't placed in a release (core/board/completed.mjs: since the newest v* tag),
// release lines ("v0.3.1 live …") left out. Each is a feature, a fix ("Fix: …") or breaking ("Breaking: …"), and the
// next version follows D278: in v0, any breaking change or feature makes a minor, fixes only a patch; from v1, strict
// semver (breaking: major, feature: minor, fix: patch). With no tag yet the base is 0.0.0, so the first release is v0.1.0.
//
// The plan, <data>/releases.json: [{ version, items, notes, status: planned|ready|tagged, at? }]. Items are task IDs
// (T44, AQ1), done-line card numbers (F12) or commit hashes; an item names a done line when the line names it, so a
// task still in progress can be planned before its line exists. A planned version's number is a forecast: every
// `plan` renumbers the planned ones from their items; `ready` freezes one.
//
//   ringmaster release status                    the unreleased lines, the plan, the warning
//   ringmaster release plan                      put every unplanned unreleased line in a planned version (about 10 each);
//                                                 after any plan, the first version readies itself once its work has
//                                                 all landed and it's full or was planned ahead (readyPlan)
//   ringmaster release plan <v> <item…> [--notes "<text>"]   put items in planned version <v> (a new one at the end if
//                                                 there's none by that name), out of any other planned one; a ready
//                                                 <v> (not releasing) takes landed items that keep its number, with
//                                                 new notes and tag command (T286)
//   ringmaster release unplan <v> <item…>        take items out of planned version <v> (T627): a landed one is unplanned
//                                                 until the next plan puts it in the last planned version
//   ringmaster release ready <v>                 freeze <v> (a held-open one too: no longer held); the board's release box
//                                                 reads it ready, and its Release… is the designer's go (T636: no "Cut <v>"
//                                                 item in Your work). In a project with a public copy whose commit holds
//                                                 mac-install.yml (T511), ready waits on a Mac run on the dev repo first
//                                                 (postCut); the check-in says when that run passes or fails
//   ringmaster release tagged <v>                once the tag exists: mark <v> tagged, write its metrics snapshot (T181), add its release line to done,
//                                                 take any "Cut <v>" left from before T636 and its answer off Your work; its notes go in the
//                                                 knowledge base (T536, writeNotes: knowledge/releases/<v>.md and the
//                                                 index; a second run rewrites the same file); then the landing queue
//                                                 starts again for the cards that waited for a release (T658)
//   ringmaster release notes <v> [<project>]     <v>'s notes file written again from the record (after a done line was reworded)
//   ringmaster release notes --backfill [<project>]   a notes file for each tagged version in the plan that has none,
//                                                 then the index; prints what it wrote, and the versions with no lines
//                                                 on record (their file says so)
//   ringmaster release redate <v> [--with-next] [--recount]   tagged <v>'s `at` from its tag (T347), its PM-cost window
//                                                 banked again and metrics/<v>.json rewritten; --with-next: the next
//                                                 tagged version too, whose window starts at <v>'s `at`; without it, a
//                                                 stale next is named. --recount (T638): rebuild the named versions even
//                                                 when their windows match (agy's lines added since, T631), each one's
//                                                 PM turns, tokens and $ printed before → after
//   ringmaster release review <v> [--close]       CodeRabbit once per release (T515, core/pr.mjs releaseReview): the
//                                                 release's diff since the tag before it as one PR on the dev repo,
//                                                 "@coderabbitai full review" asked on it; its findings make one cleanup
//                                                 card; --close closes it and deletes its two branches
//   ringmaster release publish <v> [--dry] [--finish]   the tag's snapshot to the config's publicRepo through a release
//                                                 PR (T304, T309, core/publish.mjs): the first run opens release/<v>'s PR
//                                                 to main; a rerun (or --finish, which never opens one) reads its checks
//                                                 and, green, merges, tags and makes the GitHub release; the tag command
//                                                 runs it
//   ringmaster release deploy <v>                run the config's `deploy` for tagged <v> in a worktree at the tag (T216,
//                                                 core/deploy.mjs), then stamp deployed or deploy-failed itself
//   ringmaster release deployed <v>              once the deploy command ran (T170): stamp deployedAt on tagged <v>
//   ringmaster release deploy-failed <v> "<why>" it failed: stamp deployFailed { at, why }; the board's Deploy comes back
// The board's Release (T87) is the go on the cut (cutPlan: the next version at what has landed, unlanded items moved
// on): goPlan readies it with `go` and the PM is rung to tag. Nothing here tags or pushes on its own: the designer says go
// (D319), and the tag command the go carries runs `release publish` (T304) for a project with a public repository.
// Keep adding on the dialog (T307, D-T307: holdPlan) holds the next version open: back to planned with `held` (when),
// no longer ready; new lines plan into it however full, and plan never readies it: the designer's Release does,
// or `release ready` (Prep next release asks the PM for that).
import { withAnswerLock } from "./answer-lock.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { completedFor, gitFor } from "./board/completed.mjs";
import { finalCodes } from "./board/progress.mjs";
import { isMain, readJson, stateFile, writeJson, writeState } from "./queue-lib.mjs";
import { dropPrepBranch, holdsMac, MAC_FILE, MAC_RUNS, macExpired, macLost, macRun, startMacRun } from "./publish.mjs";
import { devOf, releaseReview } from "./pr.mjs";
import { macDown, releasingWords } from "./board/release-words.mjs";
export { macDown, releasingWords };
import { logPm, pmLogFile } from "./pm-log.mjs";
import { projectPaths } from "./paths.mjs";
import { taskIds } from "./stats.mjs";
import { tidy } from "./status.mjs";
import { evalOffer } from "./eval/score.mjs";
import { indexOf as notesIndex, notesOf as notesText } from "./release-notes.mjs";
import { notedVersions, saveNotes } from "./knowledge.mjs";
// the version gate (T658): its own module, so the landing queue reads it without release.mjs's imports
export { waitsFor } from "./version-gate.mjs";

/** How many features and fixes fill a planned version (D318). */
export const FILL = 10;
/** Past SOFT unreleased lines the Done column's release count turns amber with a caution (T635; once Your work's
 *  W-release warning, T44/T197). */
export const SOFT = 10;

/** A done line's kind, from its prefix. */
export const kindOf = (text) => (/^\s*Breaking:/i.test(text) ? "breaking" : /^\s*Fix:/i.test(text) ? "fix" : "feature");
/** A release line the PM writes when one ships ("v0.3.1 live …"): not a feature or a fix. */
export const isReleaseLine = (text) => /^\s*v\d+\.\d+\.\d+\b/.test(text);
/** A version bump ("The v0.7.0 version bump", "Bump version to 0.7.0"): not a feature or a fix, so never planned,
 *  counted or in the notes (T129). */
export const isBumpLine = (text) => /\bversion bump\b|\bbump(?:s|ed|ing)?\s+(?:the\s+)?(?:package\s+)?version\b/i.test(String(text ?? ""));
/** A line no release counts: a release line or a version bump. */
const notWork = (text) => isReleaseLine(text) || isBumpLine(text);

const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? "")); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const cmp = (a, b) => { const x = parse(a), y = parse(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
/** "v0.1.0" style; null for no version. */
export const vname = (v) => (parse(v) ? "v" + parse(v).join(".") : null);

/** The kind of release (D278) these line kinds make after `base`: major, minor or patch. In v0 it is never major. */
export function releaseKind(base, kinds) {
  const [M] = parse(base) ?? [0];
  const has = (k) => kinds.includes(k);
  if (M >= 1 && has("breaking")) return "major";
  if (has("breaking") || has("feature") || !kinds.length) return "minor";
  return "patch";
}

/** The version after `base` ("v0.3.1", or null: none yet) for a release of these kinds (D278). */
export function bump(base, kinds) {
  const [M, m, p] = parse(base) ?? [0, 0, 0];
  const k = releaseKind(base, kinds);
  return k === "major" ? `v${M + 1}.0.0` : k === "minor" ? `v${M}.${m + 1}.0` : `v${M}.${m}.${p + 1}`;
}

/** The newest v* tag of [{ tag }], or null. */
export const latestTag = (tags) => tags.map(t => t.tag).filter(parse).sort(cmp).at(-1) ?? null;

/** Text with codes joined by "-" (D-T130, a decision; L-T112) blanked: they name no card. */
const undash = (text) => String(text ?? "").replace(/[A-Za-z0-9]-[A-Z]{1,4}\d+[a-z]?\b/g, " ");
/** A done line's own task codes (T627): its final parenthetical's ("… as Ringmaster did in T515 (T384, eng2)" → [T384]),
 *  or with none its first code; a code the text only mentions isn't the line's, and dash-joined ones (D-T132) never are. */
const ownCodes = (text) => { const t = undash(text), own = finalCodes(t); return own.length ? own : taskIds(t).slice(0, 1); };

/** Merge subjects end with their cards. A direct commit can instead start with "T7:".
 * A passing reference elsewhere in the subject does not place a card in a tag. */
function commitCodes(subject) {
  const text = undash(subject), codes = finalCodes(text);
  if (codes.length) return codes;
  const prefix = /^(?:Fix: |Breaking: )?([A-Z]{1,4}\d+[a-z]?)\b/.exec(text);
  return prefix ? taskIds(prefix[1]) : [];
}

/** Whether plan item `item` names done line `l` ({ text, id?, hash? }): the line is the item's own (T627), by its card
 *  number, its own codes (ownCodes) or its hash; a line that only mentions the item ("after T132") isn't its. */
export function names(item, l) {
  if (!item) return false;
  if (l.id === item || ownCodes(l.text).includes(item)) return true;
  return !!l.hash && /^[0-9a-f]{7,40}$/.test(item) && (l.hash.startsWith(item) || item.startsWith(l.hash));
}
/** The item a done line is planned by: its own first code (T627), else its hash, else its card number. */
export const refOf = (l) => ownCodes(l.text)[0] ?? l.hash ?? l.id ?? null;

/**
 * Completed's lines with the ones it left unreleased placed by their merge (T132): a line with no hash goes by its
 * position under a release line, so one that landed before a tag but sits above that tag's release line read as
 * unreleased, and was planned again into the next version. Here such a line goes in the first tag that contains its
 * card's newest merge on main (`log`: main's own line, newest first; the merge's final parenthetical names the card).
 * `firstTag(hash)`: the first v* tag containing a commit, or null.
 */
export function placeByMerge(lines, log, firstTag) {
  return lines.map(l => {
    if (l.release !== null || isReleaseLine(l.text)) return l;
    // the line's own code (T627): a card it only mentions isn't its merge
    const id = ownCodes(l.text)[0];
    const merge = id && log.find(c => finalCodes(undash(c.subject)).includes(id));
    const tag = merge ? firstTag(merge.hash) : null;
    return tag ? { ...l, release: tag, by: "merge" } : l;
  });
}

/** An item already shipped (T132): done lines name it and every one is in a release. An item no line names yet is
 *  work still to land, not shipped. */
const shipped = (item, lines) => { const ls = lines.filter(l => names(item, l)); return ls.length > 0 && ls.every(l => l.release !== null); };
/** A done line the harness wrote when it closed a window: housekeeping, never counted (completed.mjs drops it too). */
const windowClosed = (text) => /^\S+'s window closed( by the harness\b|$)/.test(String(text ?? "").trim());

/**
 * Where tagged version `v`'s release line goes in the board's `done` (newest first), by the tag, not the clock
 * (T344, D-lateTag): just above the newest line `inTag(text)` says is in the tag, searching only above the newest
 * release line already there (lines below it are an older release's). `count`: the features and fixes it places, the
 * work lines from there down to that older release line. Null when no line above it is in the tag: the caller says so
 * and doesn't guess.
 */
export function releaseSpot(done, inTag) {
  const texts = done.map(textOf);
  let end = texts.findIndex(isReleaseLine);
  if (end < 0) end = texts.length;
  const at = texts.slice(0, end).findIndex(t => !windowClosed(t) && !notWork(t) && inTag(t));
  if (at < 0) return null;
  return { at, count: texts.slice(at, end).filter(t => !windowClosed(t) && !notWork(t)).length };
}
/** The release line itself. */
export const releaseLineText = (version, count) => `${version} released: ${count} ${count === 1 ? "feature or fix" : "features and fixes"}`;
/**
 * Whether a done line's work is in tag `tag` (T344): it is one of `v`'s items' own lines (`ids`: done text → card
 * number), or its commit hash, or the newest merge on main's own line (`log`, newest first) naming its own card, is an
 * ancestor of the tag (`isAncestor(hash, tag)`).
 */
export function inTagOf(v, ids, log, isAncestor) {
  return (text) => {
    const l = { text, id: ids[text] };
    if (v.items.some(i => names(i, l))) return true;
    const hash = (text.match(/\b[0-9a-f]{7,40}\b/g) ?? []).find(h => /[a-f]/.test(h));
    if (hash && isAncestor(hash, v.version)) return true;
    const own = ownCodes(text);
    const merge = own.length && log.find(c => finalCodes(undash(c.subject)).some(x => own.includes(x)));
    return !!merge && isAncestor(merge.hash, v.version);
  };
}
/** Whether commit `a` is an ancestor of (or is) `b` in repo `root`. */
export function isAncestorIn(root, a, b) {
  try { execFileSync("git", ["-C", root, "merge-base", "--is-ancestor", a, b], { stdio: "ignore" }); return true; } catch { return false; }
}
/** The tag's own date as ISO (T344): the tagger date of an annotated tag, the commit date of a lightweight one (git's
 *  creatordate, gitFor's `at`). Null when the tags don't hold it. */
export function tagAt(tags, version) {
  const at = tags.find(t => t.tag === version)?.at;
  const ms = at ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Tagged version `version`'s `at` set from its tag's own date (T347, D-redate), and with `withNext` the next tagged
 * version's too (its window starts at this one's `at`). `windows` is metrics.mjs's windows(). Throws for a version not
 * in the plan, not tagged, or with no tag (the next one too, with `withNext`). Returns { plan, dated: [{ version, from,
 * to }] (each `at` that moved), targets: [version] (this one, and the next with `withNext`: the caller rebuilds any whose
 * bank window or snapshot doesn't match its window, metrics.mjs staleWindows), next (the next tagged version, or null),
 * moved: [version] (any other window this redate moved: not rebuilt, named) }.
 */
export function redatePlan(plan, tags, version, { withNext = false, windows }) {
  const name = vname(version) ?? version;
  const p = plan.map(v => ({ ...v }));
  const v = p.find(x => x.version === name);
  if (!v) throw new Error(`no version ${version ?? ""} in the plan (ringmaster release status)`);
  if (v.status !== "tagged") throw new Error(`${v.version} isn't tagged as released (it's ${v.status ?? "planned"}): ringmaster release tagged ${v.version} dates it`);
  const before = windows(plan);
  const nextOf = (wins) => wins[wins.findIndex(w => w.version === v.version) + 1]?.version ?? null;
  const dated = [];
  const redate = (x) => {
    const at = tagAt(tags, x.version);
    if (!at) throw new Error(`there's no tag ${x.version}: only a tag dates a version`);
    if (x.at !== at) { dated.push({ version: x.version, from: x.at ?? null, to: at }); x.at = at; }
  };
  redate(v);
  let next = nextOf(windows(p));
  if (withNext && next) redate(p.find(x => x.version === next));
  next = nextOf(windows(p));
  const after = windows(p);
  const key = (w) => (w ? `${w.from}|${w.to}` : "");
  const changed = after.filter(w => key(w) !== key(before.find(b => b.version === w.version))).map(w => w.version);
  const targets = withNext && next ? [v.version, next] : [v.version];
  return { plan: p, dated, targets, next, moved: changed.filter(x => !targets.includes(x) && x !== next) };
}

/**
 * A recount's one line for `version` (T638): the PM's turns, tokens (every prompt token read plus the output) and $ in
 * its PM-cost window before (`was`) and after (`now`), each a bank entry (metrics.mjs bankPmCost) or undefined: the
 * totals its snapshot's PM figures come from. A figure the entry doesn't hold reads "unknown" ($ once a Gemini reply is
 * in the window: Gemini isn't priced).
 */
export function recountLine(version, was, now) {
  const num = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "unknown");
  const tokens = (e) => (e && Number.isFinite(e.in) && Number.isFinite(e.out) ? e.in + e.out : null);
  const usd = (e) => (e && Number.isFinite(e.usd) ? `$${e.usd.toFixed(2)}` : "$ unknown");
  return `${version}: PM turns ${num(was?.turns)} → ${num(now?.turns)}, tokens ${num(tokens(was))} → ${num(tokens(now))}, ${usd(was)} → ${usd(now)}`;
}

/** The plan with shipped items out of its open versions (a planned version left empty goes); tagged ones are history. */
export function dropShipped(plan, lines) {
  return plan.map(v => (v.status === "tagged" ? v : { ...v, items: v.items.filter(i => !shipped(i, lines)) }))
    .filter(v => v.status !== "planned" || v.items.length);
}

/**
 * The plan as the board shows it.
 * @param {{ text: string, id?: string, hash?: string, release: string|null }[]} lines  Completed's lines, newest first
 * @param {{ tag: string }[]} tags
 * @param {{ version: string, items: string[], notes?: string, status: string, at?: string }[]} plan
 */
export function releaseState(lines, tags, plan, root = ".", log = []) {
  const s = stateOf(lines, tags, plan);
  return { ...s, cut: cutOf(lines, tags, plan, root, s, log) };
}
function stateOf(lines, tags, plan) {
  plan = dropShipped(plan, lines);
  const latest = latestTag(tags);
  const unreleased = lines.filter(l => l.release === null && !notWork(l.text));
  const open = plan.filter(v => v.status !== "tagged");
  const versionOf = (l) => open.find(v => v.items.includes(refOf(l)))?.version
    ?? open.find(v => v.items.some(i => names(i, l)))?.version ?? null;
  const out = unreleased.map(l => ({ text: l.text, ...(l.id ? { id: l.id } : {}), kind: kindOf(l.text), version: versionOf(l) }));
  const versions = open.map(v => ({
    version: v.version, status: v.status, ...(v.notes ? { notes: v.notes } : {}), ...(v.held ? { held: v.held } : {}),
    // its done lines, newest first; then its items no line names yet (work still to land)
    lines: out.filter(l => l.version === v.version),
    pending: v.items.filter(i => !unreleased.some(l => names(i, l))),
    ...(v.go ? { go: v.go } : {}),
    // its Mac run (T511 r1): { state: running | passed | failed | lost, sha, url, at }
    ...(v.mac ? { mac: v.mac } : {}),
  }));
  // each planned item's version, for the cards (a task ID in Queued or In progress)
  const targets = {};
  for (const v of open) for (const i of v.items) if (!(i in targets)) targets[i] = v.version;
  const kinds = out.map(l => l.kind);
  return { latest, count: out.length, lines: out, versions, targets, next: bump(latest, kinds), nextKind: releaseKind(latest, kinds) };
}

/** Renumbers the planned versions from their items' kinds, after the newest tag or frozen (ready/tagged) version, and
 *  puts the plan in version order. */
function renumber(plan, lines, tags) {
  let base = [latestTag(tags), ...plan.filter(v => v.status !== "planned").map(v => v.version)].filter(parse).sort(cmp).at(-1) ?? null;
  for (const v of plan) {
    if (v.status !== "planned") continue;
    // an item with no line yet is forecast as a feature
    const kinds = v.items.map(i => { const l = lines.find(x => names(i, x)); return l ? kindOf(l.text) : "feature"; });
    v.version = bump(base, kinds);
    base = v.version;
  }
  // oldest first by number (T627): the first open version is the one cut, so a planned version renumbered past a ready
  // one comes after it
  return plan.map((v, i) => [v, i]).sort(([a, i], [b, j]) => (parse(a.version) && parse(b.version) ? cmp(a.version, b.version) : 0) || i - j).map(([v]) => v);
}

function pendingMatcher(lines) {
  // A batch can be planned by either code. But when the second card has its own
  // line, planning it doesn't cover the first card's separate follow-up (T747).
  const primary = new Set(lines.filter(l => !notWork(l.text)).map(l => ownCodes(l.text)[0]));
  return (v, l) => v.items.some(i => names(i, l) && (i === refOf(l) || i === l.id || !primary.has(i)));
}

/** `plan` with no items: every unreleased line no open version names goes into the last planned version, a new one
 *  when that is full (FILL), oldest first; while a version is held open (holdPlan) they all go into it, however full.
 *  Then the planned ones are renumbered. */
export function autoPlan(lines, tags, plan) {
  const p = structuredClone(dropShipped(plan, lines));
  const open = p.filter(v => v.status !== "tagged");
  const covers = pendingMatcher(lines);
  const loose = lines.filter(l => l.release === null && !notWork(l.text) && !open.some(v => covers(v, l))).reverse();
  for (const l of loose) {
    const ref = refOf(l);
    if (!ref) continue;
    let last = p.find(v => v.status === "planned" && v.held) ?? p.filter(v => v.status === "planned").at(-1);
    if (!last || (!last.held && last.items.length >= FILL)) { last = { version: "", items: [], status: "planned" }; p.push(last); }
    last.items.push(ref);
  }
  return renumber(p, lines, tags);
}

/** `plan <v> <items…>`: the items into planned version `v` (made at the end if missing), out of any other planned one.
 *  A ready version takes them too (T286), while it isn't releasing (the designer's go) and only items that have landed
 *  and keep its number: its number is frozen, so a feature can't go into a ready patch. */
export function planInto(lines, tags, plan, version, items, notes, config) {
  const p = structuredClone(dropShipped(plan, lines));
  const v0 = vname(version) ?? version;
  // Only an enabled Mac check can reopen a go for a fix after a failed or lost run.
  const frozen = p.find(v => v.version === v0 && (v.status === "tagged" ||
    (v.status === "ready" && v.go && (config?.macCheck === false || !macDown(v)))));
  if (frozen) throw new Error(`${v0} is ${frozen.status === "tagged" ? "tagged" : "releasing (the designer said go)"}: plan into a planned or ready version`);
  const ready = p.find(v => v.version === v0 && v.status === "ready");
  if (ready) {
    const unreleased = lines.filter(l => l.release === null && !notWork(l.text));
    const unlanded = items.filter(i => !unreleased.some(l => names(i, l)));
    if (unlanded.length) throw new Error(`${v0} is ready: only work that has landed goes into it, and ${unlanded.join(", ")} ${unlanded.length === 1 ? "hasn't" : "haven't"}`);
    const kinds = [...ready.items, ...items].map(i => { const l = unreleased.find(x => names(i, x)); return l ? kindOf(l.text) : "feature"; });
    const base = [latestTag(tags), ...p.filter(v => v.status === "tagged").map(v => v.version)].filter(parse).sort(cmp).at(-1) ?? null;
    const want = bump(base, kinds);
    if (want !== v0) throw new Error(`${v0} is ready, and with ${items.join(", ")} it would be ${want}, not ${v0}: plan them into the next version`);
  }
  for (const v of p) if (v.status === "planned") v.items = v.items.filter(i => !items.includes(i));
  let v = p.find(x => x.version === v0);
  if (!v) { v = { version: v0, items: [], status: "planned" }; p.push(v); }
  v.items.push(...items.filter(i => !v.items.includes(i)));
  if (notes !== undefined) v.notes = notes;
  // a planned version left empty goes
  return renumber(p.filter(x => x.status !== "planned" || x.items.length || x === v), lines, tags);
}

/** `unplan <v> <items…>` (T627): the items out of planned version `v`, back to unplanned (a planned version left empty
 *  goes; the rest renumbered). A landed item's line is loose again, so the next `release plan` (each merge runs it) puts
 *  it in the last planned version, as any new line; one still to land is simply off the plan. Throws for a version not
 *  in the plan, one that isn't planned (a ready or tagged one's number is frozen), or an item it doesn't hold. */
export function unplanFrom(lines, tags, plan, version, items) {
  const p = structuredClone(dropShipped(plan, lines));
  const v0 = vname(version) ?? version;
  const v = p.find(x => x.version === v0);
  if (!v) throw new Error(`no version ${version ?? ""} in the plan (ringmaster release status)`);
  if (v.status !== "planned") throw new Error(`${v0} is ${v.status}: unplan takes items out of a planned version only`);
  if (!items.length) throw new Error(`name the items to take out of ${v0}: ringmaster release unplan ${v0} <item…>`);
  const missing = items.filter(i => !v.items.includes(i));
  if (missing.length) throw new Error(`${v0} doesn't hold ${missing.join(", ")} (it holds ${v.items.join(", ") || "nothing"})`);
  v.items = v.items.filter(i => !items.includes(i));
  return renumber(p.filter(x => x.status !== "planned" || x.items.length), lines, tags);
}

/**
 * What `release plan` does after planning (T100): a planned version with an item still to land is marked `waited`
 * (the PM planned it ahead; kept once set, not recomputed), and the first open version is readied by itself when it is
 * planned, every item has landed, and it is full (FILL) or `waited`: auto-planned versions hold landed lines only, so
 * without that rule each merge would make its own release. Nothing when the first open version is already ready, or
 * a "Cut" item from before T636 is still in Your work (`runs`). Returns the plan to write and the version readied, or null.
 */
export function readyPlan(lines, plan, runs = [], at = new Date().toISOString()) {
  const p = structuredClone(dropShipped(plan, lines));
  const unreleased = lines.filter(l => l.release === null && !notWork(l.text));
  const landed = (i) => unreleased.some(l => names(i, l));
  for (const v of p) if (v.status === "planned" && v.items.some(i => !landed(i))) v.waited = true;
  const first = p.find(v => v.status !== "tagged");
  const posted = (runs ?? []).some(r => r?.id === `R-cut-${first?.version}`);
  // a version held open (Keep adding, T307) waits for the designer: plan never readies it
  if (!first || first.status !== "planned" || first.held || posted || !first.items.length || !first.items.every(landed)) return { plan: p, ready: null };
  if (first.items.length < FILL && !first.waited) return { plan: p, ready: null };
  first.status = "ready"; first.at = at;
  return { plan: p, ready: first };
}

/**
 * The next release cut at what has landed (T87): the plan's first open version keeps its landed lines; its planned
 * items not landed move on to the version after it (when that one is planned; else a new one at the end), and the
 * planned versions are renumbered (a forecast number can change: fixes alone make a patch). A ready version is cut as it
 * is. Null when there's no open version or nothing in the first has landed.
 * @returns {{ plan: object[], version: string, planned: string, status: string, moved: string[], to: string|null } | null}
 */
export function cutPlan(lines, tags, plan) {
  plan = dropShipped(plan, lines);
  const first = plan.find(v => v.status !== "tagged");
  if (!first) return null;
  const unreleased = lines.filter(l => l.release === null && !notWork(l.text));
  const moved = first.status === "planned" ? first.items.filter(i => !unreleased.some(l => names(i, l))) : [];
  if (moved.length === first.items.length) return null;
  if (!moved.length) return { plan: structuredClone(plan), version: first.version, planned: first.version, status: first.status, moved, to: null };
  const at = plan.indexOf(first), after = plan.slice(at + 1).find(v => v.status !== "tagged");
  const p = planInto(lines, tags, plan, after?.status === "planned" ? after.version : "next", moved, undefined);
  const cut = p.find(v => v.status !== "tagged");
  return { plan: p, version: cut.version, planned: first.version, status: first.status, moved, to: p.find(v => v.items.includes(moved[0]))?.version ?? null };
}
/**
 * Keep adding on the release dialog (T307, D-T307): the next version (`version`, its number in the plan) held open for
 * more work. A ready one goes back to planned, `held` (when), and is renumbered with the rest (what joins it can move its
 * number); a planned one is only marked held. Throws when `version` isn't the plan's first open version, or it is
 * releasing (the designer's go). `again`: it was already held, nothing changes. `was`: its number before.
 */
export function holdPlan(lines, tags, plan, version, at = new Date().toISOString()) {
  const p = structuredClone(dropShipped(plan, lines));
  const first = p.find(v => v.status !== "tagged");
  const v0 = vname(version) ?? version;
  if (!first || first.version !== v0) throw new Error(`the next release is ${first?.version ?? "not planned yet"}, not ${version}`);
  if (first.go) throw new Error(`${v0} is releasing (you said go): ${releasingWords(first)}`);
  if (first.status === "planned" && first.held) return { plan, again: true, version: v0, was: v0 };
  first.status = "planned"; first.held = at;
  delete first.at; delete first.waited;
  const out = renumber(p, lines, tags);
  return { plan: out, again: false, version: first.version, was: v0 };
}

/** Release on the board (T87): the cut (cutPlan) made ready with the designer's go (`go`: when), its unlanded items moved
 *  on; the plan to write and what the bell says. Throws when `version` isn't the cut, or there's none. A second go on
 *  the same version changes nothing (`again`). `command`: the tag command for the PM (cutRun's, from `root` and main's
 *  `log`). */
export function goPlan(lines, tags, plan, version, root = ".", at = new Date().toISOString(), log = []) {
  const c = cutPlan(lines, tags, plan);
  if (!c) throw new Error("there's no release to cut: nothing planned for the next version has landed");
  if (vname(version) !== c.version) throw new Error(`the next release is ${c.version}, not ${version}`);
  const v = c.plan.find(x => x.version === c.version);
  if (v.go) return { plan, again: true, version: c.version, count: v.items.length, moved: [], to: null, planned: c.planned, command: "" };
  v.status = "ready"; v.at ??= at; v.go = at; delete v.held;
  return { plan: c.plan, again: false, version: c.version, count: v.items.length, moved: c.moved, to: c.to, planned: c.planned, command: cutRun(v, lines, root, log).commands[0] };
}

/** Cards on main through the target, excluding the previous release. Read the actual
 * range so even a card without a Done entry can be counted. Keep the newest subject per code. */
function rangeCards(root, previous, target, codesOf) {
  let subjects;
  try {
    const range = previous ? `refs/tags/${previous}..${target}` : target;
    subjects = execFileSync("git", ["-C", root, "log", "--first-parent", "--format=%s", "--end-of-options", range, "--"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n");
  } catch {
    return null;
  }
  return cardsOf(subjects, codesOf);
}

function cardsOf(subjects, codesOf) {
  const cards = new Map();
  for (const subject of subjects) {
    if (notWork(subject)) continue;
    for (const code of codesOf(subject)) if (!cards.has(code)) cards.set(code, subject);
  }
  return cards;
}

/** Only the preview gets synthetic rows. A follow-up for a card already on Done
 * (including a released card) must never create a second row. */
function cutLines(v, lines, shown, root, log) {
  const mine = shown.lines.filter(l => l.version === v.version);
  if (!log.length) return mine;
  const target = testedSha(v, lines, log) ?? cutCommit(v, lines, log) ?? log[0].hash;
  const at = log.findIndex(c => c.hash === target);
  const history = at < 0 ? [] : log.slice(at);
  const range = rangeCards(root, shown.latest, target, commitCodes);
  // With no resolvable tag boundary, only match known unreleased lines against the supplied history.
  const cards = range ?? cardsOf(history.map(c => c.subject), commitCodes);
  const work = lines.filter(l => l.release === null && !notWork(l.text));
  const extra = shown.lines.filter((l, i) => {
    if (l.version === v.version) return false;
    const { hash } = work[i];
    if (hash) return history.some(c => c.hash.startsWith(hash)) || isAncestorIn(root, hash, target);
    return ownCodes(l.text).some(code => cards.has(code));
  });
  if (!range && shown.latest) return [...mine, ...extra];
  const recorded = new Set(lines.filter(l => !notWork(l.text)).flatMap(l => ownCodes(l.text)));
  for (const [code, subject] of cards) {
    if (recorded.has(code)) continue;
    const version = shown.targets[code] ?? null;
    const text = subject.startsWith(code + ":") ? subject : `${code}: ${subject}`;
    const row = { text, kind: kindOf(subject), version };
    (version === v.version ? mine : extra).push(row);
  }
  return [...mine, ...extra];
}

/** The cut as the board shows it (Releases.cut): cutPlan's version, its lines, the tag command; `s` the state of `plan`. */
function cutOf(lines, tags, plan, root, s, log) {
  const c = cutPlan(lines, tags, plan);
  if (!c) return null;
  const v = c.plan.find(x => x.version === c.version);
  const shown = c.moved.length ? stateOf(lines, tags, c.plan) : s;
  const go = plan.find(x => x.version === c.planned)?.go, mac = plan.find(x => x.version === c.planned)?.mac;
  return {
    version: c.version, planned: c.planned, status: c.status, lines: cutLines(v, lines, shown, root, log),
    moved: c.moved, to: c.to, command: cutRun(v, lines, root, log).commands[0], ...(go ? { go } : {}), ...(mac ? { mac } : {}),
  };
}

// Before tagging, only new work above the latest release marker can supply notes.
// A reused card number can also name lines from much older releases.
function noteLines(v, lines, itemsOnly) {
  const own = (l) => v.items.some(i => names(i, l));
  const placed = lines.filter(l => l.release === v.version && !notWork(l.text) && !windowClosed(l.text));
  if (placed.length) return itemsOnly ? placed.filter(own) : placed;
  const covers = pendingMatcher(lines);
  const mine = [];
  for (const l of lines) {
    if (isReleaseLine(l.text)) break;
    if (l.release == null && !isBumpLine(l.text) && !windowClosed(l.text) && covers(v, l)) mine.push(l);
  }
  return mine;
}

/** The release notes for a version: its own notes, else its lines by kind. */
export function notesOf(v, lines) {
  if (v.notes) return v.notes;
  const mine = noteLines(v, lines, true);
  const part = (k, label) => { const ls = mine.filter(l => kindOf(l.text) === k).map(l => l.text.replace(/^\s*(Fix|Breaking):\s*/i, "")); return ls.length ? `${label}: ${ls.join("; ")}` : ""; };
  return [part("breaking", "Breaking"), part("feature", "Features"), part("fix", "Fixes")].filter(Boolean).join("\n") || v.version;
}
/**
 * Tagged version `v`'s done lines for its notes (T536), oldest first, as text: the lines Completed places in it
 * (`lines`: Completed's, placed, newest first; by its release line or its merge, as the board's Releases showed them);
 * with none, only its pending lines above the newest release marker. Release lines, version bumps and closed windows
 * are never among them.
 */
export function versionLines(v, lines) {
  return noteLines(v, lines, false).map(l => l.text).reverse();
}
/**
 * Release notes into the knowledge base (T536): knowledge/releases/<version>.md for each of `versions` (tagged
 * versions of `plan`), and knowledge/releases/index.md over every tagged version that has a file once these are
 * written. Where and how they're committed is saveNotes's (core/knowledge.mjs: private in the data folder; public on a
 * branch of their own, merged on the designer's Release, D-T536pub). Returns { wrote: [{ version, count }], empty:
 * [versions with no lines on record], files, commit, lines }.
 */
export function writeNotes(p, plan, lines, versions, deps = {}) {
  const tagged = plan.filter(v => v.status === "tagged" && parse(v.version)).sort((a, b) => cmp(a.version, b.version));
  const missing = versions.filter(n => !tagged.some(v => v.version === n));
  if (missing.length) throw new Error(`${missing.join(", ")} ${missing.length === 1 ? "isn't a tagged version" : "aren't tagged versions"} in the plan: only a released version has notes`);
  const of = (v) => ({ version: v.version, at: v.at ?? null, lines: versionLines(v, lines), since: tagged[tagged.indexOf(v) - 1]?.version ?? null });
  const mine = tagged.filter(v => versions.includes(v.version)).map(of);
  const have = new Set([...notedVersions(p), ...versions]);
  const files = [
    ...mine.map(e => ({ name: `${e.version}.md`, text: notesText(e.version, e.lines, { since: e.since, at: e.at, timeZone: deps.timeZone }) })),
    { name: "index.md", text: notesIndex(tagged.filter(v => have.has(v.version)).map(of), { timeZone: deps.timeZone }) },
  ];
  const msg = mine.length === 1 ? `Release notes: ${mine[0].version}` : `Release notes: ${mine.length} versions`;
  const r = saveNotes(p, files, { versions: mine.map(e => e.version), msg }, deps);
  return { ...r, wrote: mine.map(e => ({ version: e.version, count: e.lines.length })), empty: mine.filter(e => !e.lines.length).map(e => e.version) };
}

/** A version's deploy command (T170): the config's `deploy` with {tag} ("v0.11.0") and {version} ("0.11.0") filled in. */
export const fillDeploy = (cmd, tag) => String(cmd).replaceAll("{tag}", vname(tag)).replaceAll("{version}", vname(tag).slice(1));
const DEPLOY_KEYS = ["deployedAt", "deploying", "deployFailed"];
/** The command the board's Deploy and the PM's deploy-go line carry (T216): `release deploy`, which runs the config's
 *  `deploy` in a worktree at the tag and stamps the result. */
export const deployCommand = (tag) => `ringmaster release deploy ${vname(tag)}`;
/** Releases.deploy (T170): null when the config names no `deploy` command; else the newest tag's deploy (the version
 *  the board's Deploy button deploys, and its command, deployCommand; null before the first tag) and each version's deploy
 *  state from the plan (when it went out, when Deploy was pressed and the PM is running it, its last failure). */
export function deployOf(cmd, tags, plan) {
  if (typeof cmd !== "string" || !cmd.trim()) return null;
  const newest = latestTag(tags);
  const versions = {};
  for (const v of plan) {
    const st = Object.fromEntries(DEPLOY_KEYS.filter(k => v[k]).map(k => [k, v[k]]));
    if (Object.keys(st).length) versions[v.version] = st;
  }
  return { next: newest ? { version: newest, command: deployCommand(newest) } : null, versions };
}
/** The plan with tagged version `version`'s deploy marked (T170): "deploying" (the board's press; clears a failure),
 *  "deployed" (clears the press and a failure) or { failed: why } (clears the press). A tag the plan never held (tagged
 *  by hand) is added to it as tagged. Whether the tag exists is the caller's to check. */
export function markDeploy(plan, version, mark, at = new Date().toISOString()) {
  const p = structuredClone(plan), name = vname(version);
  let v = p.find(x => x.version === name);
  if (!v) { v = { version: name, items: [], status: "tagged" }; p.push(v); }
  if (mark === "deploying") { v.deploying = at; delete v.deployFailed; }
  else if (mark === "deployed") { v.deployedAt = at; delete v.deploying; delete v.deployFailed; }
  else { v.deployFailed = { at, why: String(mark.failed) }; delete v.deploying; }
  return p;
}
/** Whether repo `root` has tag `tag`. */
export function hasTag(root, tag) {
  try { execFileSync("git", ["-C", root, "rev-parse", "-q", "--verify", `refs/tags/${tag}`], { stdio: "ignore" }); return true; } catch { return false; }
}

const textOf = (t) => (typeof t === "string" ? t : typeof t?.text === "string" ? t.text : "");
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
/** A project root for a command posted to the queue (T311, D-boardpath): under the home folder it is written "$HOME"/'<rest>',
 *  so a data folder kept in the repo (docs/decisions.json in a project that keeps it there) holds no home path and its push passes the check;
 *  elsewhere, quoted as it is. */
export function rootArg(root, home = os.homedir()) {
  const r = path.resolve(root), h = path.resolve(home);
  if (h === "/" || (r !== h && !r.startsWith(h + "/"))) return shq(r);
  const rest = path.relative(h, r);
  return rest ? `"$HOME"/${shq(rest)}` : `"$HOME"`;
}
/**
 * The commit a version's tag goes on (T100): the newest commit on main's own line (`log`: gitFor's mainLog, newest
 * first; a merge brings a branch in) whose subject's own codes (ownCodes, T627: not a card it only mentions) name one
 * of its items, or a task its
 * card-number or hash items' done lines name. By the time the designer says go, main's head can carry the next
 * version's merges, so the tag isn't main. Null when no commit names it (then the command falls back to main).
 */
export function cutCommit(v, lines, log = []) {
  const tasks = new Set(v.items.filter(i => taskIds(i).length === 1 && taskIds(i)[0] === i));
  for (const l of lines) if (v.items.some(i => !tasks.has(i) && names(i, l))) for (const t of ownCodes(l.text)) tasks.add(t);
  const hashes = v.items.filter(i => /^[0-9a-f]{7,40}$/.test(i) && /[a-f]/.test(i));
  return log.find(c => ownCodes(c.subject).some(t => tasks.has(t)) || hashes.some(h => c.hash.startsWith(h)))?.hash ?? null;
}
/** The project at `root`'s public repository (config `publicRepo`, T257), or "". */
const publicOf = (root) => { const r = projectPaths(root).config?.publicRepo; return typeof r === "string" ? r.trim() : ""; };
/** The commit a Mac run passed version `v` at (T511 r1, `v.mac`), when its tag may go there: the version's last commit
 *  (cutCommit) or, with none, main as it was when tested. null when none passed, or the cut has moved since. */
export const testedSha = (v, lines, log = []) => {
  const c = cutCommit(v, lines, log);
  return v?.mac?.state === "passed" && v.mac.sha && (!c || v.mac.sha.startsWith(c)) ? v.mac.sha : null;
};
/** The commit version `v` is released at, in full (T511 r1): its last commit (cutCommit); with none, the commit its Mac
 *  run passed or is running at, else main's head. */
export function shaFor(root, v, lines, log = []) {
  const at = cutCommit(v, lines, log) ?? (["passed", "running"].includes(v?.mac?.state) && v.mac.sha ? v.mac.sha : "main");
  return execFileSync("git", ["-C", root, "rev-parse", `${at}^{commit}`], { encoding: "utf8" }).trim();
}

/** The designer's "Cut <v>" run item: the notes and the tag command (never run from code, D319): the tag on `sha`, the
 *  commit a Mac run passed (testedSha, T511 r1), else the version's last commit (cutCommit), else main; pushed only
 *  when the repo has an origin; then, when the project has a public repository, `release publish` (T304) puts the
 *  version there with its GitHub release. */
export function cutRun(v, lines, root, log = [], home = os.homedir(), sha = testedSha(v, lines, log)) {
  const notes = notesOf(v, lines);
  const at = sha?.slice(0, 12) ?? cutCommit(v, lines, log)?.slice(0, 12) ?? "main";
  const g = `git -C ${rootArg(root, home)}`;
  return {
    id: `R-cut-${v.version}`,
    title: `Cut ${v.version}`,
    what: `${v.version} is ready: ${v.items.length} ${v.items.length === 1 ? "feature or fix" : "features and fixes"}. Open it to release it: Release is your go, and the PM tags it.`,
    note: notes,
    commands: [`${g} tag -a ${v.version} ${at} -m ${shq(`${v.version}\n\n${notes}`)} && if ${g} remote get-url origin >/dev/null 2>&1; then ${g} push origin ${v.version}; fi${publicOf(root) ? ` && RINGMASTER_PROJECT=${rootArg(root, home)} ringmaster release publish ${v.version}` : ""}`],
  };
}

/** The Cut (its tag command, for the PM) with the eval offered on it when it's due (T183, evalOffer). */
function withEval(run, p) {
  const o = evalOffer(p.project, `${p.data}/metrics`);
  return o ? { ...run, what: `${run.what} ${o}` } : run;
}

/** What "Prep next release" (T61) asks the PM for: the first planned version and its lines, else the next version by
 *  all the unreleased lines; null when a version is ready (its box reads ready, with Release…). A version held open
 *  (T307) is offered too: Prep is the designer asking for a release, so the PM readies it (`release ready`). */
export function prepOf(state) {
  if (state.versions.some(v => v.status === "ready")) return null;
  const planned = state.versions.find(v => v.status === "planned" && v.lines.length);
  return planned ? { version: planned.version, count: planned.lines.length } : { version: state.next, count: state.count };
}
/** The designer's standing ask (release-prep.json: { version, lines, count, latest, at }: the version asked
 *  for and its lines, at that unreleased count and latest tag), or null once it's answered: a version is ready (T636:
 *  the box reads ready, no Cut item in Your work; any version, since a planned number is a forecast the PM's
 *  `release plan` may change), or the unreleased count or the latest tag has moved on. */
export function askedFor(state, asked) {
  if (!asked || (asked.latest ?? null) !== state.latest || asked.count !== state.count) return null;
  return state.versions.some(v => v.status === "ready") ? null : asked;
}

/** The release caution (T635), or null: past SOFT unreleased lines, the Done column's release count turns amber with a
 *  caution icon whose tooltip reads `what` (no Not now: it holds until a release brings the count under SOFT). `asked`:
 *  the standing "Prep next release" ask (askedFor). `prep` is what the release box's Prep next release asks for (none
 *  while a version is ready), with `asked` (when) once it's been pressed. */
export function releaseWarning(state, asked = null) {
  const { count, latest } = state;
  if (count <= SOFT) return null;
  const planned = state.versions.find(v => v.status !== "tagged");
  const prep = prepOf(state);
  const since = latest ? `since ${latest}` : "since the last release";
  return {
    title: `${count} features and fixes ${since}`,
    what: `${count} done lines haven't shipped${latest ? ` since ${latest}` : " (no release yet)"}. ${planned?.status === "ready" && planned.mac?.state === "running" ? `${planned.version} is waiting on its Mac check (a new Mac user's install, on GitHub's Mac): ${planned.go ? "the PM tags it when that passes." : `it reads ready here when that passes, and Release… is your go.`}` : planned?.status === "ready" && (planned.mac?.state === "failed" || planned.mac?.state === "lost") ? `${planned.version}'s Mac check ${planned.mac.state === "failed" ? "failed" : "was lost"}: the PM fixes it and runs it again before any tag.` : planned?.go ? `${planned.version} is releasing: the PM is tagging it.` : planned?.status === "ready" ? `${planned.version} is ready: Release… is your go, and the PM tags it.` : planned?.held ? `You're keeping ${planned.version} open (${planned.lines.length} of them): new work joins it; release it from Releases when you choose.` : `${planned ? `The PM plans ${planned.version} (${planned.lines.length} of them)` : `The next would be ${state.next}`}; it asks you to cut it when it's ready.`}`,
    ...(prep ? { prep: asked ? { version: asked.version, count: asked.lines ?? prep.count, asked: asked.at } : prep } : {}),
  };
}

/** Writes the state file `name` (never through a link, T932), or removes it when `v` has no keys left. */
const saveOrDrop = (state, name, v) => { if (Object.keys(v).length) writeState(state, name, v); else fs.rmSync(stateFile(state, name), { force: true }); };
const prepFile = (state) => `${state}/release-prep.json`;
/** The "Prep next release" ask (T61), as written; askedFor says whether it still stands. */
export const readAsked = (state) => readJson(prepFile(state), null);
/** Records the ask: `prep` (prepOf) at the unreleased count and latest tag of release state `s`. */
export const askPrep = (state, s, prep) => writeState(state, "release-prep.json", { version: prep.version, lines: prep.count, count: s.count, latest: s.latest, at: new Date().toISOString() });

export const readPlan = (file) => { const p = readJson(file, []); return Array.isArray(p) ? p : []; };
/** A project's plan file (paths from projectPaths). */
export const planFile = (p) => p.data + "/releases.json";
/** A project's release state, from its Completed lines (computed when not given). A ready cut carries the eval offer
 *  when it's due (`cut.eval`, T183): the Cut item's words until T636, the Release dialog's now. */
export function releasesFor(p, git = gitFor(p.project), lines = completedFor(p, git, readJson(p.ids, {}).done ?? {}).lines) {
  const log = git.mainLog?.() ?? [];
  const tags = git.tags(), plan = readPlan(planFile(p));
  // A run left in the plan must not keep the board waiting after the gate is disabled.
  if (p.config?.macCheck === false) for (const v of plan) delete v.mac;
  const s = releaseState(placedLines(lines, git, log), tags, plan, p.project, log);
  const o = s.cut?.status === "ready" ? evalOffer(p.project, `${p.data}/metrics`) : null;
  return { ...s, ...(o ? { cut: { ...s.cut, eval: o } } : {}), deploy: deployOf(p.config?.deploy, tags, plan) };
}
/** `lines` placed by their merges too (placeByMerge), from `git` (gitFor's). A commit no tag contains is asked again
 *  only when the tags change. */
const untagged = new Map();
export function placedLines(lines, git, log = git.mainLog?.() ?? []) {
  if (!git.firstTag) return lines;
  const tags = (git.tags?.() ?? []).map(t => t.tag).join(" ");
  return placeByMerge(lines, log, (h) => {
    if (untagged.get(h) === tags) return null;
    const t = git.firstTag(h);
    if (!t) untagged.set(h, tags);
    return t;
  });
}

/**
 * Version `v`'s Mac gate (T511, D-macfix2; review r1): whether its tag may go on now, else a run started for it.
 * Ungated (disabled, no public copy, or a commit from before mac-install.yml): { sha: null }. A Mac run passed at the commit being
 * released (`v.mac`, or a finished record the check-in hasn't settled yet): { sha }, the tested commit, for the tag.
 * Else mac-install.yml starts there on the dev repo (publish.mjs startMacRun): { mac: record }, kept in
 * STATE/mac-runs.json with its Cut inside (cutRun at that commit) for the check-in, and `v.mac` says running. A run
 * already going at that commit (found, under MAC_STALL_MIN) refuses a second, unless `join` (the board's Release waits
 * on it); `replace` (new items, T286) starts one whatever is there. A record with no run found, a stalled one, one
 * gh can't read past MAC_STALL_MIN or one at another commit is superseded. Mutates `v` (the caller writes the plan). Throws in plain words (gh failing, gh not
 * signed in, no dev repo, the run going; mac-runs.json a link leading outside, T932: before a run starts).
 */
export function macCheck({ p, v, lines, log = [], state, replace = false, join = false, gh = process.env.RINGMASTER_GH || "gh", start = startMacRun, now = Date.now() }) {
  if (p.config?.macCheck === false) { delete v.mac; return { sha: null }; }
  if (!publicOf(p.project)) return { sha: null };
  const sha = shaFor(p.project, v, lines, log);
  if (!holdsMac(p.project, sha)) return { sha: null };
  if (v.mac?.state === "passed" && v.mac.sha === sha) return { sha };
  const runs = readJson(stateFile(state, MAC_RUNS), {}) ?? {}, old = runs[v.version];
  const save = () => saveOrDrop(state, MAC_RUNS, runs);
  if (old && !replace) {
    let r;
    // one gh can't read past MAC_STALL_MIN (deleted, or gh failing all along) is superseded (CodeRabbit on #137)
    try { r = macRun(gh, old); } catch (e) { if (!macExpired(old, now)) throw new Error(`gh failed reading ${v.version}'s Mac run (${e instanceof Error ? e.message : e}): nothing changed; try again once gh works`); r = { state: "lost" }; }
    const url = r.url || old.url || `${MAC_FILE} on ${old.repo}, branch ${old.branch}`;
    if (old.sha === sha && r.state === "pass") {
      v.mac = { state: "passed", sha, url, at: new Date(now).toISOString() };
      delete runs[v.version]; save(); dropPrepBranch(gh, old);
      return { sha };
    }
    // the board's go joins a run going, found yet or not (r2); ready refuses only one found
    if (old.sha === sha && r.state === "pending" && !macLost(old, r, now) && (r.id || join)) {
      if (join) return { mac: r.id && !old.id ? { ...old, id: r.id, url: r.url } : old };
      throw new Error(`${v.version}'s Mac run is still going: ${url}. The check-in says when it passes`);
    }
  }
  const rec = start({ root: p.project, dev: devOf(p.config, p.project), v: v.version, sha, gh });
  runs[v.version] = { ...rec, cut: withEval(cutRun(v, lines, p.project, log, undefined, sha), p) };
  save();
  v.mac = { state: "running", sha, url: rec.url || "", at: rec.at };
  return { mac: runs[v.version] };
}
/** Version `v` readied (T636: no "Cut <v>" item in Your work; the Done column's release box reads ready and its
 *  Release… is the go), at the commit its Mac run passed, or held for one (macCheck, the same options). A version the
 *  designer already said go on (T511 r2): its tag command, for the PM. Returns { ready: true }, { tag: command } or
 *  { mac: record }; throws as macCheck does. */
export function postCut(o) {
  const m = macCheck(o);
  if (m.mac) return m;
  if (!o.v.go) return { ready: true };
  return { tag: withEval(cutRun(o.v, o.lines, o.p.project, o.log ?? [], undefined, m.sha ?? undefined), o.p).commands[0] };
}
/** What postCut did, in a line. */
const postedWords = (v, r) => r.ready ? `the board's release box reads ${v.version} ready, and its Release… is the designer's go`
  : r.tag ? `the designer already said go: tag it now: ${r.tag}; then ringmaster release tagged ${v.version}`
  : `its Mac run on ${r.mac.repo} started (${r.mac.url || `${r.mac.branch}; the check-in finds its link`}): the check-in ${v.go ? "rings the tag command" : `says when ${v.version} is ready on the board`} when it passes, and tells you if it fails`;
/** The warning when no commit on main names version `v`'s items (r3 follow-up): the Mac run tested main's head, and the
 *  tag goes on that commit; ungated, the tag command tags main's head. */
const headWords = (v) => `no commit on main names ${v.version}'s items: ${v.mac?.sha ? `its Mac run tests main's head as it was (${v.mac.sha.slice(0, 12)}), and the tag goes on that commit` : "its tag command tags main's head"}; check it before running`;

/* ---------------- the CLI ---------------- */

async function main() {
  const { needProject, PROJECT, STATE, MACHINE_FILE } = await import("./paths.mjs");
  // `release notes … [<project>]` (T536) names a registered project, as `concept save` does; else the one here
  const named = process.argv[2] === "notes" ? process.argv.slice(3).find(a => !a.startsWith("--") && !vname(a)) : undefined;
  const other = named ? (readJson(MACHINE_FILE, {}).projects ?? []).map(r => projectPaths(r)).find(x => x.name === named) : null;
  if (named && !other) throw new Error(`no registered project ${named}`);
  if (!other) needProject();
  const p = other ?? projectPaths(PROJECT);
  const file = planFile(p);
  const git = gitFor(p.project);
  const c0 = completedFor(p, git, readJson(p.ids, {}).done ?? {});
  const c = { ...c0, lines: placedLines(c0.lines, git) };
  const tags = git.tags();
  let plan = readPlan(file);
  const [cmd, ...rest] = process.argv.slice(2);
  const show = () => {
    const s = releaseState(c.lines, tags, plan);
    console.log(`${s.count} unreleased since ${s.latest ?? "the start"} (next ${s.next})`);
    for (const v of s.versions) {
      console.log(`${v.version} ${v.status}: ${v.lines.length} done${v.pending.length ? `, waiting on ${v.pending.join(" ")}` : ""}`);
      for (const l of v.lines) console.log(`  ${l.kind === "feature" ? "+" : l.kind === "fix" ? "~" : "!"} ${l.text}`);
    }
    const loose = s.lines.filter(l => !l.version);
    if (loose.length) console.log(`not planned: ${loose.length} (ringmaster release plan)`);
  };
  const find = (v) => plan.find(x => x.version === (vname(v) ?? v));
  if (!cmd || cmd === "status") return show();
  if (cmd === "plan") {
    const at = rest.indexOf("--notes");
    const notes = at >= 0 ? rest.splice(at, 2)[1] ?? "" : undefined;
    const [version, ...items] = rest;
    plan = version ? planInto(c.lines, tags, plan, version, items, notes, p.config) : autoPlan(c.lines, tags, plan);
    const r = readyPlan(c.lines, plan, readJson(p.queue, {})?.run);
    plan = r.plan;
    writeJson(file, plan);
    show();
    // into a ready version (T286): its Mac run starts again at the new commit; a "Cut" item left in Your work from
    // before T636 goes, its notes and tag command now old
    const into = version && plan.find(x => x.version === (vname(version) ?? version) && x.status === "ready");
    // one readyPlan readied just now is r.ready's below: never two runs (CodeRabbit on #137)
    if (into && into !== r.ready) {
      withAnswerLock(p.queue, () => {
        const q = readJson(p.queue, null), id = `R-cut-${into.version}`;
        if (q?.run?.some(x => x.id === id)) { q.run = q.run.filter(x => x.id !== id); writeJson(p.queue, q); }
      });
      const log = git.mainLog();
      const done = postCut({ p, v: into, lines: c.lines, log, state: STATE, replace: true });
      writeJson(file, plan);
      console.log(`${into.version} is ready, with the new notes and tag command: ${postedWords(into, done)}`);
      if (!cutCommit(into, c.lines, log)) console.log(headWords(into));
    }
    if (r.ready) {
      const log = git.mainLog();
      let done;
      // a Mac run that can't start leaves the version planned: the next plan, or release ready, tries again. Said, not
      // thrown: a merge runs this plan, and the merge goes on (sync, holds, close; CodeRabbit on #137)
      try { done = postCut({ p, v: r.ready, lines: c.lines, log, state: STATE }); writeJson(file, plan); }
      catch (e) {
        const back = readPlan(file).map(x => x.version === r.ready.version ? (({ at, ...rest }) => ({ ...rest, status: "planned" }))(x) : x);
        writeJson(file, back);
        console.log(`${r.ready.version} could be ready, but stays planned: ${e instanceof Error ? e.message : e}`);
        return;
      }
      console.log(`${r.ready.version} ready: all its work has landed; ${postedWords(r.ready, done)}`);
      if (!cutCommit(r.ready, c.lines, log)) console.log(headWords(r.ready));
    }
    return;
  }
  if (cmd === "unplan") {
    const [version, ...items] = rest;
    plan = unplanFrom(c.lines, tags, plan, version, items);
    writeJson(file, plan);
    console.log(`out of ${vname(version) ?? version}: ${items.join(" ")}`);
    show();
    return;
  }
  if (cmd === "ready" || cmd === "tagged") {
    const v = find(rest[0]);
    if (!v) throw new Error(`no version ${rest[0] ?? ""} in the plan (ringmaster release status)`);
    if (cmd === "ready") {
      if (v.status === "tagged") throw new Error(`${v.version} is already tagged`);
      const waits = releaseState(c.lines, tags, plan).versions.find(x => x.version === v.version)?.pending ?? [];
      if (waits.length) throw new Error(`${v.version} still waits on ${waits.join(", ")}: land them first, or move them on (ringmaster release plan <v> ${waits.join(" ")})`);
      // the Mac run (T511) starts before anything is written: one that can't start leaves the plan as it was
      const log = git.mainLog();
      const done = postCut({ p, v, lines: c.lines, log, state: STATE });
      v.status = "ready"; v.at = new Date().toISOString(); delete v.held;
      writeJson(file, plan);
      console.log(`${v.version} ready: ${postedWords(v, done)}`);
      if (!cutCommit(v, c.lines, log)) console.log(headWords(v));
      return;
    }
    // tagged: only once the tag is really there
    try { execFileSync("git", ["-C", p.project, "rev-parse", "-q", "--verify", `refs/tags/${v.version}`], { stdio: "ignore" }); }
    catch { throw new Error(`there's no tag ${v.version} yet: the designer says go first`); }
    stateFile(STATE, MAC_RUNS); // written last: refused here (T932), nothing has changed
    // stamped with the tag's own date, so a version marked late still windows from its tag (T344, D-lateTag)
    v.status = "tagged"; v.at = tagAt(tags, v.version) ?? new Date().toISOString();
    // A leading code can be work in progress. Only the merge's closing codes
    // establish shipment for cards missing from Completed, even for --direct.
    const previous = latestTag(tags.filter(t => parse(t.tag) && cmp(t.tag, v.version) < 0));
    const cards = rangeCards(p.project, previous, `refs/tags/${v.version}`, subject => finalCodes(undash(subject))) ?? new Map();
    const shippedLines = c.lines.map(l => !l.hash && l.release === null && ownCodes(l.text).some(code => cards.has(code))
      ? { ...l, release: v.version } : l);
    for (const code of cards.keys()) shippedLines.push({ text: code, release: v.version });
    plan = dropShipped(plan, shippedLines);
    writeJson(file, plan);
    // its release line on the board, just above the newest line whose work is in the tag: the lines below it are placed
    // in it (completed.mjs, by position); newer lines, planned for later versions, stay unreleased (T344: by the tag,
    // never at the top by default). A done entry is a string, or { text } from a hand edit
    const board = readJson(p.board, null);
    if (board && !(board.done ?? []).some(t => textOf(t).startsWith(v.version + " "))) {
      const done = board.done ?? [], ids = readJson(p.ids, {}).done ?? {};
      const spot = releaseSpot(done, inTagOf(v, ids, git.mainLog(), (a, b) => isAncestorIn(p.project, a, b)));
      if (spot) {
        done.splice(spot.at, 0, releaseLineText(v.version, spot.count));
        board.done = done;
        writeJson(p.board, tidy(board, p.project));
      } else console.error(`${v.version}: no done line above the last release line is in the tag, so its release line isn't written; add it by hand above its newest line`);
    }
    withAnswerLock(p.queue, () => {
      const q = readJson(p.queue, null);
      if (q?.run?.some(r => r.id === `R-cut-${v.version}`)) { q.run = q.run.filter(r => r.id !== `R-cut-${v.version}`); writeJson(p.queue, q); }
      // and its answer (Release from the board answers the Cut item): an answer left for an item that's gone makes
      // `ringmaster answer` refuse it. Any Cut answer whose item has gone goes with it
      const answers = readJson(p.answers, null);
      if (answers && typeof answers === "object") {
        const gone = Object.keys(answers).filter(id => id.startsWith("R-cut-") && !(q?.run ?? []).some(r => r.id === id));
        if (gone.length) { for (const id of gone) delete answers[id]; writeJson(p.answers, answers); }
      }
    });
    // a Mac run still waited on (T511) has nothing left to post
    { const mr = readJson(`${STATE}/${MAC_RUNS}`, null); if (mr?.[v.version]) { dropPrepBranch(process.env.RINGMASTER_GH || "gh", mr[v.version]); delete mr[v.version]; saveOrDrop(STATE, MAC_RUNS, mr); } }
    logPm(`Released ${v.version}`, "released", { file: pmLogFile(p.data) });
    // its notes in the knowledge base (T536), from the lines as the board places them now (its release line is in):
    // a failure prints, never throws (the tag stands; `ringmaster release notes <v>` writes them again)
    const said = []; // printed under the "tagged" line, which stays the first
    try {
      const now = completedFor(p, git, readJson(p.ids, {}).done ?? {});
      // waitMs 0: a public notes PR whose checks still run is left to `ringmaster merge release-notes/<v>`; the tag never waits on it
      const n = writeNotes(p, plan, placedLines(now.lines, git), [v.version], { waitMs: 0 });
      said.push(...n.lines);
      if (n.empty.length) said.push(`notes: ${v.version} has no lines on record; its file says so`);
    } catch (e) { console.error(`notes: ${v.version}'s notes weren't written (${e instanceof Error ? e.message : e}); ringmaster release notes ${v.version} writes them`); }
    // the feedback reports its cards fix (T822): each reporter is told once a sync installs this tag. Ringmaster's own
    // releases only; a failure prints, in fixed words (an error can quote a report), never throws
    try {
      if ((await import("./board/feedback.mjs")).hasFeedback(p.project)) {
        // a card taken under another code (--as) is the report's under the one it was queued with
        const { idsOf } = await import("./card-chat.mjs"), codes = [...cards.keys()].flatMap(c => idsOf(p, c));
        const ids = (await import("./feedback.mjs")).stampFixed(v.version, codes);
        if (ids.length) said.push(`feedback: ${ids.join(", ")} fixed in ${v.version}; their reporters are told at the next sync`);
      }
    } catch { console.error(`feedback: the reports ${v.version} fixes weren't all marked; ringmaster release tagged ${v.version} again marks them`); }
    // its metrics snapshot (T181): the PM's cost banked, then <data>/metrics/<v>.json; a failure prints, never throws
    let snap = null;
    try { snap = await (await import("./metrics.mjs")).writeSnapshot(p, v.version); } catch (e) { console.error(`metrics: no snapshot for ${v.version} (${e instanceof Error ? e.message : e})`); }
    console.log(`${v.version} tagged${snap ? `; metrics/${v.version}.json written (ringmaster metrics show ${v.version})` : ""}`);
    for (const l of said) console.log(l);
    // the version gate (T658): cards queued for a later version waited for this tag; the landing queue goes again now
    // (a runner already going takes them at its next round or the check-in's)
    try { if ((await import("./suite.mjs")).kickLanding()) console.log("landing: the queue starts again (cards planned for later versions waited for this tag)"); } catch (e) { console.error(`landing: the queue wasn't started (${e instanceof Error ? e.message : e}); the next check-in starts it`); }
    return;
  }
  if (cmd === "notes") {
    // T536: a version's notes written again, or (--backfill) one file for each tagged version that has none
    const backfill = rest.includes("--backfill"), want = vname(rest.find(a => vname(a)));
    if (backfill === !!want) throw new Error("usage: ringmaster release notes <v> [<project>] | notes --backfill [<project>]");
    const had = new Set(notedVersions(p));
    const versions = backfill ? plan.filter(v => v.status === "tagged" && vname(v.version) === v.version && !had.has(v.version)).map(v => v.version) : [want];
    if (!versions.length) { console.log(`every tagged version has its notes already (${had.size}); nothing written`); return; }
    const n = writeNotes(p, plan, c.lines, versions);
    for (const w of n.wrote) console.log(`${w.version}: ${w.count ? `${w.count} line${w.count === 1 ? "" : "s"}` : "no lines on record (its file says so)"}`);
    console.log(`wrote ${n.wrote.length} notes file${n.wrote.length === 1 ? "" : "s"} and the index${n.empty.length ? `; no lines on record for ${n.empty.join(", ")}` : ""}`);
    for (const l of n.lines) console.log(l);
    return;
  }
  if (cmd === "redate") {
    // T347 (D-redate): a tagged version's `at` from its tag, its PM-cost window banked again and its snapshot rewritten
    const withNext = rest.includes("--with-next"), recount = rest.includes("--recount");
    const want = rest.find(a => a !== "--with-next" && a !== "--recount");
    if (!want) throw new Error("usage: ringmaster release redate <v> [--with-next] [--recount]");
    const metrics = await import("./metrics.mjs");
    const r = redatePlan(plan, tags, want, { withNext, windows: metrics.windows });
    const v = vname(want) ?? want;
    for (const d of r.dated) console.log(`${d.version}: at ${d.from ?? "(none)"} → ${d.to} (its tag)`);
    if (r.dated.length) writeJson(file, r.plan);
    // what to rebuild comes from the bank and the snapshots against the windows, not from what this run dated: a rerun
    // after a plain run, or after a rebuild that failed once `at` was written, still finds them stale and rebuilds them
    // --recount (T638): every named version, stale or not (agy's lines, T631, banked into a window that matches)
    const rebuild = recount ? r.targets : metrics.staleWindows(p, r.plan, r.targets);
    if (!r.dated.length && !rebuild.length) console.log(`${r.targets.join(" and ")}: already at the tag's date, window and snapshot matching; nothing changed`);
    if (rebuild.length) {
      const bankNow = () => readJson(metrics.pmCostFile(p.data), null)?.windows ?? {};
      const was = recount ? bankNow() : {};
      const snaps = await metrics.rebuildWindows(p, rebuild);
      const now = recount ? bankNow() : {};
      for (const s of snaps) {
        console.log(`${s.version}: PM-cost window banked again (${s.from ?? "the start"} → ${s.to}); metrics/${s.version}.json rewritten`);
        if (recount) console.log(recountLine(s.version, was[s.version], now[s.version]));
      }
    }
    if (!withNext && r.next && metrics.staleWindows(p, r.plan, [r.next]).length) console.log(`${r.next}'s window starts at ${v}'s date and its bank window or snapshot doesn't match it: run ringmaster release redate ${v} --with-next`);
    if (r.moved.length) console.log(`also moved, not rebuilt: ${r.moved.join(", ")}'s window (ringmaster release redate <v> --with-next for the version before each)`);
    return;
  }
  if (cmd === "deploy") {
    const v = vname(rest[0]), deploy = p.config?.deploy;
    if (!v) throw new Error("usage: ringmaster release deploy <v>");
    if (typeof deploy !== "string" || !deploy.trim()) throw new Error('this project has no deploy command ("deploy" in .ringmaster/config.json)');
    if (!hasTag(p.project, v)) throw new Error(`there's no tag ${v}: only a released (tagged) version deploys`);
    const { deployFromTag, pathList } = await import("./deploy.mjs");
    const { SCRATCH } = await import("./paths.mjs");
    const copyIn = pathList(p.config.deployCopyIn, "deployCopyIn"), copyBack = pathList(p.config.deployCopyBack, "deployCopyBack");
    const install = p.config.deployInstall ? p.config.install : null;
    if (p.config.deployInstall && (typeof install !== "string" || !install.trim())) throw new Error('"deployInstall" is on but the config names no "install" command');
    // A successful deploy is live even if the subsequent wait for landing is interrupted.
    const onDeployed = () => {
      writeJson(file, markDeploy(readPlan(file), v, "deployed"));
      logPm(`Deployed ${v}`, "released", { file: pmLogFile(p.data) });
    };
    const r = deployFromTag({ root: p.project, tag: v, cmd: fillDeploy(deploy, v), scratch: SCRATCH, copyIn, copyBack, install, onDeployed });
    if (!r.ok) {
      writeJson(file, markDeploy(readPlan(file), v, { failed: r.why }));
      console.log(`${v} deploy failed: ${r.why}`); process.exitCode = 1; return;
    }
    console.log(`${v} deployed${r.notBack.length ? `; not brought back to the main checkout: ${r.notBack.map(n => `${n.path} (${n.why})`).join("; ")}` : ""}`);
    return;
  }
  if (cmd === "deployed" || cmd === "deploy-failed") {
    const v = vname(rest[0]), why = rest.slice(1).join(" ").trim();
    if (!v || (cmd === "deploy-failed" && !why)) throw new Error(`usage: ringmaster release ${cmd === "deployed" ? "deployed <v>" : 'deploy-failed <v> "<why>"'}`);
    if (!hasTag(p.project, v)) throw new Error(`there's no tag ${v}: only a released (tagged) version deploys`);
    writeJson(file, markDeploy(plan, v, cmd === "deployed" ? "deployed" : { failed: why }));
    if (cmd === "deployed") logPm(`Deployed ${v}`, "released", { file: pmLogFile(p.data) });
    console.log(cmd === "deployed" ? `${v} deployed` : `${v} deploy failed: ${why}`);
    return;
  }
  if (cmd === "review") {
    // CodeRabbit once per release (T515): the release's whole diff as one PR on the dev repo, one full review asked
    const v = vname(rest.find(a => !a.startsWith("--")));
    if (!v) throw new Error("usage: ringmaster release review <v> [--close]");
    releaseReview(v, { close: rest.includes("--close") });
    return;
  }
  if (cmd === "publish") {
    // the public copy (T304, T309): the tag's snapshot, checked for private data, through a release PR to the public
    // main; each run does the next stage (core/publish.mjs)
    const v = vname(rest.find(a => !a.startsWith("--"))), dry = rest.includes("--dry"), finish = rest.includes("--finish");
    if (!v) throw new Error("usage: ringmaster release publish <v> [--dry] [--finish]");
    const repo = p.config?.publicRepo;
    if (typeof repo !== "string" || !repo.trim()) throw new Error('this project has no public repository ("publicRepo" in .ringmaster/config.json)');
    const pub = await import("./publish.mjs");
    const author = pub.parseAuthor(p.config.publicAuthor);
    const { MACHINE, SCRATCH, STATE } = await import("./paths.mjs");
    const names = (await import("./private-check.mjs")).machineNames(MACHINE);
    // the notes: the tag's own (the Cut item's, D319), else the plan's
    let notes = "";
    try { notes = execFileSync("git", ["-C", p.project, "for-each-ref", `refs/tags/${v}`, "--format=%(contents:body)"], { encoding: "utf8" }).trim(); } catch {}
    if (!notes) { const pv = find(v); notes = pv ? notesOf(pv, c.lines) : v; }
    if (!dry) stateFile(STATE, "publishing.json"); // written once it's public: refused before (T932)
    const r = pub.publish({ root: p.project, tag: v, repo, author, notes, names, work: `${SCRATCH}/publish-${v}`, gh: process.env.RINGMASTER_GH || "gh",
      title: `${p.name} ${v}`, dry, finish, log: (s) => console.log(s) });
    if (r.hits.length) {
      for (const h of r.hits) console.error(`${h.file}${h.line ? `:${h.line}` : ""}: ${h.text}`);
      throw new Error(`${v} not published: ${r.hits.length} mention${r.hits.length === 1 ? "" : "s"} of a private project or other private data (above: a name, or what every push's check finds, T306); nothing was pushed. Only levain and ringmaster may be named in public`);
    }
    for (const d of r.did) console.log(d);
    // the open release PRs the check-in watches (T309): { <v>: { repo, pr, url, at, required } }; `required`, the checks
    // publish waits for (T398: the Mac install's too), so the check-in never rings "passed" before publish would merge
    if (!dry) {
      const open = readJson(`${STATE}/publishing.json`, {}) ?? {};
      // A replacement can already be open when publish resumes. Retire older
      // versions even if this invocation didn't close their PRs itself.
      for (const [tag, record] of Object.entries(open)) {
        if (record.repo === repo && pub.newer(v, tag)) delete open[tag];
      }
      if (r.stage === "published") delete open[v];
      else if (r.pr?.number) {
        const at = new Date().toISOString();
        const record = { repo, pr: r.pr.number, url: r.pr.url, at: open[v]?.at ?? at, required: pub.releaseRequired(p.project, v) };
        // The CLI already told the PM this result. Use it once as the baseline for retries.
        if (r.checks) record.reported = { ...pub.publicResult(r.checks), at };
        open[v] = record;
      }
      saveOrDrop(STATE, "publishing.json", open);
    }
    if (r.stage === "opened") console.log(`${v}: its checks run on GitHub now; the check-in tells you when they finish, then \`ringmaster release publish ${v} --finish\` merges, tags and releases it`);
    if (r.stage === "pending") console.log(`${v}: PR #${r.pr.number}'s checks haven't passed yet (waiting on ${r.checks.pending.join(", ")}); the check-in tells you when they finish`);
    if (r.stage === "failed") {
      for (const f of r.checks.failed) console.error(`failed: ${f.name}${f.link ? ` ${f.link}` : ""}`);
      throw new Error(`${v} not published: PR #${r.pr.number}'s checks failed (${r.checks.failed.map(f => f.name).join(", ")}; ${r.pr.url}). Nothing merged or tagged; the PR stays open, and the fix goes out in the next version, whose PR closes this one`);
    }
    if (r.did.some(d => d.startsWith("tagged") || d.startsWith("made the GitHub release"))) logPm(`Published ${v} to ${repo}`, "released", { file: pmLogFile(p.data) });
    return;
  }
  throw new Error("usage: ringmaster release status | plan [<v> <item…> [--notes \"…\"]] | ready <v> | tagged <v> | notes <v> | notes --backfill [<project>] | redate <v> [--with-next] [--recount] | review <v> [--close] | publish <v> [--dry] [--finish] | deploy <v> | deployed <v> | deploy-failed <v> \"<why>\"");
}

if (isMain(import.meta.url)) main().catch(e => { console.error("ringmaster release:", e.message); process.exit(2); });
