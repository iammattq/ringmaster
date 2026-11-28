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
//             the PC dropped: "Lost the PC after 41 min" (T284), for the PM to restart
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
 *   w?: { state?: string, busy?: boolean, job?: string, lost?: boolean } | null,
 *   codes?: string[],
 *   open?: { kind: string, id: string, title?: string, q?: string, what?: string, blocks?: string, branch?: string }[],
 *   stacked?: { base: string, card?: string } | null,
 *   parked?: { kind: string, id: string, answer: string, why: string, title?: string, q?: string, what?: string, branch?: string }[],
 *   now?: number,
 * }} m   `open`: the unanswered Your work items (kind "Decide", "Look" or "Run"); `stacked`: its branch's base and the
 *        card on it, while the base isn't merged; `parked`: the answered items the PM parked (T286)
 * @returns {{ kind: string, text: string, at?: string, to?: string, id?: string, item?: string, card?: string, branch?: string, project?: string } | null}
 */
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
  if (w?.lost && w.job) return { kind: "pc", to: "the PC", text: w.job[0].toUpperCase() + w.job.slice(1) };
  if (w?.busy && w.job) return { kind: "pc", to: /laptop/i.test(w.job) ? "the laptop" : "the PC", text: w.job[0].toUpperCase() + w.job.slice(1) };
  if (park) return { kind: "parked", text: park };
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
