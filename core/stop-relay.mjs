// A designer's stop, relayed word for word (T433). `ringmaster reply --stop` (core/reply.mjs) writes it to the member's
// inbox as {kind: "answer", stop: true, said, text: said + STOP_LINE, branch, supersedes: [at, …]}; the member's hooks
// (core/member-notes.mjs, and the mailbox's mailbox/hooks/register.ts) read it back, so an instruction it voided stays
// void after a compaction or a restart, whatever the compacted summary kept.
//
// A card is its branch. Every reply line carries the branch the member was on (reply.mjs, T433 round 1), so a stop
// voids only its own card's lines and is shown only in a session on its branch: a member resumed onto another card
// (CONTINUE, RESUME, a slot resume) never reads it. A line from before that (no branch) counts for a card only after
// the latest boundary: a fresh "<ID> started", a "resumed in its slot on <another branch>", or any line (a done, a reply,
// a notice) on another branch.

export const STOP_LINE = "Commit and stop; do nothing else.";

const isBoundary = (l, branch) => (l?.kind === "progress" && /^\S+ started$/.test(l.text ?? "") && (!l.branch || l.branch === branch))
  || (l?.kind === "progress" && typeof l.text === "string" && l.text.startsWith("resumed in its slot on ") && l.text.slice(23) !== branch)
  || (!!l?.branch && l.branch !== branch);

const isFreshStart = (l) => l?.kind === "progress" && /^\S+ started$/.test(l.text ?? "");

/** Whether line `i` belongs to the card on `branch`. A tagged line: on that branch, and after the branch's latest fresh
 *  start (a re-brief on the same branch starts a new card: its "<ID> started" names the branch, core/team.sh; one from
 *  before that names none and could be any card's). An untagged line: after the card's latest boundary. */
export function onCardAt(lines, branch) {
  const from = lines.findLastIndex(l => isBoundary(l, branch));
  const start = lines.findLastIndex(l => isFreshStart(l) && (!l.branch || l.branch === branch));
  return (l, i) => (isFreshStart(l) ? false : l?.branch ? l.branch === branch && i > start : i > from);
}

/** The instructions the PM relayed on the card on `branch`: its answer lines, a harness notice or a stop aside. */
export function relayedOnCard(lines, branch) {
  const on = onCardAt(lines, branch);
  return lines.filter((l, i) => l?.kind === "answer" && !l.notice && !l.stop && l.at && on(l, i));
}

/** The stops on the card on `branch`, oldest first, with their places in `lines`. */
function stopsOn(lines, branch) {
  const on = onCardAt(lines, branch);
  return lines.map((l, i) => ({ l, i })).filter(({ l, i }) => l?.kind === "answer" && l.stop && on(l, i));
}

/** The at-times voided by the stops on the card on `branch`. */
export const supersededAts = (lines, branch) => new Set(stopsOn(lines, branch).flatMap(({ l }) => l.supersedes ?? []));

const clip = (s, n = 160) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

/** What a member on `branch` is told as its session starts (a compaction, a restart, a resume) when its card holds a
 *  stop: every stop's words in order (a second stop keeps the first's), which earlier relayed instructions are void,
 *  and that what came after the latest stop stands. "" when the card has no stop. */
export function stopNote(lines, branch) {
  const stops = stopsOn(lines, branch);
  if (!stops.length) return "";
  const void_ = supersededAts(lines, branch);
  const voided = lines.filter(l => l?.kind === "answer" && !l.stop && void_.has(l.at));
  const lastAt = stops.at(-1).i;
  const after = relayedOnCard(lines, branch).filter(l => lines.indexOf(l) > lastAt);
  return [
    ...stops.flatMap(({ l }, k) => [
      `${k ? "Then the designer" : "The designer"} stopped this card at ${l.at}. Their words, relayed unchanged:`,
      l.said ?? l.text,
    ]),
    STOP_LINE,
    ...(voided.length ? [
      `Superseded by ${stops.length === 1 ? "that stop" : "those stops"}, so void: ${voided.length === 1 ? "the instruction" : `the ${voided.length} instructions`} the PM relayed before it on this card. Don't act on them or hold back because of them, even where your summary keeps one as the designer's:`,
      ...voided.map(l => `- (${l.at}) ${clip(l.text)}`),
    ] : []),
    after.length
      ? `What the PM sent after the stop stands (${after.length}): ${after.map(l => `(${l.at}) ${clip(l.text, 100)}`).join(" · ")}`
      : "Nothing has come after it: stay stopped until the PM writes.",
  ].join("\n");
}

/** How a hook labels an inbox answer line it shows the member (member-notes.mjs; the mailbox mirrors it). */
export function label(l, void_) {
  if (void_.has(l.at)) return "Void, superseded by the designer's stop";
  return l.stop ? "The designer stops you (their words, relayed unchanged)" : l.notice === "rebase" || l.notice === "base" ? "From the harness" : l.back ? "The PM sends your work back" : l.cardNote ? "From the designer's card chat" : "The PM answers";
}
