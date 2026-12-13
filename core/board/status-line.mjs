// A card's one status line (T510, from T506's idea: "status lines say started or finished and for how long"): who has
// it, what step it's at, whether that step started or finished, and how long ago, read from what the harness already
// records (no new member reporting). Pure, so the board's card faces and the tests share it. The first to match wins:
//
//   landing   approved and in the landing queue: "Approved · landing · waits for T425"
//   held      the card's hold (next.json `hold`) or its member parked:  "Waiting: <reason> · 12 min"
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

/** Pending merge guard details shared by the status line and the holder (T690). */
export function guardWaitWords(w) {
  if (w?.on === "guard") return "waits for the merge guard";
  const parts = [];
  if (w?.on === "card" && w.card) {
    parts.push(`waits for ${w.card}` + (w.versions?.length ? ` (after ${w.versions.join(", ")})` : ""));
  }
  if (w?.on === "conflict" || (w?.on === "card" && w.files?.length)) {
    parts.push("main conflict" + (w.files?.length ? ` · ${w.files.join(", ")}` : ""));
  }
  return parts.join(" · ");
}

/**
 * The status line of the card `card.code` (its member `card.who` and `card.held`, a parked member's reason, when the
 * caller knows them), from the board's state (`progress`: stages, facts and started cards; `next`: the queue, for
 * holds), at `now` (ms). Returns { kind, phase, text, lead, age?, at? } (phase: "started" or "finished"; text: the whole
 * line, `lead` then " · " and `age` when it ends with one; at: the time the age counts from) or null when the card
 * has no line (queued, briefed with no one on it, merged).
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
      : guardWaitWords(w) || {
          pc: "waits for the PC", laptop: "waits for the laptop", checks: "waits for checks",
          main: "main tests failed", checkout: "waits for the main checkout", landing: "waits to merge",
          reviewer: "waits for review", member: "waits for a fix",
        }[w?.on];
    return out("landing", "started", wait ? `Approved · landing · ${wait}` : "Approved · landing");
  }
  const hold = (state?.next ?? []).find(t => t.id === code)?.hold;
  if (hold || card.held) {
    const reason = hold ? hold.reason || (hold.after?.length ? `after ${hold.after.join(", ")}` : "held") : card.held;
    const at = hold?.at;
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
