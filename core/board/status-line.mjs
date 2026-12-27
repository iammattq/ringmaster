// A card's one status line (T510, from T506's idea: "status lines say started or finished and for how long"): who has
// it, what step it's at, whether that step started or finished, and how long ago, read from what the harness already
// records (no new member reporting). Pure, so the board's card faces and the tests share it. The first to match wins:
//
//   landing   approved and in the landing queue: "Approved · landing" (the holder names the wait)
//   going     a routine Good or Merge the doorbell holds until the PM is idle (STATE/bell-pending.json, T1080), from the
//             press until it has run, failed or been taken off: "Approved · waiting for the PM · 2 min"
//   held      the card's hold (next.json `hold`) or its member parked:  "Waiting: <reason> · 12 min"
//             held by a team rule (T914, ruleHold):                    "Waits for a place: 4 Ringmaster cards run at once · 12 min"
//   building  its member's last progress line (progression's facts):   "eng3 · step 2: the card face · 4 min ago"
//             past STALE_MIN with no word:                              "eng3 · no word for 40 min · step 2: …"
//             nothing reported yet:                                     "eng3 · started · 6 min ago" ("sent back" after a send-back)
//   review    the member's last done and the latest review file since (tasks/reports/<code>-review-r<n>.md):
//             "Waiting for review · 3 min", "Review round 2 finished · 1 min ago"
//   checks    its PR (STATE/prs.json): "Tests on the PC · running 4 min", "Tests passed on the PC · checks running 2 min",
//             "Tests not run: PC down · 5 min ago", "Checks running: CodeRabbit · 2 min",
//             "Tests passed · 3 min ago", "Tests failed · 3 min ago", "Checks failed: CodeRabbit · 3 min ago"
//   you       the look or decide naming it: "Look · waiting on you · 20 min"
// Each age keeps its words together (non-breaking spaces) and comes apart as `age`, so a card cut short keeps it.
// No source to read, so no line (Stop-if, no new reporting):
//   Merging: `ringmaster merge` keeps nothing while it runs (a flock for seconds), so a card goes from its look or
//     checks straight to merged, and merged cards leave In progress.
//   Reviewer reading: the PM's log (pm-log.json) keeps its last 5 lines and guesses their kinds from their words, so a
//     review under way would drop back to waiting, and "review passed" would read as reading.

/** Past this many minutes with no progress line, a building card's line says so. */
export const STALE_MIN = 30;

/** A non-breaking space: an age never wraps inside itself. */
const NB = "\u00a0";

/** "4 min", "2 h", "1 h 20 min", "3 d": a span in minutes, in words. */
export function span(min) {
  const m = Math.max(0, Math.floor(min));
  if (m < 60) return `${m}${NB}min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}${NB}h${m % 60 && h < 10 ? `${NB}${m % 60}${NB}min` : ""}`;
  return `${Math.floor(h / 24)}${NB}d`;
}

const minsSince = (at, now) => {
  const t = Date.parse(at ?? "");
  return Number.isFinite(t) ? (now - t) / 60_000 : null;
};

/** A progress line's first clause, its leading codes dropped: "T5 step 2: the face, its tests (both themes)" → "step 2: the face". */
export function clause(text) {
  const rest = String(text ?? "").replace(/^(?:\s*(?:[·,+&/]|and)?\s*[A-Z]{1,4}\d+[a-z]?(?![A-Za-z0-9]))+\s*[:·-]?\s*/, "");
  return rest.split(/;\s|,\s|\s\(|\s—\s|\.\s/)[0].trim();
}

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const LIST = String.raw`(?:, and |, | and )`, CARD = String.raw`[A-Z]{1,4}\d+[a-z]?`;
/** A file or folder: it has a slash or an extension. "file", "fix" and "lines" are none. */
const PATH = String.raw`(?:[\w@.*-]+(?:/[\w@.*-]*)+|[\w@-]+(?:\.[\w-]+)+)`;
/** The PM's own words for a hold on the same files: "same core/a.mjs as T907", alone or with one of the two endings known
 *  to say only when it starts. Any other ending may say the card needs the other's work, so that is no match. */
const SAME = new RegExp(`^same (${PATH}(?:${LIST}${PATH})*) as (${CARD}(?:${LIST}${CARD})*)(; stack on its branch|, in the landing queue)?$`);

/**
 * The team rule that holds a queued card (T914), or null for any other hold: { what, why, text, on? }, `text` the two
 * together, `on` the cards it waits for. Two rules: only so many harness cards are built at once ("Waits for a place: 4
 * Ringmaster cards run at once", which is for no one card), and two cards that change the same files don't run together
 * ("Waits for T907 to be done: both change core/tool-guard.mjs"; the PM's own such hold: "Waits for T907: …"). Once it can
 * start on T907's branch it says that instead (T1038, core/tiers.mjs stackOn): "Can start: T907 is done, both change …",
 * and with two done on branches apart, "Waits for T907 or T908 to land". Read from the hold's own words: the harness's (core/tiers.mjs
 * harnessBlock, refreshHolds) by their `auto`, the PM's by their exact shape (SAME) where every card in `after` is
 * one they name.
 */
export function ruleHold(hold) {
  const rule = (what, why, on) => ({ what, why, text: `${what}: ${why}`, ...(on ? { on } : {}) });
  const reason = String(hold?.reason ?? "");
  if (hold?.auto) {
    const { after, why, cards = [], base, lands } = hold.auto;
    if (why !== "H" && why !== "touches") return null;
    const words = reason.replace(`after ${after}, `, ""), full = /^(\w+) harness cards? being built(?: or ahead of it in the queue)?$/.exec(words);
    if (full) return rule("Waits for a place", `${NUMBERS.includes(full[1]) ? NUMBERS.indexOf(full[1]) : full[1]} Ringmaster cards run at once`);
    if (words.startsWith("same ")) {
      const both = `both change ${words.slice(5)}`, many = cards.length > 1;
      // ready (T1038): it waits for nothing, so no line to a card either
      if (base) return rule("Can start", many ? `${cards.join(" and ")} are done` : `${after} is done, ${both}`);
      if (lands) return rule(`Waits for ${many ? cards.join(" or ") : after} to land`, many ? "it changes files of each" : both, many ? cards : [after]);
      return rule(`Waits for ${after} to be done`, both, [after]);
    }
    if (words.includes("no Touches line")) return rule(`Waits for ${after}`, `${words.startsWith(after) ? after : "this card"} doesn't say which files it changes`, [after]);
    return null;
  }
  const said = SAME.exec(reason), on = hold?.after ?? [];
  if (!said || !on.length || !on.every(id => said[2].split(new RegExp(LIST)).includes(id))) return null;
  return rule(`Waits for ${on.join(", ")}`, `${on.length > 1 ? "all" : "both"} change ${said[1]}${said[3] ?? ""}`, on);
}

/**
 * The status line of the card `card.code` (its member `card.who` and `card.held`, a parked member's reason, when the
 * caller knows them), from the board's state (`progress`: stages, facts and started cards; `next`: the queue, for
 * holds), at `now` (ms). Returns { kind, phase, text, lead, age?, at? } (phase: "started" or "finished"; text: the whole
 * line, `lead` then " · " and `age` when it ends with one; at: the time the age counts from; flag: the words a team rule's
 * hold starts with, in the hold's colour) or null when the card
 * has no line (queued, briefed with no one on it, merged).
 * @returns {{ kind: string, phase: string, text: string, lead: string, age?: string, at?: string, flag?: string } | null}
 */
export function statusLine(card, state, now = Date.now()) {
  const code = card?.code;
  if (!code) return null;
  const s = state?.progress?.stages?.[code];
  const fact = state?.progress?.facts?.[code] ?? {};
  const out = (kind, phase, lead, age, at) => ({ kind, phase, text: age ? `${lead} · ${age}` : lead, lead, ...(age ? { age } : {}), ...(at ? { at } : {}) });
  /** How long since `at`, in words ("4 min ago", "just now"; "4 min" when not `ago`); "" for no time. */
  const since = (at, ago = true) => { const m = minsSince(at, now); return m === null ? "" : ago && m < 1 ? `just${NB}now` : `${span(m)}${ago ? `${NB}ago` : ""}`; };

  if (s?.stage === "landing") {
    const { waiting: w, running } = fact;
    const wait = running ? {
      "whole suite": "whole suite running",
      rerun: "rerunning failed tests",
      "finding which card": "finding which card failed",
      "main alone": "testing main on its own",
      landing: "merging into main",
    }[running]
      : { main: "main tests failed", reviewer: "waits for review", member: "waits for a fix" }[w?.on];
    return out("landing", "started", wait ? `Approved · landing · ${wait}` : "Approved · landing");
  }
  if (fact.going && s?.stage !== "merged") return out("going", "started", "Approved · waiting for the PM", since(fact.going, false), fact.going);
  const hold = (state?.next ?? []).find(t => t.id === code)?.hold;
  if (hold || card.held) {
    const reason = hold ? hold.reason || (hold.after?.length ? `after ${hold.after.join(", ")}` : "held") : card.held;
    const at = hold?.at, rule = ruleHold(hold);
    if (rule) return { ...out("held", "started", rule.text, since(at, false), at), flag: rule.what };
    return out("held", "started", `Waiting: ${reason}`, since(at, false), at);
  }
  if (!s) return null;
  const who = s.who ?? card.who;

  if (s.stage === "building") {
    const last = fact.last;
    if (!last) {
      const at = s.since ?? (state?.progress?.started ?? []).find(t => t.id === code)?.at;
      return out("building", "started", `${who ?? "PM"} · ${s.since ? "sent back" : "started"}`, since(at), at);
    }
    const m = minsSince(last.at, now), what = clause(last.text);
    // stale: the age leads, so a cut takes the clause, never the time
    if (m !== null && m > STALE_MIN) return out("building", "finished", `${who} · no word for ${span(m)}${what ? ` · ${what}` : ""}`, "", last.at);
    return out("building", "finished", `${who} · ${what || "progress"}`, since(last.at), last.at);
  }
  if (s.stage === "review") {
    // built outside the pool (T852): no member's card to say who, so the line does
    if (s.outside) return out("review", "finished", `${who} · reviewed`, since(fact.reviewed), fact.reviewed);
    if (fact.reviewed) return out("review", "finished", `Review${fact.round ? ` round ${fact.round}` : ""} finished`, since(fact.reviewed), fact.reviewed);
    return out("review", "started", "Waiting for review", since(fact.doneAt, false), fact.doneAt);
  }
  if (s.stage === "checks") {
    const c = s.checks ?? { state: "running", failed: [], pending: [] };
    const others = (xs) => (xs ?? []).filter(x => x !== "Test suite");
    if (c.state === "running") {
      // the suite's own state on the PC first: GitHub's "Test suite" stays pending a while after the PC's run passed,
      // and stays pending for good when the PC was down
      if (fact.suite === "unrun") return out("checks", "finished", "Tests not run: PC down", since(fact.at), fact.at);
      const run = since(fact.at, false);
      if (fact.suite === "green") return out("checks", "started", "Tests passed on the PC · checks running", run, fact.at);
      if (fact.suite === "running" || !c.pending?.length || c.pending.includes("Test suite")) return out("checks", "started", "Tests on the PC · running", run, fact.at);
      return out("checks", "started", `Checks running: ${c.pending.join(", ")}`, run, fact.at);
    }
    if (c.state === "passed") return out("checks", "finished", "Tests passed", since(fact.at), fact.at);
    const other = others(c.failed);
    const text = c.failed?.includes("Test suite") || !other.length ? `Tests failed${other.length ? ` (and ${other.join(", ")})` : ""}` : `Checks failed: ${other.join(", ")}`;
    return out("checks", "finished", text, since(fact.at), fact.at);
  }
  if (s.stage === "you") {
    const it = fact.item ?? { kind: "look" };
    return out("you", "started", `${it.kind === "decide" ? "Decide" : "Look"} · waiting on you`, since(it.at, false), it.at);
  }
  return null;
}
