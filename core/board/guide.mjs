// The build guide (T1030): what the designer wants built, in one page, written by the agent in an idea's chat when it is
// asked for. It is an answer like any other, kept where answers are; `guide` on the answer says which part of its text it
// is. The asker sets that when it saves the answer, from the line the agent starts it with (playbook/ASKER.md), and nothing
// reads it back from the words after. Pure: the page loads this too.
import { parseOptions } from "./options.mjs";
import { turnsOf } from "./unread.mjs";

/** The longest guide, in characters: about a page. */
export const GUIDE_MAX = 4000;
const TITLE_MAX = 80;
const LINE = /(?:^|\n)[ \t]*[*_#]*[ \t]*build guide[*_]*[ \t]*:[ \t]*([^\n]+)(?:\n|$)/i;
const bare = (s) => String(s).replace(/^[\s*`_"“]+|[\s*`_"”]+$/g, "").replace(/\s+/g, " ");

/**
 * A reply with its `Build guide: <name>` line read: { text, guide, over }. `text` is the reply as it is kept, the line made
 * the guide's title; `guide` { title, from, to? } is where in it the guide is, from its title to the end or to the options
 * under it; null with no such line, nothing under it, or one longer than a page, when `over` is its length.
 */
export function guideOf(reply) {
  const s = String(reply ?? ""), m = LINE.exec(s);
  const title = m ? bare(m[1]).slice(0, TITLE_MAX).trim() : "", rest = m ? s.slice(m.index + m[0].length).trim() : "";
  const { body, options } = parseOptions(rest), words = (options.length ? body : rest).trim();
  if (!title || !words) return { text: s, guide: null, over: 0 };
  const lead = s.slice(0, m.index).trim(), own = `**${title}**\n\n${words}`, from = lead ? lead.length + 2 : 0;
  if (own.length > GUIDE_MAX) return { text: s, guide: null, over: own.length };
  const tail = options.length ? rest.slice(body.length).trim() : "";
  return { text: [lead, own, tail].filter(Boolean).join("\n\n"), guide: { title, from, ...(tail ? { to: from + own.length } : {}) }, over: 0 };
}

/** A guide's own words, its title first, from the answer that has it; "" with none, or once it is discarded. */
export const guideText = (answer) => (answer?.guide && !answer.guide.discarded ? String(answer.text ?? "").slice(answer.guide.from, answer.guide.to) : "");

/** The turns of chat `q` (questionsFor's) with a guide, oldest first: { on: the turn, at, ...its guide }. The last not discarded is the one that can be queued. */
export const guidesOf = (q) => (q ? turnsOf(q) : []).flatMap(t => (t.answer?.guide ? [{ on: t.id, at: t.answer.at, ...t.answer.guide }] : []));
export const newestGuide = (q) => guidesOf(q).findLast(g => !g.discarded);

/** When the guide of turn `on`, its words named by `digest`, was queued, from its idea's mark (`guides`: each press, { on, digest,
 *  at, own }); "" when it wasn't. The same words written again as the last ones queued count as those. */
export const queuedAt = (guides, on, digest) => (guides ?? []).findLast(g => g.on === on)?.at ?? (digest && guides?.at(-1)?.digest === digest ? guides.at(-1).at : "");

/** An answer with its guide's words taken out (Discard), a line in their place; what stood before and after them stays. */
export function withoutGuide(answer, at) {
  const { from, to, title } = answer.guide, s = String(answer.text), note = "This build guide was discarded.";
  return { ...answer, text: s.slice(0, from) + note + (to === undefined ? "" : s.slice(to)), guide: { title, from, ...(to === undefined ? {} : { to: from + note.length }), discarded: at } };
}
