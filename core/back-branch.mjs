// A send-back reaches the member on the card it names (T463, D-stallwatch). `ringmaster reply --back <member>` finds
// the card the send-back names: its --branch, else the code its text leads with ("T450 round 2: …"). The member's
// current branch is the one it was last opened on (sessions.json `last`). If the two differ, the send-back is refused
// before anything is recorded: the line would land in another card's conversation (T450's went to eng1, then on T452,
// on 2026-12-05 and sat two hours). For an unnamed card, reply checks the latest done against the current branch (T723).
//
// With --branch, a member whose Claude has exited is resumed on that branch (reply.mjs), so only a running one on another
// branch is refused: the line would reach the card it is working on now.
import { branchCodes, notTask } from "./board/origins.mjs";
import { briefCodes, leadingCodes } from "./board/progress.mjs";

/** A card's code as `ringmaster reply --back` takes it in place of a member's name (T887): capitals first ("eng2" isn't one). */
export const isCard = (word) => /^[A-Z]{1,4}\d+[a-z]?$/.test(String(word ?? ""));
/** The member working card `code`, by what each was last opened on (sessions.json `last`: its branch, else its brief):
 *  { who, branch }, or { why } when none is or more than one. */
export function memberOn(code, last = {}) {
  const on = Object.entries(last ?? {}).filter(([, l]) => { const mine = branchCodes(l?.branch); return (mine.length ? mine : briefCodes(l?.task, "")).includes(code); });
  if (on.length === 1) return { who: on[0][0], branch: on[0][1].branch ?? "" };
  return { why: on.length ? `${on.map(([w, l]) => `${w} (${l.branch})`).join(" and ")} were each last on ${code}: name the member. Nothing recorded.`
    : `no member's current work is ${code}: name the member, with --branch <branch> if it has moved on. Nothing recorded.` };
}

/** The other card a send-back for `cards` (a branch can carry several) starts with ("T6: …", sent to T7), or "" when its
 *  text names one of them or none, or no card is known (T887): one card's go is never spent on another's fixes. */
export function otherCard(text, cards) {
  const codes = leadingCodes(text).filter(c => !notTask(c));
  return codes.length && cards.length && !codes.some(c => cards.includes(c)) ? codes[0] : "";
}

/** The card a send-back names: { code, branch } (branch "" when only its code is known), or null when none is named. */
export function backCard(text, brArg = "") {
  if (brArg) return { code: branchCodes(brArg)[0] ?? null, branch: brArg };
  // a decision, finding or question code ("D349: …") isn't a card (branchCodes' notTask)
  const code = leadingCodes(text).find(c => !notTask(c));
  return code ? { code, branch: "" } : null;
}

/** The branch a card's code was worked on, from the recorded conversations (sessions.json history and last, every
 *  member's) and the inbox lines that carry a branch; the newest, or "" when none names it. */
export function branchOf(code, { history = {}, last = {}, inboxes = {} } = {}) {
  let best = { branch: "", at: -Infinity };
  const see = (branch, at) => { if (branch && branchCodes(branch).includes(code) && at >= best.at) best = { branch, at }; };
  for (const recs of Object.values(history ?? {})) for (const h of Array.isArray(recs) ? recs : []) see(h?.branch, Number(h?.at) || 0);
  for (const l of Object.values(last ?? {})) see(l?.branch, Number(l?.at) || 0);
  for (const lines of Object.values(inboxes ?? {})) for (const l of Array.isArray(lines) ? lines : []) see(l?.branch, Date.parse(l?.at) || 0);
  return best.branch;
}

/**
 * Why a send-back to `who` is refused, or null to let it through.
 * `current`: the member's branch now (sessions.json last), "" when unknown (then nothing is refused: no branch to
 * compare). `alive`: whether its Claude runs. `cardBranch(code)`: the branch a code was worked on (branchOf).
 */
export function wrongBranch({ who, text, brArg = "", current = "", alive = false, cardBranch = () => "" }) {
  const card = backCard(text, brArg);
  if (!card || !current) return null;
  // the branch, with its card in brackets when it carries a code ("is on fix-the-board", not "fix-the-board (fix-the-board)")
  const codeOn = branchCodes(current)[0];
  const here = codeOn ? `${current} (${codeOn})` : current;
  if (card.branch) {
    if (card.branch === current || !alive) return null;
    return `${who} is working on ${here} now, not ${card.branch}: name the member that holds ${card.branch}, or send it back once ${who} has reported done (its Claude exited, the send-back resumes it on ${card.branch}). Nothing recorded.`;
  }
  if (branchCodes(current).includes(card.code)) return null;
  const theirs = cardBranch(card.code) || "";
  const named = theirs || `${card.code}'s branch`;
  // the remedy by whether its Claude runs: a running one can't be resumed elsewhere (--branch is refused for it, above)
  return alive
    ? `${who} is on ${here}, not ${named}: name the member that holds ${named}, or send it back once ${who} has reported done (then --branch ${theirs || "<branch>"} resumes it there). Nothing recorded.`
    : `${who} is on ${here}, not ${named}: name the member that holds ${named}, or --branch ${theirs || "<branch>"} to resume it there. Nothing recorded.`;
}
