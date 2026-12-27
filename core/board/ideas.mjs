// Ideas (T506 step two, T535): "the idea owns the conversation; cards hang off it". Nothing is migrated: an idea is read
// from where it lies today. Pure (no files), so the board's state, the fixtures and the tests share it.
//
//   a Brainstorm, open or archived              → Active (`unread` while its last answer isn't opened, T633) until the designer presses
//                                                 Done, Park or Drop on it
//   a question the designer asked (T639)        → as a Brainstorm (`from: "question"`) once something is made from it; till then
//                                                 it is in the closed line at the list's foot (`aside: "question"`, T1027)
//   a To do / Later note not made from one      → Parked, "saved for later" (its id the note's T#)
//   a study                                     → Active while its card is open, or a look or decide of it waits on the
//                                                 designer (T1024) (`doc` its page); decided, archived or with no card left to
//                                                 finish, in the closed line (`aside: "study"`)
//
// Only the designer's Done ends an idea (T1027): `marks[id].done`. What the rules before that had in Done by DONE_FROM
// (cards all landed, T632; its chat closed or archived; asked before QUESTIONS_FROM) stays there until something comes to
// it: a message, a card, a look or decide, a verdict. So every idea, question and study is in one of four places: Active,
// Parked, Done, or the closed line.
//
// A note, card or study made from an idea is that idea's, never an idea of its own (T1026, idea-links.mjs): one its chat
// made (the Brainstorm's or its thread's `tasks` / `ideas` / `studies`, or the card's own `question`), and what came out
// of those (`from`, `idea`), any number of steps down. A card belongs to one idea: its own link wins over `from`, and
// of two chats that made it, the oldest. A card with no idea above it is a quick task (absent from `cardIdea`).
//
// Park, Drop and Pick up (core/board/actions.mjs idea-park, idea-pickup) are kept apart in <data>/ideas.json (`marks`,
// by idea id), so questions.json, todo.json and the studies files stay as today's board reads them:
//   { done?: { at, cards, items }, parked?: { at, reason }, dropped?: { at, reason }, pickedUp?: at, seed?: { at, text }, cards?: Todo[], kept?: [] }
// `done` holds until something comes after it, but for the `cards` and `items` (looks, decides) that were open then.
// Parked wins over what the source says; dropped makes it Done with its reason; Pick up clears all three. `cards`: the
// queued cards that left Queued with it (whole, as next.json had them), offered back once it is picked up. `seed`:
// what its next fresh model session starts from (its summary, concept and conclusion). `kept`: the chat's lines the
// designer kept (T864, idea-extras.mjs).
//
// `build` counts the tasks it set going: those of the Proceed on it (T909: idea-extras.mjs buildOf), else every one of it.
//
// A summary (T864, `summaries`: <data>/idea-summaries.json, core/idea-summary.mjs) shows as the idea's `summary`.
//
// A look or decide belongs to an idea when it names the idea's Q ("D-Q715colour", decided.md's rule for an item's id, or
// the Q in its title) or one of its cards: an open one marks the idea as needing the designer, `itemIdea` maps it to the
// idea (the idea chip on Your work's items), and its event stays on the idea once the item is cleared from the queue,
// read from the decisions decided.md keeps (`completed.decisions`). The one an Active idea's badge counts is its `needs`
// (T982), so the opened idea shows the item its badge speaks of.
import { memo } from "../memo.mjs";
import { ideaLinks, pageCards, pagesOf } from "./idea-links.mjs";
import { GOES_ON, VERDICTS, buildOf, buildWords, keptOf, markOf, opensStudy, shelvedOf, stillWords, unreviewed, verdictLocked } from "./idea-extras.mjs";
import { byCode, finalCodes, namesCode } from "./progress.mjs";
import { isStudy } from "../capture-limit.mjs";
import { landingWaitWords } from "./holder.mjs";
import { statusLine, span } from "./status-line.mjs";
import { chatUnread, turnsOf } from "./unread.mjs";
import { joinedInto, topOf } from "./idea-joins.mjs";

/** The track's stages, in order. */
export const IDEA_STAGES = ["Talk", "Review", "Concept", "Cards", "Build", "In review", "Done"];
/** A card's words on the track and in an event are cut to this. */
export const CARD_TITLE = 60;
/** A Done group shows at most this many cards (`count` says how many it holds). */
export const DONE_SHOWN = 50;

// parkRefusal: its own module (park-rule.mjs), so the page's apply.mjs reads it without this file's node imports
export { parkRefusal } from "./park-rule.mjs";

export const idWord = memo(code => new RegExp(String.raw`^[A-Z]+-${code}(?![0-9])[a-z0-9]*$`));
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

/** The day the designer's Done became the only end of an idea (T1027). One that was Done by the rules before it (its cards
 *  all landed, its chat closed or archived) stays Done while all it is Done by is older than this and nothing came since;
 *  from here on what lands, closes or is said leaves an idea Active until they press Done. */
export const DONE_FROM = "2026-12-26T02:07:00.000Z";

/** A question the designer asked in Ask (T639): a thread's first question that is no Brainstorm, no Make or Summarize
 *  turn, no Assess (`about`, its idea's), no card's answer (`cardAnswer`, its card's thread) and not dismissed. */
export const isAsked = (q) => !!q && !q.brainstorm && !q.followUp && !q.makeIdea && !q.makeTask && !q.makeStudy && !q.makeConcept
  && !q.about && !q.cardAnswer && !q.dismissed;

/** The turns of a Brainstorm's chat: its question and its responses (never a Make turn), each with its answer. */
const turns = (q) => turnsOf(q).filter(t => t === q || (!t.makeIdea && !t.makeTask && !t.makeStudy && !t.makeConcept));
const messagesOf = (q) => turns(q).reduce((n, t) => n + 1 + (t.answer ? 1 : 0), 0);
/** The cards a Brainstorm made: its own and its thread's `ideas`, `tasks` and `studies`, in the order made; and the one
 *  idea, task and study an Ask question makes (T639: `idea`, `task`, `study`, kept by a thread grown into a Brainstorm). */
const madeBy = (q) => [q, ...(q.thread ?? [])].flatMap(t => [...(t.ideas ?? []), ...(t.tasks ?? []), ...(t.studies ?? []), ...[t.idea, t.task, t.study].filter(Boolean)]);
/** When a thread was last added to: its turns and their answers. */
const lastTurn = (q) => newest(...turns(q).flatMap(t => [t.at, t.answer?.at]));

/** Whether a look or decide names a card (as its status line reads it) or an idea's Q (by its id too: D-Q715colour). */
export const namesIdea = (it, code) => namesCode(it, code) || (/^Q\d+$/.test(code) && idWord(code).test(String(it?.id ?? "")));

/** Whether look or decide `it` was asked after `at`; any was with no `at`. One a Change put back (`askedFirst`) was asked before it. */
export const askedAfter = (it, at) => !at || Date.parse(it?.askedFirst ?? it?.asked) > Date.parse(at);

/**
 * The board's ideas and what hangs off them.
 * @param {object} f  the state's parts: `questions` (questionsFor: roots with their threads), `todo`, `next`, `taken`
 *   (taken.json), `studies` / `studiesArchived` / `studiesDecided`, `queue`, `answers`, `progress`, `completed`,
 *   `releases`, `joins` (idea-joins.mjs), and `marks` (<data>/ideas.json); `completed.decisions` are the answered looks and decides (decided.md);
 *   `questionsFrom` (a capture's or a fixture's, older than the day T639 landed) in place of QUESTIONS_FROM, and `doneFrom` in place of DONE_FROM
 * @param {number} now  ms
 * @returns {{ ideas: import("../types").Idea[], cardIdea: Record<string, string>, itemIdea: Record<string, string>, ideaItems: Record<string, string>, studyIdeas: Record<string, string>, inReview: import("../types").InReviewCard[], doneGroups: import("../types").DoneGroup[] }}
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
  const shelvedText = new Map(Object.values(marks).flatMap(m => shelvedOf(m).map(c => [c.id, c.text])));
  const textOf = (code) => inNext.get(code)?.text ?? inTaken.get(code)?.text ?? inTodo.get(code)?.text ?? shelvedText.get(code) ?? inUnqueued.get(code)?.text ?? "";
  const label = (code) => { const t = cut(textOf(code), CARD_TITLE); return t ? `${code} · ${t}` : code; };
  const decided = f.completed?.decisions ?? [];
  const joins = f.joins ?? [];
  /** Card or idea `code`, and the chats joined to it (T1031): what named one of them names it. */
  const had = (code) => (joins.length && /^Q\d+$/.test(code) ? [code, ...joinedInto(joins, code).filter(j => j.kind === "chat").map(j => j.from)] : [code]);
  /** Whether an item's id is one of `code`'s, by decided.md's rule: D-T503chat, L-T498, D-Q715colour. */
  const idOf = (itemId, code) => had(code).some(c => idWord(c).test(String(itemId ?? "")));
  /** Whether an item is `code`'s: by its words, or as one that something of the idea followed from, or that followed itself (T1030). */
  const names = (it, code) => had(code).some(c => namesIdea(it, c)) || onDecide(it?.id) === code;
  const reviewLine = (code) => {
    const line = statusLine({ code }, state, now);
    const fact = progress.facts?.[code];
    const reason = line?.kind === "landing" && !fact?.running && landingWaitWords(fact?.waiting);
    return reason ? `${plain(line)} · ${reason}` : plain(line);
  };
  /** The open look or decide that names a card or an idea's Q (not answered yet), a look first; asked `after` then, when given. */
  const waits = (code, after = "") => {
    // Progression already checked for open requests unrelated to the retained look.
    if (stages[code]?.stage === "landing") return null;
    for (const kind of ["look", "decide"]) {
      const it = (queue[kind] ?? []).find(x => !(x.id in answers) && names(x, code) && askedAfter(x, after));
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

  // ---- which idea each card and study is (one each, idea-links.mjs) ----
  const brainstorms = questions.filter(q => q.brainstorm && !q.followUp);
  // the designer's questions (T639); one from before QUESTIONS_FROM is Done and claims no card,
  // but one made from it since DONE_FROM, which brings it into Active (T1027)
  const from = f.questionsFrom ?? QUESTIONS_FROM, doneFrom = f.doneFrom ?? DONE_FROM;
  const asked = questions.filter(isAsked), earlier = new Set(asked.filter(q => lastTurn(q) < from));
  const talks = [...brainstorms, ...asked.filter(q => !earlier.has(q))];
  // a card queued as a study, whose first page may not be up yet
  const research = c => (inNext.get(c) ?? inTaken.get(c) ?? inUnqueued.get(c))?.category === "research" && isStudy({ card: textOf(c) });
  const cardAt = (c) => (inNext.get(c) ?? inTaken.get(c) ?? inTodo.get(c) ?? inUnqueued.get(c))?.at ?? "";
  const revived = [...earlier].flatMap(q => {
    const ids = new Set([q, ...(q.thread ?? [])].map(t => t.id));
    return [...madeBy(q), ...[...next, ...taken].filter(t => ids.has(t.question)).map(t => t.id)].filter(c => cardAt(c) > doneFrom).map(c => [c, q.id]);
  });
  const { cardIdea, studyIdea, joined, studyOf } = ideaLinks(f, {
    research,
    made: [...talks.flatMap(q => madeBy(q).map(c => [c, q.id])), ...revived],
    threads: new Map(talks.flatMap(q => [q, ...(q.thread ?? [])].map(t => [t.id, q.id]))),
    onStudy: new Map([...pagesOf(f).filter(s => talks.some(q => q.id === f.decides?.[s.decide]) || f.decides?.[s.decide]?.startsWith("study:")).map(s => [s.name, f.decides[s.decide]]), ...pagesOf(f).map(s => [s.name, topOf(joins, s.idea)]).filter(([, id]) => talks.some(q => q.id === id)), ...brainstorms.flatMap(q => turns(q).filter(t => t.onStudy).map(t => [t.onStudy, q.id])),
      ...joins.filter(j => j.kind === "study").map(j => [j.from.slice(6), topOf(joins, j.into)])]),
    notes: joins.filter(j => j.kind === "note").map(j => [j.from, topOf(joins, j.into)]),
  });
  const studies = pagesOf(f), ideaOfStudy = (s) => studyIdea.get(s.name);
  /** The idea decide `id` was put on; a study's is its chat's once it has one. */
  function onDecide(id) { const i = Object.hasOwn(f.decides ?? {}, id ?? "") ? f.decides[id] : undefined; return i?.startsWith("study:") ? studyIdea.get(i.slice(6)) ?? i : i; }
  const began = new Map(brainstorms.flatMap(q => turns(q).filter(t => t.fromDecide).map(t => [t.fromDecide, q.id])));
  // a study with an idea above it is that idea's; any other is an idea
  const ownStudies = studies.filter(s => ideaOfStudy(s) === `study:${s.name}`), cardOfPage = pageCards(f);
  // a study's card: one a page names, or one queued as a study
  const studyCards = new Set([...studies.map(cardOfPage), ...Object.keys(cardIdea).filter(research)]);
  const cardsOf = (id) => Object.keys(cardIdea).filter(c => cardIdea[c] === id);

  /** Verdict `v`, and those before it, with the `joined` cards of `cards` that were there by then, all of them for one given
   *  under a study that has joined since (`via`): one stored before T1026 names none of them, and they are neither the PM
   *  starting on it nor, once started or off the queue by then, its build. */
  const knowing = (v, cards, all = !!v?.via) => {
    if (!v) return v;
    const by = (at) => !(at > v.at), were = cards.filter(c => (all || joined.has(c)) && !v.cards?.includes(c));
    const off = (c) => inUnqueued.get(c)?.unqueued?.at;
    const started = were.filter(c => (inTaken.get(c)?.at ? by(inTaken.get(c).at) : where(c) === "done" && by(off(c))));
    const there = were.filter(c => started.includes(c) || (!inTaken.has(c) && by((inNext.get(c) ?? inTodo.get(c) ?? inUnqueued.get(c))?.at)));
    const before = v.before?.verdict ? { before: { ...v.before, verdict: knowing(v.before.verdict, cards, all || !!v.before.verdict.via) } } : {};
    return { ...v, cards: [...(v.cards ?? []), ...there], ...(v.own ? { own: [...v.own, ...started] } : {}), ...before };
  };
  /** The title the designer gave idea `id` (T1031), over any the agent has: its own mark's, never one of a study that joined it. */
  const titleOf = (id) => (marks[id]?.title?.text ? { name: marks[id].title.text, renamed: true } : {});
  /** What an idea's own mark and its studies' say (idea-extras.mjs markOf), as { mark, key? }. */
  const markFor = (id) => markOf(marks, id, studies.filter(s => ideaOfStudy(s) === id).map(s => s.name));
  /** The newest open look at a page of `of`, its studies: one a verdict clears. One with a branch, or paired with a merge decide, is a
   *  merge's and isn't, nor is one of a study decided or archived already. */
  const openLook = (of) => {
    const merges = (l) => { const d = l.for && (queue.decide ?? []).find(x => x.id === l.for); return !!(l.branch || d?.branch || d?.kind); };
    return (queue.look ?? []).findLast(l => l.study === true && !(l.id in answers) && !merges(l) && of.some(s => !s.decided && !s.archived && opensStudy(l.link, s.name)));
  };
  /** `alone`, study `s`'s own cards, on an idea with more on it (T1026). */
  const aloneOn = (id, mine, cards, s) => (id !== `study:${s.name}` && (mine.length > 1 || cards.some(c => studyOf(c) !== s.name)) ? { alone: cards.filter(c => studyOf(c) === s.name) } : {});
  /** An idea's prototype (T867): the study its newest open study look links, else the one its verdict was on. `look`: the
   *  open look a verdict clears; one with a branch, or paired with a merge decide, is a merge's and isn't, nor is one of
   *  a study decided or archived already. */
  const prototypeOf = (id, m, cards, key) => {
    const mine = studies.filter(s => ideaOfStudy(s) === id), v = m?.verdict;
    const look = openLook(mine);
    if (!look && !v) return undefined;
    const s = mine.find(x => (look ? opensStudy(look.link, x.name) : x.name === v.study));
    // any look of the verdict's study posted since, answered or not, whatever else is up on the idea
    const newer = v && ((queue.look ?? []).findLast(l => l.study === true && !(Date.parse(l.asked) <= Date.parse(v.at)) && opensStudy(l.link, v.study))?.id ?? "");
    const locked = v && verdictLocked(knowing(v, cards), { cards: v.alone ? cards.filter(c => studyOf(c) === v.study) : cards, takenAt: c => inTaken.get(c)?.at ?? "", studyAt: mine.find(x => x.name === v.study)?.at, look: newer });
    return {
      study: s?.name ?? v.study, title: look ? String(look.title ?? s.title) : v.title, url: look ? look.link : v.url, ...(look ? { look: look.id } : {}),
      // on an idea with more on it (T1026), a Drop takes this study alone, with these cards of its own
      ...(look ? aloneOn(id, mine, cards, s) : {}),
      ...(v ? { verdict: { how: v.how, at: v.at, ...(v.alone ? { alone: true, ...(m.parked ? { parked: true } : {}) } : {}), ...(key ? { via: key } : {}), ...(v.words ? { words: v.words } : {}), ...(v.reviewed ? { reviewed: { at: v.reviewed.at, key: v.reviewed.key, ...(v.reviewed.none ? { none: true } : {}) } } : locked ? { locked } : {}) } } : {}),
    };
  };
  /** What of an idea's studies waits on the designer (T1024), past its open cards' own: one naming a card of `cards` that finished,
   *  or a look at its page that names none; asked `after` then, when given. */
  const studyWaits = (cards, prototype, after = "") => {
    const card = cards.map(c => waits(c, after)).find(Boolean), it = prototype?.look && queue.look.find(l => l.id === prototype.look);
    return card ?? (it && askedAfter(it, after) ? { kind: "look", it } : null);
  };
  /** What a Proceed on the idea set going (T909), or null. */
  const buildFrom = (m, cards) => buildOf(knowing(m?.verdict, cards), cards, { where, takenAt: c => inTaken.get(c)?.at ?? "", guides: m?.guides });
  /** The tasks its queued build guides set going (T1030), as { landed, total, cards }, a study made since not among them; null with none queued. */
  const guideBuild = (m, cards) => (m?.guides?.length ? buildOf(undefined, cards.filter(c => !studyCards.has(c)), { where, takenAt: c => inTaken.get(c)?.at ?? "", guides: m.guides }) : null);
  /** An idea's prototype, and `prototypes`: its other studies with an open look, a Proceed nobody has Reviewed, or the last verdict
   *  while another's look leads (T1028). Each Proceed has its own part of the build: the cards of its study, and any other card from
   *  the newest Proceed before it. */
  const prototyped = (id, m, cards, key) => {
    const prototype = prototypeOf(id, m, cards, key);
    if (!prototype) return {};
    const mine = studies.filter(s => ideaOfStudy(s) === id), last = m?.verdict, went = unreviewed(last), all = buildFrom(m, cards);
    const since = c => inTaken.get(c)?.at ?? inNext.get(c)?.at ?? "", its = c => went.find(v => v.study === studyOf(c)) ?? went.find(v => v.at <= since(c)) ?? went.at(-1);
    const build = (v) => {
      if (!all || went.length < 2 || !went.includes(v)) return {};
      const own = all.cards.filter(c => its(c).study === v.study);
      return { build: { landed: own.filter(c => where(c) === "done").length, total: own.length, cards: own } };
    };
    const more = mine.filter(s => s.name !== prototype.study).flatMap(s => {
      const look = openLook([s]), v = last?.study === s.name && last.how !== "drop" ? last : went.find(x => x.study === s.name);
      if (!look && !v) return [];
      return [{ study: s.name, title: String(look?.title ?? v?.title ?? s.title), url: look?.link ?? v?.url ?? s.url, ...(look ? { look: look.id, ...aloneOn(id, mine, cards, s) } : {}),
        ...(v ? { verdict: { how: v.how, at: v.at, ...(v.words ? { words: v.words } : {}), ...(v !== last ? { older: true } : prototype.verdict?.locked ? { locked: prototype.verdict.locked } : {}) } } : {}), ...(look ? {} : build(v)) }];
    });
    return { prototype: { ...prototype, ...(prototype.look ? {} : build(went.find(v => v.study === prototype.study))) }, ...(more.length ? { prototypes: more } : {}) };
  };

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
      // the one a chat began with is its first message
      if (began.get(it.id) !== code) out.push({ at: when, text: `${word} asked: ${cut(it.title ?? it.what ?? it.q ?? code, CARD_TITLE)}`, open: o, ...(answered ? {} : { you: true }) });
      if (answered) out.push({ at: when, text: `${word}: ${cut(answers[it.id], CARD_TITLE)}`, open: o, item: it.id });
    }
    // by its id, or (T552) by its title, as the queue's item was found: one named only in its title keeps its event
    for (const d of decided) if (!onQueue.has(d.id) && (idOf(d.id, code) || namesCode({ title: d.title }, code) || onDecide(d.id) === code))
      out.push({ at: d.at ?? d.date ?? "", text: `${d.id.startsWith("L-") ? "Look" : "Decide"}: ${cut(d.title, CARD_TITLE)} — ${cut(d.answer, CARD_TITLE)}`, item: d.id });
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
  /** Verdict `v`, and while it is a Drop that took one study, the one it left standing under it. */
  const standing = (v) => (!v ? [] : [v, ...(v.alone ? standing(v.before?.verdict) : [])]);
  const markEvents = (m) => [
    ...(m?.parked ? [{ at: m.parked.at, text: m.parked.reason ? `Parked: ${m.parked.reason}` : "Parked" }] : []),
    ...(m?.dropped ? [{ at: m.dropped.at, text: m.dropped.reason ? `Dropped: ${m.dropped.reason}` : "Dropped" }] : []),
    ...standing(m?.verdict).flatMap(v => [
      ...(GOES_ON.includes(v.how) ? [{ at: v.at, text: `${VERDICTS[v.how]}${v.words ? `: ${cut(v.words, CARD_TITLE)}` : ""}`, ...(v.how === "refine" ? { item: `study:${v.study}` } : {}) }] : []),
      ...(v.alone ? [{ at: v.at, text: `Dropped the study ${cut(v.title, CARD_TITLE)}${v.words ? `: ${cut(v.words, CARD_TITLE)}` : ""}` }] : []),
      ...(v.reviewed ? [{ at: v.reviewed.at, text: "Reviewed" }] : []),
    ]),
    ...(m?.guides ?? []).map((g, i) => ({ at: g.at, text: i ? "Changed build guide queued" : "Build guide queued" })),
    ...(m?.done ? [{ at: m.done.at, text: "Done" }] : []),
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
  /** When a done card ended, merged or not; "" when unknown. One finished without a merge and released since ended when it
   *  finished: its release day is later, and would bring an idea that was Done back (T1027). */
  const endedAt = (code) => {
    const t = inTaken.get(code), merge = t?.finished?.by === "merge";
    return merged(code) ? (!merge && (t?.finished?.at || t?.closed?.at)) || landedAt(code) : takenOffAt(code);
  };
  /** Whether an idea was Done before DONE_FROM because its cards were (T632, the rule until T1027): at least one card merged,
   *  and every other card merged, a To do note (D-T632todo) or closed without merging, or all of them taken off with none
   *  merged (T651); and nothing came after the last of it: no message, card or Pick up (`activity`, the idea's own times; null
   *  while a look or decide of it waits on the designer). A card that ended since DONE_FROM, or whose time isn't stored,
   *  never ends an idea this way. */
  const cardsDone = (cards, m, activity) => {
    if (!activity) return false;
    const at = cards.map(where), done = cards.filter((c, i) => at[i] === "done" && merged(c));
    if (at.some(w => w !== "done" && w !== "saved")) return false;
    const off = done.length ? [] : cards.filter((c, i) => at[i] === "done");
    if (!done.length && !off.length) return false;
    const landed = done.length ? done.map(landedAt) : off.map(takenOffAt);
    if (landed.some(x => !x) || cards.some((c, i) => at[i] === "done" && endedAt(c) > doneFrom)) return false;
    const last = newest(...landed);
    const since = newest(...activity, m?.pickedUp, m?.back, ...cards.map(c => (inNext.get(c) ?? inTaken.get(c) ?? inTodo.get(c))?.at));
    return !(since > last);
  };
  /** Whether card `c` holds an idea with mark `m` Active: a study's card still open. Not one the verdict or the Park found
   *  going: that study's own card stays in review after its look is answered, and what was in progress at a Park finishes. */
  const studyOn = (c, m) => {
    if (!studyCards.has(c) || !open(c)) return false;
    const at = inTaken.get(c)?.at;
    return !(m?.parked && at && !(at > m.parked.at)) && !answered(c, m);
  };
  /** Whether `c` is the card of the study mark `m`'s verdict was given on, started before it. */
  const answered = (c, m) => !!m?.verdict && !((inTaken.get(c)?.at ?? "") > m.verdict.at) && studies.some(s => s.name === m.verdict.study && cardOfPage(s) === c);
  /** Why it was put aside; none while a verdict's why isn't answered (T867). */
  const whyOf = (aside) => (aside.reason ? { reason: aside.reason } : {});
  /** An idea's own standing verdict: the one under a Drop that took one study of it (`alone`). */
  const ownVerdict = (m) => { let v = m?.verdict; while (v?.alone) v = v.before?.verdict; return v; };
  /** Whether a look or decide of idea `id` or its `cards` came after `at`, waiting (`you` too) or answered since; not one of `had`, the
   *  ones that waited then. */
  const askedSince = (id, cards, at, you, had = []) => {
    const its = (it) => !had.includes(it.id) && [id, ...cards].some(c => names(it, c));
    return (!!you && !had.includes(you.it.id) && askedAfter(you.it, at))
      || ["look", "decide"].some(kind => (queue[kind] ?? []).some(it => its(it) && askedAfter(it, at)))
      || decided.some(d => d.at > at && !had.includes(d.id) && [id, ...cards].some(c => idOf(d.id, c) || namesCode({ title: d.title }, c) || onDecide(d.id) === c));
  };
  /** Whether anything came to an idea after `at` (T1027), which makes a Done one Active: the designer wrote (`told`, their
   *  turns' times), picked it up, or gave a verdict that goes on with it; a card was made or started; a look or decide was asked. */
  const cameSince = (at, { id, m, cards, told = [], you }, had = {}) => {
    const v = ownVerdict(m);
    return told.some(t => t > at) || m?.pickedUp > at || m?.back > at || (GOES_ON.includes(v?.how) && v.at > at)
      || cards.some(c => !had.cards?.includes(c) && cardAt(c) > at) || askedSince(id, cards, at, you, had.items);
  };
  /** Whether a look or decide of an idea asked after `at` waits on the designer now. */
  const waitsSince = (at, { id, cards, you }) => (!!you && askedAfter(you.it, at))
    || ["look", "decide"].some(kind => (queue[kind] ?? []).some(it => !(it.id in answers) && askedAfter(it, at) && [id, ...cards].some(c => names(it, c))));
  /** A study's row `i` but for the study's `own` card and look: once it is dropped from its own card, that task ending or
   *  showing its last look doesn't bring it back (T1024). */
  const withoutOwn = (i) => {
    const { own, you, prototype } = i, its = !!you && ((!!own.card && names(you.it, own.card)) || (prototype?.study === own.study && prototype.look === you.it.id));
    return { ...i, cards: i.cards.filter(c => c !== own.card), you: its ? null : you };
  };
  /** An idea's state (T1027), from its source's (`was`), its mark and its cards. The designer's own Done, Park and Drop come first;
   *  nothing but Done ends an idea, so all else is Active, but for what the rules before DONE_FROM had in Done by then.
   *  `ended`: when its source was closed or archived; `late`: that ends it no more when it came since DONE_FROM. `on`, a study on it that waits on the designer or is being made
   *  (studyOn), keeps it Active (T1026); a parked one only for what was asked or started since its Park, so what waited then
   *  stays in For you and the idea stays Parked. `came`: what those rules had in Done is Active for a look or decide that
   *  waits, which the board keeps (keepBack), so it isn't Done again once that is answered or withdrawn. */
  const settle = (was, i) => {
    const { m, cards, activity = null, on = false, ended = "", late = false, own } = i;
    if (m?.done && !cameSince(m.done.at, i, m.done)) return { state: "done" };
    if (m?.parked) return on ? { state: "active" } : { state: "parked", ...whyOf(m.parked) };
    const build = buildFrom(m, cards), v = ownVerdict(m);
    // the tasks a Proceed set going finish under a Drop (T909); once they have, it is dropped
    if (m?.dropped) return build && (!build.total || build.cards.some(open)) ? { state: "active" } : { state: on || cards.some(open) ? "active" : "done", dropped: true, ...whyOf(m.dropped) };
    // a study dropped from its own card stays dropped while something of it is open, until they go on with it
    const goesOn = m?.pickedUp > ended || (GOES_ON.includes(v?.how) && v.at > ended);
    const active = { state: "active", ...(was.dropped && !goesOn ? { dropped: true, ...whyOf(was) } : {}) };
    if (build || m?.done) return { state: "active" };
    if (on) return active;
    // an approved study starts nothing (T1030), so its own row stays until their Done, though the study itself is decided by it
    if (v?.how === "approve" && v.at >= ended) return { state: "active" };
    // from here on it is as the rules before DONE_FROM had it, until something comes
    let reviewed; // a Drop of one study may hold it (T1026)
    for (let x = m?.verdict; x && !reviewed; x = x.alone ? x.before?.verdict : null) reviewed = x.reviewed;
    const base = newest(doneFrom, ended, reviewed?.at), its = was.dropped && own ? withoutOwn(i) : i;
    const over = () => cameSince(base, its) || its.cards.some(c => where(c) === "done" && endedAt(c) > base);
    const came = () => (!(newest(m?.back, m?.pickedUp) > base) && waitsSince(base, its) ? { came: true } : {});
    if (v?.how === "proceed") return over() ? { state: "active", ...came() } : { state: "done", ...(reviewed?.none ? {} : { reason: reviewed ? "built" : "in Build and Deploy" }) };
    if (was.state === "active") return cardsDone(cards, m, activity) && !over() ? { state: "done", reason: "its cards are done", cardsDone: true }
      : { ...was, ...(!activity && cardsDone(cards, m, i.acts) ? came() : {}) };
    if (was.state === "done") return cards.some(open) || over() || (late && ended > doneFrom) ? { ...active, ...came() } : was;
    // a study nobody is on: a Pick up or a verdict that goes on with it brings it back, a card of its own that ended doesn't
    return cameSince(base, { ...i, cards: [], you: null }) ? { state: "active" } : was;
  };
  /** The tasks an idea set going (T1027), as { landed, total, cards }: those of the Proceed on it, else every card of it but its
   *  studies' own, a To do note and one put aside. One closed without landing isn't counted. Null with none. */
  const tasksOf = (m, cards) => {
    const set = buildFrom(m, cards), landed = c => merged(c) || inTaken.get(c)?.finished?.by === "done";
    const its = (set?.cards ?? cards.filter(c => !studyCards.has(c) && !["saved", "shelved"].includes(where(c)))).filter(c => where(c) !== "done" || landed(c));
    return its.length || (set && !set.total) ? { landed: its.filter(c => where(c) === "done").length, total: its.length, cards: its } : null;
  };
  const recordOf = (c) => inNext.get(c) ?? inTaken.get(c) ?? inTodo.get(c) ?? inUnqueued.get(c);
  /** Whether card `c` is work in the app (T1028), which keeps its idea from being dropped: a task queued, being built or landed. One
   *  taken back unbuilt, a To do note, one put aside and a study's own card aren't. A card a page names is a study's
   *  unless its own words say it's a task, or it merged: a build that showed a page is still a build. */
  const isWork = (c) => {
    const kind = recordOf(c)?.category, landed = merged(c) || !!inTaken.get(c)?.finished;
    if (studyCards.has(c) && (research(c) || (!merged(c) && (!kind || kind === "research")))) return false;
    return open(c) || landed;
  };
  /** Whether card `c` was taken off the queue and nothing of its builder shows yet. */
  const starting = (c) => inTaken.has(c) && !inNext.has(c) && where(c) === "queued";
  /** What a Drop of idea `i` goes by (T1028, idea-drop.mjs): `tasks`, the cards that refuse it, and `studies`, each study on it, page up
   *  or not: its own `tasks`, its `card`, the open `look` at it, `of` the study it was made from, and `making` while someone is on it,
   *  or it was taken to be started and has no page yet. */
  const dropParts = (i) => {
    if (i.of) return {}; // a note of another idea's: that idea has them
    const mine = studies.filter(s => ideaOfStudy(s) === i.id), tasks = i.cards.filter(isWork);
    const entry = (key, title, code, more = {}) => {
      const t = code ? recordOf(code) : null, of = t?.idea?.startsWith?.("study:") ? t.idea.slice(6) : t?.from ? studyOf(t.from) : "";
      const its = i.cards.filter(c => studyOf(c) === key), work = tasks.filter(c => its.includes(c)), notes = its.filter(c => where(c) === "saved");
      return { name: key, title, ...more, ...(code ? { card: code } : {}), ...(its.length ? { cards: its } : {}), ...(work.length ? { tasks: work } : {}), ...(notes.length ? { notes } : {}),
        ...(of && of !== key ? { of } : {}), ...(code && (where(code) === "build" || (starting(code) && !more.page)) ? { making: true } : {}) };
    };
    const paged = mine.map(s => {
      const look = (queue.look ?? []).findLast(l => l.study === true && !(l.id in answers) && !s.decided && !s.archived && opensStudy(l.link, s.name));
      return entry(s.name, s.title || s.name, cardOfPage(s), { page: true, url: s.url, ...(s.source ? { source: true } : {}), ...(look ? { look: look.id } : {}) });
    });
    const bare = i.cards.filter(c => research(c) && !mine.some(s => cardOfPage(s) === c) && where(c) !== "shelved").map(c => entry(c, cut(textOf(c), CARD_TITLE) || c, c));
    const all = [...paged, ...bare];
    return { ...(all.length ? { studies: all } : {}), ...(tasks.length ? { tasks } : {}) };
  };
  /** The round of a study of idea `id` being made (T1027), or 0: a study's card that is open past the last answer, or a
   *  Needs work whose next round isn't up. */
  const roundOf = (id, m, cards) => {
    const v = ownVerdict(m), mine = studies.filter(s => ideaOfStudy(s) === id), page = c => mine.find(s => cardOfPage(s) === c || s.name === studyOf(c));
    const card = cards.find(c => studyOn(c, m));
    if (card) return page(card)?.round ?? 1;
    if (v?.how !== "refine") return 0;
    // a page a discovery worker makes (T1042): its record says whether the next round is on its way
    const run = questions.find(q => q.id === id)?.work?.findLast(r => r.name === v.study);
    if (run) return ["waiting", "running"].includes(run.state) ? run.round : 0;
    const s = mine.find(x => x.name === v.study), up = s?.at > v.at || (queue.look ?? []).some(l => l.study === true && Date.parse(l.asked) > Date.parse(v.at) && opensStudy(l.link, v.study));
    return up && !cards.some(c => page(c) === s && open(c)) ? 0 : s?.round ?? 2;
  };
  /** What still goes on under an idea that is Parked or Done (T1027), in words. */
  const stillOf = (cards, m) => {
    const count = (...at) => cards.filter(c => !studyCards.has(c) && at.includes(where(c))).length;
    return stillWords({ build: count("build", "review"), queued: count("queued"), study: cards.some(c => studyCards.has(c) && ["build", "queued"].includes(where(c)) && !answered(c, m)) });
  };
  /** How an Active idea stands, on its row. */
  const badgeOf = ({ you, running, build, prototype, round, making }) => {
    // a study posted again while its first look is open: the look its card answers, the newest (prototypeOf)
    const card = you?.it.study === true && prototype?.look && opensStudy(you.it.link, prototype.study) ? queue.look.find(l => l.id === prototype.look) : null;
    const it = card ?? you?.it;
    if (you) return { badge: `Needs you: a ${you.kind}`, you: true, needs: { kind: you.kind, id: it.id, title: cut(it.title ?? it.what ?? it.q ?? it.id, CARD_TITLE) } };
    if (running) return { badge: "Fable review running" };
    if (round && !making) return { badge: `Round ${round} being made` };
    if (making) return { badge: `${making.round > 1 ? `Round ${making.round}` : making.kind === "research" ? "Research" : "Prototype"} ${making.state === "waiting" && making.full ? "waiting" : "being made"}` };
    return { badge: build ? buildWords(build) : "Talking" };
  };
  /** What an idea's row says of its state `st`: an Active one's badge and tasks, another's what still goes on. */
  const rowOf = (st, { id, m, cards, you, prototype }, running = false) => {
    if (st.state !== "active") { const still = stillOf(cards, m); return still ? { still } : {}; }
    const build = tasksOf(m, cards);
    return { ...badgeOf({ you, running, build, prototype, round: roundOf(id, m, cards), making: questions.find(q => q.id === id)?.work?.findLast(r => ["waiting", "running"].includes(r.state)) }), ...(build ? { build } : {}) };
  };

  /** What was joined to idea `id` (T1031), oldest first: the last is the one an undo takes back. */
  const joinsOn = (id) => {
    const its = joins.filter(j => { const at = topOf(joins, j.into); return (at.startsWith("study:") ? studyIdea.get(at.slice(6)) ?? at : at) === id; });
    return its.length ? { joins: its.map(j => ({ id: j.from, kind: j.kind, at: j.at, by: j.by, ...(j.name ? { name: j.name } : {}) })) } : {};
  };
  /** Each join in the chat's own words: who joined what (T1031). */
  const joinEvents = (id) => (joinsOn(id).joins ?? []).map(j => ({
    at: j.at, join: j.id, text: `${j.by === "pm" ? "The PM" : "You"} joined ${j.name ? `“${j.name}” (${j.id.replace(/^study:/, "")})` : j.id.replace(/^study:/, "")} to this${j.by === "pm" ? ", as you asked" : ""}`,
  }));
  const ideas = [], back = []; // `back`: the ideas in Done that something brought back, with their Done mark's time or null (keepBack)
  // ---- Brainstorms, and the designer's questions (T639) ----
  for (const q of [...brainstorms, ...asked]) {
    const { mark: m, key } = markFor(q.id), cards = cardsOf(q.id);
    // a question: archived by a Make stays as its cards say; archived alone, or Done in Ask, is Done
    const was = q.brainstorm
      ? (q.archived || q.closed ? { state: "done", ...(first(q.conclusion?.text) ? { reason: first(q.conclusion.text) } : {}) } : { state: "active" })
      : earlier.has(q) ? { state: "done", reason: "asked before questions were features" }
        : q.closed ? { state: "done", ...(first(q.conclusion?.text) ? { reason: first(q.conclusion.text) } : {}) } // called decided (T858)
          : q.archived && !(q.idea || q.task || q.study) ? { state: "done", reason: "archived" }
          : q.done ? { state: "done", reason: "done in Ask" } : { state: "active" };
    const { track: cardStages, you: cardYou, release } = cardTrack(cards);
    const { prototype, prototypes } = prototyped(q.id, m, cards, key);
    // a card's look or decide first, then one naming the idea itself, then its studies' (T1026)
    const its = cards.filter(c => studyCards.has(c)), you = cardYou ?? waits(q.id) ?? studyWaits(its, prototype);
    // what came after its cards landed holds it Active (T632): a message, a review, a concept; a look or decide waiting
    const acts = [...turns(q).flatMap(t => [t.at, t.answer?.at]), ...(q.reviews ?? []).map(r => r.at), ...(q.concepts ?? []).map(c => c.at)];
    const activity = you ? null : acts;
    const told = turns(q).filter(t => t !== q).map(t => t.at), idea = { id: q.id, m, cards, you, prototype, told };
    // a question nothing was made from has no row of its own, but in the closed line at the foot (T1027)
    const aside = !q.brainstorm && !cards.length && !madeBy(q).length && !m?.parked && !m?.dropped && !m?.done && !m?.verdict && !you
      && !q.writing && !q.writingTask && !q.writingStudy && !q.work?.length;
    const { came, ...st } = settle(was, { ...idea, activity, acts, on: !!studyWaits(its, prototype, m?.parked?.at) || its.some(c => studyOn(c, m)), ended: newest(q.closed, q.archived, q.done), late: !aside });
    if (came || (m?.done && st.state === "active")) back.push({ id: q.id, done: m?.done?.at ?? null });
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
      ...cardEvents(cards), ...itemEvents(q.id, q.at), ...markEvents(m), ...joinEvents(q.id),
      // an item that names both the idea's Q and one of its cards is said once
    ].filter((e, i, all) => all.findIndex(x => x.text === e.text && x.at === e.at && x.open?.id === e.open?.id) === i));
    const shelved = shelvedOf(m).length ? shelvedOf(m).map(c => ({ id: c.id, text: c.text })) : undefined;
    // T864: the asker's name for it and where it stands, from the last answer that gave a good pair
    // (an idea joined to it doesn't name it: only where nothing of its own does, T1031)
    const others = new Set(joinedInto(joins, q.id).flatMap(j => j.moved ?? [])), names = turns(q).filter(t => t.answer?.name && t.answer.stand);
    const said = (names.findLast(t => !others.has(`${t.id}@${t.at}`)) ?? names.at(-1))?.answer;
    const sum = summaries[q.id]?.summary ? summaries[q.id] : null, kept = keptOf(m);
    ideas.push({
      id: q.id, title: first(q.text), ...(said ? { name: said.name, stand: said.stand } : {}), ...titleOf(q.id), ...st, from: q.brainstorm ? "brainstorm" : "question",
      at: newest(q.at, ...turns(q).flatMap(t => [t.at, t.answer?.at]), ...reviews.flatMap(r => [r.at, r.answer?.at]), ...concepts.map(c => c.at), m?.parked?.at, m?.dropped?.at, m?.verdict?.at, m?.verdict?.reviewed?.at, m?.done?.at, m?.pickedUp, q.closed, q.archived),
      ...rowOf(st, idea, reviews.some(r => r.running && !r.answer)), ...(aside ? { aside: "question" } : {}),
      // T633: something new in its chat, by the one rule there is (T1031, unread.mjs)
      ...(chatUnread(q, st.state !== "active" && !aside) ? { unread: true } : {}),
      ...(m?.parked || (m?.dropped && st.state === "active") ? { held: true } : {}),
      // T858: the To do note it was picked up from, or the study its first message was on (T1030), so what is open there
      // goes on as this one's
      ...(m?.from ? { note: m.from } : {}),
      ...(doc ? { doc } : {}), ...(release ? { release } : {}),
      ...(sum ? { summary: { at: sum.at, upTo: sum.upTo, text: sum.summary, decisions: sum.decisions ?? [], topics: sum.topics ?? [] } } : {}),
      ...(kept.length ? { kept } : {}),
      ...(prototype ? { prototype } : {}), ...(prototypes ? { prototypes } : {}),
      ...(m?.guides?.length ? { guideBuild: guideBuild(m, cards) } : {}),
      cards, messages: n, track, events, ...(shelved ? { shelved } : {}), ...joinsOn(q.id),
    });
  }
  // ---- To do and Later notes: every one its own Parked row (T661), wherever it came from. One a Brainstorm or a
  // question made (`of`: that idea) stays on that idea's track too, and is no idea to park or pick up: Start and Drop ----
  for (const t of todo) {
    if (!t.id || ideas.some(i => i.id === t.id)) continue;
    // one joined to an idea is that idea's alone (T1031)
    if (joins.some(j => j.from === t.id) && (talks.some(q => q.id === cardIdea[t.id]) || cardIdea[t.id]?.startsWith("study:"))) continue;
    const of = cardIdea[t.id], m = marks[t.id]; // its mark holds: put aside while it was an idea of its own (T1026)
    const st = settle({ state: "parked", reason: "saved for later" }, { id: t.id, m, cards: [] });
    ideas.push({ id: t.id, title: first(t.text), ...st, from: "todo", ...(of ? { of } : {}), at: newest(t.at, m?.dropped?.at, m?.done?.at), cards: [], messages: 0, track: {}, events: sorted(markEvents(m)) });
  }
  // ---- studies ----
  for (const s of ownStudies) {
    const id = `study:${s.name}`, { mark: m, key } = markFor(id), cards = cardsOf(id);
    const decided = s.decided, words = first(decided?.words);
    const { track, you: cardYou, release } = cardTrack(cards), { prototype, prototypes } = prototyped(id, m, cards, key);
    const needs = studyWaits(cards, prototype), its = cardYou ?? needs;
    const was = decided ? { state: "done", ...(decided.how === "drop" ? { dropped: true } : {}), ...(words ? { reason: words } : {}) }
      : s.archived ? { state: "done", reason: "archived" }
        : its || cards.some(open) ? { state: "active", ...(first(s.note) ? { reason: first(s.note) } : {}) } // its note: the search and its chat's line read it
          : { state: "parked", reason: first(s.note) || "study" };
    // its own card and look don't bring back what the designer put away (T1024); those of a study on it do (T1026)
    // (one made from it has no page yet, and is counted as this study's until it has: T1027)
    const under = cards.filter(c => studyCards.has(c) && c !== cardOfPage(s) && (studyOf(c) !== s.name || (!!cardOfPage(s) && open(c))));
    const on = !!studyWaits(under, prototype?.study === s.name ? null : prototype, m?.parked?.at) || under.some(c => studyOn(c, m));
    const idea = { id, m, cards, you: its, prototype };
    const { came, ...st } = settle(was, { ...idea, on, ended: newest(decided?.at, s.archived), own: { card: cardOfPage(s), study: s.name } });
    if (came || (m?.done && st.state === "active")) back.push({ id, done: m?.done?.at ?? null });
    // a page nobody is on: decided, archived, shipped, or with no card recorded (T1027)
    const aside = st.state !== "active" && !m?.parked && !m?.dropped && !m?.done && !m?.verdict?.reviewed
      && (!!decided || !!s.archived || cards.every(c => where(c) === "done"));
    ideas.push({
      id, title: s.title || s.name, ...titleOf(id), ...st, from: "study", at: newest(s.at, decided?.at, s.archived, m?.parked?.at, m?.dropped?.at, m?.verdict?.at, m?.verdict?.reviewed?.at, m?.done?.at, m?.pickedUp),
      ...rowOf(st, idea), ...(aside ? { aside: "study" } : {}), ...(m?.parked || (m?.dropped && st.state === "active") ? { held: true } : {}),
      ...(prototype ? { prototype } : {}), ...(prototypes ? { prototypes } : {}),
      doc: s.url, ...(release ? { release } : {}), cards, messages: 0, track, events: sorted([...cardEvents(cards), ...markEvents(m), ...joinEvents(id)]), ...joinsOn(id),
      // the cards its Park took out of Queued, which Pick up and a first message put back, as a chat's
      ...(shelvedOf(m).length ? { shelved: shelvedOf(m).map(c => ({ id: c.id, text: c.text })) } : {}),
    });
  }

  for (const i of ideas) Object.assign(i, dropParts(i));

  // ---- which idea each look and decide on the queue is: the one whose Q it names, else its card's ----
  const itemIdea = {}, ideaItems = {};
  for (const it of [...(queue.look ?? []), ...(queue.decide ?? [])]) {
    if (!it?.id) continue;
    const of = [onDecide(it.id)].find(i => ideas.some(x => x.id === i)) ?? talks.find(q => names(it, q.id))?.id ?? cardIdea[Object.keys(cardIdea).find(c => names(it, c)) ?? ""];
    if (of) itemIdea[it.id] = of;
    // the same for those about the idea itself or a study on it, not a task of it: the ones whose answer goes on with it (T1027)
    const own = ideas.find(i => i.prototype?.look === it.id)?.id ?? of;
    if (own && !Object.keys(cardIdea).some(c => cardIdea[c] === own && !studyCards.has(c) && names(it, c))) ideaItems[it.id] = own;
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

  return { ideas, cardIdea, itemIdea, ideaItems, studyIdeas: Object.fromEntries(studies.map(s => [s.name, ideaOfStudy(s)]).filter(([name, of]) => of && of !== `study:${name}`)), inReview, doneGroups, ...(back.length ? { back } : {}) };
}
