// Progression (specs/BOARD.md, "Progression: one code, visible stages", D277, D286, T33): every work card keeps one code
// and shows its stage, each read from a harness fact, never from how the PM words a line:
//   Queued       the card is in next.json, or taken with nothing further yet
//   Briefed      its brief is in the data folder: tasks/<code>-*.md
//   Building     a member carries the code (below; one with a name of its own while its session is open, T1089); n/m: its
//                inbox's "<code> step n" progress lines over the steps its brief lists, `stepAt` when n was first said
//   Review       a `done` line in an inbox, led by the code; a later send-back in its member's inbox (`ringmaster reply
//                --back`: an `answer` line with `back: true`; a plain answer, an ack or a ping, isn't one) makes it
//                Building again, `since` the first send-back's time and its step one past those said before it (T1100),
//                until the member's next `done` (or `rebased`, after a rebase notice: T85) (T72). A member's codes are one
//                piece of work: its done led by any of them counts for all ("T57 review fix")
//   Checks       in Review, and its branch's pull request is open (STATE/prs.json, core/pr.mjs) with the code in its
//                `codes`, at the branch's head now, and no send-back in its member's inbox since the PR reached that head
//                (its suite's start there, else its opening) (T494). Its checks: running (the ones still to pass),
//                passed, or failed (which)
//   Landing      approved in held-merges.json, unless the queue sent it back (T691)
//   For you      a decide or look item naming the code (in its id, title, question, what or blocks), or a look whose
//                branch carries it (feature/t33-progression)
//   Outside      a taken card no member carries or ever reported on, its branch ahead of main (T852): a session outside the
//                pool builds it. Its branch: its PR's record's, its brief's `Target: <branch>`, or one named for it. Building,
//                until `ringmaster reviewed` records its head now: then Review (Checks with its PR open there). Its `who`
//                is its brief's "Built by the … session", else "outside session"
//   Merged       a merge commit on main naming the code in its final parenthetical ("Merge t57-fold: … (T57, T56)")
// The furthest stage reached wins. A member carries its brief's codes (its file name's run, T50-T63-….md, and its title's
// head, "# T57 (+ T56): …") and the run its `now` starts with ("T23 · T29: …"), never codes later in a line, nor the PM's
// own line. With its `now` cleared it carries nothing but still owns its brief's codes: their cards show it, never PM. A
// code no member owns falls to the registered member with an inbox line led by it since its brief started (T72). A taken
// card (taken.json) stays listed, as started, until its entry is `finished` (`ringmaster merge` and `done`, T114) or
// `closed` (`ringmaster next close`), or a merge on main names it; an old done line with a reused code finishes nothing.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { marked, memo } from "../memo.mjs";
import { refStamp } from "../ref-stamp.mjs";
import { taskIds } from "../stats.mjs";
import { stateFor } from "../paths.mjs";
import { openItems } from "../queue-lib.mjs";
import { branchCodes } from "./origins.mjs";
import { REQUIRED } from "../publish.mjs";

export const STAGES = ["queued", "briefed", "building", "review", "checks", "you", "landing", "merged"];
/** How long a taken card may wait with nobody on it before it stops reading as under way (T784). */
export const NOBODY_MIN = 30;
const CODE = String.raw`[A-Z]{1,4}\d+[a-z]?`;
const ANY_CODE = new RegExp(String.raw`(?<![A-Za-z0-9])${CODE}(?![A-Za-z0-9])`, "g");
const word = memo(code => new RegExp(String.raw`(^|[^A-Za-z0-9])${code}(?![A-Za-z0-9])`));
const notTask = (id) => /^(D|F|Q)\d+$/.test(id);

/** Whether a decide or look item names `code` (For you): in its id or title, or its branch carries it
 *  (feature/t33-progression). Not its question, what or blocks: those mention other cards in passing (T522). The waiting
 *  box (core/board/waiting.mjs, T187) and card chat read the same rule. */
export function namesCode(it, code) {
  return word(code).test([it?.id, it?.title].filter(Boolean).join(" ")) || (!!it?.branch && String(it.branch).toLowerCase().split(/[/_-]/).includes(code.toLowerCase()));
}

/** A queued or taken card's code (T575): its id when that is a code, else the code it was taken as (`was`: `ringmaster next
 *  take <n> --as <id>` keeps the queued id there), else null: a sentence for an id makes no card of its own. */
export function cardCode(t) {
  const code = (c) => typeof c === "string" && new RegExp(`^${CODE}$`).test(c);
  return code(t?.id) ? t.id : code(t?.was) ? t.was : null;
}

/** The cards of a queued or taken list by their real codes (cardCode): one taken under a sentence goes back under its
 *  code, unless a record of that code is already there; one with no code is left out. */
export function byCode(list) {
  const own = new Set((list ?? []).map(t => t?.id).filter(Boolean));
  return (list ?? []).flatMap(t => {
    const id = cardCode(t);
    if (!id) return [];
    return id === t.id ? [t] : own.has(id) ? [] : (own.add(id), [{ ...t, id }]);
  });
}

/** The task codes in a line's final parenthetical: "Fix: … pinned to levain's T80 (T70, D358)" → [T70]; none without one. */
export const finalCodes = memo(line => {
  const m = /\(([^()]*)\)[\s.]*$/.exec(line);
  return m ? taskIds(m[1]) : [];
});

/** The shortest card text that counts as its words in another card's brief (T784): "Fix the board" is in many. */
const WORDS_MIN = 20;
/**
 * The taken, unfinished cards a landed card's request names (T784: T803 made T802's covers, and T802 stayed taken), for the
 * PM to close: `{card, by}`, never closed here. A landed card is one a done line or a merge on main names in its final
 * parenthetical, or marked finished. It names another by the code or its words, in its done line, its merge or its own
 * words, or by those words in its brief (a code there doesn't count: a brief names many). Not a card under way (`busy`),
 * nor one taken after the other was finished. A card goes by its real code (cardCode).
 */
export function maybeFinished({ taken = [], done = [], merges = [], busy = () => false, brief = () => "" }) {
  const flat = (s) => String(s ?? "").toLowerCase().replace(/[\s>*_`"“”]+/g, " ").trim();
  const landing = [...done, ...merges].map(line => ({ line, codes: finalCodes(line) }));
  const landed = new Set(landing.flatMap(l => l.codes));
  const own = (t) => cardCode(t) ?? t.id;
  const by = taken.filter(t => t.id && (landed.has(own(t)) || (t.finished && !t.closed))).map(t => {
    const said = [...landing.filter(l => l.codes.includes(own(t))).map(l => l.line), t.text ?? ""].join("\n");
    return { t, said, words: flat(`${said}\n${brief(own(t)) ?? ""}`) };
  });
  return taken.flatMap(card => {
    if (!card.id || card.closed || card.finished || landed.has(own(card)) || busy(own(card))) return [];
    const text = flat(card.text), code = new RegExp(`\\b${own(card).replace(/[^\w]/g, "\\$&")}\\b`);
    const l = by.find(({ t, said, words }) => !(Date.parse(t.finished?.at) < Date.parse(card.at)) &&
      (code.test(said) || (text.length >= WORDS_MIN && words.includes(text))));
    return l ? [{ card, by: own(l.t) }] : [];
  });
}

/** Marks the taken cards `codes` names finished (`finished: {by, at}`, T114), for `ringmaster merge` and `ringmaster done`,
 *  each named by its id or its real code (cardCode, T581). One already finished or closed is left as it is. Returns the
 *  codes marked (a card's real code, else its id). */
export function markFinished(taken, codes, by, at = new Date().toISOString()) {
  const want = new Set(codes);
  const marked = [];
  for (const t of taken) {
    const code = cardCode(t);
    if (!t.id || !(want.has(t.id) || (code && want.has(code))) || t.finished || t.closed) continue;
    t.finished = { by, at };
    if (!marked.includes(code ?? t.id)) marked.push(code ?? t.id);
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
const LEAD = new RegExp(String.raw`^(?:\s*(?:[·,+&/]|and)?\s*)(${CODE})(?![A-Za-z0-9])`);
export const leadingCodes = memo(text => {
  const out = [];
  let rest = text;
  for (let m = LEAD.exec(rest); m; m = LEAD.exec(rest)) { out.push(m[1]); rest = rest.slice(m[0].length); }
  return out;
});

// One inbox can cover many successive cards. Only done creates a handoff. A conflict temporarily suspends it. An ordinary
// send-back ends it, even when main moves during the fix. Keep the original done for review dates.
export function handoffs(lines, bundle = []) {
  const cards = new Map(), branches = new Map();
  let latest, slot;
  lines.forEach((l, i) => {
    // a voided line never reached its member (notices.mjs voidLine): it changes nothing (T1037)
    if (!l || l.kind === "voided" || (l.kind === "answer" && !l.back) || (l.kind === "progress" && /^harness: /.test(l.text ?? ""))) return;
    const lead = leadingCodes(l.text);
    if (l.kind === "done") {
      const codes = lead.length ? lead : branchCodes(l.branch);
      latest = slot = { done: l, ready: l, back: -1, last: -1, index: i };
      if (l.branch) branches.set(l.branch, latest);
      if (codes.some(c => bundle.includes(c))) codes.push(...bundle);
      for (const c of codes) cards.set(c, latest);
      return;
    }
    if (l.kind === "answer" && l.back) {
      const h = l.branch ? branches.get(l.branch) ?? branchCodes(l.branch).map(c => cards.get(c)).find(Boolean) : latest;
      if (!h) { slot = undefined; return; }
      // A reply can resume an earlier branch after another card finished.
      if (slot?.ready) latest = slot = h;
      if (h.back < 0) h.back = i;
      h.last = i;
      h.ready = null;
      if (l.notice !== "rebase") h.sentBack = true;
      return;
    }
    if (l.kind === "rebased") {
      const h = lead.length ? lead.map(c => cards.get(c)).find(Boolean) : slot;
      if (h && !h.sentBack && h.back >= 0) {
        h.back = -1;
        h.ready = l;
      }
      if (!h) slot = undefined;
      return;
    }
    // Work on a new assignment invalidates the previous slot completion.
    // Progress resolving a pending conflict can still return to review.
    if (lead.length && !lead.some(c => cards.get(c) === latest)) latest = undefined;
    if (slot?.ready || latest !== slot) slot = undefined;
  });
  return { cards, branches, finished: slot?.ready };
}

/** A brief's step count: the numbered lines under its Steps line, a heading, bold or plain ("Steps (20 minutes each):").
 *  Lines on how to do them may stand right under it, and blank and indented ones among them. */
export function stepCount(brief) {
  const lines = String(brief ?? "").split("\n"), numbered = (l) => /^\d+[.)]\s/.test(l);
  for (let [i, line] of lines.entries()) {
    if (!/^(#+\s+)?\**Steps\**\s*([:,(–—-]|$)/.test(line)) continue;
    let n = 0;
    while (/^(?!#|Done\b)\S/.test(lines[++i] ?? "") && !numbered(lines[i]));
    for (; i < lines.length && (numbered(lines[i]) || !/^\S/.test(lines[i])); i++) if (numbered(lines[i])) n++;
    if (n) return n;
  }
  return null;
}

/** The highest step a progress line reports, right after its codes: "T31 step 2: …" → 2, "HF1 steps 1-3 committed" → 3.
 *  "T26 round 3 step 1: …" → 1. None for one said later (another card's, a passing mention) or only started; "T5 step 2, starting step 3" → 2 (T1100). */
const STEP = new RegExp(String.raw`^(?:\s*(?:[·,+&/]|and)?\s*${CODE}(?![A-Za-z0-9]))+[\s:·,–—-]*(?:(?:(?:round|part)\s+\d+|resume|rework)[\s:·,–—-]+)?[Ss]tep(?:\s+(\d+(?:[-–+&]\d+)*)|s\s+(\d+(?:\s*(?:[-–+&]|and|to|,(?=\s*\d+\s*(?:[:,&(]|and|$)))\s*\d+)*))(?!\d)`);
const stepOf = (text) => {
  const m = STEP.exec(text);
  return m && !/^[a-z]?(\s+of\s+\d+)?([\s,–—-]+(started|starting|next)|:\s*starting)\b(?!:?(\s+(is|on|with))?\s+steps?\s+\d)/.test(text.slice(m[0].length)) ? Math.max(...(m[1] ?? m[2]).match(/\d+/g).map(Number)) : 0;
};
/** A line's words after its worker's own name ("eng3 T23 step 3: …"). */
const said = (who, text) => text?.startsWith(who) ? text.slice(who.length).replace(/^[\s:,·–—-]+/, "") : text;

/** Who builds a card outside the pool (T852), from its brief's (or its own) words "Built by the designer's night
 *  session": "night session"; "outside session" when neither says. */
export function outsideName(...texts) {
  for (const t of texts) {
    const m = /\bbuilt by (?:(?:the|an?) )?(?:designer['’]s )?((?:[\w-]+ ){1,4}session)\b/i.exec(String(t ?? ""));
    if (m) return m[1];
  }
  return "outside session";
}

// Inboxes that aren't a builder's: the harness's own notes about the PM's reviewer, led by the card's code.
const NOT_BUILDERS = ["reviewer"];

/** The branches a card's own records name: `told`, its PRs' and its brief's `Target:`; `own`, the ones named for it. */
function cardBranches(f, code, brief) {
  const target = /^Target:\s+`?([\w.-]+(?:\/[\w.-]*[\w-])+)/m.exec(brief ?? "")?.[1];
  const prs = Object.entries(f.prs ?? {}).filter(([, r]) => (r?.codes ?? []).includes(code)).map(([b]) => b);
  return { told: [...prs, target].filter(Boolean), own: (f.branches?.() ?? []).filter(b => branchCodes(b).includes(code)) };
}

/** A card's branch built outside the pool (T852), from the facts `f`: of its PRs' branches and its brief's `Target:`, else
 *  the branches named for it, the one with the newest commit of its own: { branch, last: {text, at}, reviewed? } (when
 *  its head now was recorded as reviewed); null when none is ahead of main, or a member has or had it. */
function outsideBranch(f, code, brief) {
  const members = new Set([...(f.registry ?? []).map(r => r.branch), ...(f.past ?? [])].filter(Boolean));
  const newest = (names) => [...new Set(names)].filter(b => b && !members.has(b))
    .flatMap(branch => { const last = f.ahead?.(branch); return last ? [{ branch, last }] : []; })
    .sort((a, b) => Date.parse(b.last.at) - Date.parse(a.last.at))[0];
  const { told, own } = cardBranches(f, code, brief);
  const found = newest(told) ?? newest(own);
  if (!found) return null;
  const pass = f.reviewed?.[found.branch];
  return { ...found, ...(pass?.head && pass.head === f.heads?.(found.branch) ? { reviewed: pass.at } : {}) };
}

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

const POOL_NAME = /^eng\d+$/;
/** Whether a registry entry is a slot of a worker with its own name whose Claude has ended: it's as closed as a window
 *  the registry dropped, though the slot's entry stays (T1089). */
const endedSlot = (r) => Boolean(r?.slot && r.exited) && !POOL_NAME.test(r.name);
/** Whether project `name`'s registry ever had a session by a worker's name: its `session-open` and `slot-open` lines in
 *  agents.jsonl (core/sessions.mjs), read once and only when asked. A window opened untracked (team.sh: another terminal,
 *  with systemd) has none, so nothing says whether it's closed (T1089). */
export function openedIn(name) {
  let names;
  return (who) => (names ??= new Set(openings(name))).has(who);
}
function openings(name) {
  let text = "";
  try { if (name) text = fs.readFileSync(stateFor(name) + "/agents.jsonl", "utf8"); } catch {}
  return text.split("\n").filter(l => /"(session|slot)-open"/.test(l)).flatMap(l => { try { return [JSON.parse(l).name]; } catch { return []; } });
}
/**
 * The board's people with the workers whose name is their own, not a pool name (T1089), read from the session registry, as
 * `ringmaster team` gives them no row: an open one with a brief and no `now` carries that brief's codes, in the words of
 * `say`, with its latest commit's subject; none once it has reported done since it started (`inbox`). A `now` on the row
 * of one whose session is closed (`had`, openedIn) says nothing any more. Other rows stay. New rows; `people` isn't changed.
 * @param {{who: string, now?: string, since?: string, tree?: string}[]} people
 * @param {{name: string, task?: string, tree?: string, started?: number, slot?: boolean, exited?: number}[]} registry
 * @param {{had?: (name: string) => boolean, inbox?: (name: string) => any[] | undefined, say?: (codes: string[], commit?: string) => string}} [o]
 */
export function withNamed(people, registry, { had = () => false, inbox = () => [], say = (codes) => `${codes.join(" · ")}: started` } = {}) {
  const tag = (p) => String(p.who).split(" ")[0], open = new Map();
  for (const r of registry ?? []) if (r?.name && !endedSlot(r) && !POOL_NAME.test(r.name)) open.set(r.name, r);
  const nowOf = (r) => {
    const codes = r.task ? briefCodes(r.task, "") : [];
    if (!codes.length) return null;
    const lines = inbox(r.name) ?? [], fresh = (at) => Date.parse(at ?? "") >= (r.started ?? 0);
    if (fresh(handoffs(lines).finished?.at)) return {};
    return { now: say(codes, lines.findLast(l => l?.commit && fresh(l.at))?.text), ...(r.started ? { since: new Date(r.started).toISOString() } : {}) };
  };
  const rows = (people ?? []).map(p => {
    const who = tag(p), r = open.get(who);
    open.delete(who);
    if (who === "PM" || POOL_NAME.test(who)) return p;
    if (r) return p.now ? p : { ...p, ...nowOf(r) };
    if (!p.now || !had(who)) return p;
    const { now: _now, since: _since, ...rest } = p;
    return rest;
  });
  for (const [who, r] of open) { const n = nowOf(r); if (n) rows.push({ who, ...(r.tree ? { tree: r.tree } : {}), ...n }); }
  return rows;
}

/**
 * The stages, the started cards and each member's codes, from the facts (all plain data, so the tests give their own):
 * @param {{
 *   next: {id?: string}[], taken: {id: string, text: string, at: string, closed?: {why: string, at: string}}[],
 *   people: {who: string, now?: string}[],
 *   registry: {name: string, task?: string, started?: number, branch?: string, slot?: boolean}[], had?: (name: string) => boolean,
 *   inbox: Record<string, {kind: string, text: string, at?: string, back?: boolean}[]>,
 *   queue: {decide?: object[], look?: object[]}, answers?: Record<string, unknown> (answered items drop out, T522),
 *   briefs: Record<string, string> | ((code: string) => string | null),
 *   merges: string[],
 *   held?: {id?: string, codes?: string[], back?: object, waiting?: object}[],
 *   landing?: {state?: string, cards?: string[], step?: string} | null,
 *   prs?: Record<string, {head?: string, codes?: string[], state?: string, opened?: string, suite?: object, checks?: object}>,
 *   heads?: (branch: string) => string | null,
 *   ahead?: (branch: string) => {text: string, at: string} | null, branches?: () => string[],
 *   reviewed?: Record<string, {head: string, at: string}>, past?: string[],
 *   reviews?: Record<string, {round: number, at: string}[]> | ((code: string) => {round: number, at: string}[]),
 *   now?: number, titleOf?: (brief: string) => string,
 * }} f   `briefs`: each brief's text by its code (or a function giving it, null for none); `merges`: main's merge commit
 *        subjects; `prs`: STATE/prs.json by branch; `heads`: a branch's head commit now (null when it's gone); `ahead`:
 *        a branch's newest commit of its own not on main (null for none), `branches`: every branch, `reviewed`:
 *        STATE/reviewed.json by branch, `past`: earlier members' branches (T852); `reviews`: each card's review files (round, written at);
 *        `had`: whether the registry ever had a session by a name (openedIn, T1089);
 *        `now`: the time in ms, for the cards nobody is on (T784; without it none is marked).
 *        `titleOf` reads a brief's title (core/pr.mjs briefTitle, handed in: that file imports this one); given, the
 *        answer has `titles` by code, from the briefs already read here (T1051).
 *        Returns `facts` too: each card's status facts (factsOf, T510)
 */
export function progression(f) {
  // a card's stage key is its real code (T575): never a sentence a card was taken under, nor a decide's title
  f = { ...f, next: byCode(f.next), taken: byCode(f.taken), registry: (f.registry ?? []).filter(r => !endedSlot(r)), people: withNamed(f.people, f.registry, { had: f.had, inbox: (who) => f.inbox?.[who] }) };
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
  // Index each inbox's leading codes (T421): code → its lines [{l, who, i}] in file order, then
  // each inbox's own order (i is the line's position there); a line leading with a code twice is listed once
  const index = new Map(), backs = {}, history = {}, lastByCode = new Map();
  for (const [who, ls] of Object.entries(f.inbox ?? {})) {
    history[who] = handoffs(ls, owners[who]);
    for (const [code, h] of history[who].cards) {
      const previous = lastByCode.get(code);
      if (!previous || Date.parse(h.done.at) > Date.parse(previous.done.at)) lastByCode.set(code, { ...h, who });
    }
    ls.forEach((l, i) => {
      if (!l) return;
      for (const c of new Set(leadingCodes(said(who, l.text)))) {
        if (!index.has(c)) index.set(c, []);
        index.get(c).push({ l, who, i });
      }
      if (l.kind === "answer" && l.back === true) (backs[who] ??= []).push(i);
    });
  }
  const ledBy = (code) => index.get(code) ?? [];
  // only the unanswered ones (T522): an answered item still in the queue (parked, say) no longer waits on the designer
  const asked = openItems(f.queue ?? {}, f.answers ?? {}), items = asked.filter(x => x.kind !== "Run");
  // the open PR carrying `code` at its branch's head now, with no send-back to `by` since it reached that head (T494)
  const prOf = (code, by) => {
    for (const [branch, r] of Object.entries(f.prs ?? {})) {
      if (r?.state !== "open" || !r.head || !(r.codes ?? []).includes(code) || f.heads?.(branch) !== r.head) continue;
      const from = Date.parse(r.suite?.head === r.head && r.suite.at ? r.suite.at : r.opened ?? "");
      const own = by ? f.inbox?.[by] ?? [] : [];
      if ((backs[by] ?? []).some(i => (!own[i].branch || own[i].branch === branch) && (!Number.isFinite(from) || !own[i].at || Date.parse(own[i].at) > from))) continue;
      return r;
    }
    return null;
  };
  const codes = new Set([...(f.next ?? []).map(x => x.id), ...(f.taken ?? []).map(x => x.id), ...Object.values(members).flat()].filter(Boolean));
  const approved = new Map();
  for (const h of f.held ?? []) {
    if (!h || h.back) continue;
    for (const id of Array.isArray(h.codes) && h.codes.length ? h.codes : [h.id]) {
      if (cardCode({ id })) {
        approved.set(id, h);
        codes.add(id);
      }
    }
  }
  const queued = new Set((f.next ?? []).map(x => x.id));
  const notDone = (f.taken ?? []).filter(t => t.id && !t.closed && !t.finished && !queued.has(t.id));
  const underway = new Set(notDone.map(t => t.id));
  // taken NOBODY_MIN minutes ago or more, and no one's now or brief names it, a registered session's too, nor the PM's now
  // anywhere in it ("Running: eng1 T808"), nor an open run item for the designer (T784)
  const named = new Set([...(f.people ?? []).flatMap(p => (String(p.who).split(" ")[0] === "PM" ? String(p.now ?? "").match(ANY_CODE) ?? [] : leadingCodes(p.now ?? ""))), ...(f.registry ?? []).flatMap(r => [...briefCodes(r.task, ""), ...branchCodes(r.branch)])]);
  const waited = new Set(notDone.filter(t => f.now - Date.parse(t.at) >= NOBODY_MIN * 60_000 && !named.has(t.id) && !asked.some(it => namesCode(it, t.id))).map(t => t.id));
  // work of its own on a branch, an earlier member's too (outsideBranch leaves those out)
  const begun = (code, brief) => { const { told, own } = cardBranches(f, code, brief); return [...told, ...own].some(b => f.ahead?.(b)); };
  const stages = {}, facts = {}, titles = {};
  for (const code of codes) {
    const led = ledBy(code);
    let stage = "queued";
    const brief = briefOf(code);
    if (brief !== null) stage = "briefed";
    if (brief && f.titleOf) titles[code] = f.titleOf(brief);
    const by = Object.entries(members).find(([, c]) => c.includes(code))?.[0] ?? Object.entries(owners).find(([, c]) => c.includes(code))?.[0]
      ?? (f.registry ?? []).find(r => r.started && led.some(e => e.who === r.name && e.l.at && Date.parse(e.l.at) >= r.started))?.name;
    if (by && members[by]) stage = "building";
    // a member's codes are one piece of work: its done led by any of them ("T57 review fix: …") covers them all
    const bundle = [...new Set([...(by ? owners[by] ?? [] : []), code])];
    // A cleared now can leave only one of a bundle's codes on the brief.
    const handoff = bundle.map(c => history[by]?.cards.get(c)).filter(Boolean).sort((a, b) => b.index - a.index)[0] ?? lastByCode.get(code);
    if (handoff) stage = "review";
    // A branch-specific send-back survives slot reuse. Don't assign that
    // earlier card to the worker's new session or borrow its progress.
    const reporter = handoff?.who ?? by;
    const own = f.inbox?.[reporter] ?? [];
    const sent = own[handoff?.back];
    const otherTask = sent && !sent.branch && by !== reporter && leadingCodes(sent.text).some(c => owners[reporter]?.includes(c));
    const back = otherTask ? -1 : handoff?.back ?? -1;
    if (back >= 0) stage = "building";
    const merged = (f.merges ?? []).some(s => finalCodes(s).includes(code));
    // no member has it or ever reported on it, and its branch is ahead of main: a session outside the pool's (T852)
    const outside = !by && !handoff && !merged && underway.has(code) && led.every(e => NOT_BUILDERS.includes(e.who)) ? outsideBranch(f, code, brief) : null;
    if (outside) stage = outside.reviewed ? "review" : "building";
    const pr = stage === "review" ? prOf(code, by) : null;
    if (pr) stage = "checks";
    if (approved.has(code)) stage = "landing";
    // A paired look stays on the queue until the approved decide lands.
    const approval = approved.get(code)?.id;
    const open = approval ? items.filter(it => it.kind !== "Look" || it.for !== approval) : items;
    if (open.some(it => namesCode(it, code))) stage = "you";
    if (merged) stage = "merged";
    const s = { stage };
    // the designer's pause (core/card-note.mjs pauseCard): it stays at its stage, and isn't waiting for anyone
    const paused = stage !== "merged" && (f.taken ?? []).find(t => t.id === code)?.paused;
    if (paused) s.paused = paused;
    if (by) s.who = by;
    // not a stage of its own: the Flow map and Ideas place a card by its stage, and this one is still at Queued
    else if (!paused && (stage === "queued" || stage === "briefed") && waited.has(code) && !begun(code, brief)) s.nobody = true;
    if (outside) Object.assign(s, { who: outsideName(brief, (f.taken ?? []).find(t => t.id === code)?.text), outside: true });
    if (stage === "checks") s.checks = { ...checksOf(pr), ...(pr.number ? { pr: pr.number } : {}) };
    if (stage === "building") {
      const steps = stepCount(brief), told = led.filter(e => e.l.kind === "progress").map(({ l, who, i }) => ({ n: Math.min(stepOf(said(who, l.text)), steps ?? Infinity), at: l.at, own: who === reporter, i }));
      const top = (of) => Math.max(0, ...of.map(e => e.n));
      // sent back: a number said before it (the last one, if there are more), whoever said it, is no step of the fix (T1100)
      const last = back < 0 ? -1 : handoff.last, old = back < 0 ? 0 : top(told.filter(e => e.own ? e.i < last : Date.parse(e.at) < Date.parse(own[last].at)));
      const counted = back < 0 ? told : told.filter(e => e.own && e.i > last && e.n > old), n = top(counted);
      if (steps) s.steps = steps;
      if (n) s.step = n;
      const at = n ? counted.filter(e => e.n === n).map(e => e.at).sort()[0] : last > back && own[last].at;
      if (at) s.stepAt = at;
      if (back >= 0 && own[back].at) s.since = own[back].at;
    }
    stages[code] = s;
    // what the card's status line reads (T510, core/board/status-line.mjs): the times and words behind its stage
    if (stage === "landing") {
      const running = f.landing?.state === "running" && f.landing.cards?.includes(code);
      facts[code] = { waiting: approved.get(code).waiting, ...(running ? { running: f.landing.step || "whole suite" } : {}) };
      continue;
    }
    const fact = factsOf({ stage, code, by, led, bundle, ledBy, back, pr, items: open, decides: open.filter(x => x.kind === "Decide"), reviews: f.reviews, done: handoff?.done.at ?? outside?.reviewed, outside });
    if (fact) facts[code] = fact;
  }
  const started = notDone.filter(t => stages[t.id]?.stage !== "merged");
  return { stages, started, members, facts, ...(f.titleOf ? { titles } : {}) };
}

/** The latest of some ISO times (undefined for none). */
const latest = (...ts) => ts.filter(t => t && Number.isFinite(Date.parse(t))).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);

/**
 * A card's status facts (T510), for its stage: Building, its member's last progress line led by its codes (after the
 * latest send-back); Review, when its member's last done came and the latest review file written since
 * (tasks/reports/<code>-review-r<n>.md: its round and time); Checks, the suite's state at its PR's head, and when its
 * checks started (the suite's start there, its end once it passed or gave up unrun, else the PR's opening) or ended (the
 * first read failed, or the suite's end); For you, the
 * item's kind and when it was asked. Nothing for the other stages.
 * `since` (T834): when the card came to its stage, where the times above don't say: the Flow map moves it by that. Review,
 * the done of a card handed on since; For you, the done before it was asked, unless its pull request came between; Checks,
 * their start on this head.
 * A card built outside the pool (`outside`, T852) has no inbox: Building, its branch's newest commit; Review, when its
 * head was recorded as reviewed.
 */
function factsOf({ stage, code, by, led, bundle, ledBy, back, pr, items, decides, reviews, done, outside }) {
  if (outside && stage === "building") return { last: outside.last };
  if (outside && stage === "review") return { doneAt: outside.reviewed, reviewed: outside.reviewed };
  if (stage === "building") {
    const after = back >= 0 ? back : -1;
    const lines = (by ? bundle.flatMap(c => ledBy(c).filter(e => e.who === by)) : led).filter(e => e.l.kind === "progress" && e.i > after);
    const last = lines.sort((a, b) => a.i - b.i).at(-1)?.l;
    return last ? { last: { text: last.text, ...(last.at ? { at: last.at } : {}) } } : {};
  }
  if (stage === "review") {
    // since the member's last done (a rebase's line isn't a new round: a review after it still counts); the review is
    // the latest review file written since, its round from its name. The PM's log isn't read: it keeps 5 lines and guesses
    // their kinds, so "reading" has no source to keep (T510 r1)
    const dones = by ? bundle.flatMap(c => ledBy(c).filter(e => e.who === by && e.l.kind === "done")) : led.filter(e => e.l.kind === "done");
    const doneAt = dones.sort((a, b) => a.i - b.i).at(-1)?.l.at;
    const files = (typeof reviews === "function" ? reviews(code) : reviews?.[code] ?? []).filter(r => r.at && (!doneAt || Date.parse(r.at) >= Date.parse(doneAt)));
    const file = files.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);
    return { ...(doneAt ? { doneAt } : {}), ...(file ? { reviewed: file.at, round: file.round } : {}), ...(done && done !== doneAt ? { since: done } : {}) };
  }
  if (stage === "checks") {
    const c = checksOf(pr);
    const suite = pr.suite?.head === pr.head ? pr.suite : null;
    // the suite passed on the PC, GitHub's checks still to come: from the suite's end
    // (unrun: the PC was down, from when the run gave up)
    const start = (suite?.state === "green" || suite?.state === "unrun") && suite.ended ? suite.ended : suite?.at ?? pr.opened;
    // failed: when first read failed on this head (failedAt; never the last read's time, which moves on each read)
    const checks = pr.checks?.head === pr.head || !pr.checks?.head ? pr.checks : null;
    const end = c.state === "passed" ? checks?.passedAt ?? checks?.at ?? suite?.ended
      : c.state === "failed" ? latest(checks?.state === "fail" ? checks.failedAt : null, suite?.state === "red" ? suite.ended : null) : null;
    const at = c.state === "running" ? start : end;
    const began = suite?.at ?? pr.opened;
    return { ...(suite?.state ? { suite: suite.state } : {}), ...(at ? { at } : {}), ...(began && began !== at ? { since: began } : {}) };
  }
  if (stage === "you") {
    const it = items.find(x => namesCode(x, code));
    const asked = Date.parse(it?.asked ?? ""), here = back < 0 && Date.parse(done ?? "") < asked && !(Date.parse(pr?.opened ?? "") <= asked);
    return { item: { kind: decides.includes(it) ? "decide" : "look", ...(it?.asked ? { at: it.asked } : {}) }, ...(here ? { since: done } : {}) };
  }
  return null;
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
export function briefsIn(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".md")); } catch {}
  return (code) => {
    const f = files.find(x => x.startsWith(code + "-"));
    if (!f) return null;
    try { return fs.readFileSync(path.join(dir, f), "utf8"); } catch { return null; }
  };
}

/** Each review file's round and when it was written, by its card's code: tasks/reports/<code>-review-r<n>.md (T510). */
function reviewsIn(dir) {
  let files = null;
  return (code) => {
    if (files === null) { try { files = fs.readdirSync(dir); } catch { files = []; } }
    const re = new RegExp(`^${code}-review-r(\\d+)\\.md$`);
    return files.flatMap(f => {
      const m = re.exec(f);
      if (!m) return [];
      try { return [{ round: Number(m[1]), at: fs.statSync(path.join(dir, f)).mtime.toISOString() }]; } catch { return []; }
    });
  };
}

/** A branch's head commit in repo `root`, or null when it's gone. Git is asked again only once the branch moved (T880). */
const headOf = marked(), aheadOf = marked();
const headIn = (root) => (branch) => headOf(`${root} ${branch}`, refStamp(root, [branch]), () => {
  try { return execFileSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined; } catch {}
}) ?? null;

/** The branches of repo `root`, read once however many cards ask, and each one's newest commit of its own not on the
 *  project's main branch, main or master ({ text, at }, merges left out; null for none, or no such branch) (T852). */
const branchesIn = (root) => { let all; return () => (all ??= readBranches(root)); };
const readBranches = (root) => {
  try { return execFileSync("git", ["-C", root, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean); } catch { return []; }
};
const aheadIn = (root) => { let main; return (branch) => aheadOf(`${root} ${branch}`, refStamp(root, [branch]), () => {
  main ??= ["main", "master"].find(headIn(root)) ?? "main";
  try {
    const l = execFileSync("git", ["-C", root, "log", "-1", "--no-merges", "--format=%cI%x09%s", `refs/heads/${main}..refs/heads/${branch}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return l ? { text: l.slice(l.indexOf("\t") + 1), at: new Date(l.slice(0, l.indexOf("\t"))).toISOString() } : null;
  } catch {}
}) ?? null; };

/** Progression for a project: `p` from projectPaths, its board, queue, next and taken as read, git (gitFor), and its state
 *  folder's prs.json, reviewed.json and sessions.json. */
export function progressFor(p, { held, landing, work, queue, answers = {}, next, taken, registry, git, prs = recordsOf(p, "prs.json"), reviewed = recordsOf(p, "reviewed.json"), sessions = recordsOf(p, "sessions.json"), now = Date.now(), titleOf, inbox = inboxAll(p.inbox) }) {
  return progression({
    now, titleOf, held, landing, next, taken, people: work.people, registry, queue, answers,
    inbox, briefs: briefsIn(p.tasks), merges: git.merges?.() ?? [],
    prs, heads: git.head ?? headIn(p.project), reviewed, past: [...Object.values(sessions.history ?? {}).flat(), ...Object.values(sessions.last ?? {})].map(r => r?.branch), had: openedIn(p.name), ahead: aheadIn(p.project), branches: branchesIn(p.project),
    reviews: reviewsIn(path.join(p.tasks, "reports")),
  });
}

/** Project `p`'s records in a state file (prs.json, reviewed.json, sessions.json); {} for none, a broken file, or a
 *  project with no name, which has no state folder. Throws for a name stateFor refuses (T911). */
function recordsOf(p, file) {
  if (!p.name) return {};
  const dir = stateFor(p.name);
  try { const r = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")); return r && typeof r === "object" && !Array.isArray(r) ? r : {}; } catch { return {}; }
}
