// Which idea each card and each study page is on (T1026): everything made from an idea is on that idea, however many steps
// up it lies. Pure (no files); ideas.mjs asks it, and state.mjs for a page's card.
//
// A card goes up by one link, the first of these it has:
//   the chat that made it, or its own `question`   → that chat's idea, and the walk is over
//   the idea it was put aside with (ideas.json), or was joined to (T1031) → that idea
//   its own `idea` (study:<page>)                  → that study, then the card that wrote it
//   its `from` (the card it came out of)           → that card
// So its own link wins over `from`, and a card has one idea. A link to what the board doesn't have is passed over for the
// next one. A walk that meets no chat ends at the topmost study it passed, which is an idea of its own, or its chat's when a
// first message started one on it (T1030); with none, the card is a quick task. Links that go round in a loop end the walk: the loop's first study by name is its idea, so every card and
// page in it agrees.
import { shelvedOf } from "./idea-extras.mjs";
import { byCode, finalCodes } from "./progress.mjs";

/** @typedef {{ id?: string, question?: string, idea?: string, from?: string }} CardLinks  a record of todo.json, next.json, taken.json or unqueued.json */
/** @typedef {{ name: string, card?: string, decide?: string }} StudyPage */

const STUDY = "study:";
/** Every record of a card, the lists in the order a code used twice is read in: the first with a link has it. */
const recordsOf = (f) => [...(f.todo ?? []), ...byCode(f.next), ...byCode(f.taken), ...(f.unqueued ?? [])].filter(t => t?.id);
/** The board's study pages, each once. @returns {StudyPage[]} */
export const pagesOf = (f) => {
  const seen = new Set();
  return [...(f.studies ?? []), ...(f.studiesDecided ?? []), ...(f.studiesArchived ?? [])].filter(s => !seen.has(s.name) && seen.add(s.name));
};

/** The card codes in a page's name: "t999-some-page" → [T999]. */
const codesIn = (name) => [...new Set([...String(name).matchAll(/(?<![a-z0-9])t(\d+)([a-z]?)(?![a-z0-9])/gi)].map(m => `T${m[1]}${m[2].toLowerCase()}`))];
/**
 * The card of each page that has none recorded, by the code in its address, when exactly one of the board's cards fits.
 * @param {object} f  the lists of cards, `completed` (its done lines name cards too) and the studies
 * @returns {(s: StudyPage) => string | undefined} a page's card, recorded or read
 */
export function pageCards(f) {
  let known;
  return (s) => {
    if (s.card) return s.card;
    const codes = codesIn(s.name);
    if (!codes.length) return undefined;
    known ??= new Set([...recordsOf(f).map(t => t.id), ...(f.completed?.lines ?? []).flatMap(l => finalCodes(l.text))]);
    const fit = codes.filter(c => known.has(c));
    return fit.length === 1 ? fit[0] : undefined;
  };
}
/** `studies` (studiesOf's three lists) with each page's card filled in, for the board's state. */
export function withPageCards(studies, f) {
  const cardOf = pageCards(f);
  return Object.fromEntries(Object.entries(studies).map(([k, list]) => [k, list.map(s => { const card = cardOf(s); return card && !s.card ? { ...s, card } : s; })]));
}

/**
 * @param {object} f  as ideasOf's
 * @param {object} chats
 * @param {[string, string][]} chats.made  each card a chat made and the chat's idea, the oldest chat first
 * @param {Map<string, string>} chats.threads  each question of a chat that is an idea, and that idea
 * @param {Map<string, string>} [chats.onStudy]  each study a chat was started on, by its name, and that chat's idea; and
 *   each that followed a decide (followed.mjs), and the idea the decide is on, which may be another study
 * @param {[string, string][]} [chats.notes]  each To do note the designer joined to an idea (T1031), and that idea
 * @param {(code: string) => boolean} [chats.research]  whether a card is a study's, by its own words
 * @returns {{ cardIdea: Record<string, string>, studyIdea: Map<string, string>, joined: Set<string>, studyOf: (code: string) => string }}  each card's idea, and each page's by its name (`study:<name>`, its own, when nothing is above it);
 *   `joined`: the cards on their idea only by what they came out of, not by a link of their own to it; `studyOf`: the study
 *   a card is on, the nearest one up its links (its name, or its card's code while it has no page), "" with none, or when
 *   the card it came from wrote several
 */
export function ideaLinks(f, { made, threads, onStudy = new Map(), notes = [], research = () => false }) {
  const records = recordsOf(f), pages = pagesOf(f), cardOf = pageCards(f);
  const page = new Map(pages.map(s => [STUDY + s.name, cardOf(s)]));
  // the page a card is on when it wrote several: the newest whose card was recorded, before one read from its address
  const wrote = new Map();
  for (const s of [...pages.filter(s => s.card), ...pages.filter(s => !s.card)]) { const c = cardOf(s); if (c && !wrote.has(c)) wrote.set(c, STUDY + s.name); }

  const direct = new Map(), toStudy = new Map(), from = new Map();
  const put = (map, code, v) => { if (code && v && !map.has(code)) map.set(code, v); };
  /** A link to a study: none when the page is gone, or is the card's own. */
  const study = (code, id) => { if (page.has(id) && page.get(id) !== code) put(toStudy, code, id); };
  for (const [code, id] of made) put(direct, code, id);
  for (const t of records) put(direct, t.id, threads.get(t.question));
  const shelved = Object.entries(f.marks ?? {}).flatMap(([id, m]) => shelvedOf(m).map(c => [c.id, id]));
  for (const [code, id] of [...shelved, ...notes]) if (id.startsWith(STUDY)) study(code, id); else put(direct, code, id);
  for (const t of records) { study(t.id, t.idea); put(from, t.id, t.from); }

  /** The idea at the top, from a card, or from page `top` and its card. */
  const walk = (code, top = "") => {
    const path = [];
    for (let own = !top; code; ) {
      if (direct.has(code)) return direct.get(code);
      if (path.includes(code)) {
        const loop = path.slice(path.indexOf(code)).flatMap(c => [wrote.get(c), toStudy.get(c)]).filter(Boolean).sort();
        return loop[0] ?? top;
      }
      path.push(code);
      if (own && wrote.has(code)) top = wrote.get(code);
      const up = toStudy.get(code);
      if (up) top = up;
      own = !up;
      code = up ? page.get(up) : from.get(code);
    }
    return top;
  };

  /** The idea of a walk that ended at `top`: a study's chat, when it has one. */
  const ideaAt = (top, seen = []) => {
    const on = top.startsWith(STUDY) && !seen.includes(top) ? onStudy.get(top.slice(STUDY.length)) : undefined;
    if (!on) return top;
    return page.has(on) ? ideaAt(walk(page.get(on), on), [...seen, top]) : on;
  };

  const several = new Set(pages.map(cardOf).filter((c, i, all) => c && all.indexOf(c) !== i));
  const studyOf = (code) => {
    const seen = new Set();
    for (let c = code; c && !seen.has(c); c = from.get(c)) {
      seen.add(c);
      if (!wrote.has(c) && research(c)) return c;
      const id = several.has(c) ? "" : wrote.get(c) ?? (direct.has(c) ? "" : toStudy.get(c));
      if (id) return id.slice(STUDY.length);
      if (several.has(c) || direct.has(c)) return "";
    }
    return "";
  };

  // in the order an idea lists them: what its chat made, a study's own card, then what came out of those
  const cardIdea = {}, roots = [...wrote.keys()].filter(c => walk(c) === wrote.get(c));
  for (const code of [...direct.keys(), ...shelved.map(([c]) => c), ...roots, ...toStudy.keys(), ...from.keys(), ...wrote.keys()]) {
    if (!code || code in cardIdea) continue;
    const id = ideaAt(walk(code));
    if (id) cardIdea[code] = id;
  }
  const recorded = new Map(pages.map(s => [STUDY + s.name, s.card]));
  const joined = new Set(Object.keys(cardIdea).filter(c => !direct.has(c) && toStudy.get(c) !== cardIdea[c] && recorded.get(cardIdea[c]) !== c));
  return { cardIdea, joined, studyOf, studyIdea: new Map([...page].map(([id, card]) => [id.slice(STUDY.length), ideaAt(walk(card, id))])) };
}
