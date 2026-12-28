// Who has a card now, and the card's story (T570, D-whohas2). Pure, so the server (state.mjs, server.mjs), the page
// (the cards' line, Watch) and the tests share one rule; the server reads the files and hands them in.
//
// The holder: one line per card from In progress on, its age ticking from `at`. The first that holds:
//   held      its member parked by the PM, or waiting on another project (a card stacked on another's branch is
//             still its member's to build); a member's wait (held, or you below) holds only its Building card (T574);
//             a member building nothing gives a question, a prompt or a block to one card it has in review (T559)
//                                                                   "Held · <the reason, shortened>"
//   landing   in the landing queue's round now (landing.json)        "Landing · suite 4 of 9 min"   red past twice `about`
//             queued for the next round (held-merges.json)           "Landing · waiting for the PC" / "· waiting for checks"
//             sent back by the landing round                         "PM · landing failed"          red past PM_LATE
//   you       an unanswered look or decide names it                  "Waiting on you · look"
//             its member asks the designer, or sits at a prompt      "Waiting on you · question"
//   pm        its member asks the PM (its first 15 minutes)          "eng2 waiting on PM · which port · 5 min"   red past 15 min
//   member    its member is blocked                                  "eng2 blocked · the PC is down · 12 min"    red
//             the block is a usage limit (T902)                      "eng2 stopped · hit its usage limit"        red
//             its session ended (stopped, or no longer alive) with nothing recorded, and it hasn't written since
//                                                                    "eng4 stopped · reason unknown · 3 h"       red (age from lastSeen)
//             building                                               "eng2 building · 12 min"       red while silent
//                                                                    (the watchdog's silent alarm: no transcript,
//                                                                    commit or edit for 15 min and no PC job)
//   pm        its member reported done; no look or decide yet (age from the done)
//             by its review (review-state.mjs)                       "Reviewer reading · 5 min"
//                                                                    "PM · judging the review"      red past PM_LATE
//                                                                    "PM · review not started"      red past PM_LATE
//             checks failed                                          "PM · checks failed"           red past PM_LATE
//   checks    PR checks pending at the reviewed head                 "Checks running · 3 min"       red past twice their
//                                                                    usual time (the median of the last PRs' runs)

import { clause } from "./status-line.mjs";

/** Past this many minutes the PM's hold on a card turns red. */
export const PM_LATE = 20;
/** The watchdog's silent rule (core/watchdog.mjs SILENT_MIN), and a question's minutes with the PM (asks.mjs). */
export const MEMBER_LATE = 15;
/** A hold's reason, shortened to this many characters. */
export const REASON_MAX = 60;
/** How many of the latest PRs' check runs the usual time takes the median of. */
export const RECENT_PRS = 10;

const NB = " ";
/** The waits a member building nothing still shows, on one of its In review cards (T559): it asks, sits at a prompt, is blocked. */
const FALLBACK = ["you", "question", "blocked"];
/** The kind of a wait's item (waitsOf's `item`, "Decide:D-T5"; a decide with its look reads as the look): decide, run or look. */
const itemKind = (wait) => { const k = String(wait.item ?? "").split(":")[0].toLowerCase(); return ["decide", "run", "look"].includes(k) ? k : "look"; };
const shorten = (t, n = REASON_MAX) => { const s = String(t ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s; };
/** A question's or a block's first words (T902): its first clause, or its start when that says too little ("Yes"). */
const few = (t) => { const c = clause(t); return shorten(c.length < 12 ? t : c); };
const ms = (at) => { const t = Date.parse(at ?? ""); return Number.isFinite(t) ? t : null; };
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The reason on the holder, also used by Ideas where the status stands alone. */
export function landingWaitWords(w) {
  const on = { pc: "the PC", laptop: "the laptop", checkout: "the main checkout", landing: "its landing", checks: "checks" }[w?.on];
  if (on) return `waiting for ${on}`;
  if (w?.on === "guard") return "waits for the merge guard";
  if (w?.on === "paused" || w?.on === "main") return `waiting for ${w.on === "paused" ? "landing to resume" : "the project's own tests to pass"}`;
  const parts = [];
  if (w?.on === "card" && w.card) parts.push(`waits for ${w.card}`);
  if (w?.on === "conflict" || (w?.on === "card" && w.files?.length)) {
    parts.push("main conflict" + (w.files?.length ? ` · ${w.files.join(", ")}` : ""));
  }
  return parts.join(" · ");
}

/** Whether a block is its run hitting a usage limit (T902): only the harness's own lines (core/codex-member.mjs), its refused
 *  start or a run that ended on Codex's error. A member's own blocker, or its answer quoted after the exit, can name a limit too. */
export const limitHit = (text) => /^Codex reports its [^.]*? limit is used up\b|\brun (?:then )?ended (?:without done|badly) \(exit [^)]*?(?:hit your usage limit|usage limit reached)/i.test(String(text ?? ""));
/** What a stopped member's line says of a usage limit, and of a stop with nothing recorded. */
export const LIMIT = "hit its usage limit", UNKNOWN = "reason unknown";
/** Whether a member's session has ended (T902): the watchdog's snapshot of `at` says so, and the member's inbox has no line
 *  since. The snapshot is up to five minutes old, and a worker resumed by an answer is at work again before the next. */
export function ended(w, line, at) {
  if (w?.state !== "stopped" && w?.alive !== false) return false;
  return !(ms(line?.at) > (ms(at) ?? Infinity));
}

/** What a card in review waits on, by its review's record (review-state.mjs): { lead, late }, `late` whether the PM's clock runs. One with no record is the PM's to start. */
function reviewWords(r) {
  switch (r?.state) {
    case "running": return { lead: r.round > 1 ? `Reviewer checking the fixes` : "Reviewer reading", late: false };
    case "findings": return { lead: "PM · judging the review", late: true };
    case "failed": return { lead: r.tries >= 2 ? "PM · review didn't run" : "Review runs again soon", late: r.tries >= 2 };
    case "passed": return { lead: "PM · review passed, next step", late: true };
    default: return { lead: "PM · review not started", late: true };
  }
}

/** When a PR's checks started at its head: its suite's start there, else its opening. */
const checksStart = (r) => (r?.suite?.head === r?.head && r?.suite?.at ? r.suite.at : r?.opened);

/** The usual minutes a PR's checks take (prs.json, by branch): the median, over the latest RECENT_PRS that passed, of
 *  their start (checksStart) to their pass; null with none. */
export function usualChecksMin(prs) {
  const runs = Object.values(prs ?? {}).filter(r => r?.checks?.passedAt && ms(checksStart(r)) !== null)
    .sort((a, b) => String(a.opened ?? "").localeCompare(String(b.opened ?? "")))
    .map(r => (ms(r.checks.passedAt) - ms(checksStart(r))) / 60_000).filter(m => m >= 0);
  return median(runs.slice(-RECENT_PRS));
}

/**
 * One card's holder, or null for a card with none (queued, merged).
 * @param {string} code
 * @param {{
 *   stage?: { stage: string, who?: string, outside?: true, since?: string, checks?: { state: string } } | null,
 *   fact?: { doneAt?: string, at?: string, item?: { kind: string, at?: string } } | null,
 *   started?: string,
 *   wait?: { kind: string, text?: string, at?: string, to?: string } | null,
 *   w?: { state?: string, busy?: boolean, alive?: boolean, lastSeen?: string } | null,
 *   line?: { kind?: string, text?: string, at?: string } | null,
 *   landing?: { state?: string, cards?: string[], at?: string, about?: number } | null,
 *   held?: { codes?: string[], id?: string, branch?: string, at?: string, back?: { why?: string, at?: string }, waiting?: { on?: string, since?: string, card?: string, versions?: string[], files?: string[] } }[],
 *   pr?: object | null,
 *   usualChecks?: number | null,
 *   fallback?: boolean,
 *   seen?: string,
 *   review?: { state?: string, at?: string, round?: number, tries?: number } | null,
 * }} f   `stage`, `fact`: progression's (progress.mjs); `started`: when the card was taken; `wait`: its member's wait
 *        (waiting.mjs); `w`: its member in watch.json; `line`: its member's latest inbox line; `landing`, `held`: the
 *        landing queue's state and queue; `pr`: the open PR carrying the code; `usualChecks`: usualChecksMin; `fallback`:
 *        its member builds nothing and this is the card its question, prompt or block shows on (holdersFor picks it);
 *        `seen`: when watch.json was written; `review`: its review's record (review-state.mjs)
 * @returns {{ kind: string, who: string, lead: string, at?: string, of?: number, late?: number, red?: true } | null}
 */
export function holderOf(code, { stage = null, fact = null, started, wait = null, w = null, line = null, landing = null, held = [], pr = null, usualChecks = null, fallback = false, seen, review = null } = {}) {
  const s = stage?.stage;
  if (!s || s === "queued" || s === "briefed" || s === "merged") return null;
  // progression's `who` is the bare name already; a session outside the pool's is several words (T852)
  const who = stage.who ?? null;
  const out = (kind, holder, lead, at, more = {}) => ({ kind, who: holder, lead, ...(at ? { at } : {}), ...more });
  // its member's wait holds only the card it's building, never its In review ones (T574); a member building nothing
  // shows a question, a prompt or a block on the one card holdersFor gave it (T559), never a hold
  const mine = s === "building" ? wait : fallback && FALLBACK.includes(wait?.kind) ? wait : null;
  // held: parked by the PM, or waiting on another project; a stacked card (waitsOf's "card") is still its member's to build
  if (mine && ["parked", "project"].includes(mine.kind)) return out("held", "PM", `Held · ${shorten(mine.text)}`, mine.at);
  // the landing queue
  if (landing?.state === "running" && (landing.cards ?? []).includes(code)) {
    const about = Number.isFinite(landing.about) && landing.about > 0 ? landing.about / 60 : null;
    return out("landing", "landing", "Landing · suite", landing.at, about ? { of: Math.max(1, Math.round(about)), late: 2 * about } : {});
  }
  const h = (held ?? []).find(x => (Array.isArray(x?.codes) && x.codes.length ? x.codes : [x?.id]).includes(code));
  if (h?.back) return out("pm", "PM", "PM · landing failed", h.back.at ?? h.at, { late: PM_LATE });
  if (h) {
    const reason = landingWaitWords(h.waiting);
    return reason ? out("landing", "landing", `Landing · ${reason}`, h.waiting.since ?? h.at)
      : out("landing", "landing", "In landing queue", h.at);
  }
  // the designer; a member's question, prompt or block before its card's look or decide (T594: the card's amber line
  // already names the look, so the holder's line carries the member's wait, not a second "look")
  if (mine?.kind === "you" || (mine?.kind === "question" && mine.to === "you")) return out("you", "you", `Waiting on you · ${mine.kind === "question" ? "question" : mine.id ? itemKind(mine) : "permission"}`, mine.at);
  // what its member asks the PM or is blocked on, in a few words (T902)
  if (mine && who) {
    const why = few(mine.text), says = why && ` · ${why}`;
    if (mine.kind === "question") return out("pm", "PM", `${who} waiting on PM${says}`, mine.at, { late: MEMBER_LATE });
    if (mine.kind === "blocked") return out("member", who, limitHit(mine.text) ? `${who} stopped · ${LIMIT}` : `${who} blocked${says}`, mine.at, { red: true });
  }
  if (s === "you") return out("you", "you", `Waiting on you · ${fact?.item?.kind === "decide" ? "decide" : "look"}`, fact?.item?.at);
  if (s === "building" && who) {
    // its session ended (stopped, or not alive) with the card still building and nothing said why: it says so, red
    // (T540's eng4), its age from the session's end (its last sign of life, as the status line counts it; T574)
    if (ended(w, line, seen)) return out("member", who, `${who} stopped · ${UNKNOWN}`, (ms(w.lastSeen) !== null ? w.lastSeen : null) ?? stage.since ?? started, { red: true });
    const silent = w?.state === "silent" && !w.busy;
    return out("member", who, `${who} building`, stage.since ?? started, silent ? { red: true } : {});
  }
  // the PM's, from the member's done
  const doneAt = fact?.doneAt ?? (line?.kind === "done" ? line.at : undefined);
  // built outside the pool, it's reviewed already: its session's, with no clock on the PM (T852)
  if (s === "review" && stage.outside) return out("member", who, `With ${who}`, doneAt);
  const reviewing = (since) => { const { lead, late } = reviewWords(review); return out("pm", "PM", lead, review?.state === "running" ? review.at : since, late ? { late: PM_LATE } : {}); };
  if (s === "review") return reviewing(doneAt ?? started);
  if (s === "checks") {
    const c = stage.checks?.state ?? "running";
    if (c === "passed") return reviewing(doneAt ?? fact?.at);
    if (c === "failed") return out("pm", "PM", "PM · checks failed", fact?.at, { late: PM_LATE });
    return out("checks", "checks", "Checks running", checksStart(pr) ?? fact?.at, Number.isFinite(usualChecks) && usualChecks > 0 ? { late: 2 * usualChecks, of: Math.max(1, Math.round(usualChecks)) } : {});
  }
  return null;
}

/**
 * Every started or in-review card's holder, by code.
 * @param {{ progress?: { stages?: Record<string, any>, facts?: Record<string, any>, started?: { id: string, at?: string }[] }, waiting?: Record<string, any>,
 *   watch?: { at?: string, people?: Record<string, any> } | null, inbox?: Record<string, any>, landing?: any, held?: any[], prs?: Record<string, any>, reviews?: Record<string, any> }} f
 *   `inbox`: each member's latest line, by name; `prs`: prs.json by branch; `reviews`: reviewsByCard
 */
export function holdersFor({ progress = {}, waiting = {}, watch = null, inbox = {}, landing = null, held = [], prs = {}, reviews = {} } = {}) {
  const usualChecks = usualChecksMin(prs);
  const started = new Map((progress.started ?? []).map(t => [t.id, t.at]));
  // a member with no Building card: its wait goes to one card, its latest taken in review or checks (T559);
  // a card waiting on the designer's look carries it only when the member has no other, as its own line would hide the wait
  const stages = Object.entries(progress.stages ?? {});
  const building = new Set(stages.filter(([, st]) => st?.stage === "building" && st.who).map(([, st]) => st.who));
  const carrier = {};
  const rank = (c, st) => [st.stage === "you" ? 0 : 1, ms(started.get(c)) ?? -Infinity];
  for (const [code, st] of stages) {
    const who = st?.who ?? null;
    if (!who || building.has(who) || !["review", "checks", "you"].includes(st.stage)) continue;
    const [k, t] = rank(code, st), cur = carrier[who];
    if (!cur || k > cur.k || (k === cur.k && t > cur.t)) carrier[who] = { code, k, t };
  }
  for (const who of Object.keys(carrier)) carrier[who] = carrier[who].code;
  const out = {};
  for (const [code, stage] of Object.entries(progress.stages ?? {})) {
    const who = stage?.who ?? null;
    const pr = Object.values(prs ?? {}).find(r => r?.state === "open" && (r.codes ?? []).includes(code)) ?? null;
    const h = holderOf(code, {
      stage, fact: progress.facts?.[code], started: started.get(code), wait: who ? waiting?.[who] ?? null : null,
      w: who ? watch?.people?.[who] ?? null : null, line: who ? inbox?.[who] ?? null : null, landing, held, pr, usualChecks,
      fallback: !!who && carrier[who] === code, seen: watch?.at, review: reviews[code] ?? null,
    });
    if (h) out[code] = h;
  }
  return out;
}

/** "4 min", "2 h", "1 h 20 min", "3 d" (status-line.mjs's span, its words kept together). */
function span(min) {
  const m = Math.max(0, Math.floor(min));
  if (m < 60) return `${m}${NB}min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}${NB}h${m % 60 && h < 10 ? `${NB}${m % 60}${NB}min` : ""}`;
  return `${Math.floor(h / 24)}${NB}d`;
}

/**
 * A holder as its line reads at `now`: { text, lead, age, red }. `age`: how long it has had the card ("12 min"; with a
 * usual time, "4 of 9 min"); "" with no time. `red`: past its usual time (`late` minutes from `at`), or flagged.
 */
export function holderWords(h, now = Date.now()) {
  if (!h) return null;
  const t = ms(h.at), min = t === null ? null : Math.max(0, (now - t) / 60_000);
  const age = min === null ? "" : h.of && h.kind === "landing" ? `${Math.floor(min)}${NB}of${NB}${h.of}${NB}min` : span(min);
  const red = !!h.red || (min !== null && Number.isFinite(h.late) && min > h.late);
  const sep = h.kind === "landing" && h.of ? " " : " · ";
  return { text: age ? `${h.lead}${sep}${age}` : h.lead, lead: h.lead, sep, age, red };
}

/* ---------------- the story ---------------- */

/** A review file's verdict, in one line: its "Verdict:" line's words, else its first line saying pass or send back. */
export function verdictOf(text) {
  const lines = String(text ?? "").split("\n").map(l => l.replace(/^[#>*\s-]+/, "").replace(/\*\*/g, "").trim()).filter(Boolean);
  const v = lines.map(l => /\bverdict\b\s*[:-]?\s*(.*)$/i.exec(l)?.[1]?.trim()).find(Boolean);
  if (v) return shorten(v, 140);
  const said = lines.find(l => /\b(pass(es|ed)?|send[- ]back|sent back)\b/i.test(l));
  return said ? shorten(said.replace(/^.*?\b(PASS|SEND BACK|pass|send[- ]back)\b/i, "$1"), 140) : "";
}

/** What each history kind (card-chat.mjs cardHistory) says in the story; kinds not here (the filed words, the
 *  conversation) aren't the work's story. */
const SAID = {
  taken: (e) => `Taken${e.text ? " " + e.text : ""}`,
  started: (e) => `${e.who ?? e.text} started`,
  question: (e) => `Asked: ${e.text.replace(/^[\w-]+: /, "")}`,
  blocked: (e) => `Blocked: ${e.text.replace(/^[\w-]+: /, "")}`,
  done: (e) => `Reported done: ${e.text.replace(/^[\w-]+: /, "")}`,
  rebased: (e) => `Merged main in: ${e.text.replace(/^[\w-]+: /, "")}`,
  answer: (e) => `PM ${e.text}`,
  back: (e) => `PM sent it back ${e.text}`,
  look: (e) => `You answered the look: ${e.text}`,
  decide: (e) => `You answered: ${e.text}`,
  asked: (e) => `Asked you: ${e.text}`,
  merged: () => "Merged",
  finished: (e) => `Finished ${e.text}`.trim(),
  closed: (e) => `Closed${e.text ? ": " + e.text : ""}`,
};
/** Who said each kind: the member, the PM, the designer or the harness. */
const BY = { started: "member", question: "member", blocked: "member", done: "member", rebased: "member", progress: "member", answer: "pm", back: "pm", review: "pm", look: "you", decide: "you", asked: "pm" };

/**
 * A card's story (T570), newest first: plain lines with their times ({ at, text, by }), from its history (card-chat.mjs
 * cardHistory: its member's reports, the PM's answers and send-backs, the designer's answers, its take and merge), its
 * member's progress lines, its review files' verdicts and its PR's checks.
 * @param {{
 *   history?: { at: string, kind: string, text: string, who?: string }[],
 *   progress?: { at: string, text: string }[],
 *   reviews?: { at: string, name: string, verdict: string }[],
 *   pr?: { number?: number, opened?: string, head?: string, suite?: any, checks?: any, merged?: string } | null,
 * }} f
 * @returns {{ at: string, text: string, by: string }[]}
 */
export function cardStory({ history = [], progress = [], reviews = [], pr = null } = {}) {
  const out = [];
  for (const e of history) { const say = SAID[e.kind]; if (say && e.at) out.push({ at: e.at, text: say(e), by: BY[e.kind] ?? "harness" }); }
  for (const l of progress) if (l.at && !/\bstarted\.?$/i.test(String(l.text).trim())) out.push({ at: l.at, text: String(l.text), by: "member" });
  for (const r of reviews) if (r.at) out.push({ at: r.at, text: `Review${r.verdict ? ": " + r.verdict : " written"} (${r.name})`, by: "pm" });
  if (pr?.number) {
    if (pr.opened) out.push({ at: pr.opened, text: `PR #${pr.number} opened`, by: "harness" });
    const suite = pr.suite?.head && pr.suite.head === pr.head ? pr.suite : null;
    if (suite?.at) out.push({ at: suite.at, text: "Tests started on the PC", by: "harness" });
    if (suite?.ended && suite.state === "green") out.push({ at: suite.ended, text: "Tests passed on the PC", by: "harness" });
    if (suite?.ended && suite.state === "red") out.push({ at: suite.ended, text: "Tests failed on the PC", by: "harness" });
    if (suite?.state === "unrun" && suite.ended) out.push({ at: suite.ended, text: "Tests not run: the PC was down", by: "harness" });
    const c = pr.checks && (!pr.checks.head || pr.checks.head === pr.head) ? pr.checks : null;
    if (c?.passedAt) out.push({ at: c.passedAt, text: "Checks passed", by: "harness" });
    if (c?.state === "fail" && (c.failedAt ?? c.at)) out.push({ at: c.failedAt ?? c.at, text: `Checks failed${c.failed?.length ? ": " + c.failed.map(x => x?.name ?? x).filter(Boolean).join(", ") : ""}`, by: "harness" });
  }
  // one line per time and words (a done can also be a history line and a progress line)
  const seen = new Set();
  return out.filter(l => { const k = l.at + "\0" + l.text; if (seen.has(k)) return false; seen.add(k); return true; })
    .map((l, i) => [l, i]).sort(([a, i], [b, j]) => (ms(b.at) ?? 0) - (ms(a.at) ?? 0) || j - i).map(([l]) => l);
}
