// A branch stacked on another (T125: `ringmaster team --base` keeps the base in git config as
// branch.<branch>.ringmasterBase) and where its base stands: the rule `ringmaster merge`'s guard applies (T245), shared
// with `ringmaster ask` and `ringmaster looks add` (T373), which refuse to put a merge on the board that the guard would
// stop at (L-T370b's Good stopped there, and a run item was needed to clear it).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { ANSWERS, DATA, INBOX, PROJECT, QUEUE, STATE, TAKEN, projectPaths, stateFor } from "./paths.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { stampOf } from "./merge-heads.mjs";
import { recOption } from "./ledger.mjs";
import { baseMove, baseOf, cardsClosed, cardsFinished, cardsOf, gitRead, holds, inMain, lastNoticeVoided, memberBranches } from "./notices.mjs";
import { branchCodes } from "./board/origins.mjs";
import { append, readEvents, sendBacks } from "./metrics-events.mjs";
import { checkPress } from "./press-sign.mjs";
import { onCardAt, relayedOnCard } from "./stop-relay.mjs";

const words = s => String(s ?? "").toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9']+/g, " ").trim();
const SAYS_MERGE = /^(merge|yes)(?= |$)/;
/** Put off: the word after the approving ones, past a small one ("Merge it later", "Yes, but not yet"), says when, wait or
 *  not ("Merge, don't wait" isn't). A list of words: "Merge it in two weeks" still reads as a merge. */
const WHEN = "(?:later|after|once|when|tomorrow|next|not|don't(?! (?:wait|hold)(?= |$))|wait|hold|until)(?= |$)", SMALL = "(?:(?:it|this|that|but|merge|only|just|please) )*";
const PUT_OFF = new RegExp(`^ ${SMALL}${WHEN}`);
const AFTER_CARD = new RegExp(`^(?:merge|yes) ${SMALL}after [a-z]{1,4}\\d+[a-z]?(?= |$)(?!.* ${WHEN})`);

/** The option `answer` presses when it is a button sent with a note, as the board sends it: the option, a colon, the note
 *  ("Yes, merge: next time, add a test"). The note is dropped, so it puts nothing off. Any other answer comes back as is. */
function withoutNote(answer, options) {
  const a = String(answer ?? "").trim();
  return options.map(o => String(o).trim()).find(o => o && a.toLowerCase().startsWith(o.toLowerCase() + ":")) ?? a;
}

/** Whether `answer` starts with `option` and isn't put off. */
function picks(answer, option) {
  const a = words(answer), o = words(option);
  return !!o && (a === o || a.startsWith(o + " ")) && !PUT_OFF.test(a.slice(o.length));
}

/** Whether a Merge or Yes put off until a card lands ("Merge after T510, switched on") waits on the card `branch` is
 *  stacked on: merge's guard holds the branch while that base isn't in main, deleted or not (stackOf). No other card or time is
 *  checked there, so an answer that also names one (a card's code, or a word in WHEN) approves nothing; nor does one on a
 *  branch with no recorded base, or another card's. */
function waitsOnBase(answer, branch, root) {
  const a = words(answer), codes = (a.match(/\b[a-z]{1,4}\d+[a-z]?\b/g) ?? []).map(c => c.toUpperCase());
  if (!branch || !AFTER_CARD.test(a)) return false;
  const base = branchCodes(baseOf(branch, root)).map(c => c.toUpperCase());
  return codes.every(c => base.includes(c));
}

/** Whether the designer's answer approves the merge (T889, D-recapprove): it starts with "Merge" or "Yes" and isn't put
 *  off ("Merge later", "Yes, after the release"), or only until the card its branch is stacked on lands. When none of the
 *  decide's options starts with Merge or Yes, the option its rec names approves too, on the same terms ("Ship it later"
 *  doesn't), unless that option is itself a refusal ("Not yet", "Hold", "No"). When one does, the rec adds nothing: it may
 *  be to leave the work out. */
export function approves(answer, item, root = PROJECT) {
  const options = item.options ?? [], said = withoutNote(answer, [...options, "Merge", "Yes"]);
  if (SAYS_MERGE.test(words(said))) return picks(said, "Merge") || picks(said, "Yes") || waitsOnBase(said, item.branch, root);
  if (!item.rec || options.some(o => SAYS_MERGE.test(words(o)))) return false;
  const named = recOption(item.rec, options.length ? options : ["Yes", "No"]);
  return !/^(no|not|don't|hold|wait|later)\b/.test(words(named)) && picks(said, named);
}

/** Whether the designer's verdict on a look alone approves its merge (D-T84merge): a bare "Good" (notes with it are
 *  the PM's to read first). */
export function lookApproves(answer) {
  return /^good$/i.test(String(answer ?? "").trim());
}

/** The folders checkPress (press-sign.mjs, T803) reads and logs in for the project at `root`. */
export const pressHome = (root = PROJECT) => {
  if (root === PROJECT) return { project: PROJECT, data: DATA, state: STATE };
  const p = projectPaths(root);
  return { project: p.project, data: p.data, state: stateFor(p.name) };
};

/** The decides and looks alone on the queue that merge `base` (its own branch, or a paired look's), a decide first. */
const mergesOf = (base, q) => [...(q.decide ?? []), ...(q.look ?? []).filter(l => !l.for)].filter(item => stampOf(item, q)?.branch === base);

/**
 * The approved decide or look that merges `base` (T245): an item on the queue whose branch is `base` (its own, or a
 * paired look's), answered with an approval (approves for a decide; a look alone's bare Good) the designer signed (T803;
 * its head is checked when the base itself merges), as { id, answer }; null for none. A decide comes before a look.
 */
export function baseApproval(base, q = readJson(QUEUE, {}), given = readJson(ANSWERS, {}), root = PROJECT) {
  for (const item of mergesOf(base, q)) {
    const answer = String(given[item.id] ?? "").trim();
    if (!answer) continue;
    const isLook = (q.look ?? []).includes(item);
    if ((isLook ? lookApproves(answer) : approves(answer, item, root)) && checkPress("stack", pressHome(root), { id: item.id, words: answer, item, branch: base }).ok) return { id: item.id, answer };
  }
  return null;
}

/** A branch's reflog entries that put its own work on it (a Codex worker's commits are core/codex-commit.mjs's); any other
 *  one moved it to a commit from elsewhere. */
const OWN = /^(?:commit|ringmaster: Codex worker commit$|cherry-pick(?!: fast-forward)|revert|am\b|(?:merge|pull)\b.*: Merge made by)/;

/** The commits `branch` ever took from elsewhere: { cut, took }, `cut` the one it was cut at, `took` the other side of each
 *  merge on its own line, then, from its reflog, where it was cut, fast-forwarded, reset or rebased to, newest first. One a
 *  rebase or reset has since dropped still counts: a rebase copies its commits under new hashes. null when the reflog no
 *  longer has the cut (git keeps 90 days). */
function tookIn(branch, tip, main, root) {
  const moves = gitRead(root, ["reflog", "show", "--format=%H%x09%gs", `refs/heads/${branch}`]).split("\n").filter(Boolean).map(l => l.split("\t"));
  const [cut, how] = moves.at(-1) ?? [];
  if (!/^branch: Created from /.test(how ?? "")) return null;
  const jumps = moves.flatMap(([to, why], i) => {
    const before = moves[i + 1]?.[0], onto = /\(finish\): .* onto ([0-9a-f]{40,64})$/.exec(why ?? "")?.[1];
    if (onto) return [onto];
    if (moves.slice(i + 1).some(m => m[0] === to)) return []; // back to where it stood
    return !before || (!OWN.test(why ?? "") && !holds(root, before, to)) ? [to] : [];
  });
  const stood = [...new Set([tip, ...moves.map(m => m[0])])];
  const sides = gitRead(root, ["rev-list", "--first-parent", "--merges", "--parents", ...stood, `^${main}`]).split("\n").filter(Boolean).flatMap(l => l.split(" ").slice(2));
  return { cut, from: how.slice("branch: Created from ".length).replace(/^refs\/heads\//, ""), took: [...sides, ...jumps] };
}

/**
 * Whether `base`, no longer a branch, merged before it was deleted (T892). Git keeps only its name, and `branch` holds its
 * commits, so it counts as merged only on proof: every commit `branch` ever took from elsewhere is in `main` (what the base
 * held when the branch was cut from it, or took it in, would else land unapproved), and so is the base's newest head an
 * answer logged. Another branch merged in and not in main refuses too: with the base gone, git can't tell it from the base
 * rewritten. A merge's subject or its card proves nothing: another branch can share them. When git can't say, it isn't
 * merged. Commits copied in (a cherry-pick, a squash) are the branch's own, and in its diff. Returns { merged, head: a commit
 * of the base's to bring it back at, "" when none is sure (never one in main: the base back at that would pass), why,
 * unread: true when git failed }.
 */
export function baseLanded(branch, base, { root = PROJECT, data = DATA, main = "refs/heads/main", tip = `refs/heads/${branch}` } = {}) {
  const head = readEvents(data).filter(e => e.kind === "answered" && e.branch === base && e.head).at(-1)?.head ?? "";
  const no = (why, at = "") => ({ merged: false, head: at, why });
  try {
    const { cut, from, took } = tookIn(branch, tip, main, root) ?? {};
    if (!cut) return no(`git no longer has the commit ${branch} was cut at, so what it holds of ${base} can't be told`);
    const loose = took.find(c => !holds(root, main, c));
    if (loose) return no(`${branch} took in ${loose.slice(0, 10)}, which isn't in main: it could land unapproved`, loose === cut && from === base ? cut : "");
    if (head && !holds(root, main, head)) return no(`its last head on the board, ${head.slice(0, 10)}, isn't in main`, head);
    return { merged: true, head };
  } catch (e) { return { ...no(`it couldn't be checked (${e.message})`), unread: true }; }
}

/** The way out for a stacked branch whose base won't merge. */
const ownBranch = branch => `put ${branch}'s own commits on a new branch cut from main`;

/**
 * Where `branch` stands on its stack: null when it isn't stacked or its base is in main; { base, gone: true } when the
 * base is no longer a branch and merged before it was deleted (it stacks nothing any more), or { base, state: "deleted",
 * why, fix } when nothing shows it did (baseLanded; `unread` when git failed); { base, approval } when the base's
 * approved decide or look is on the queue (`merge` takes the base in first, on it); else the guard refuses it, as
 * { base, state, why }, `state` being "unmerged" (its merge is on the queue, unanswered), "sent back" (its merge was
 * answered without approving it, `answered` its id, or none is on the queue and a send-back is logged for it) or "no merge on the queue".
 */
export function stackOf(branch, { q = readJson(QUEUE, {}), given = readJson(ANSWERS, {}), root = PROJECT, data = DATA } = {}) {
  const base = baseOf(branch, root);
  if (!base) return null;
  if (spawnSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", `refs/heads/${base}`]).status !== 0) {
    const was = baseLanded(branch, base, { root, data });
    if (was.merged) return { base, gone: true };
    const cards = branchCodes(base).join(", ");
    return {
      base, state: "deleted",
      why: `${branch} is stacked on ${base}${cards ? ` (${cards})` : ""}, which is no longer a branch and doesn't show as merged: ${was.why}`,
      fix: `Bring it back at its last commit (git branch ${base} ${was.head ? was.head.slice(0, 10) : "<its last commit>"}) and merge it first, or ${ownBranch(branch)}`,
      ...(was.unread ? { unread: true } : {}),
    };
  }
  if (inMain(base, "main", root)) return null;
  const approval = baseApproval(base, q, given, root);
  if (approval) return { base, approval };
  const stacked = `${branch} is stacked on ${base}, which isn't in main`;
  const items = mergesOf(base, q);
  const turned = items.find(i => String(given[i.id] ?? "").trim());
  if (turned) return { base, state: "sent back", answered: turned.id, why: `${stacked}: sent back, its merge ${turned.id} answered "${String(given[turned.id]).trim().slice(0, 60)}", which doesn't approve it` };
  if (items.length) return { base, state: "unmerged", why: `${stacked}: unmerged, its merge ${items.map(i => i.id).join(", ")} on the queue unanswered` };
  const back = sendBacks(data, base).at(-1);
  if (back) return { base, state: "sent back", why: `${stacked}: sent back${back.at ? ` at ${back.at.slice(0, 16).replace("T", " ")}` : ""}, and no merge for it on the queue` };
  return { base, state: "no merge on the queue", why: `${stacked}: no merge for it on the queue` };
}

/** What `ask` and `looks add` say when they refuse an item on `branch` for its stack (`id` the item's), or "" for none. */
export function stackRefusal(id, branch, opts) {
  const s = stackOf(branch, opts);
  if (!s?.why) return "";
  if (s.fix) return `${id} not added: ${s.why}. Its merge would stop there. ${s.fix}, then post this again`;
  return `${id} not added: ${s.why}. Its merge would stop there: merge ${s.base} first (or get its merge approved on the board), then post this again`;
}

// ---- what a stacked branch's member hears of its base (T1037) ----

/**
 * What became of the branch `branch` is stacked on when its work may be over, as { base, move, key, why, fix }: "dropped"
 * when it is no longer a branch and doesn't show as merged (stackOf's "deleted") nor is its card finished; "closed" when it
 * is there, not in main, and its card was closed after `branch`'s was taken. Closed alone isn't dropped: a study is closed
 * when it succeeds, and never merges. null for neither, or when `branch` itself landed or its own card is closed. Throws
 * when git can't say.
 */
export function goneBase(branch, { root = PROJECT, data = DATA, taken = readJson(TAKEN, []) } = {}) {
  const base = gitRead(root, ["config", "--get", `branch.${branch}.ringmasterBase`], 1);
  if (!base || cardsClosed(branch, taken) || holds(root, "refs/heads/main", `refs/heads/${branch}`)) return null;
  if (!gitRead(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${base}`], 1)) {
    if (cardsFinished(base, taken)) return null;
    const s = stackOf(branch, { root, data });
    if (s?.unread) throw new Error(s.why);
    return s?.state === "deleted" ? { base, move: "dropped", key: `dropped:${base}`, why: s.why, fix: s.fix } : null;
  }
  if (!cardsClosed(base, taken) || holds(root, "refs/heads/main", `refs/heads/${base}`)) return null;
  const cards = cardsOf(base, taken), at = cards.map(t => t.closed.at).sort().at(-1);
  const since = cardsOf(branch, taken).map(t => t.at).sort()[0]; // a branch of several cards was taken with its first
  if (!(Date.parse(at) > Date.parse(since))) return null;
  const why = cards.map(t => String(t.closed.why ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).join("; ");
  return { base, move: "closed", key: `closed:${base}:${at}`, why: why.length > 200 ? `${why.slice(0, 199)}…` : why, fix: `merge ${base} first after all, or ${ownBranch(branch)}` };
}

/** Whether the designer stopped `m`'s card and nothing sent since lifts it (stop-relay.mjs stopNote): the PM's `--end` and
 *  the harness's own lines (pool.mjs, a blocker closed) don't. */
function stopped(m) {
  let raw;
  try { raw = fs.readFileSync(`${INBOX}/${m.name}.jsonl`, "utf8"); } catch { return false; }
  const lines = raw.split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }), on = onCardAt(lines, m.branch);
  const at = lines.findLastIndex((l, i) => l?.kind === "answer" && l.stop && on(l, i));
  return at >= 0 && !relayedOnCard(lines, m.branch).some(l => !l.end && l.by !== "harness" && lines.indexOf(l) > at);
}

const BACK_SAYS = { review: "its review asked for changes", conflict: "it conflicts with other work", pictures: "its pictures need another go", designer: "the designer asked for changes", checks: "its checks failed" };

/** The line `m`'s member gets for `move` (baseMove's, or goneBase's "dropped"). */
function baseWords(m, { base, move, why, head, files }) {
  const from = `From the harness, not the PM: ${base}, which your branch ${m.branch} is built on,`;
  if (move === "back") return `${from} was sent back${BACK_SAYS[why] ? `: ${BACK_SAYS[why]}` : ""}. It is being changed. Keep going on what doesn't depend on it. You'll be told when it is done again with changes to take in.`;
  if (move === "dropped") return `${from} was dropped. Stop and wait for the PM, who has been told. Don't take its commits out yourself.`;
  const shown = files.slice(0, 6).join(", ") + (files.length > 6 ? ` and ${files.length - 6} more` : "");
  return `${from} is done at ${head.slice(0, 8)}, which you don't have. At your next commit, run git merge ${base} (never a rebase). ${files.length ? `It conflicts in ${shown}: fix those files only` : "It merges cleanly"}, then rerun the touched tests.`;
}

/** What the PM's bell says of a base that is gone (goneBase): a drop, or a question when its card was only closed. */
function gonePmWords(m, { base, move, why, fix }, quiet) {
  const card = branchCodes(m.branch)[0] ?? m.branch;
  if (move === "dropped") return `The card ${card} (${m.name}) is built on was dropped: ${why}. ${fix}. ${m.name} ${quiet ? "is stopped by the designer, so wasn't told" : "was told to stop and wait for you"}.`;
  return `Was the card ${card} (${m.name}) is built on dropped? ${branchCodes(base).join(", ")} was closed${why ? `: "${why}"` : ""}, and ${base} isn't in main. If its work still counts, do nothing: ${m.name} wasn't told${quiet ? ", and is stopped by the designer already" : ""}. If it was dropped, ${quiet ? "" : `tell ${m.name} to stop, then `}${fix}.`;
}

/**
 * The watchdog's part (T1037): each member whose branch is stacked on another hears once of each move of that one: sent
 * back, done at a head it doesn't have (baseMove), or dropped (goneBase), which rings the PM too (`ring(id, text)`). One
 * whose card was only closed rings the PM alone, as a question. A member the designer stopped gets no line: a send-back
 * or done that still holds is told once it is working again; of a drop only the PM hears.
 * What was told is in STATE/base-told.json, by member: { branch, base, back, done, dropped, closed, clash }, each the last
 * move's key; a notice voided before it was seen is sent again, and a send-back forgets the done, so done again at the
 * same head is told again. A done one that conflicts goes on the metrics log once per head (`clash`), as {kind:
 * "base-conflict", code, member, branch, base, head, files}: neither a send-back nor main's conflict notice (both "back").
 * A branch git can't read hears nothing and keeps its entry. `dry`: nothing is sent or written. Returns what it told, as
 * [{ name, branch, base, move, key, text?, bell? }].
 */
export function watchBases({ ring = () => {}, dry = false } = {}) {
  const file = `${STATE}/base-told.json`, told = readJson(file, {}), taken = readJson(TAKEN, []), out = [];
  for (const m of memberBranches()) {
    try {
      const now = goneBase(m.branch, { taken }) ?? baseMove(m.branch);
      const was = told[m.name]?.branch === m.branch ? told[m.name] : {};
      if (now?.move !== "dropped" && was.dropped) { // back again: dropped once more later is a new drop
        delete was.dropped;
        if (!dry) writeJson(file, told);
      }
      if (!now) continue;
      const again = was[now.move] === now.key, gone = now.move === "dropped" || now.move === "closed";
      if (again && !lastNoticeVoided(m, now.key)) continue;
      const quiet = stopped(m);
      if (quiet && (again || !gone)) continue;
      const text = quiet || now.move === "closed" ? "" : baseWords(m, now), code = branchCodes(m.branch)[0] ?? null;
      const bell = gone && !again ? gonePmWords(m, now, quiet) : "";
      out.push({ name: m.name, branch: m.branch, base: now.base, move: now.move, key: now.key, ...(text ? { text } : {}), ...(bell ? { bell } : {}) });
      if (dry) continue;
      if (bell) ring(code ?? m.branch, bell);
      if (text) {
        fs.mkdirSync(INBOX, { recursive: true });
        // no `back`: a line with one reads as a send-back (tiers.mjs isBuilt, board/progress.mjs handoffs)
        fs.appendFileSync(`${INBOX}/${m.name}.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "answer", notice: "base", move: now.move, key: now.key, branch: m.branch, base: now.base, text }) + "\n");
      }
      if (now.move === "back") delete was.done;
      const clash = now.files?.length && was.clash !== now.key;
      told[m.name] = { ...was, branch: m.branch, base: now.base, [now.move]: now.key, ...(clash ? { clash: now.key } : {}) };
      writeJson(file, told);
      if (clash) append(DATA, { kind: "base-conflict", code, member: m.name, branch: m.branch, base: now.base, head: now.head, files: now.files });
    } catch (e) { console.error(`watchdog: ${m.branch}'s base not checked: ${e.message}`); }
  }
  return out;
}
