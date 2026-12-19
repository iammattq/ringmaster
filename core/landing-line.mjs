// The board's landing line (T517): one line per project, in plain words, from the landing queue's state
// (<state>/landing.json, core/suite.mjs) and its queue (<state>/held-merges.json). No imports: the board's server and
// the tests read it as is.
//   running   "Landing: T310, T311, T313 tested together · 6 of about 11 min"
//   after     "Landed T310, T313 · T311 sent back: 2 tests failed (names)", for SHOWN_MS after the round
//   waiting   "Landing: T310 waits for its PR's checks" (cards queued, no round going)
//   held      "Landing: T310 waits for v0.52.0 to be released" (T658: planned in a later version than one still untagged)
//   paused    "Landing paused: main fails test/a.test.ts · 3 cards wait" (T532: main failed on its own; no round until
//             main's code changes or a check-in's rerun of the files passes)
//             "Landing paused: nothing lands until T648 · 3 cards wait" (T762: `ringmaster suite pause "<why>"`; wins
//             over main's red, and over a round still finishing its step)
// Nothing when the queue is empty and no round ended lately.

/** How long the last round's line stays: two hours. */
export const SHOWN_MS = 2 * 60 * 60_000;

const list = (xs) => xs.join(", ");
const mins = (ms) => Math.max(0, Math.round(ms / 60_000));

/** Only expose the current round. Older runners have no separate step clock. */
export function landingProgress(l) {
  if (l?.state !== "running" || !l.cards?.length || !Number.isFinite(Date.parse(l.at))) return;
  const current = Date.parse(l.stepAt) >= Date.parse(l.at);
  return { cards: l.cards, at: l.at, about: l.about, step: l.step ?? "whole suite", stepAt: current ? l.stepAt : l.at,
    stepAbout: current ? l.stepAbout ?? l.about : l.about };
}

/** The line for `landing` (landing.json) and `queue` (held-merges.json's entries, with `codes`), at `now`; "" for none. */
export function landingLine(landing, queue = [], now = Date.now()) {
  const l = landing ?? {};
  if (l.paused) return pauseLine(l.paused, queue);
  if (l.state === "running" && l.cards?.length) {
    const took = mins(now - Date.parse(l.at));
    const step = l.step && l.step !== "whole suite" ? ` (${l.step})` : "";
    const together = l.cards.length > 1 ? " tested together" : "";
    return `Landing: ${list(l.cards)}${together}${step} · ${took}${l.about ? ` of about ${Math.max(1, Math.round(l.about / 60))}` : ""} min`;
  }
  const codes = (h) => (Array.isArray(h?.codes) && h.codes.length ? h.codes : [h?.id ?? h?.branch]).filter(Boolean);
  if (l.mainRed) return pausedLine(l.mainRed, queue);
  const last = l.last && now - Date.parse(l.last.at) < SHOWN_MS ? l.last : null;
  const parts = [];
  if (last?.landed?.length) parts.push(`Landed ${list(last.landed)}${last.flake?.length ? ` (a flake on the way: ${list(last.flake)})` : ""}`);
  for (const b of last?.back ?? []) parts.push(`${b.code} sent back: ${b.why}`);
  if (last?.split?.length) parts.push(`${list(last.split)} failed together with no one card to blame: testing fewer at a time`);
  const back = queue.filter(h => h?.back && !(last?.back ?? []).some(b => codes(h).join(", ") === b.code));
  for (const h of back) parts.push(`${list(codes(h))} sent back: ${h.back.why}`);
  // held for an earlier version's release (T658): named with the versions, apart from the cards a round can take
  const gated = queue.filter(h => !h?.back && h?.waiting?.on === "release" && h.waiting.versions?.length);
  for (const h of gated) parts.push(`${parts.length ? "" : "Landing: "}${list(codes(h))} ${waitsWords(h.waiting.versions)}`);
  const waiting = queue.filter(h => !h?.back && !gated.includes(h)).flatMap(codes);
  if (waiting.length) parts.push(`${parts.length ? "waiting" : "Landing"}: ${list(waiting)}${last?.waiting?.length && last.why ? ` (${last.why})` : ` ${waiting.length === 1 ? "waits for its PR's checks" : "wait for their PRs' checks"} or the next round`}`);
  else if (last?.why && !last.landed?.length && !last.back?.length && !last.split?.length) parts.push(`Not landed: ${last.why}`);
  return parts.join(" · ");
}

/** "waits for v1 to be released", "waits for v1 and v2 to be released"; "" for none (T658: core/version-gate.mjs). */
export const waitsWords = (versions = []) => (versions.length ? `waits for ${versions.length > 1 ? `${list(versions.slice(0, -1))} and ${versions.at(-1)}` : versions[0]} to be released` : "");

/** The paused queue's words (T532): landing.json's `mainRed` ({ files }) and how many queued cards wait (those not sent
 *  back). `ringmaster suite status` says the same. */
export function pausedLine(mainRed, queue = []) {
  return `Landing paused: main fails ${mainRed?.files?.length ? list(mainRed.files) : "the whole suite"}${waitCount(queue)}`;
}
/** The designer's pause (T762): landing.json's `paused` ({ why }) and how many queued cards wait (those not sent back). */
export function pauseLine(paused, queue = []) {
  return `Landing paused: ${paused?.why || "by the PM"}${waitCount(queue)}`;
}
const waitCount = (queue) => { const n = queue.filter(h => h && !h.back).length; return n ? ` · ${n} card${n === 1 ? " waits" : "s wait"}` : ""; };
