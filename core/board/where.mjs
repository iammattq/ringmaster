// Where-is questions (T1031): "where is the lamp study?" is answered with a link to the idea it is on. The asker names what it
// found in a closing line (`Where it is: <id>`, asker.mjs); this finds the idea that is on. The question keeps its row like
// any other: its words can't say for sure that it asks for nothing new as well, and a real idea would be hidden.
import { rootId } from "./questions.mjs";

/** The idea of board `state` that `id` is on, or "": an idea's own id or one joined to it, a message's, a card's or an ask's,
 *  or a study's name. Never `self`, the chat that asks. */
export function whereOn(state, id, self = "") {
  const ideas = (state.ideas ?? []).filter(i => !i.dropped), has = (x) => (x && ideas.some(i => i.id === x) ? x : "");
  const named = String(id ?? "").trim(), up = named.toUpperCase(), bare = named.replace(/^study:/i, "").toLowerCase();
  const said = (state.questions ?? []).find(q => q.id === up || q.thread?.some(t => t.id === up));
  const on = has(state.joined?.[up]) || has(up) || has(said && (state.joined?.[rootId(said)] ?? rootId(said))) || has(state.cardIdea?.[up]) || has(state.itemIdea?.[named])
    || ideas.find(i => i.studies?.some(s => s.name.toLowerCase() === bare))?.id || has(`study:${bare}`) || "";
  return on === self ? "" : on;
}
