// The one plain sentence over the Flow map (T1062, D-plainstatus): what is happening, why, until when if that's known, and
// whether anything needs the designer. "Waiting for your PC: Lanternfish's timing runs have it until about 1 pm. Nothing
// needs you." Pure: state.mjs reads the files and hands the facts in, and the server, the page (NowLine.tsx, the map's
// stations in flow/model.ts) and the tests share it, so the sentence and the stations can't disagree.
//
//   nowLine(facts)           → the state's `nowLine`: what each card in flight waits for, and what the sentence needs
//   nowWords(line, needs, …) → the sentence, in its two parts
//   stationWait(ids, line)   → what most of a station's cards do
//
// What leads, the first that holds:
//   1 the board can't see: the watchdog's last look is 15 minutes old, or it can't see the workers' windows
//   2 the PC doesn't answer, while there's work
//   3 landing is stopped, while finished work waits for it
//   4 a usage limit stopped as many cards as still move, or more
//   5 what most cards do: they move (the PM's turn too), wait for the PC, wait for the designer, wait for checks, wait too
//     long for the PM, are on hold, stopped. A tie goes to the first in that order, so a wait leads only when more cards wait
//     for it than move. A station's own words are chosen the same way
//   6 nothing is in flight
//
// The PC's truth: a job's card says "running" as soon as it reaches the PC, and gets `startedAt` when its command starts.
// Until then it waits there, so only `startedAt` counts as running. A wait counts after GRACE_MS: each job waits a few
// seconds, and the sentence would change with every one.
import { limitHit, PM_LATE } from "./holder.mjs";

/** @import { NowLine, PcHolder, PcJob, Waits } from "./now-line" */

/** The board looks at the workers every five minutes: three looks missed is old. */
export const OLD_MS = 15 * 60_000;
export const GRACE_MS = 2 * 60_000;
/** A job this long is named, with its time; shorter ones come and go too fast to. */
export const LONG_SECS = 10 * 60;
/** The sentence's most characters; a title is cut to fit, or left out when under TITLE_MIN would be left of it. */
export const MOST = 110, TITLE_MIN = 32;

const ORDER = ["work", "pc", "you", "checks", "pmLate", "other", "stop", "limit"];
const WHAT = { suite: "tests", repeat: "tests", capture: "pictures", bench: "timing runs", build: "builds" };

/* ── times, in the words of the clock they were written by ── */

const zone = (iso) => /(?:Z|[+-]\d\d:\d\d)$/.exec(iso ?? "")?.[0] ?? "Z";
const offset = (z) => (z === "Z" ? 0 : (z[0] === "-" ? -1 : 1) * (Number(z.slice(1, 3)) * 60 + Number(z.slice(4))) * 60_000);
const localAt = (ms, z) => new Date(ms + offset(z)).toISOString().slice(0, 19) + z;
/** "1 pm", "12:45 pm": the time as `iso` has it, whatever clock reads it. */
export function clock(iso) {
  const [, h, m] = /T(\d\d):(\d\d)/.exec(iso) ?? [];
  return `${Number(h) % 12 || 12}${m === "00" ? "" : `:${m}`} ${Number(h) < 12 ? "am" : "pm"}`;
}
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The day of `iso` when it isn't today where it was written: "tomorrow", "Friday", or its date. */
function dayOf(iso, now) {
  const noon = (s) => Date.parse(s.slice(0, 10) + "T12:00:00Z"), days = Math.round((noon(iso) - noon(localAt(now, zone(iso)))) / 86_400_000);
  if (!days) return "";
  if (Math.abs(days) === 1) return days > 0 ? "tomorrow" : "yesterday";
  return Math.abs(days) < 7 ? DAYS[new Date(noon(iso)).getUTCDay()] : new Date(noon(iso)).toLocaleDateString("en", { month: "long", day: "numeric", timeZone: "UTC" });
}
const since = (iso, now) => { const d = dayOf(iso, now); return `since ${d || clock(iso)}`; };
const until = (iso, now) => { const d = dayOf(iso, now); return `until about ${clock(iso)}${d && ` ${/^[A-Z]/.test(d) ? "on " : ""}${d}`}`; };
const lastLook = (iso, now) => { const d = dayOf(iso, now); return `the last update was ${d ? (/^[A-Z]/.test(d) ? "on " : "") + d : `at ${clock(iso)}`}`; };

/** `iso` rounded up to the next `mins` minutes, as it is written. */
const upTo = (iso, mins, more = 0) => localAt(Math.ceil((Date.parse(iso) + more) / (mins * 60_000)) * mins * 60_000, zone(iso));
/** When a job that started at `startedAt` and usually takes `secs` should be done, rounded up: to 5 minutes, or to 15 for
 *  one of half an hour or more. */
export const endsAbout = (startedAt, secs) => upTo(startedAt, secs < 1800 ? 5 : 15, secs * 1000);

/**
 * How long a job usually takes, in seconds, by past runs (heavy-times.jsonl, oldest first): the median of the last five good
 * ones with its label, else of its kind's when those agree (the longest is at most twice the median). Null when neither says.
 */
export function usualSecs(runs, { label, kind = null }) {
  const good = (runs ?? []).filter(r => r?.machine === "pc" && r.code === 0 && r.secs > 0 && (r.kind ?? null) === kind);
  const mid = (of) => { const s = of.slice(-5).map(r => r.secs).sort((a, b) => a - b); return { median: s[s.length >> 1], most: s.at(-1), n: s.length }; };
  const same = mid(good.filter(r => r.label === label));
  if (same.n) return same.median;
  const alike = mid(kind ? good : []);
  return alike.n >= 3 && alike.most <= 2 * alike.median ? alike.median : null;
}

/* ── what each card waits for ── */

const codeIn = (text) => /(?:^|[/\s])([a-z]{1,4}\d+[a-z]?)(?=$|[-_/\s,])/i.exec(text ?? "")?.[1].toUpperCase();
const codesOf = (h) => (Array.isArray(h?.codes) && h.codes.length ? h.codes : [h?.id]).filter(Boolean);
/** The landing queue's cards in the order the runner takes them: as they were approved, but a card another one is built on
 *  goes before it (core/suite.mjs basesFirst). `isBase`: whether the first commit is in the second's history. */
function inTurn(held, isBase) {
  const out = [];
  for (const h of held) {
    if (!h || h.back) continue;
    const at = h.sha ? out.findIndex(x => x.sha && x.sha !== h.sha && isBase(h.sha, x.sha)) : -1;
    out.splice(at < 0 ? out.length : at, 0, h);
  }
  return out.flatMap(codesOf);
}
/** On the PC or in its line. A bench queued for the night (`later`) has the PC once it runs, but no card waits for it. */
const onPc = (j) => j.machine === "pc" && (j.state === "waiting" || j.state === "running");
/** Still in the PC's line, long enough to say so. */
const inLine = (j, now) => !j.startedAt && now - Date.parse(j.since ?? "") >= GRACE_MS;
/** Of the jobs of one thing: it waits for the PC when one is in the line and none has started. */
const waitsForPc = (jobs, now) => jobs.some(j => inLine(j, now)) && !jobs.some(j => j.startedAt);
export const isLanding = (j) => onPc(j) && !!j.main && /^landing\b/.test(j.label ?? "");

/** When a card the landing sent back at `at` had its fix: its newest done or checks run since (T836), in ms; 0 with none. */
export const fixedAt = (facts, at) => Math.max(0, ...[facts?.doneAt, facts?.at].map(t => Date.parse(t ?? "")).filter(t => t > Date.parse(at ?? "")));
/** The same for its entry in the landing's queue, which keeps its send-back until the fix is reviewed. */
const fixOf = (entry, facts) => (entry?.back ? fixedAt(facts, entry.back.at ?? entry.at) : 0);

/** The cards from Building to Landing CI, as the map places them (flow/model.ts), with each one's stage. */
export function inFlight({ progress = {}, next = [], inReview = [], landing } = {}) {
  const { stages = {}, started = [], members = {} } = progress;
  const out = {}, queued = new Set(next.map(t => t.id));
  const add = (id, fallback) => {
    if (!id || queued.has(id) || out[id]) return;
    const stage = stages[id]?.stage ?? fallback;
    if (["building", "review", "you", "checks", "landing"].includes(stage)) out[id] = stage;
  };
  for (const t of started) add(t.id, "building");
  for (const t of inReview) add(t.id, "review");
  for (const id of Object.values(members).flat()) if (stages[id]?.stage === "building") add(id);
  if (landing?.state === "running") for (const id of landing.cards ?? []) add(id, "landing");
  return out;
}

function waitOf(code, stage, { progress, waiting = {}, holders = {}, watch, landing, entry, jobs, round, now }) {
  const s = progress.stages?.[code] ?? {}, h = holders[code];
  const member = s.who ?? Object.keys(progress.members ?? {}).find(m => progress.members[m].includes(code));
  // its own runs: named for it or on its branch, and a member's others while it builds this one
  const own = jobs.filter(j => { const named = codeIn(j.main ? j.label : j.branch); return named === code || (stage === "building" && !j.main && j.member === member && (!named || !progress.stages?.[named])); });
  if (stage === "building") {
    const w = member ? waiting[member] : null;
    if (w?.kind === "blocked") return limitHit(w.text) ? "limit" : "stop";
    if (h?.red && h.kind === "member") return "stop";
    if (w?.kind === "you" || (w?.kind === "question" && w.to === "you")) return "you";
    if (w?.kind === "question") return "pm";
    if (w?.kind === "project" || w?.kind === "parked") return "other";
    // its job lost the PC and none has taken its place: the PM starts it again (waiting.mjs)
    const seen = member ? watch?.people?.[member] : null;
    if (seen?.lost && !seen.limit && !own.length) return "pmLate";
    return waitsForPc(own, now) ? "pc" : "work";
  }
  if (landing?.state === "running" && landing.cards?.includes(code)) return round;
  // sent back with its fix in, it is where its stage says
  if (entry && !fixOf(entry, progress.facts?.[code])) {
    if (entry.back) return "stop";
    const on = entry.waiting?.on;
    // ready to land: it waits for what the landing going now waits for, and with none going for the next, its last checks
    return !on || on === "pc" || on === "laptop" ? round : on === "checks" ? (waitsForPc(own, now) ? "pc" : "checks") : on === "reviewer" ? "pm" : "other";
  }
  // its worker is stopped with nothing to build, so its stop is this card's (holder.mjs)
  if (h?.red && h.kind === "member") return limitHit(waiting[member]?.text) ? "limit" : "stop";
  if (stage === "you" || h?.kind === "you") return "you";
  if (waitsForPc(own, now)) return "pc";
  if (stage === "checks") return ({ failed: "stop", passed: "pm" })[s.checks?.state] ?? "work";
  if (stage === "review") return s.outside && h?.kind !== "pm" ? "work" : "pm";
  return stage === "landing" ? round : "work";
}

/** Who has the PC. A bench has all of it, so it's named first; then the job that has been on it longest of the long ones. */
function pcHolder(jobs, project, now) {
  const on = jobs.filter(j => j.startedAt).sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  // nothing the board knows of: the next job is being got ready, or something else has the PC and a long wait says so
  if (!on.length) return !jobs.some(j => j.state === "running") && jobs.some(j => !j.later && now - Date.parse(j.since ?? "") > LONG_SECS * 1000) ? {} : { begins: true };
  const job = on.find(j => j.kind === "bench") ?? on.find(j => (j.usual ?? 0) >= LONG_SECS || now - Date.parse(j.startedAt) >= LONG_SECS * 1000);
  if (!job) return { short: true };
  return { whose: job.project === project ? "this project's" : job.project ? `${job.project[0].toUpperCase()}${job.project.slice(1)}'s` : "another project's",
    what: WHAT[job.kind] ?? "jobs", ...(job.usual ? { until: endsAbout(job.startedAt, job.usual) } : {}) };
}

/**
 * The state's `nowLine`.
 * @param {{ project: string, progress: any, next?: any[], inReview?: any[], waiting?: any, holders?: any, watch?: any, landing?: any,
 *   held?: any[], isBase?: (a: string, b: string) => boolean, jobs?: PcJob[], away?: string | null, asks?: boolean, any?: boolean, now?: number }} f
 *   `jobs`: every project's jobs on this board's PC; `away`: since when the PC doesn't answer; `asks`: something is in For you; `any`: work was once planned or done here
 * @returns {NowLine}
 */
export function nowLine({ project, progress = {}, next = [], inReview = [], waiting = {}, holders = {}, watch = null, landing = null, held = [], isBase = () => false, jobs = [], away = null, asks = true, any = true, now = Date.now() }) {
  const pc = jobs.filter(onPc), mine = pc.filter(j => j.project === project && !j.later);
  // the PM's turn is work going on, until it has had the card longer than the board's own limit for it (holder.mjs)
  const late = (kind, h, fixed) => (kind === "pm" && ["pm", "you"].includes(h?.kind) && now - (fixed || Date.parse(h.at ?? "")) > (h.late ?? PM_LATE) * 60_000 ? "pmLate" : kind);
  // it waits for the designer, and nothing is in For you: the PM has yet to ask, or to go on without them
  const asked = (kind) => (kind === "you" && !asks ? "pm" : kind);
  const round = landing?.state !== "running" ? "checks" : waitsForPc(mine.filter(isLanding), now) ? "pc" : "work";
  const flight = inFlight({ progress, next, inReview, landing });
  /** @type {Record<string, Waits>} */
  const waits = Object.fromEntries(Object.entries(flight).map(([code, stage]) => {
    const entry = held.find(x => codesOf(x).includes(code));
    return [code, late(asked(waitOf(code, stage, { progress, waiting, holders, watch, landing, entry, jobs: mine, round, now })), holders[code], fixOf(entry, progress.facts?.[code]))];
  }));
  // at work in Review it's with the session that built it, reviewed already (T852)
  const doing = Object.keys(waits).filter(c => ["work", "pm"].includes(waits[c]))
    .map(c => (waits[c] === "pm" ? (flight[c] === "building" ? "" : "reviewed") : ({ building: "built", review: "" })[flight[c]] ?? "tested"));
  const turns = inTurn(held, isBase), queue = !!turns.length, limit = watch?.codex?.limit;
  /** @type {NowLine} */
  const line = {
    text: "", waits, doing: /** @type {NowLine["doing"]} */ (["built", "reviewed", "tested"].filter(d => doing.includes(d))),
    ...(watch?.at ? { seen: watch.at } : {}), ...(watch?.blindSince ? { blind: watch.blindSince } : {}),
    ...(away ? { away } : {}),
    ...(Object.values(waits).includes("pc") ? { pc: pcHolder(pc, project, now) } : {}),
    ...(queue ? { turns } : {}),
    ...(queue && landing?.paused ? { landing: "paused" } : queue && landing?.mainRed ? { landing: "failing" } : {}),
    // the limit the board knows the end of is the workers' own when it was hit on a card that one stopped
    ...(limit?.resetsAt && waits[limit.card] === "limit" ? { limit: upTo(limit.resetsAt, 15) } : {}),
    ...(!any && !Object.keys(waits).length ? { fresh: true } : {}),
  };
  return { ...line, text: happening(line, { now }) };
}

/* ── the words ── */

const count = (kinds) => { const n = {}; for (const k of kinds) n[k] = (n[k] ?? 0) + 1; return n; };
/** The kind with the most, a tie to the first in `order`. */
const most = (n, order) => order.reduce((best, k) => ((n[k] ?? 0) > (n[best] ?? 0) ? k : best), order[0]);

/** What most of a station's cards do, counted as the sentence counts them: the PM's turn is work going on ("pm" when most
 *  of that work is the PM's) until it has been too long. Undefined when the state doesn't say of any. */
export function stationWait(ids, line) {
  const kinds = ids.map(id => line?.waits?.[id]).filter(Boolean), pm = count(kinds).pm ?? 0;
  if (!kinds.length) return undefined;
  const lead = most(count(kinds.map(k => (k === "pm" ? "work" : k))), ORDER);
  return lead === "work" && pm > (count(kinds).work ?? 0) ? "pm" : lead;
}
/** A station's word for what most of its cards do (at work it has its own, and so have its red ones). */
export const WAITING = { pc: "Waiting for the PC", you: "Waiting for you", checks: "Waiting for checks", pm: "Being reviewed", pmLate: "Waiting for PM", other: "Waiting" };

const share = (n, of, all, some = (w) => `${w} work`) => (n === of ? all : some(n * 2 > of ? "Most" : "Some"));
const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);

function forPc(lead, pc, now) {
  if (pc?.begins) return `${lead} to start its next job.`;
  if (pc?.short) return `${lead}: it's working through short jobs.`;
  if (!pc?.whose) return `${lead}.`;
  if (pc.until && now >= Date.parse(pc.until)) return `${lead}: ${pc.whose} ${pc.what} are taking longer than usual.`;
  return `${lead}: ${pc.whose} ${pc.what} have it${pc.until ? ` ${until(pc.until, now)}` : ""}.`;
}

const old = (line, now) => (line.blind && now - Date.parse(line.blind) >= OLD_MS) || (line.seen && now - Date.parse(line.seen) >= OLD_MS);

/** The sentence's first part. `asks`: false when For you is empty: a card that waits for a question not up yet is then
 *  still in Ringmaster's hands. */
function happening(line, { now, asks = true }) {
  const kinds = Object.values(line.waits).map(k => (k === "pm" || (k === "you" && !asks) ? "work" : k)), n = count(kinds), all = kinds.length;
  if (old(line, now)) return `Can't tell what's happening: ${lastLook([line.blind, line.seen].filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0], now)}.`;
  if (all && !line.seen) return "Can't tell what's happening: no update has come in yet.";
  if (!all) return line.fresh ? "Nothing has started yet." : "Nothing is running right now.";
  if (line.away) return `Your PC hasn't answered ${since(line.away, now)}, so work that needs it can't go on.`;
  if (line.landing) return line.landing === "paused" ? "Finished work is waiting: landing is paused." : "Finished work can't go in: the project's own tests are failing.";
  if (n.limit && n.limit >= (n.work ?? 0)) {
    const when = line.limit && Date.parse(line.limit) > now ? ` ${until(line.limit, now)}` : "";
    return `${share(n.limit, all, "Work")} has stopped${when}: the workers reached their usage limit.`;
  }
  const lead = most(n, ORDER);
  if (lead === "pc") return forPc(share(n.pc, all, "Waiting for your PC", (w) => `${w} work waits for your PC`), line.pc, now);
  if (lead === "you") return `${share(n.you, all, "Everything is", (w) => `${w} work is`)} waiting for you.`;
  if (lead === "checks") return `${share(n.checks, all, "Finished work is", (w) => `${w} work is`)} waiting for its last checks.`;
  if (lead === "pmLate") return `${share(n.pmLate, all, "Work is", (w) => `${w} work is`)} waiting for the PM to look at it.`;
  if (lead === "other") return `${share(n.other, all, "Work")} is on hold until something else is done.`;
  if (lead === "stop") return `${share(n.stop, all, "Work")} has stopped on a problem.`;
  return `Work is moving: ${all === 1 ? "one thing is" : "things are"} being ${line.doing.length ? list(line.doing) : "worked on"}.`;
}

/** Ringmaster's own words, which the sentence never says. */
const OURS = /\b(eng\d+|CI|suites?|held|harness|rounds?|t-?\d+[a-z]?)\b/i;
/** A title without the card numbers in its brackets; "" when a number, one of Ringmaster's own words or a worker's name is
 *  still in it. */
const plain = (title, names = []) => {
  const t = String(title ?? "").replace(/\s*\([^()]*\b(?:[A-Z]{1,4}|t)\d+[^()]*\)/g, "").replace(/\s+/g, " ").trim().replace(/[.:;,]+$/, "");
  const words = t.toLowerCase().split(/[^\p{L}\p{N}_-]+/u);
  return /\b[A-Z]{1,4}-?\d+/.test(t) || OURS.test(t) || names.some(n => words.includes(n.toLowerCase())) ? "" : t;
};
const cut = (t, room) => (t.length <= room ? t : `${t.slice(0, room - 1).replace(/\s+\S*$/, "")}…`);

/**
 * The sentence at `now`: what's happening, and what needs the designer.
 * @param {NowLine} line
 * @param {{ count: number, title?: string, tell?: boolean, names?: string[] }} needs  For you's own count, and its one item's
 *   title when it has one (`tell`: it isn't a question; `names`: the workers', which no title is said with)
 * @returns {{ happening: string, needs: string }}
 */
export function nowWords(line, needs, now = Date.now()) {
  const said = happening(line, { now, asks: needs.count > 0 });
  if (needs.count > 1) return { happening: said, needs: `${needs.count} things need you.` };
  // what the board can't see now it can't promise either
  if (!needs.count) return { happening: said, needs: old(line, now) ? "Nothing needed you then." : "Nothing needs you." };
  const title = plain(needs.title, needs.names), end = needs.tell ? " needs you." : " needs your answer.", quoted = /[?!.]/.test(title);
  const room = MOST - said.length - 1 - end.length - (quoted ? 2 : 0);
  if (!title || (title.length > room && room < TITLE_MIN)) return { happening: said, needs: "One thing needs you." };
  const name = cut(title, room);
  return { happening: said, needs: (quoted ? `“${name}”` : name) + end };
}
