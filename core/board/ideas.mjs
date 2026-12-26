// Ideas (T506 step two, T535): "the idea owns the conversation; cards hang off it". Nothing is migrated: an idea is read
// from where it lies today. Pure (no files), so the board's state, the fixtures and the tests share it.
//
//   an open Brainstorm                          → Active (`unread` while its last answer isn't opened, T633), or Done once its cards are (T632: a card merged, every other
//                                                 merged, a To do note or closed unmerged, and nothing new since)
//   an archived or closed Brainstorm            → Done (its conclusion's first line the reason)
//   a question the designer asked (T639)        → as a Brainstorm (`from: "question"`): Active, Done once its cards are;
//                                                 archived without making anything, or Done in Ask → Done; one whose
//                                                 last turn is before QUESTIONS_FROM (the day this landed) → Done, its
//                                                 cards left as they were (quick tasks, To do notes)
//   a To do / Later note not made from one      → Parked, "saved for later" (its id the note's T#)
//   a study                                     → Active while its card is open, or a look or decide of it waits on the
//                                                 designer (T1024); else Parked, Done once decided or archived (`doc` its page)
//
// A note, card or study a Brainstorm made (the Brainstorm's or its thread's `tasks` / `ideas` / `studies`, or the
// card's own `question`) is that idea's card, never an idea of its own; a card belongs to one idea, the oldest that
// names it. A card no idea names is a quick task (absent from `cardIdea`).
//
// Park, Drop and Pick up (core/board/actions.mjs idea-park, idea-pickup) are kept apart in <data>/ideas.json (`marks`,
// by idea id), so questions.json, todo.json and the studies files stay as today's board reads them:
//   { parked?: { at, reason }, dropped?: { at, reason }, pickedUp?: at, seed?: { at, text }, cards?: Todo[], kept?: [] }
// Parked wins over what the source says; dropped makes it Done with its reason; Pick up clears both. `cards`: the
// queued cards that left Queued with it (whole, as next.json had them), offered back once it is picked up. `seed`:
// what its next fresh model session starts from (its summary, concept and conclusion). `kept`: the chat's lines the
// designer kept (T864, idea-extras.mjs).
//
// An idea the designer said Proceed on stays Active while what it set going is built (`build`, T909: idea-extras.mjs
// buildOf), and is Done once they press Reviewed.
//
// A summary (T864, `summaries`: <data>/idea-summaries.json, core/idea-summary.mjs) shows as the idea's `summary`.
//
// A look or decide belongs to an idea when it names the idea's Q ("D-Q715colour", decided.md's rule for an item's id, or
// the Q in its title) or one of its cards: an open one marks the idea as needing the designer, `itemIdea` maps it to the
// idea (the idea chip on Your work's items), and its event stays on the idea once the item is cleared from the queue,
// read from the decisions decided.md keeps (`completed.decisions`). The one an Active idea's badge counts is its `needs`
// (T982), so the opened idea shows the item its badge speaks of.
import { memo } from "../memo.mjs";
import { VERDICTS, buildOf, buildWords, isBuilt, keptOf, opensStudy, verdictLocked } from "./idea-extras.mjs";
import { byCode, finalCodes, namesCode } from "./progress.mjs";
import { landingWaitWords } from "./holder.mjs";
import { statusLine, span } from "./status-line.mjs";

/** The track's stages, in order. */
export const IDEA_STAGES = ["Talk", "Review", "Concept", "Cards", "Build", "In review", "Done"];
/** A card's words on the track and in an event are cut to this. */
export const CARD_TITLE = 60;
/** A Done group shows at most this many cards (`count` says how many it holds). */
export const DONE_SHOWN = 50;

// parkRefusal: its own module (park-rule.mjs), so the page's apply.mjs reads it without this file's node imports
export { parkRefusal } from "./park-rule.mjs";

const idWord = memo(code => new RegExp(String.raw`^[A-Z]+-${code}(?![0-9])[a-z0-9]*$`));
const first = (text) => String(text ?? "").split("\n")[0].trim();
const cut = (text, n) => { const t = first(text).replace(/\s+/g, " "); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const dollars = (n) => "$" + (Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toFixed(2));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Dec 4" from an ISO date or time; "" for none. */
export const day = (at) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(at ?? "")); return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}` : ""; };
const newest = (...ats) => ats.filter(Boolean).sort().at(-1) ?? "";
/** A status line's words with plain spaces (its ages keep theirs together for a card face; a list has no need). */
const plain = (line) => (line ? line.text.replace(/\u00a0/g, " ") : "");

/** Questions whose last turn is before this are Done (T639): answered before questions became features, kept where
 *  they can be read, out of Active. From here on a question lands in Active. */
export const QUESTIONS_FROM = "2026-12-12T18:00:00.000Z";

/** A question the designer asked in Ask (T639): a thread's first question that is no Brainstorm, no Make or Summarize
 *  turn, no Assess (`about`, its idea's), no card's answer (`cardAnswer`, its card's thread) and not dismissed. */
export const isAsked = (q) => !!q && !q.brainstorm && !q.followUp && !q.makeIdea && !q.makeTask && !q.makeStudy && !q.makeConcept
  && !q.about && !q.cardAnswer && !q.dismissed;

/** The turns of a Brainstorm's chat: its question and its responses (never a Make turn), each with its answer. */
const turns = (q) => [q, ...(q.thread ?? []).filter(t => !t.makeIdea && !t.makeTask && !t.makeStudy && !t.makeConcept)];
const messagesOf = (q) => turns(q).reduce((n, t) => n + 1 + (t.answer ? 1 : 0), 0);
/** The cards a Brainstorm made: its own and its thread's `ideas`, `tasks` and `studies`, in the order made; and the one
 *  idea, task and study an Ask question makes (T639: `idea`, `task`, `study`, kept by a thread grown into a Brainstorm). */
const madeBy = (q) => [q, ...(q.thread ?? [])].flatMap(t => [...(t.ideas ?? []), ...(t.tasks ?? []), ...(t.studies ?? []), ...[t.idea, t.task, t.study].filter(Boolean)]);
/** When a thread was last added to: its turns and their answers. */
const lastTurn = (q) => newest(...turns(q).flatMap(t => [t.at, t.answer?.at]));

/**
 * The board's ideas and what hangs off them.
 * @param {object} f  the state's parts: `questions` (questionsFor: roots with their threads), `todo`, `next`, `taken`
 *   (taken.json), `studies` / `studiesArchived` / `studiesDecided`, `queue`, `answers`, `progress`, `completed`,
 *   `releases`, and `marks` (<data>/ideas.json); `completed.decisions` are the answered looks and decides (decided.md);
 *   `questionsFrom` (a capture's or a fixture's, older than the day T639 landed) in place of QUESTIONS_FROM
 * @param {number} now  ms
 * @returns {{ ideas: import("../types").Idea[], cardIdea: Record<string, string>, itemIdea: Record<string, string>, inReview: import("../types").InReviewCard[], doneGroups: import("../types").DoneGroup[] }}
 */
export function ideasOf(f, now = Date.now()) {
  // cards by their real codes (T575): a card taken under a sentence ("Sliders snap…", was T336) is T336, with its words
  const questions = f.questions ?? [], todo = f.todo ?? [], next = byCode(f.next), taken = byCode(f.taken);
  const queue = f.queue ?? {}, answers = f.answers ?? {}, progress = f.progress ?? {}, marks = f.marks ?? {}, summaries = f.summaries ?? {};
  const lines = f.completed?.lines ?? [], tags = f.completed?.releases ?? [];
  const stages = progress.stages ?? {};
  const state = { progress, next };

  // every card the board knows, by its code: where it lies and its words
  const inTodo = new Map(todo.filter(t => t.id).map(t => [t.id, t]));
  const inNext = new Map(next.filter(t => t.id).map(t => [t.id, t]));
  const inTaken = new Map(taken.filter(t => t.id).map(t => [t.id, t]));
  const inUnqueued = new Map((f.unqueued ?? []).filter(t => t.id).map(t => [t.id, t])); // taken off the queue unstarted (T239)
  const shipped = new Map(); // code → its done line (the newest that names it)
  for (const l of lines) for (const c of finalCodes(l.text)) if (!shipped.has(c)) shipped.set(c, l);
  const dateOf = (tag) => tags.find(r => r.tag === tag)?.date ?? null;
  const shelvedText = new Map(Object.values(marks).flatMap(m => (m?.cards ?? []).map(c => [c.id, c.text])));
  const textOf = (code) => inNext.get(code)?.text ?? inTaken.get(code)?.text ?? inTodo.get(code)?.text ?? shelvedText.get(code) ?? inUnqueued.get(code)?.text ?? "";
  const label = (code) => { const t = cut(textOf(code), CARD_TITLE); return t ? `${code} · ${t}` : code; };
  const decided = f.completed?.decisions ?? [];
  /** Whether an item's id is one of `code`'s, by decided.md's rule: D-T503chat, L-T498, D-Q715colour. */
  const idOf = (itemId, code) => idWord(code).test(String(itemId ?? ""));
  /** Whether a look or decide names a card (as its status line reads it) or an idea's Q (by its id too). */
  const names = (it, code) => namesCode(it, code) || (/^Q\d+$/.test(code) && idOf(it?.id, code));
  const reviewLine = (code) => {
    const line = statusLine({ code }, state, now);
    const fact = progress.facts?.[code];
    const reason = line?.kind === "landing" && !fact?.running && landingWaitWords(fact?.waiting);
    return reason ? `${plain(line)} · ${reason}` : plain(line);
  };
  /** The open look or decide that names a card or an idea's Q (not answered yet), a look first. */
  const waits = (code) => {
    // Progression already checked for open requests unrelated to the retained look.
    if (stages[code]?.stage === "landing") return null;
    for (const kind of ["look", "decide"]) {
      const it = (queue[kind] ?? []).find(x => !(x.id in answers) && names(x, code));
      if (it) return { kind, it };
    }
    return null;
  };
  /** Where a card is: 'saved' (a To do note), 'queued', 'build', 'review', 'done', or 'shelved' (its idea parked). */
  const where = (code) => {
    if (shipped.has(code)) return "done";
    if (shelvedText.has(code) && !inNext.has(code) && !inTaken.has(code)) return "shelved";
    // a taken card finished or closed is done whatever its last stage says (a closed card keeps a stale "review")
    const t = inTaken.get(code);
    if (t && (t.finished || t.closed)) return "done";
    const s = stages[code]?.stage;
    if (s === "merged") return "done";
    if (s === "building") return "build";
    if (s === "review" || s === "checks" || s === "you" || s === "landing") return "review";
    if (inNext.has(code) || s === "queued" || s === "briefed") return "queued";
    if (t) return "queued";
    if (inTodo.has(code)) return "saved";
    return shelvedText.has(code) ? "shelved" : "done";
  };
  const open = (code) => ["queued", "build", "review"].includes(where(code));

  // ---- which idea each card is (one each: the oldest idea that names it) ----
  const cardIdea = {};
  const claim = (code, id) => { if (code && !(code in cardIdea)) cardIdea[code] = id; };
  const brainstorms = questions.filter(q => q.brainstorm && !q.followUp);
  // the designer's questions (T639); one from before QUESTIONS_FROM is Done and claims no card
  const from = f.questionsFrom ?? QUESTIONS_FROM;
  const asked = questions.filter(isAsked), earlier = new Set(asked.filter(q => lastTurn(q) < from));
  const talks = [...brainstorms, ...asked.filter(q => !earlier.has(q))];
  const threadIds = new Map(talks.flatMap(q => [q, ...(q.thread ?? [])].map(t => [t.id, q.id])));
  for (const q of talks) for (const c of madeBy(q)) claim(c, q.id);
  // an unqueued card (unqueued.json, T239) keeps the feature its Make a task linked it to (T660)
  for (const t of [...todo, ...next, ...taken, ...(f.unqueued ?? [])]) if (t.id && threadIds.has(t.question)) claim(t.id, threadIds.get(t.question));
  for (const [id, m] of Object.entries(marks)) for (const c of m?.cards ?? []) claim(c.id, id);
  const studies = [...(f.studies ?? []), ...(f.studiesDecided ?? []), ...(f.studiesArchived ?? [])].filter((s, i, all) => all.findIndex(x => x.name === s.name) === i);
  // a study its Brainstorm's card wrote is that idea's; any other study is an idea, and its card its own
  const ownStudies = studies.filter(s => !(s.card && s.card in cardIdea));
  for (const s of ownStudies) claim(s.card, `study:${s.name}`);
  // a plan's card queued for a loose study (T867: `ringmaster next add --idea study:<name>`)
  for (const t of [...todo, ...next, ...taken, ...(f.unqueued ?? [])]) if (t.id && ownStudies.some(s => t.idea === `study:${s.name}`)) claim(t.id, t.idea);
  const cardsOf = (id) => Object.keys(cardIdea).filter(c => cardIdea[c] === id);

  /** An idea's prototype (T867): the study its newest open study look links, else the one its verdict was on. `look`: the
   *  open look a verdict clears; one with a branch, or paired with a merge decide, is a merge's and isn't, nor is one of
   *  a study decided or archived already. */
  const ideaOfStudy = (s) => (ownStudies.includes(s) ? `study:${s.name}` : cardIdea[s.card]);
  const prototypeOf = (id, m, cards) => {
    const mine = studies.filter(s => ideaOfStudy(s) === id), v = m?.verdict;
    const merges = (l) => { const d = l.for && (queue.decide ?? []).find(x => x.id === l.for); return !!(l.branch || d?.branch || d?.kind); };
    const look = (queue.look ?? []).findLast(l => l.study === true && !(l.id in answers) && !merges(l) && mine.some(s => !s.decided && !s.archived && opensStudy(l.link, s.name)));
    if (!look && !v) return undefined;
    const s = mine.find(x => (look ? opensStudy(look.link, x.name) : x.name === v.study));
    // any look of the verdict's study posted since, answered or not, whatever else is up on the idea
    const newer = v && ((queue.look ?? []).findLast(l => l.study === true && !(Date.parse(l.asked) <= Date.parse(v.at)) && opensStudy(l.link, v.study))?.id ?? "");
    const locked = v && verdictLocked(v, { cards, takenAt: c => inTaken.get(c)?.at ?? "", studyAt: mine.find(x => x.name === v.study)?.at, look: newer });
    return {
      study: s?.name ?? v.study, title: look ? String(look.title ?? s.title) : v.title, url: look ? look.link : v.url, ...(look ? { look: look.id } : {}),
      ...(v ? { verdict: { how: v.how, at: v.at, ...(v.words ? { words: v.words } : {}), ...(v.ask ? { asks: v.ask } : {}), ...(v.reviewed ? { reviewed: { at: v.reviewed.at, key: v.reviewed.key, ...(v.reviewed.none ? { none: true } : {}) } } : locked ? { locked } : {}) } } : {}),
    };
  };
  /** What a Proceed on the idea set going (T909), or null. */
  const buildFrom = (m, cards) => buildOf(m?.verdict, cards, { where, takenAt: c => inTaken.get(c)?.at ?? "" });
  const prototyped = (id, m, cards) => { const prototype = prototypeOf(id, m, cards); return prototype ? { prototype } : {}; };

  /** The track's card stages, and the idea's needs, from its cards. */
  const cardTrack = (cards) => {
    const track = {}, add = (stage, item) => (track[stage] ??= []).push(item);
    let you = null;
    const releases = [];
    for (const code of cards) {
      const at = where(code), card = { kind: "card", id: code };
      if (at === "saved") add("Cards", { text: label(code), line: "saved for later", open: card });
      else if (at === "shelved") add("Cards", { text: label(code), line: "out of Queued", open: card });
      else if (at === "queued") add("Cards", { text: label(code), line: plain(statusLine({ code }, state, now)) || (stages[code]?.stage === "briefed" ? "briefed" : "queued"), open: card });
      else if (at === "build") add("Build", { text: label(code), line: plain(statusLine({ code }, state, now)) || "building", open: card });
      else if (at === "review") {
        const w = waits(code), line = reviewLine(code);
        if (w) { you ??= w; add("In review", { text: label(code), line: line.includes("waiting on you") ? line : "waiting on you", open: { kind: w.kind, id: w.it.id }, you: true }); }
        else add("In review", { text: label(code), line: line || "in review", open: card });
      } else {
        const tag = shipped.get(code)?.release ?? null;
        if (tag) { if (!releases.includes(tag)) releases.push(tag); }
        else add("Done", { text: label(code), line: shipped.has(code) || stages[code]?.stage === "merged" ? "merged, not released yet" : "closed", open: card });
      }
    }
    // the releases first, the newest leading (as `completed.releases` lists them), then the cards no release holds yet
    releases.sort((a, b) => tags.findIndex(r => r.tag === a) - tags.findIndex(r => r.tag === b));
    const shippedIn = releases.map(tag => { const d = day(dateOf(tag)); return { text: tag, ...(d ? { line: `shipped ${d}` } : {}), open: { kind: "release", id: tag } }; });
    if (shippedIn.length) track.Done = [...shippedIn, ...(track.Done ?? [])];
    return { track, you, release: releases[0] };
  };
  /** Cards queued in the same minute are one event: "T522, T523 queued · @mixers" (their @ references), opening the first. */
  const queuedEvents = (cards) => {
    const by = new Map();
    for (const code of cards) {
      const at = (inNext.get(code) ?? inTaken.get(code))?.at;
      if (at) by.set(at.slice(0, 16), [...(by.get(at.slice(0, 16)) ?? []), { code, at }]);
    }
    return [...by.values()].map(g => {
      const refs = [...new Set(g.flatMap(c => String(textOf(c.code)).match(/@[\w./-]*\w/g) ?? []))];
      return { at: g[0].at, text: `${g.map(c => c.code).join(", ")} queued${refs.length ? ` · ${refs.join(" ")}` : ""}`, open: { kind: "card", id: g[0].code } };
    });
  };
  /** The looks and decides of a card or an idea's Q: asked (and its answer) while the item is on the queue (`at`: when
   *  it was asked, where no time of its own is known), then, once cleared, what decided.md kept of it. */
  const itemEvents = (code, at) => {
    const out = [], onQueue = new Set();
    for (const kind of ["look", "decide"]) for (const it of (queue[kind] ?? []).filter(x => names(x, code))) {
      const when = it.verifiedAt ?? it.asked ?? at, answered = it.id in answers;
      const word = kind === "look" ? "Look" : "Decide", o = { kind, id: it.id };
      onQueue.add(it.id);
      out.push({ at: when, text: `${word} asked: ${cut(it.title ?? it.what ?? it.q ?? code, CARD_TITLE)}`, open: o, ...(answered ? {} : { you: true }) });
      if (answered) out.push({ at: when, text: `${word}: ${cut(answers[it.id], CARD_TITLE)}`, open: o });
    }
    // by its id, or (T552) by its title, as the queue's item was found: one named only in its title keeps its event
    for (const d of decided) if (!onQueue.has(d.id) && (idOf(d.id, code) || namesCode({ title: d.title }, code)))
      out.push({ at: d.at ?? d.date ?? "", text: `${d.id.startsWith("L-") ? "Look" : "Decide"}: ${cut(d.title, CARD_TITLE)} — ${cut(d.answer, CARD_TITLE)}` });
    return out;
  };
  /** The cards' events: queued (with its @ references), taken, asked, answered, shipped. */
  const cardEvents = (cards) => [...queuedEvents(cards), ...cards.flatMap(code => {
    const out = [], card = { kind: "card", id: code }, t = inNext.get(code) ?? inTaken.get(code);
    const s = stages[code], started = (progress.started ?? []).find(x => x.id === code);
    if (s?.who && started?.at) out.push({ at: started.at, text: `${s.who} took ${code}`, open: card });
    out.push(...itemEvents(code, progress.facts?.[code]?.item?.at ?? t?.at ?? ""));
    const line = shipped.get(code);
    if (line?.release) out.push({ at: dateOf(line.release) ? `${dateOf(line.release)}T23:59:59.999Z` : "", text: `${code} shipped in ${line.release}`, open: { kind: "release", id: line.release } });
    return out;
    })];
  const sorted = (events) => events.map((e, i) => ({ e, i })).sort((a, b) => (a.e.at < b.e.at ? -1 : a.e.at > b.e.at ? 1 : a.i - b.i)).map(x => x.e);
  const markEvents = (m) => [
    ...(m?.parked ? [{ at: m.parked.at, text: m.parked.reason ? `Parked: ${m.parked.reason}` : "Parked" }] : []),
    ...(m?.dropped ? [{ at: m.dropped.at, text: m.dropped.reason ? `Dropped: ${m.dropped.reason}` : "Dropped" }] : []),
    ...(["proceed", "refine"].includes(m?.verdict?.how) ? [{ at: m.verdict.at, text: `${VERDICTS[m.verdict.how]}${m.verdict.words ? `: ${cut(m.verdict.words, CARD_TITLE)}` : ""}` }] : []),
    ...(m?.verdict?.reviewed ? [{ at: m.verdict.reviewed.at, text: "Reviewed" }] : []),
    ...(m?.pickedUp ? [{ at: m.pickedUp, text: "Picked up" }] : []),
  ];
  /** Whether a card merged (T632): on a done line, its stage merged, or finished by a merge (taken.json). A card closed
   *  or swept without one is done but not merged. */
  const merged = (code) => shipped.has(code) || stages[code]?.stage === "merged" || inTaken.get(code)?.finished?.by === "merge";
  /** When a merged card landed: its merge (taken.json), else the end of the day its release shipped; "" when unknown. */
  const landedAt = (code) => {
    const t = inTaken.get(code), tag = shipped.get(code)?.release, d = tag ? dateOf(tag) : null;
    return (t?.finished?.by === "merge" ? t.finished.at : undefined) ?? (d ? `${d}T23:59:59.999Z` : "");
  };
  /** When a card was taken off without merging (unqueued.json, or taken.json's closed / finished); "" when unknown. */
  const takenOffAt = (code) => {
    const t = inTaken.get(code), time = (x) => (typeof x?.at === "string" ? x.at : ""); // a bare string has `.at` too: the method
    return time(inUnqueued.get(code)?.unqueued) || time(t?.closed) || time(t?.finished);
  };
  /** Whether an Active idea's work is over (T632): at least one card merged, and every other card merged, a To do note
   *  (D-T632todo: a To do note doesn't hold it) or closed without merging (neither holds it nor counts as done), and
   *  nothing came after the last merge: no message, card or Pick up (`activity`, the idea's own times; null while a
   *  look or decide of it waits on the designer). A merge whose time isn't known keeps it Active, as before.
   *  D-T650dropped (T651): an idea whose cards were ALL taken off with none merged, none open (every card done or a To do
   *  note) is done too, the last take-off standing for the last merge: a message or card after it, or a take-off whose
   *  time isn't known, keeps it Active. An idea with no cards is unchanged. */
  const cardsDone = (cards, m, activity) => {
    if (!activity) return false;
    const at = cards.map(where), done = cards.filter((c, i) => at[i] === "done" && merged(c));
    if (at.some(w => w !== "done" && w !== "saved")) return false;
    const off = done.length ? [] : cards.filter((c, i) => at[i] === "done");
    if (!done.length && !off.length) return false;
    const landed = done.length ? done.map(landedAt) : off.map(takenOffAt);
    if (landed.some(x => !x)) return false;
    const last = newest(...landed);
    const since = newest(...activity, m?.pickedUp, ...cards.map(c => (inNext.get(c) ?? inTaken.get(c) ?? inTodo.get(c))?.at));
    return !(since > last);
  };
  /** Why it was put aside; none while a verdict's why isn't answered (T867). */
  const whyOf = (aside) => (aside.reason ? { reason: aside.reason } : {});
  /** An idea's state from its source's (`was`), its mark and its cards: a build (T909) wins, then parked; an Active one whose cards are
   *  done is Done (cardsDone, given its `activity`); a Done idea is Active again while a card of it is open. */
  const settle = (was, m, cards, activity = null) => {
    // Proceed on its prototype: Active while that is built (T909), a Park or Drop on a later look too, then out of Ideas
    // for good, whatever its cards do (T867)
    const build = buildFrom(m, cards);
    if (build) return { state: "active", build };
    if (m?.parked) return { state: "parked", ...whyOf(m.parked) };
    if (m?.verdict?.how === "proceed") return { state: "done", reason: m.verdict.reviewed ? (m.verdict.reviewed.none ? "reviewed" : "built and reviewed") : "in Build and Deploy" };
    if (was.state === "active" && !m?.dropped && cardsDone(cards, m, activity)) return { state: "done", reason: "its cards are done", cardsDone: true };
    const done = m?.dropped ? { state: "done", dropped: true, ...whyOf(m.dropped) } : was;
    if (done.state === "done" && cards.some(open)) return { ...done, state: "active", reopened: true };
    return done;
  };
  const badgeOf = ({ you, running, track, cards, reopened, release, build, prototype }) => {
    // a study posted again while its first look is open: the look its card answers, the newest (prototypeOf)
    const card = you?.it.study === true && prototype?.look && opensStudy(you.it.link, prototype.study) ? queue.look.find(l => l.id === prototype.look) : null;
    const it = card ?? you?.it;
    const needs = you && { needs: { kind: you.kind, id: it.id, title: cut(it.title ?? it.what ?? it.q ?? it.id, CARD_TITLE) } };
    if (build) return { badge: buildWords(build, you && (you.kind === "look" ? "Look" : "Decide")), ...(you || isBuilt(build) ? { you: true } : {}), ...needs };
    if (you) return { badge: you.kind === "look" ? "Look needs you" : "Decide needs you", you: true, ...needs };
    if (running) return { badge: "Fable review running" };
    // a Done idea a fix reopened says so in place of the fix's own stage: listed after Queued (the brief's order), an
    // open card would always match Building, In review or Queued first and this would never show
    if (reopened) return { badge: release ? `Shipped ${release} · fix open` : "Fix open" };
    if (track.Build?.length) return { badge: "Building" };
    if (track["In review"]?.length) return { badge: "In review" };
    if (cards.some(c => where(c) === "queued")) return { badge: "Queued" };
    return { badge: "Talking" };
  };

  const ideas = [];
  // ---- Brainstorms, and the designer's questions (T639) ----
  for (const q of [...brainstorms, ...asked]) {
    const m = marks[q.id], cards = cardsOf(q.id);
    // a question: archived by a Make stays as its cards say; archived alone, or Done in Ask, is Done
    const was = q.brainstorm
      ? (q.archived || q.closed ? { state: "done", ...(first(q.conclusion?.text) ? { reason: first(q.conclusion.text) } : {}) } : { state: "active" })
      : earlier.has(q) ? { state: "done", reason: "asked before questions were features" }
        : q.closed ? { state: "done", ...(first(q.conclusion?.text) ? { reason: first(q.conclusion.text) } : {}) } // called decided (T858)
          : q.archived && !(q.idea || q.task || q.study) ? { state: "done", reason: "archived" }
          : q.done ? { state: "done", reason: "done in Ask" } : { state: "active" };
    const { track: cardStages, you: cardYou, release } = cardTrack(cards);
    // a card's look or decide first, then one naming the idea itself
    const you = cardYou ?? waits(q.id);
    // what came after its cards landed holds it Active (T632): a message, a review, a concept; a look or decide waiting
    const activity = you ? null : [...turns(q).flatMap(t => [t.at, t.answer?.at]), ...(q.reviews ?? []).map(r => r.at), ...(q.concepts ?? []).map(c => c.at)];
    const { reopened, ...st } = settle(was, m, cards, activity);
    const n = messagesOf(q), reviews = q.reviews ?? [], concepts = q.concepts ?? [];
    const track = { Talk: [{ text: "This chat", line: n === 1 ? "1 message" : `${n} messages` }] };
    if (reviews.length) track.Review = reviews.map(r => ({
      text: "Fable review", open: { kind: "review", id: r.id },
      line: r.answer ? (r.answer.failed ? "failed" : `done · ${dollars(r.answer.cost ?? 0)}`) : r.running ? `running · ${span((now - Date.parse(r.at)) / 60000).replace(/\u00a0/g, " ")}` : "didn't come back",
    }));
    const savedSlugs = new Set();
    const conceptItems = concepts.map(c => {
      const slug = c.save?.slug ?? c.slug, isSaved = !!(c.save?.saved || c.save?.branch);
      const line = c.writing ? "writing" : c.lost ? "lost" : isSaved ? (savedSlugs.has(slug) ? "updated" : "saved") : c.save?.error ? "not saved" : "draft";
      if (isSaved) savedSlugs.add(slug);
      return { text: slug ? `${slug}.md` : "Concept", line, open: { kind: "concept", id: c.id } };
    });
    if (conceptItems.length) track.Concept = conceptItems;
    Object.assign(track, cardStages);
    const lastSaved = concepts.findLast(c => c.save?.saved || c.save?.branch);
    const doc = lastSaved ? lastSaved.save.saved?.rel ?? `${lastSaved.save.slug}.md` : undefined;
    const events = sorted([
      ...reviews.flatMap(r => [
        { at: r.at, text: "Fable review started", open: { kind: "review", id: r.id } },
        ...(r.answer ? [{ at: r.answer.at, text: r.answer.failed ? "Fable review failed" : `Fable review back · ${dollars(r.answer.cost ?? 0)}`, open: { kind: "review", id: r.id } }] : []),
      ]),
      ...concepts.filter(c => c.save?.saved || c.save?.branch).map(c => ({ at: c.save.saved?.at ?? c.save.branch?.at ?? c.save.at, text: `Concept saved: ${c.save.slug}.md`, open: { kind: "concept", id: c.id } })),
      ...cardEvents(cards), ...itemEvents(q.id, q.at), ...markEvents(m),
      // an item that names both the idea's Q and one of its cards is said once
    ].filter((e, i, all) => all.findIndex(x => x.text === e.text && x.at === e.at && x.open?.id === e.open?.id) === i));
    const shelved = m?.cards?.length ? m.cards.map(c => ({ id: c.id, text: c.text })) : undefined;
    // T864: the asker's name for it and where it stands, from the last answer that gave a good pair
    const said = turns(q).findLast(t => t.answer?.name && t.answer.stand)?.answer;
    const sum = summaries[q.id]?.summary ? summaries[q.id] : null, kept = keptOf(m);
    ideas.push({
      id: q.id, title: first(q.text), ...(said ? { name: said.name, stand: said.stand } : {}), ...st, from: q.brainstorm ? "brainstorm" : "question",
      at: newest(q.at, ...turns(q).flatMap(t => [t.at, t.answer?.at]), ...reviews.flatMap(r => [r.at, r.answer?.at]), ...concepts.map(c => c.at), m?.parked?.at, m?.dropped?.at, m?.verdict?.at, m?.verdict?.reviewed?.at, m?.pickedUp, q.closed, q.archived),
      ...(st.state === "active" ? badgeOf({ you, running: reviews.some(r => r.running && !r.answer), track, cards, reopened, release, build: st.build, ...prototyped(q.id, m, cards) }) : {}),
      // T633: the PM's last answer in its chat not opened since (`read`, cleared by the designer's next response)
      ...(st.state === "active" && turns(q).at(-1).answer && !q.read ? { unread: true } : {}),
      // T858: the To do note it was picked up from, so the note's open chat goes on as this one's
      ...(m?.from ? { note: m.from } : {}),
      ...(doc ? { doc } : {}), ...(release ? { release } : {}),
      ...(sum ? { summary: { at: sum.at, upTo: sum.upTo, text: sum.summary, decisions: sum.decisions ?? [], topics: sum.topics ?? [] } } : {}),
      ...(kept.length ? { kept } : {}),
      ...prototyped(q.id, m, cards),
      cards, messages: n, track, events, ...(shelved ? { shelved } : {}),
    });
  }
  // ---- To do and Later notes: every one its own Parked row (T661), wherever it came from. One a Brainstorm or a
  // question made (`of`: that idea) stays on that idea's track too, and is no idea to park or pick up: Start and Drop ----
  for (const t of todo) {
    if (!t.id || ideas.some(i => i.id === t.id)) continue;
    const of = cardIdea[t.id], m = of ? undefined : marks[t.id];
    const { reopened: _r, ...st } = settle({ state: "parked", reason: "saved for later" }, m, []);
    ideas.push({ id: t.id, title: first(t.text), ...st, from: "todo", ...(of ? { of } : {}), at: newest(t.at, m?.dropped?.at), cards: [], messages: 0, track: {}, events: sorted(markEvents(m)) });
  }
  // ---- studies ----
  for (const s of ownStudies) {
    const id = `study:${s.name}`, m = marks[id], cards = cardsOf(id);
    const decided = s.decided, words = first(decided?.words);
    const { track, you: cardYou, release } = cardTrack(cards), { prototype } = prototyped(id, m, cards);
    // what of it waits on the designer: its card's, one naming a card that finished, or a look at its page that names none (T1024)
    const its = cardYou ?? cards.map(waits).find(Boolean) ?? (prototype?.look ? { kind: "look", it: queue.look.find(l => l.id === prototype.look) } : null);
    const was = decided ? { state: "done", ...(decided.how === "drop" ? { dropped: true } : {}), ...(words ? { reason: words } : {}) }
      : s.archived ? { state: "done", reason: "archived" }
        : its || cards.some(open) ? { state: "active", ...(first(s.note) ? { reason: first(s.note) } : {}) } // its note: the search and its chat's line read it
          : { state: "parked", reason: first(s.note) || "study" };
    const { reopened, ...st } = settle(was, m, cards);
    // a build's badge (T909) and a reopened study's stay their cards' own
    const you = was.state === "active" && !st.build && !reopened ? its : cardYou;
    ideas.push({
      id, title: s.title || s.name, ...st, from: "study", at: newest(s.at, decided?.at, s.archived, m?.parked?.at, m?.dropped?.at, m?.verdict?.at, m?.verdict?.reviewed?.at),
      ...(st.state === "active" ? badgeOf({ you, running: false, track, cards, reopened, release, build: st.build, prototype }) : {}),
      ...(prototype ? { prototype } : {}),
      doc: s.url, ...(release ? { release } : {}), cards, messages: 0, track, events: sorted([...cardEvents(cards), ...markEvents(m)]),
    });
  }

  // ---- which idea each look and decide on the queue is: the one whose Q it names, else its card's ----
  const itemIdea = {};
  for (const it of [...(queue.look ?? []), ...(queue.decide ?? [])]) {
    if (!it?.id) continue;
    const of = talks.find(q => names(it, q.id))?.id ?? cardIdea[Object.keys(cardIdea).find(c => names(it, c)) ?? ""];
    if (of) itemIdea[it.id] = of;
  }

  // ---- In review: every card past its member's done and not merged ----
  const inReview = Object.entries(stages).filter(([id]) => where(id) === "review").map(([id, s]) => {
    const line = reviewLine(id);
    return { id, text: first(textOf(id)) || id, ...(line ? { line } : {}), ...(s.who ? { who: s.who } : {}), ...(waits(id) ? { you: true } : {}) };
  });

  // ---- Done by release: each planned version (oldest first; the first is the next to cut), the last shipped one, and the lines no version holds ----
  // a card's `at` is when it finished (taken.json); a line with no T code has no card id (its F id is the line's, not a card's)
  const cardOf = (l) => {
    const id = finalCodes(l.text)[0], at = id ? inTaken.get(id)?.finished?.at : undefined;
    return { ...(id ? { id } : {}), text: l.text, ...(at ? { at } : {}) };
  };
  const group = (version, status, ls, at) => ({ version, status, ...(at ? { at } : {}), cards: ls.slice(0, DONE_SHOWN).map(cardOf), count: ls.length });
  const doneGroups = [];
  // every open version, oldest first by semver (T627: v0.9 before v0.10), not the plan file's order; the board's
  // Release… is on the first
  const semver = (v) => (/^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? "")) ?? []).slice(1).map(Number);
  const older = (a, b) => { const x = semver(a.version), y = semver(b.version); if (!x.length || !y.length) return y.length - x.length; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
  for (const v of [...(f.releases?.versions ?? [])].sort(older)) doneGroups.push(group(v.version, "planned", v.lines ?? []));
  const last = tags[0];
  if (last) doneGroups.push(group(last.tag, "shipped", lines.filter(l => l.release === last.tag), last.date));
  const loose = f.releases ? (f.releases.lines ?? []).filter(l => !l.version) : lines.filter(l => !l.release);
  if (loose.length) doneGroups.push(group(null, "none", loose));

  // Active first (the ones waiting on you, then the newest activity), then Parked, then Done, each newest first
  const rank = { active: 0, parked: 1, done: 2 };
  ideas.sort((x, y) => rank[x.state] - rank[y.state] || (x.state === "active" ? (y.you ? 1 : 0) - (x.you ? 1 : 0) : 0) || String(y.at ?? "").localeCompare(String(x.at ?? "")));

  return { ideas, cardIdea, itemIdea, inReview, doneGroups };
}
