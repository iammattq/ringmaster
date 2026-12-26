// What a member in progress waits on (T187): the "Waiting for" box its In progress card and dialog show (the Queued
// card's held box, reused), and the blocked ones the board's notifier repeats hourly (core/board/notify.mjs). Pure, so
// the server (state.mjs), the notifier and the tests share one rule. One answer per member, the first that holds:
//
//   blocked   its latest inbox line is a blocker (report.sh blocked)                          blocks: alerts repeat
//   question  its latest line is a question, unanswered: the PM's for 15 minutes, then the designer's (asks.mjs)
//                                                                       blocks once it's the designer's: alerts repeat
//   you       at a permission prompt (the watchdog's word), or an unanswered decide, look or run naming one of its codes
//             (the For you rule, progress.mjs namesCode), the first of them named
//   project   parked on another project (`ringmaster status --park <name> "<why>" --on <project>`)  blocks: alerts repeat
//   card      stacked on another card's branch (`ringmaster team --base`, T125) whose branch isn't in main yet
//   pc        a `ringmaster heavy` job waiting for a slot or running (the watchdog's words, T96), or one whose link to
//             the PC dropped: "Lost the PC after 41 min" (T284), for the PM to restart. A PC job (T329) says what it is
//             and how it goes: running, "Working on the PC" with "Tests: t327-ci · about 4 min left" (jobLine, below);
//             waiting, "Waiting for" with the chip "PC" (the designer's words: "waiting for PC") and "Tests: t327-ci · 2nd in line". A laptop job keeps the watchdog's words
//   parked    parked by the PM with no project: the park's reason; or an answer naming one of its codes the PM parked
//             (`ringmaster answer --hold`, T286): approved, waiting on the PM, and why (a done member's card too)
//
// A member with no `now`, or whose latest line is `done` (waiting on review: its strip says Review or For you), waits
// on nothing here.
import { askOf } from "./asks.mjs";
import { namesCode } from "./progress.mjs";

const tag = (who) => String(who ?? "").split(" ")[0];
/** A blocker's or question's words without report.sh's "<path>: " lead (as the card always showed them). */
const words = (text) => String(text ?? "").replace(/^[a-z0-9/._-]+:\s*/i, "");

/**
 * One member's wait, or null.
 * @param {{
 *   person: { who: string, now?: string, park?: string, parkOn?: string },
 *   line?: { kind?: string, text?: string, at?: string } | null,
 *   w?: { state?: string, busy?: boolean, job?: string, on?: string, lost?: boolean, limit?: boolean, parkGone?: string[], pcJob?: { kind?: string | null, label?: string, state: string, since: string, est?: number | null, place?: number } } | null,
 *   codes?: string[],
 *   open?: { kind: string, id: string, title?: string, q?: string, what?: string, blocks?: string, branch?: string }[],
 *   stacked?: { base: string, card?: string } | null,
 *   parked?: { kind: string, id: string, answer: string, why: string, title?: string, q?: string, what?: string, branch?: string }[],
 *   now?: number,
 * }} m   `open`: the unanswered Your work items (kind "Decide", "Look" or "Run"); `stacked`: its branch's base and the
 *        card on it, while the base isn't merged; `parked`: the answered items the PM parked (T286)
 *        `w.pcJob`: the watchdog's PC job (T329), its line made here, at `now`, so its minutes stay current between ticks; `w.on`:
 *        the name of the added computer its job is on (T988)
 * @returns {{ kind: string, text: string, working?: true, on?: string, at?: string, to?: string, id?: string, item?: string, card?: string, branch?: string, project?: string } | null}
 */
/** A queue place in words: "next in line", "2nd in line" (heavy.mjs says it the same way). */
export const ordinal = (n) => (n === 1 ? "next in line" : `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]} in line`);

/** How many of a label's (or kind's) latest good runs the estimate takes the median of. */
export const RECENT_RUNS = 5;
/** A PC job stopped at its limit's next step (T628): no one reruns it. */
export const LIMIT_RERUN = "Nothing runs it again on its own: if it needs longer, run it again with --limit <min>";
/**
 * A PC job's usual run, in seconds, from heavy's record of past runs (heavy-times.jsonl, oldest first): the median of
 * the latest RECENT_RUNS that ran on its machine (the PC unless it says) and exited 0 with the same label and kind, else with the same kind; null
 * when there are none.
 * @param {{ machine?: string, kind?: string | null, label?: string, secs?: number, code?: number }[]} runs
 * @param {{ kind?: string | null, label?: string, machine?: string }} job
 */
export function estimateSecs(runs, { kind = null, label, machine = "pc" } = {}) {
  const good = (runs ?? []).filter(r => r?.machine === machine && r.code === 0 && Number.isFinite(r.secs));
  const same = good.filter(r => r.label === label && (r.kind ?? null) === (kind ?? null));
  const pool = same.length ? same : kind ? good.filter(r => r.kind === kind) : [];
  if (!pool.length) return null;
  const s = pool.slice(-RECENT_RUNS).map(r => r.secs).sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const KIND_WORDS = { suite: "Tests", capture: "Capture", build: "Build", bench: "Benchmark", ios: "iPhone app" };
const minsOf = (secs) => Math.max(1, Math.round(secs / 60));
/**
 * A PC job's line (T329): its kind in plain words and its label, then how it goes. Running: "about 4 min left" from its
 * start and its estimate; past the estimate "running 12 min, longer than usual"; with no estimate "running 3 min".
 * Waiting: its place in the PC's line when known ("2nd in line").
 * @param {{ kind?: string | null, label?: string, state: string, since: string, est?: number | null, place?: number }} job
 */
export function jobLine(job, now = Date.now()) {
  const what = `${KIND_WORDS[job.kind] ?? "Job"}: ${job.label ?? "unnamed"}`;
  if (job.state !== "running") return job.place ? `${what} · ${ordinal(job.place)}` : what;
  const ran = Math.max(0, (now - Date.parse(job.since)) / 1000);
  const est = Number.isFinite(job.est) && job.est > 0 ? job.est : null;
  const how = est === null ? (ran < 60 ? "just started" : `running ${minsOf(ran)} min`)
    : ran < est ? `about ${minsOf(est - ran)} min left`
    : `running ${minsOf(ran)} min, longer than usual`;
  return `${what} · ${how}`;
}

export function waitOf({ person, line = null, w = null, codes = [], open = [], stacked = null, parked = [], now = Date.now() }) {
  if (!person?.now) return null;
  const pk = parked.find(it => codes.some(c => namesCode(it, c)));
  const onPm = pk ? { kind: "parked", id: pk.id, text: `${pk.id} answered "${pk.answer}": waiting on the PM: ${pk.why}` } : null;
  if (line?.kind === "done") return onPm;
  const ask = askOf(line, now);
  if (ask === "blocked") return { kind: "blocked", text: words(line.text), at: line.at };
  if (ask) return { kind: "question", text: words(line.text), at: line.at, to: ask === "waiting" ? "you" : "the PM" };
  if (w?.state === "at a prompt") return { kind: "you", text: "A permission prompt in its window" };
  const named = open.filter(it => codes.some(c => namesCode(it, c)));
  if (named.length) {
    const it = named[0];
    // its alerts' key (notify.mjs workItems): a decide paired with a look repeats as the look
    const look = it.kind === "Decide" ? open.find(l => l.kind === "Look" && l.for === it.id) : null;
    return { kind: "you", id: it.id, item: look ? `Look:${look.id}` : `${it.kind}:${it.id}`, text: `${it.kind} ${it.id}: ${it.title ?? it.q ?? it.what ?? ""}`.trim() + (named.length > 1 ? ` (and ${named.length - 1} more)` : "") };
  }
  const park = typeof person.park === "string" ? person.park.trim() : "";
  const on = typeof person.parkOn === "string" ? person.parkOn.trim() : "";
  if (on) return { kind: "project", project: on, text: park || `Waiting on ${on}` };
  if (onPm) return onPm;
  if (stacked?.base) return { kind: "card", branch: stacked.base, ...(stacked.card ? { card: stacked.card } : {}), text: `Stacked on ${stacked.base}: merges after it` };
  // stopped at its limit (T628): nothing reruns it, so the line says how to give it longer
  if (w?.lost && w.job) return { kind: "pc", to: w.on ?? "the PC", text: w.job[0].toUpperCase() + w.job.slice(1) + (w.limit ? `. ${LIMIT_RERUN}` : "") };
  if (w?.busy && w.job && w.pcJob) return w.pcJob.state === "running" ? { kind: "pc", working: true, ...(w.on ? { on: w.on } : {}), text: jobLine(w.pcJob, now) } : { kind: "pc", to: w.on ?? "PC", text: jobLine(w.pcJob, now) };
  if (w?.busy && w.job) return { kind: "pc", to: w.on ?? (/laptop/i.test(w.job) ? "the laptop" : "the PC"), text: w.job[0].toUpperCase() + w.job.slice(1) };
  // a park on items that have gone (T628, the watchdog's parkGone): it says so, not that it still waits
  const gone = Array.isArray(w?.parkGone) ? w.parkGone : [];
  if (park) return { kind: "parked", text: gone.length ? `${park} (${gone.join(", ")} ${gone.length > 1 ? "are" : "is"} off the board: nothing to wait on)` : park };
  return null;
}

/**
 * The key a blocking wait's alerts go by (and its Silence, T187), or "" for a wait that doesn't block: a blocker or a
 * question by its line's time (a new one is a new alert), a project park by the project.
 */
export function waitKey(who, wait) {
  if (!wait) return "";
  const name = tag(who);
  if (wait.kind === "blocked") return `blocked:${name}:${wait.at ?? ""}`;
  if (wait.kind === "question" && wait.to === "you") return `question:${name}:${wait.at ?? ""}`;
  if (wait.kind === "project") return `project:${name}:${wait.project}`;
  return "";
}

/**
 * Every member's wait, by name, each with its alert key when it blocks.
 * @param {{ who: string, now?: string }[]} people
 * @param {{ inbox?: Record<string, any>, watch?: any, codes?: Record<string, string[]>, open?: any[], stacks?: Record<string, { base: string, card?: string }>, now?: number }} f
 *        `stacks`: each member's stacked base, by name
 */
export function waitsOf(people, { inbox = {}, watch = null, codes = {}, open = [], stacks = {}, parked = [], now = Date.now() } = {}) {
  const out = {};
  for (const person of people ?? []) {
    const who = tag(person.who);
    if (who === "PM") continue;
    const wait = waitOf({ person, line: inbox[who] ?? null, w: watch?.people?.[who] ?? null, codes: codes[who] ?? [], open, stacked: stacks[who] ?? null, parked, now });
    if (!wait) continue;
    const key = waitKey(who, wait);
    out[who] = key ? { ...wait, key } : wait;
  }
  return out;
}
