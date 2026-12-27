// The metrics events log (T179, M2 of the metrics plan, private/specs/T177-plan.md): <data>/metrics/events.jsonl, one
// JSON line per event, append-only. It keeps what the other files lose: when each decide, look and run item was asked
// and answered (`ringmaster answer`, core/answer.mjs) and each send-back with its card (`ringmaster reply --back`,
// core/reply.mjs). Nothing reads it yet; the release snapshot (M4) will.
//
//   {at, kind: "answered", id, code, asked, answered, merge, rec, tag, approved}
//   {at, kind: "withdrawn", id, branch}               a merge question taken off the board unanswered (core/withdraw.mjs, T936)
//   {at, kind: "back", code, member, branch, why}     why (T376): BACK_WHY, `--why` on `ringmaster reply --back`
//                                                     (required since T467; before it, none given logged review)
//   {at, kind: "back", code, member, branch, why: "conflict", notice: "rebase"}   the harness's own "main moved, rebase"
//                                                     notice (core/notices.mjs): a round, but not the PM's send-back
//
// Refusals (T376): each time the PM's stop check (core/pm-guard.mjs) or the tool check (core/tool-guard.mjs) refuses,
// one line per rule that refused, `rule` a fixed name from REFUSAL_RULES, never the message.
//
//   {at, kind: "refused", role: "pm" | "member", who, rule}
//
// Breakages (T180, M3): a merged fix's area and what it fixes (`ringmaster done` and `ringmaster merge`, which refuse a
// fix without --area), and each incident as it's raised (core/suite.mjs: main red; core/watchdog.mjs: a stuck PM, a
// member alarm, board restarts; core/board/server.mjs: a page's error report; core/board/actions.mjs: a run item answered
// Done whose verify failed, T434).
//
//   {at, kind: "repair", code, area, fixes, line}     fixes: the code it repairs, "old", or null
//   {at, kind: "incident", area, what, type?}        type (T376): INCIDENT_TYPES; one logged before it is read from
//                                                     its words (incidentType)
//
// Starts (T435): each card taken off the queue (`ringmaster next take`); a card held --after others that were all done
// carries the minutes from the last one's done to its take, and those cards.
//
//   {at, kind: "started", code, holdMins?, after?, queued?, from?, was?}   queued (T607): when the card was queued
//                                                     (next.json's `at`); from: the card whose review it follows up
//                                                     (`next add --from`); was: the code it was queued and held as, when
//                                                     taken under another (`take --as`)
//
// Holds (T607): each hold the PM writes or lifts with `ringmaster next` (hold, add --hold, unhold): what it waits on,
// holdOn (null: lifted). A span on the designer or a release runs to the card's next held, its next queue-state other
// than blocked (the board's Nudge lifts a hold too), or its started; ask to main (core/metrics.mjs) leaves it out.
//
//   {at, kind: "held", code, on: "designer" | "release" | "other" | null}
//
// Queue states (T603, D-effq D): each change of a queued card's state, as `ringmaster next` and the PM's stop check
// work out its holds (core/tiers.mjs refreshHolds): "blocked" (a real dependency: the PM's hold, a Touches overlap),
// "startable" (ready, but no free pool member or no H slot: a capacity or harness-line hold), "free" (ready, a member
// free beside it); "gone" when it leaves the queue with no `started` of its own (unqueued, taken under another code,
// gone by any other route). Its `started` ends the last one. A card held for want of a member is "free" from when its
// member got free (its done line), so that `at` can be earlier than the run that logged it, never before the card's
// last state. freeMinutes counts the "free" minutes.
//
//   {at, kind: "queue-state", code, state: "blocked" | "startable" | "free" | "gone"}
//
// Launches (T467, core/stamps.mjs): each `ringmaster team` start or resume of a task, with the model and effort it
// was opened with and where each came from.
//
//   {at, kind: "launched", codes, member, branch, agent, model, modelFrom, effort, effortFrom, why?, tier, resume,
//    experiment?, side?, touches?}
//
// Pull requests (T321): each merge PR on the dev repository opened, merged and closed (core/pr.mjs); the board counts
// them per day, week and month (core/board/prs.mjs).
//
//   {at, kind: "pr", action: "opened" | "merged" | "closed", branch, number, url, codes}
// Each mirrors a merge already counted, so the release snapshot (core/metrics.mjs) leaves them out (T375, T376).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeStateText } from "./queue-lib.mjs";

/** The log's path in data folder `dataDir`. */
export const eventsFile = (dataDir) => `${dataDir}/metrics/events.jsonl`;

/** Appends `event` with `at` (now, unless it carries one) as one line. `event` may be a function returning it, built
 *  inside the same guard. Never throws into its caller: the command it records has already done its work, so a failed
 *  build or write prints one line and carries on. True if written. */
export function append(dataDir, event) {
  try {
    if (typeof event === "function") event = event();
    const file = eventsFile(dataDir);
    fs.mkdirSync(`${dataDir}/metrics`, { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n");
    return true;
  } catch (e) {
    try { console.error(`metrics: event not logged (${e instanceof Error ? e.message : e})`); } catch {}
    return false;
  }
}


/** The PM's send-backs logged in `dataDir` for `branch` (T179: {kind: "back", branch}), oldest first; the harness's
 *  rebase notices (T376, `notice`) aren't the PM's. */
export function sendBacks(dataDir, branch) {
  let lines = [];
  try { lines = fs.readFileSync(eventsFile(dataDir), "utf8").split("\n"); } catch {}
  return lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e?.kind === "back" && e.branch === branch && !e.notice);
}

/**
 * The minutes each card stood ready with a pool member free beside it (T603, D-effq D), from `events` (readEvents):
 * a "free" queue-state until the card's next queue-state, its `started`, or `until` (ms), counted only inside
 * [from, until). { total, cards: { <code>: minutes } }, minutes rounded to one decimal; a card with none is left out.
 */
export function freeMinutes(events, { from = 0, until = Date.now() } = {}) {
  const open = {}, mins = {};
  const close = (code, end) => {
    const start = open[code];
    delete open[code];
    if (start === undefined) return;
    const ms = Math.min(end, until) - Math.max(start, from);
    if (ms > 0) mins[code] = (mins[code] ?? 0) + ms / 60_000;
  };
  const sorted = (events ?? []).filter(e => e?.code && (e.kind === "queue-state" || e.kind === "started")).map(e => ({ e, t: Date.parse(e.at) })).filter(x => Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
  for (const { e, t } of sorted) {
    close(e.code, t);
    if (e.kind === "queue-state" && e.state === "free") open[e.code] = t;
  }
  for (const code of Object.keys(open)) close(code, until);
  const cards = Object.fromEntries(Object.entries(mins).map(([c, m]) => [c, Math.round(m * 10) / 10]));
  return { total: Math.round(Object.values(mins).reduce((a, b) => a + b, 0) * 10) / 10, cards };
}

/** What a hold's `reason` waits on (T607): "designer" when it names a decide or look ("D-T501base", "L-T4"), "release"
 *  when it names a version ("v0.38.0"), else "other" (another card, a step). The same test as the PM guard's
 *  idle-beside-held, which lets these two stand. */
export const holdOn = (reason) => {
  const r = String(reason ?? "");
  return /\b[DL]-[A-Za-z0-9]+/.test(r) ? "designer" : /\bv\d+\.\d+/.test(r) ? "release" : "other";
};

/** Why work went round again (T376, T375's metric 2): `ringmaster reply --back --why <one>`, required (T467). */
export const BACK_WHY = ["review", "conflict", "pictures", "designer", "checks"];

/**
 * Every rule that refuses (T376, T375's metric 1): its fixed name, and what it stops. The one list: pm-guard.mjs and
 * tool-guard.mjs name each refusal from it, and the tests hold each name they use to it. A rule's own count is the
 * number that says whether a change to it worked.
 */
export const REFUSAL_RULES = {
  // the PM's stop check (core/pm-guard.mjs): role pm
  "answer-waiting": "the designer answered on the board and the PM hasn't acted on it",
  "answer-parked-late": "an answer the PM parked over 2 hours ago",
  "release-answer": "the designer answered a Cut <v> run item",
  "member-ask": "a member's question or blocker with no answer",
  "board-stale": "the board is stale and a member runs with no now",
  "no-category": "a queued card with no category",
  "queued-no-reason": "a queued card waiting with no hold",
  "hold-drift": "a hold's reason names cards its --after doesn't list",
  "hold-ready": "a held card whose --after cards are all done, neither started nor held again since",
  "idle-beside-held": "a pool member idle while a held card names no code it waits for, or waits on a done blocker's merge (T515)",
  "look-gate": "a look on the board fails its gate",
  "pr-passed-idle": "a passed PR with no decide or look naming it, every stop until one or the PR closes (T571)",
  "choice-open": "a choice offered in a reply's Options with no decide covering it and not settled (T571)",
  "doorbell-behind": "the doorbell runs an older harness version",
  "project-guard": "a project's own stop check (config extraGuards)",
  "watch-alarm": "a watchdog alarm not yet raised to the PM",
  "context-cap": "the PM's context is over a cap",
  "promise": "a promise in chat (from now on, going forward, I should have)",
  "ask-in-chat": "an ask left in chat, not on the queue",
  "backs-in-chat": "a card's send-backs miscounted in chat (T964)",
  "ask-off-topic": "an /ask answer that turns to other news",
  // the tool check (core/tool-guard.mjs): role pm or member, by whose session
  "asker-tools": "the asker reaching past its read-only tools",
  "discovery-worker": "a discovery worker reaching past its own folder",
  "ask-background": "a background sub-agent on an /ask turn",
  "feedback-read": "the PM or a member reaching into the feedback intake, other projects' reports in their own words (T817)",
  "agent-not-read-only": "the PM starting a sub-agent that edits",
  "reviewer-skill": "a reviewer starting a skill other than the built-in code-review, or with a flag (T915)",
  "agents-max": "the PM over its running sub-agents",
  "ask-in-terminal": "the PM's AskUserQuestion",
  "idle-notice": "the PM asking for idle notices",
  "double-send": "the PM's SendMessage to a member ringmaster reply just delivered to (T965)",
  "brief-by-hand": "a new brief written by hand, not ringmaster new-task",
  "board-by-hand": "team-status.json written by hand",
  "releases-by-hand": "releases.json written by hand",
  "cards-by-hand": "next.json or taken.json written by hand",
  "records-by-hand": "bell.jsonl, questions.json or unqueued.json written, truncated or removed by hand",
  "pick-by-post": "a task with a model posted to the board's /api/action",
  "board-key": "the board's live socket opened, or its page key sent, from a shell",
  "board-in-chrome": "an agent's Chrome tool opening the designer's own board (T1011)",
  "gate-chain": "a ringmaster command that changes something piped into tail, head or grep, or ask, merge or withdraw chained",
  "cd-private": "the PM moving its shell into the project's data folder (T905)",
  "push-other-main": "a push onto another project's main",
  "push-private": "a push the private-data check refuses",
  "merge-moved": "a git merge of a branch moved since its recorded head",
  "bare-codex": "codex exec outside ringmaster codex",
  "agents-folder": "an agy member writing its .agents/ folder",
  "sets-pm-env": "a member setting RINGMASTER_PM",
  "member-done": "a member running ringmaster done, the PM's",
  "member-brief": "a member writing a brief, the PM's (T518)",
  "unbounded-wait": "a wait with no end",
  "pm-runs-checks": "the PM running tests or a typecheck",
  "laptop-nested": "a laptop-slot run inside ringmaster laptop",
  "browser-as-suite": "a browser script booked as a suite or with no kind",
  "repeat-as-suite": "a repeat check booked as a suite or with no kind",
  "laptop-slot": "a typecheck or lint outside ringmaster laptop",
  "suite-on-laptop": "a whole suite on the laptop",
  "test-on-laptop": "a test run on the laptop",
  "build-on-laptop": "a build on the laptop",
  "browser-on-laptop": "a headless browser on the laptop",
  "config-deny": "a run the project's wholeSuite.deny names",
  "codex-folder": "a member writing a .codex/ folder (Codex hooks and config outside the guard, T656)",
  // the release's name check at the pull request (T505, core/pr.mjs namesAt): ringmaster pr open and merge; role pm
  "pr-private-name": "a branch bringing a private project's name onto main (pr open or merge)",
  "pr-private-data": "a card's first PR refused over what the private-data scan finds in its commits (T980)",
};

/**
 * Appends one refused event per rule in `rules` (T376): {kind: "refused", role, who, rule}. Never throws and never
 * prints: it runs inside the refusal, which goes out whatever happens here. A name not in REFUSAL_RULES is skipped.
 * Returns how many were written.
 */
export function refused(dataDir, role, who, rules) {
  try {
    if (!dataDir) return 0;
    const names = [...new Set([].concat(rules))].filter(r => Object.hasOwn(REFUSAL_RULES, r));
    if (!names.length) return 0;
    const at = new Date().toISOString();
    fs.mkdirSync(`${dataDir}/metrics`, { recursive: true });
    fs.appendFileSync(eventsFile(dataDir), names.map(rule => JSON.stringify({ at, kind: "refused", role, who: who || null, rule }) + "\n").join(""));
    return names.length;
  } catch { return 0; }
}

/** True when the log in `dataDir` already has a repair event for card `code` (T180: `done --edit` logs one once). */
export function hasRepair(dataDir, code) {
  let text = "";
  try { text = fs.readFileSync(eventsFile(dataDir), "utf8"); } catch { return false; }
  return text.split("\n").some(l => { try { const e = JSON.parse(l); return e?.kind === "repair" && e.code === code; } catch { return false; } });
}

/** A breakage's areas (T180): harness = core/, doorbell/, bin/, playbook/…; board = board/ and what the designer sees;
 *  project = the project's own code, a game's or an app's (T652). */
export const AREAS = ["harness", "board", "project"];
/** The areas in words, for messages: "harness, board or project", and quoted, as a JSON field takes them. */
export const AREA_WORDS = `${AREAS.slice(0, -1).join(", ")} or ${AREAS.at(-1)}`;
export const AREA_QUOTED = `${AREAS.slice(0, -1).map(a => JSON.stringify(a)).join(", ")} or ${JSON.stringify(AREAS.at(-1))}`;
const FIXES = /^(old|[A-Z][A-Za-z0-9-]{0,23})$/;

/**
 * --area and --fixes taken out of `args` (T180): { area, fixes, rest }. Throws on a value that's missing or isn't one
 * (an area is harness, board or project; fixes is a card code, "T156", or "old").
 */
export function takeArea(args) {
  const rest = [...args], out = {};
  for (const [flag, key] of [["--area", "area"], ["--fixes", "fixes"]]) {
    const i = rest.indexOf(flag);
    if (i < 0) continue;
    const v = rest[i + 1];
    if (v === undefined || v.startsWith("-")) throw new Error(`${flag} needs ${key === "area" ? AREA_WORDS : "the code it fixes, or old"}`);
    rest.splice(i, 2);
    if (rest.includes(flag)) throw new Error(`one ${flag} only`);
    out[key] = v;
  }
  if (out.area !== undefined && !AREAS.includes(out.area)) throw new Error(`--area is ${AREA_WORDS}, not ${JSON.stringify(out.area)}`);
  if (out.fixes !== undefined && !FIXES.test(out.fixes)) throw new Error(`--fixes is the code the fix repairs (T156) or old, not ${JSON.stringify(out.fixes)}`);
  return { ...out, rest };
}

/** What's wrong with a done line's `area` and `fixes` for its `kind` (T180), or "": a fix needs an area; a feature or
 *  breaking line takes neither. */
export function areaWrong(kind, { area, fixes } = {}) {
  if (kind === "fix" && !area) return "a fix needs its area: --area harness (core/, doorbell/, bin/, playbook/…) or --area board (board/, what the designer sees) or --area project (the project's own code: a game's, an app's)";
  if (kind !== "fix" && (area || fixes)) return `${area ? "--area" : "--fixes"} is for a fix, and this line is a ${kind ?? "feature"}`;
  return "";
}

/** A done line's decide code (D-pmdoc) in its final parenthetical, or null: the code of a fix no card asked for (T202). */
const decideCode = (line) => /\(([^()]*)\)[\s.]*$/.exec(String(line ?? ""))?.[1].match(/\bD-[A-Za-z0-9-]+/)?.[0] ?? null;

/** The repair event for fix line `line` (T180), keyed by its first card code, else the decide its line names (T202:
 *  D-pmdoc's was logged as null), else null. */
export const repairEvent = (line, code, { area, fixes, category }) => ({ kind: "repair", code: code ?? decideCode(line), area, fixes: fixes ?? null, line, ...(category ? { category } : {}) });

/** Appends an incident (T180) in `area` saying `what`, of `type` (T376: INCIDENT_TYPES) when the caller knows it. Never
 *  throws, as append. */
export const incident = (dataDir, area, what, type) => append(dataDir, { kind: "incident", area, what, ...(type ? { type } : {}) });

/** An incident's kinds (T376, T375: one sum said nothing): they mean different things and move for different reasons. */
export const INCIDENT_TYPES = ["main-red", "board-restart", "page-error", "member-alarm", "pm-stuck", "run-verify-failed", "other"];
/** Incident `e`'s type: its own, else read from its words (the ones logged before types were). */
export function incidentType(e) {
  if (INCIDENT_TYPES.includes(e?.type)) return e.type;
  const w = String(e?.what ?? "");
  if (/^main red\b/.test(w)) return "main-red";
  if (/\brestarted (once|\d+ times)\b/.test(w)) return "board-restart";
  if (/^client (error|render)\b/.test(w)) return "page-error";
  if (/^W-pm-/.test(w)) return "pm-stuck";
  if (/^W-[\w.-]+: /.test(w)) return "member-alarm";
  return "other";
}

/** The data folder of the machine's Ringmaster checkout (`source` in the machine config), whose log takes the incidents
 *  of what the whole machine shares (the board server and its service), or "" when none is set. */
export function sourceData(machine, projectPaths) {
  if (!machine?.source) return "";
  try { return projectPaths(path.resolve(machine.source)).data; } catch { return ""; }
}

/** The board's handovers to a new harness version under systemd (T202): the board counts each in this machine-wide
 *  file before it ends, and systemd counts the restart that follows in NRestarts too. */
const handoversFile = () => `${process.env.RINGMASTER_STATE_ROOT || os.homedir() + "/.local/state/ringmaster"}/board-handovers.json`;
/** The handovers counted so far (0 when none). */
export function boardHandovers() {
  try { const n = JSON.parse(fs.readFileSync(handoversFile(), "utf8")).n; return Number.isInteger(n) && n >= 0 ? n : 0; } catch { return 0; }
}
/** Counts one handover. Never throws: the board is ending either way. */
export function countHandover() {
  try {
    const f = handoversFile();
    writeStateText(path.dirname(f), path.basename(f), JSON.stringify({ n: boardHandovers() + 1 }) + "\n", { top: true, mode: 0o600 });
  } catch {}
}

/**
 * The watchdog's incidents this tick (T180), pure: `raised` the incident-worthy alarms raised now ([{id, title}]),
 * `restarts` the board service's NRestarts now (null: not read, or not this project's to read), `handovers` the
 * board's handovers counted so far (boardHandovers; null: not read); `prev` what the last tick kept
 * ({ raised: [ids], restarts, handovers }). An alarm is an incident once per raise: not while it stays up, and again
 * after it clears. Restarts count their rise since the last tick, less the handovers to a new version among them
 * (T202: every merge's handover was logged as a board breakage); a handover whose restart hasn't shown yet waits for
 * the next tick. A lower count (a reboot resets it) starts again.
 * The first tick (no `prev.raised`, as after a deploy) only seeds what's already raised: those aren't new raises.
 * `board` names the service and its count in the line (a Mac's launchd agent and its runs, T272).
 * Returns { incidents: [{area, what, type}], keep } with `keep` the next tick's `prev`.
 */
export function watchIncidents(prev, raised, restarts, handovers = null, board = { name: "ringmaster-board.service", count: "NRestarts" }) {
  const first = !Array.isArray(prev?.raised);
  const was = new Set(first ? raised.map(r => r.id) : prev.raised);
  const incidents = raised.filter(r => !was.has(r.id)).map(r => ({ area: "harness", what: `${r.id}: ${r.title}`, type: /^W-pm-/.test(r.id) ? "pm-stuck" : "member-alarm" }));
  const last = Number.isInteger(prev?.restarts) ? prev.restarts : null;
  const lastH = Number.isInteger(prev?.handovers) ? prev.handovers : null;
  const nowH = Number.isInteger(handovers) ? handovers : lastH;
  // the handovers matched to restarts so far: seeded at the first reading, and again when the restarts start again
  let usedH = lastH ?? nowH;
  if (Number.isInteger(restarts) && last !== null && restarts > last) {
    const rise = restarts - last;
    const handed = lastH !== null && nowH > lastH ? Math.min(nowH - lastH, rise) : 0;
    if (usedH !== null) usedH += handed;
    const n = rise - handed;
    if (n > 0) incidents.push({ area: "board", what: `${board.name} restarted ${n === 1 ? "once" : `${n} times`} (${board.count} ${last} → ${restarts}${handed ? `, less ${handed} handover${handed === 1 ? "" : "s"} to a new version` : ""})`, type: "board-restart" });
  } else if (Number.isInteger(restarts) && last !== null && restarts < last) usedH = nowH;
  return { incidents, keep: { raised: raised.map(r => r.id), restarts: Number.isInteger(restarts) ? restarts : last, ...(usedH !== null ? { handovers: usedH } : {}) } };
}

/* ---------------- what happened to each alarm (T376, D-T375b, T375's row 5) ---------------- */

/** An alarm's type from its id: a member's alarm (W-<name>) is `member`, the rest their id less `W-` and a trailing
 *  number (W-pm-prompt → pm-prompt, W-release → release, W-slot-123 → slot). */
export const alarmType = (id, member = false) => (member ? "member" : String(id).replace(/^W-/, "").replace(/-\d+$/, ""));

/**
 * The alarms that ended since the last tick, and what to keep for the next. `prev` is the last keep ({ open: { id:
 * { since, type } } }), `active` the alarms on now ([{ id, type }]), `bell` the bell's lines. An alarm ends when its id
 * leaves `active` (`bell` may be a function returning them, read only when one ended): `acted` when a board action named it while it was up (a bell line with its id other than a dismiss;
 * a release cut for the release warning), else `not-now` when the designer dismissed it, else `cleared`. The release
 * warning (W-release) is no alarm since T635 (it's the map's amber Release count): its past alarm-end events keep
 * type `release` and read as before; a spell still open at the upgrade ends once, and no new ones start. The first
 * reading (no `open` kept) only seeds: alarms already up have no known start. Returns { ends: [{ id, type, outcome,
 * since }], keep }.
 */
export function alarmEnds(prev, active, bell, now = new Date().toISOString()) {
  const first = !prev?.open || typeof prev.open !== "object";
  const open = first ? {} : prev.open;
  const on = new Map(active.map(a => [a.id, a]));
  const ends = [];
  let lines = null;
  for (const [id, o] of Object.entries(open)) {
    // an alarm already up at the seeding reading has no known start: it ends with no event
    if (on.has(id) || !o?.since) continue;
    lines ??= (typeof bell === "function" ? bell() : bell) ?? [];
    const during = lines.filter(b => b?.at && b.at >= o.since && b.at <= now);
    const acted = during.some(b => (b.id === id && b.kind !== "dismiss") || (id === "W-release" && b.kind === "release-go"));
    const waved = during.some(b => b.id === id && b.kind === "dismiss");
    ends.push({ id, type: o.type, outcome: acted ? "acted" : waved ? "not-now" : "cleared", since: o.since });
  }
  const keep = { open: Object.fromEntries(active.map(a => [a.id, open[a.id] ?? { since: first ? null : now, type: a.type }])) };
  return { ends, keep };
}

/* ---------------- watching whether each change helps (T374, D-T374) ---------------- */
//
// A brief names the number its change should lower on a line of its own above Settled:, `Watch: <signal>` (one or two,
// comma-separated). `ringmaster merge` keeps it with the change, and a week after the merge the comparison
// (core/metrics.mjs, watchResult) sets that number per merged card for the week before against the week after:
//
//   {at, kind: "watch", code, signals: ["back conflict"], merged, merge}       at the merge (core/merge.mjs)
//   {at, kind: "watch-result", code, signal, result, before, after, cardHours, pmReplies}   once, when its week is up
//                                                     (the check-in, core/checkin.mjs); result: WATCH_RESULTS

/**
 * Every signal a change can watch (T374): its name, what it counts, and the word it takes after it (none, or one of a
 * list). The one list: the brief's Watch line, the merge and the comparison all read it, and PM.md names it. Each
 * counts a problem, so lower is better. `perCard: false` is a median already (the designer's answer time), not a rate.
 */
export const WATCH_SIGNALS = {
  refused: { what: "refusals (refused events); refused <rule>: that rule's own, the best signal for a rule change", args: () => Object.keys(REFUSAL_RULES) },
  back: { what: "rounds: send-backs and rebase notices (back events); back <why>: that why's", args: () => BACK_WHY },
  "check minutes": { what: "minutes of checks run (heavy's suite and repeat runs)" },
  "rerun-pass": { what: "checks that went green on a rerun of the same tree (unsteady tests)" },
  repair: { what: "fixes merged (repair events); repair <area>: that area's", args: () => AREAS },
  incident: { what: "alarms: main red, board restarts, page errors, silent members, a stuck PM, a run item's failed check (incident events); incident <type>: that type's", args: () => INCIDENT_TYPES },
  "answered minutes": { what: "the designer's answer time: the median minutes from asked to answered", perCard: false },
};
/** A change's result once its week is up; "waiting" until then. */
export const WATCH_RESULTS = ["better", "same", "worse", "too few"];
/** Days in each week of the comparison. */
export const WATCH_DAYS = 7;

/** Signal `text` in its plain form ("back conflict"), or null when it isn't one of WATCH_SIGNALS (with its word). */
export function parseSignal(text) {
  // a bracketed word is the word (T438): "back [designer]" is "back designer", copied from an old signal list
  const t = String(text ?? "").replace(/[`*]/g, "").replace(/\[([^\]]*)\]/g, "$1").trim().toLowerCase().replace(/\s+/g, " ");
  if (Object.hasOwn(WATCH_SIGNALS, t)) return t;
  const m = /^(\S+) (\S+)$/.exec(t);
  const s = m && Object.hasOwn(WATCH_SIGNALS, m[1]) ? WATCH_SIGNALS[m[1]] : null;
  return s?.args && s.args().includes(m[2]) ? t : null;
}

/** A brief's fields, where a one-paragraph brief's `Watch:` ends (its Done = ends at Watch: too, brief-checks.mjs). */
const FIELD_AFTER = /\s(?:\*\*)?(?:Target|Touches|Not this|Steps|Stop if|Settled|Report|Codex|Typecheck|Dry run)(?:\*\*)?\s?:|\s(?:\*\*)?Done =/;

/** The brief's `Watch:` field, above its Settled:: { signals, bad } (bad: the words that name no signal; a placeholder
 *  "<…>" is neither), or null when it has none. On a line of its own, or after any space in a one-paragraph S brief
 *  ("Fix x. Watch: back conflict. Touches: …"), where it ends at the next field. */
export function readWatch(text) {
  // Settled: is its own line (new-task writes it), never cut at a mention of it in a sentence
  const top = String(text ?? "").split(/^(?:\*\*)?Settled:/m)[0];
  const m = /(?:^|\s)(?:\*\*)?Watch:(?:\*\*)?[ \t]*(.*)$/m.exec(top);
  if (!m) return null;
  // the template's placeholder line ("<the number …>") isn't filled in yet
  if (/^</.test(m[1].trim())) return { signals: [], bad: [] };
  const end = FIELD_AFTER.exec(m[1]);
  const value = (end ? m[1].slice(0, end.index) : m[1]).trim().replace(/\.$/, "");
  // T438: a note after a signal isn't part of it: "(aim: none, …)" goes whole (an unclosed one to the end), then each
  // word ends at an "aim:", a dash or an ellipsis ("back designer — aim: none", "back [designer] … aim: none")
  const notes = [];
  const pieces = value.replace(/\([^)]*(?:\)|$)/g, n => `\u0001${notes.push(n) - 1}\u0002`).split(/[,;]/);
  const signals = [], bad = [];
  for (const piece of pieces) {
    const said = piece.replace(/\u0001(\d+)\u0002/g, (_, i) => notes[i]).trim().replace(/\.$/, "");
    const w = piece.replace(/\u0001\d+\u0002/g, " ").split(/\baim:|\s[-–—]+\s|…|\.\.\./i)[0].trim().replace(/\.$/, "").trim();
    if (!w) continue;
    // a placeholder ("<signal>", "back <why>") is no signal and no mistake: the line isn't filled in yet; any other
    // "<word>" is the word ("back <designer>")
    const angled = [...w.matchAll(/<([^>]*)>/g)].map(a => a[1].trim().toLowerCase());
    if (angled.length && angled.every(a => PLACEHOLDERS.includes(a))) continue;
    const s = parseSignal(w.replace(/<([^>]*)>/g, "$1"));
    // a note that held the signal's word ("back (designer)") leaves a bare signal that counts more than was meant:
    // said, never kept
    const bare = s && w !== said && WATCH_SIGNALS[s]?.args;
    if (s && !bare) { if (!signals.includes(s)) signals.push(s); } else bad.push(said);
  }
  return { signals, bad };
}

/** The placeholder names in the signal list and the template ("back <why>"): a "<…>" holding one isn't filled in. */
const PLACEHOLDERS = ["why", "rule", "area", "type", "signal"];

/** The signal list in words, for a warning or the playbook: "refused <rule>, back <why>, check minutes, …"; the
 *  placeholders in the template's "<…>", so a copy left as it is reads as unfilled, never as a signal (T438). */
export const signalNames = () => Object.entries(WATCH_SIGNALS).map(([k, s]) => (s.args ? `${k} <${k === "refused" ? "rule" : k === "back" ? "why" : k === "repair" ? "area" : "type"}>` : k)).join(", ");

/** The watched changes whose week is up at `now` (ms) with a signal not yet compared: [{ code, signal, merged, merge }],
 *  from the log's `events`. */
export function dueWatches(events, now = Date.now()) {
  const done = new Set(events.filter(e => e?.kind === "watch-result").map(e => `${e.code}\u0000${e.signal}`));
  const out = [];
  for (const e of events) {
    if (e?.kind !== "watch" || !Array.isArray(e.signals)) continue;
    const t = Date.parse(e.merged ?? e.at);
    if (!Number.isFinite(t) || t + WATCH_DAYS * 86_400_000 > now) continue;
    for (const signal of e.signals) if (!done.has(`${e.code}\u0000${signal}`)) out.push({ code: e.code, signal, merged: e.merged ?? e.at, merge: e.merge ?? null });
  }
  return out;
}

/** The log's events in `dataDir`, parsed; [] when it can't be read. */
export function readEvents(dataDir) {
  let text = "";
  try { text = fs.readFileSync(eventsFile(dataDir), "utf8"); } catch { return []; }
  return text.split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
}
