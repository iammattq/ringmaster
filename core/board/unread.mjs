// What counts as unread (T1031): one rule for every chat, asked by the notifications (notify.mjs), the ideas (ideas.mjs) and
// the page (board/src), so they never disagree. A chat is unread while the newest thing said to the designer in it is newer
// than their last look at it. Pure: no files.
// A question's or an idea's chat has two marks on its first question (questions.json), since T1048. `opened` is when they
// last opened it: nothing older is new, and its answer stays in For you. `read` is when they did something with the answer,
// or dismissed it: it has left For you (before T1048 opening it wrote `read`, so what was read then stays gone). Their next
// message clears both, and keeps the later as `seen`: a worker's page from before that was seen.
// A card's is in card-reads.json; their own message there after an answer has read it too.

/** Parked and Done ideas, a worker's pages and cards' threads showed no dot before T1031: what came there before this is read. */
export const UNREAD_FROM = "2026-12-26T22:00:00.000Z";

const ms = (at) => Date.parse(at ?? "") || 0;

/** Whether thread `q` was put away, or taken back from the archive: none of its answers wait. */
export const away = (q) => !!(q.done || q.archived || q.unarchived || q.dismissed);
/** Whether `answer`, in the thread that starts with `q`, still waits for the designer (T1048): the thread isn't put away, and
 *  they did nothing with it since. Opening it is nothing done. */
export const answerWaits = (q, answer) => !!answer && !away(q) && (!q.read || ms(answer.at) > ms(q.read));
/** Whether it is also new to them: not opened since. */
export const answerNew = (q, answer) => answerWaits(q, answer) && (!q.opened || ms(answer.at) > ms(q.opened));

/** When the designer last looked at chat `q`: they opened it, wrote in it, acted on it, or put it away. One that a card made from it put
 *  away (Task or Make: the question is archived then) wasn't looked at by that. */
const looked = (q) => Math.max(ms(q.read), ms(q.opened), ms(q.seen), ms(q.done), ms(q.closed), ms(q.unarchived), q.idea || q.task || q.study ? 0 : ms(q.archived));
/** The newest page a discovery worker (T1042) left in chat `q`, or its stop by itself, that wasn't seen (`pressed`: the designer
 *  stopped it). A chat put away still has a page that comes later: its idea is listed. */
export const workNews = (q) => (q.dismissed ? undefined
  : (q.work ?? []).findLast(r => (r.state === "done" || r.state === "stopped") && !r.pressed && ms(r.endedAt) > Math.max(ms(UNREAD_FROM), looked(q))));

/** Thread `q`'s messages, oldest first. Its own first one leads, but after a join (T1031): the other chat's may be older. */
export function turnsOf(q) {
  const thread = q.thread ?? [], n = thread.findLastIndex(t => ms(t.at) > 0 && ms(t.at) < ms(q.at)) + 1;
  return [...thread.slice(0, n), q, ...thread.slice(n)];
}
/** Thread `q`'s last message: a Make turn's reply is a card, not an answer. */
const lastTurn = (q) => turnsOf(q).findLast(t => !t.makeIdea && !t.makeTask && !t.makeStudy && !t.makeConcept) ?? q;

/** The PM's newest answer to words sent it from chat `q` (T1107), while it is newer than the last message there. */
export const toldNews = (q) => (q.picks ?? []).flatMap(x => x.answers ?? []).filter(a => ms(a.at) > ms(lastTurn(q).at)).reduce((a, b) => (ms(b.at) > ms(a?.at) ? b : a), undefined);

/** The same while it is new to them: in a chat put away since they pressed too, as a worker's page is, but for a dismissed one. */
export const toldNew = (q) => { const a = q.dismissed ? undefined : toldNews(q); return ms(a?.at) > looked(q) ? a : undefined; };
/** Whether chat `q` (questionsFor's) has something new to read. `aside`: a Parked or Done idea's, nothing before UNREAD_FROM. */
export function chatUnread(q, aside = false) {
  if (!q) return false;
  const a = lastTurn(q).answer;
  return (answerNew(q, a) && (!aside || ms(a.at) > ms(UNREAD_FROM))) || !!toldNew(q) || !!workNews(q);
}

/** The newest answer on card thread `lines` the designer hasn't seen, `read` the time they last opened it. */
export function cardNews(lines, read) {
  const last = lines.findLast(l => l?.from === "you" || l?.from === "host" || l?.from === "pm");
  return last && last.from !== "you" && ms(last.at) > Math.max(ms(UNREAD_FROM), ms(read)) ? last : undefined;
}

/**
 * Every chat with something new to read, the newest first: { kind: "idea" | "question" | "card", id, at }. `s` is the board's
 * state (`questions`, `ideas`, `cardChats`), so the page works it out from what it has already pressed.
 */
export function unreadChats(s) {
  const ideas = new Map((s.ideas ?? []).map(i => [i.id, i])), out = [];
  for (const q of s.questions ?? []) {
    const i = ideas.get(q.id), idea = !!i && i.aside !== "question";
    if (!chatUnread(q, idea && i.state !== "active")) continue;
    out.push({ kind: idea ? "idea" : "question", id: q.id, at: [lastTurn(q).answer?.at, toldNews(q)?.at, workNews(q)?.endedAt].filter(Boolean).sort().at(-1) ?? q.at });
  }
  for (const [id, c] of Object.entries(s.cardChats ?? {})) if (c.unread) out.push({ kind: "card", id, at: c.lastAt });
  return out.sort((a, b) => ms(b.at) - ms(a.at));
}
