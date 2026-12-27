// What the Drop confirm says (T1028), of the list the server made (idea-drop.mjs dropList). On its own, with no imports: the preview
// build, which has no server, says it of its sample.
const and = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** The confirm's words for `list`: { title, lines, button }. Everything that goes is named here. */
export function dropWords(l) {
  const named = (s) => `“${s.title}”${s.card ? ` (${s.card})` : ""}`, many = l.studies.length > 1;
  const parts = l.whole
    ? [l.chat ? "its chat" : "", l.studies.length ? `${many ? "its studies" : "its study"} ${and(l.studies.map(named))}` : ""].filter(Boolean)
    : [`the study ${named(l.studies[0])}`];
  const joined = (l.joined ?? []).filter(j => j.kind !== "decide"), ideas = joined.map(j => `${j.name ? `“${j.name}” (${j.id})` : j.id}`);
  const pages = l.studies.filter(s => s.page && !s.stays).length, own = l.studies.filter(s => s.stays === "own"), unknown = l.studies.filter(s => s.stays === "unknown"), making = [...l.studies.filter(s => s.making), ...(l.runs ?? [])];
  if (pages) parts.push(l.whole && many ? `${pages === 1 ? "one page" : "their pages"}` : "its page");
  const s = (xs, one, more) => (xs.length === 1 ? one : more), left = (xs) => `the board stops listing ${s(xs, "it, and its file stays", "them, and their files stay")}.`;
  return {
    title: l.whole ? "Drop this idea?" : "Discard this study?",
    lines: [
      parts.length ? `This deletes ${and(parts)}.` : `This deletes the note ${l.id}.`,
      joined.length ? `It is ${and([l.title ? `“${l.title}” (${l.id})` : l.id, ...ideas])}, joined into one: ${joined.length > 1 ? "all of them" : "both"} go.` : "",
      l.study && l.whole && l.id !== `study:${l.study}` ? "This study is all the idea has, so the idea goes with it." : "",
      making.length ? `${and(making.map(named))} ${s(making, "is", "are")} being made: that stops first.` : "",
      l.aside.length ? `${s(l.aside, "A task", "Tasks")} its Park took out of Queued ${s(l.aside, "goes", "go")} too (${l.aside.join(", ")}).` : "",
      parts.length && l.notes.length ? `${s(l.notes, "A note", "Notes")} saved from it in To do ${s(l.notes, "goes", "go")} too (${l.notes.join(", ")}).` : "",
      l.items.length ? `${s(l.items, "Its open ask leaves", "Its open asks leave")} For you (${l.items.join(", ")}).` : "",
      l.asks.length ? `${and(l.asks.map(a => `“${a.title}” (${a.id})`))} ${s(l.asks, "names it and stays", "name it and stay")} in For you.` : "",
      own.length ? `${and(own.map(named))} ${s(own, "is in a folder", "are in folders")} of the project’s own: ${left(own)}` : "",
      unknown.length ? `No record says the ${s(unknown, "page", "pages")} of ${and(unknown.map(named))} ${s(unknown, "is", "are")} this project’s: ${left(unknown)}` : "",
      l.kept.length ? `${and(l.kept)} and ${s(l.kept, "its", "their")} card chat${s(l.kept, "", "s")} stay: another study came from ${s(l.kept, "it", "them")} too.` : "",
      l.under.length ? `${and(l.under.map(named))}, made from it, ${s(l.under, "stays", "stay")} on the idea.` : "",
      l.saved ? `A copy saved with an earlier Park or Done stays in the history of this project’s notes, on this computer.` : "",
      "Decisions you answered stay on record, and so do the team’s notes on the work: briefs, reports and what members wrote. This can’t be undone.",
    ].filter(Boolean),
    button: l.whole ? "Drop" : "Discard",
  };
}

/** Why an idea with work can't be dropped: the cards, and what to do instead. */
export const dropTasks = (l) => `${l.study && !l.whole ? "This study" : l.id} has ${l.tasks.length === 1 ? "a task" : "tasks"} in the works (${l.tasks.join(", ")}), so it can't be dropped: park it, or mark it Done`;

/** Said to every Drop without the confirm: an app or a tab from before it. */
export const DROP_ASKS = "Drop now deletes for good, so it asks first. Nothing was dropped: update the app or reload the page, then press Drop again";

/** Said for what a Drop took: one study's own Drop (`alone`) took that study, not its idea. */
export const droppedSaid = (alone) => (alone ? "This study was dropped" : "This idea was dropped");

/** Whether `id` (an idea's, a message's, a card's, or a look's or decide's by its name: L-T12) is of one that was dropped: `dropped`, the state's. */
export const wasDropped = (dropped, id) => !!id && (dropped ?? []).some(d => d === id || (/^[A-Z]+\d+[a-z]?$/.test(d) && String(id).replace(/^[A-Z]+-/, "") !== id && new RegExp(`^${d}(?!\\d)`).test(String(id).replace(/^[A-Z]+-/, ""))));
