// One card per code (T127, D-pmCard, D-startedCard): a running code is drawn once, in In progress. Pure, over the
// board's state, so the server (state.mjs) and the sample preview (board/src/api.ts) take the same step:
//   - every card taken from the queue and not finished (progress.started) leaves Queued; a member carrying its code shows
//     it as that member's card, with its stage strip; one no member carries yet (briefed, not opened, or its member's
//     `now` cleared) is In progress's own card: `progress.alone`
//   - the PM's `now` drops each part (split at ";") that leads with codes In progress already shows (a member's card or
//     an own card): "Reviewing the onboarding pass; B5: checking eng2's numbers" → "Reviewing the onboarding pass". A part
//     with nothing left clears the PM's `now`, and so its card.

/** The codes a line starts with ("B5 · B6: …" → [B5, B6]): progress.mjs's leadingCodes, which the page can't import (it
 *  reads files). */
const CODE = String.raw`[A-Z]{1,4}\d+[a-z]?`;
export function leadingCodes(text) {
  const out = [], re = new RegExp(String.raw`^(?:\s*(?:[·,+&/]|and)?\s*)(${CODE})(?![A-Za-z0-9])`);
  let rest = String(text ?? "");
  for (let m = re.exec(rest); m; m = re.exec(rest)) { out.push(m[1]); rest = rest.slice(m[0].length); }
  return out;
}

/** The codes members' In progress cards carry (progress.members: each member on a task, its codes). */
export const carried = (progress) => new Set(Object.values(progress?.members ?? {}).flat());

/** The started cards no member's card carries: each is In progress's own card. */
export const aloneOf = (progress) => {
  const c = carried(progress);
  return (progress?.started ?? []).filter(t => !c.has(t.id));
};

/** A PM line without the parts that lead with `codes` (every one of a part's leading codes among them); "" when none is left. */
export function pmLine(now, codes) {
  return String(now ?? "").split(";").map(s => s.trim()).filter(part => {
    const lead = leadingCodes(part);
    return part && !(lead.length && lead.every(c => codes.has(c)));
  }).join("; ");
}

/** The board's state with one card per code: `progress.alone`, and the PM's `now` without what In progress shows. */
export function oneCard(state) {
  if (!state?.progress) return state;
  const alone = aloneOf(state.progress);
  const shown = new Set([...carried(state.progress), ...(state.progress.started ?? []).map(t => t.id)]);
  const people = (state.work?.people ?? []).map(p => (String(p.who).split(" ")[0] === "PM" && p.now ? { ...p, now: pmLine(p.now, shown) } : p));
  return { ...state, work: { ...state.work, people }, progress: { ...state.progress, alone } };
}
