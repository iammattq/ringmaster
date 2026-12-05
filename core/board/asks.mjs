// A member's question or blocker, read from its latest inbox line (core/report.sh; core/reply.mjs writes the PM's
// answer). Pure, so the board's page, the switcher's alerts (state.mjs), the Stop guard and the tests share one rule:
//
//   askOf(line, now)
//   → "blocked"  the latest line is `blocked` (red, at once)
//   → "asked"    a `question` younger than FRESH_MIN: it is the PM's to answer, the designer sees it muted
//   → "waiting"  a `question` FRESH_MIN or older, still unanswered: waiting on the designer (amber)
//   → null       anything else: an `answer` (or any later line) closes the question
// The latest line counts, as the board's card shows it: a member who writes on after asking has moved on.

export const FRESH_MIN = 15;

/** The line askOf reads from a member's inbox lines: the latest that isn't a harness notice (a rebase notice after a
 *  merge, core/notices.mjs, is an `answer` line but answers nothing the member asked, T65) nor a card-chat note or Wake
 *  (T452, `cardNote`: the designer's words from the board, not the PM's answer). */
export const latestLine = (lines) => [...(lines ?? [])].reverse().find(l => l && !l.notice && !l.cardNote) ?? null;

/** @param {{ kind?: string, at?: string } | null | undefined} line @param {number} [now] ms */
export function askOf(line, now = Date.now()) {
  if (line?.kind === "blocked") return "blocked";
  if (line?.kind !== "question") return null;
  const age = now - Date.parse(line.at ?? "");
  return age < FRESH_MIN * 60_000 ? "asked" : "waiting";
}
