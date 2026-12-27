// The Features list's search (T1031): one set of rules for the page, which has every chat's messages on the board's state, and
// the server, which has the cards' texts and their chats (card-chat.mjs cardsSaying). Pure. A deleted idea's words are on neither.
//  - Every word typed must be there, in any case. A number (T12, Q7, 12) is that number alone, never the start of another.
//  - What matched is said by the first of: its title and line, a task, a study, a message (the newest). When no one of them
//    has every word but they have them together, it is the message with the most of them.

/** What was typed, in words. */
export const tokensOf = (query) => String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
const NUMBER = /^(?:[a-z]{1,2}-?)?\d+$/;
/** Where word `token` is in `text` (lower case), or -1. */
function placeIn(text, token) {
  if (!NUMBER.test(token)) return text.indexOf(token);
  const lead = /^\d/.test(token) ? "[0-9]" : "[a-z0-9]";
  return text.search(new RegExp(`(?<!${lead})${token}(?![0-9])`));
}
/** Whether `text` (lower case) has every one of `tokens`. */
export const holds = (text, tokens) => tokens.every(t => placeIn(text, t) >= 0);

/** The part of `text` round the first of `tokens` in it, on one line: { before, match, after }. */
export function snippet(text, tokens, room = 90) {
  const s = String(text).replace(/\s+/g, " ").trim(), low = s.toLowerCase();
  const [at, token] = tokens.map(t => [placeIn(low, t), t]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0])[0] ?? [0, ""];
  // a little before the word, so it is read in its sentence, from the start of a word
  let from = Math.max(0, at - 30);
  if (from) from = Math.min(at, s.indexOf(" ", from) + 1 || at);
  const end = Math.min(s.length, Math.max(from + room, at + token.length));
  return { before: (from ? "…" : "") + s.slice(from, at), match: s.slice(at, at + token.length), after: s.slice(at + token.length, end) + (end < s.length ? "…" : "") };
}

/** A thread's messages, oldest first: { key, n, at, who, text, near? }, `key` as the page's rows have them. A side thread's is found at the
 *  line it is on (`near`, that line's words), where it opens from. */
function messagesIn(q) {
  const turns = (t) => [{ key: t.id, n: t.id, at: t.at, who: "you", text: t.text }, ...(t.answer?.text ? [{ key: `${t.id}-answer`, n: "", at: t.answer.at, who: "agent", text: t.answer.text }] : [])];
  const side = (s) => { const at = { key: s.on + (s.by === "answer" ? "-answer" : ""), near: s.line, side: s.id }; return (s.turns ?? []).flatMap(turns).map(m => ({ ...m, ...at })); };
  return [q, ...(q.thread ?? [])].flatMap(turns).concat((q.sides ?? []).filter(s => !s.removed).flatMap(side))
    .map((m, i) => [m, i]).sort(([a, i], [b, j]) => String(a.at ?? "").localeCompare(String(b.at ?? "")) || i - j).map(([m]) => m);
}

/**
 * What a search looks through on the page, made once for each state of the board (it is every message there is).
 * `plain` a message's words as they are shown.
 * @param {{ ideas?: import("../types").Idea[], questions?: import("../types").BoardQuestion[], studies?: import("../types").Study[] }} from
 */
export function searchable({ ideas = [], questions = [], studies = [] }, plain = (s) => s) {
  const by = new Map(questions.map(q => [q.id, q])), low = (s) => String(s ?? "").toLowerCase();
  return ideas.map(i => {
    const q = by.get(i.id), title = [i.name, i.stand, i.title, i.reason, /^study:/.test(i.id) ? "" : i.id].filter(Boolean).join(" ");
    const pages = studies.filter(s => (s.card && i.cards.includes(s.card)) || i.studies?.some(x => x.name === s.name));
    return {
      id: i.id, cards: i.cards, title: low(title),
      studies: pages.map(s => ({ title: s.title, low: low([s.title, s.note, s.name].filter(Boolean).join(" ")) })),
      messages: q ? messagesIn(q).map(m => { const text = plain(m.text); return { ...m, text, low: low(`${m.n} ${text}`) }; }) : [],
    };
  });
}

/**
 * The ideas `query` finds, by id, each with what matched: null for its own title, else { kind: "task", id, title? } |
 * { kind: "study", title } | { kind: "message", key, who, near?, side?, ...snippet }. `tasks` the cards whose words hold it,
 * as the server has them ({ id, title }).
 * @returns {Map<string, import("../types").FindHit | null>}
 */
export function find(all, query, tasks = []) {
  const tokens = tokensOf(query), out = new Map();
  if (!tokens.length) return out;
  const said = ({ low: _l, text, key, who, near, side }) => ({ kind: "message", key, who, ...(near ? { near } : {}), ...(side ? { side } : {}), ...snippet(text, tokens) });
  for (const i of all) {
    if (holds(i.title, tokens)) { out.set(i.id, null); continue; }
    const card = i.cards.find(c => tokens.length === 1 && holds(c.toLowerCase(), tokens)), task = tasks.find(t => t.id === card) ?? tasks.find(t => i.cards.includes(t.id));
    if (card || task) { out.set(i.id, { kind: "task", id: card ?? task.id, ...(task?.title ? { title: task.title } : {}) }); continue; }
    const study = i.studies.find(s => holds(s.low, tokens));
    if (study) { out.set(i.id, { kind: "study", title: study.title }); continue; }
    const one = i.messages.findLast(m => holds(m.low, tokens));
    if (one) { out.set(i.id, said(one)); continue; }
    if (tokens.length === 1 || !tokens.every(t => [i.title, ...i.studies.map(s => s.low), ...i.messages.map(m => m.low)].some(x => placeIn(x, t) >= 0))) continue;
    const most = i.messages.map(m => [tokens.filter(t => placeIn(m.low, t) >= 0).length, m]).reduce((a, b) => (b[0] >= a[0] ? b : a), [0, null]);
    out.set(i.id, most[0] ? said(most[1]) : null);
  }
  return out;
}
