// The metrics events log (T179, M2 of the metrics plan, private/specs/T177-plan.md): <data>/metrics/events.jsonl, one
// JSON line per event, append-only. It keeps what the other files lose: when each decide, look and run item was asked
// and answered (`ringmaster answer`, core/answer.mjs) and each send-back with its card (`ringmaster reply --back`,
// core/reply.mjs). Nothing reads it yet; the release snapshot (M4) will.
//
//   {at, kind: "answered", id, code, asked, answered, merge, rec, tag, approved}
//   {at, kind: "back", code, member, branch}
//
// Breakages (T180, M3): a merged fix's area and what it fixes (`ringmaster done` and `ringmaster merge`, which refuse a
// fix without --area), and each incident as it's raised (core/suite.mjs: main red; core/watchdog.mjs: a stuck PM, a
// member alarm, board restarts; core/board/server.mjs: a page's error report).
//
//   {at, kind: "repair", code, area, fixes, line}     fixes: the code it repairs, "old", or null
//   {at, kind: "incident", area, what}
//
// Pull requests (T321): each merge PR on the dev repository opened, merged and closed (core/pr.mjs); the board counts
// them per day, week and month (core/board/prs.mjs).
//
//   {at, kind: "pr", action: "opened" | "merged" | "closed", branch, number, url, codes}
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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


/** True when the log in `dataDir` already has a repair event for card `code` (T180: `done --edit` logs one once). */
export function hasRepair(dataDir, code) {
  let text = "";
  try { text = fs.readFileSync(eventsFile(dataDir), "utf8"); } catch { return false; }
  return text.split("\n").some(l => { try { const e = JSON.parse(l); return e?.kind === "repair" && e.code === code; } catch { return false; } });
}

/** A breakage's areas (T180): harness = core/, doorbell/, bin/, playbook/…; board = board/ and what the designer sees. */
export const AREAS = ["harness", "board"];
const FIXES = /^(old|[A-Z][A-Za-z0-9-]{0,23})$/;

/**
 * --area and --fixes taken out of `args` (T180): { area, fixes, rest }. Throws on a value that's missing or isn't one
 * (an area is harness or board; fixes is a card code, "T156", or "old").
 */
export function takeArea(args) {
  const rest = [...args], out = {};
  for (const [flag, key] of [["--area", "area"], ["--fixes", "fixes"]]) {
    const i = rest.indexOf(flag);
    if (i < 0) continue;
    const v = rest[i + 1];
    if (v === undefined || v.startsWith("-")) throw new Error(`${flag} needs ${key === "area" ? "harness or board" : "the code it fixes, or old"}`);
    rest.splice(i, 2);
    if (rest.includes(flag)) throw new Error(`one ${flag} only`);
    out[key] = v;
  }
  if (out.area !== undefined && !AREAS.includes(out.area)) throw new Error(`--area is harness or board, not ${JSON.stringify(out.area)}`);
  if (out.fixes !== undefined && !FIXES.test(out.fixes)) throw new Error(`--fixes is the code the fix repairs (T156) or old, not ${JSON.stringify(out.fixes)}`);
  return { ...out, rest };
}

/** What's wrong with a done line's `area` and `fixes` for its `kind` (T180), or "": a fix needs an area; a feature or
 *  breaking line takes neither. */
export function areaWrong(kind, { area, fixes } = {}) {
  if (kind === "fix" && !area) return "a fix needs its area: --area harness (core/, doorbell/, bin/, playbook/…) or --area board (board/, what the designer sees)";
  if (kind !== "fix" && (area || fixes)) return `${area ? "--area" : "--fixes"} is for a fix, and this line is a ${kind ?? "feature"}`;
  return "";
}

/** A done line's decide code (D-pmdoc) in its final parenthetical, or null: the code of a fix no card asked for (T202). */
const decideCode = (line) => /\(([^()]*)\)[\s.]*$/.exec(String(line ?? ""))?.[1].match(/\bD-[A-Za-z0-9-]+/)?.[0] ?? null;

/** The repair event for fix line `line` (T180), keyed by its first card code, else the decide its line names (T202:
 *  D-pmdoc's was logged as null), else null. */
export const repairEvent = (line, code, { area, fixes, category }) => ({ kind: "repair", code: code ?? decideCode(line), area, fixes: fixes ?? null, line, ...(category ? { category } : {}) });

/** Appends an incident (T180) in `area` saying `what`. Never throws, as append. */
export const incident = (dataDir, area, what) => append(dataDir, { kind: "incident", area, what });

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
    fs.mkdirSync(path.dirname(handoversFile()), { recursive: true });
    fs.writeFileSync(handoversFile(), JSON.stringify({ n: boardHandovers() + 1 }) + "\n");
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
 * Returns { incidents: [{area, what}], keep } with `keep` the next tick's `prev`.
 */
export function watchIncidents(prev, raised, restarts, handovers = null, board = { name: "ringmaster-board.service", count: "NRestarts" }) {
  const first = !Array.isArray(prev?.raised);
  const was = new Set(first ? raised.map(r => r.id) : prev.raised);
  const incidents = raised.filter(r => !was.has(r.id)).map(r => ({ area: "harness", what: `${r.id}: ${r.title}` }));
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
    if (n > 0) incidents.push({ area: "board", what: `${board.name} restarted ${n === 1 ? "once" : `${n} times`} (${board.count} ${last} → ${restarts}${handed ? `, less ${handed} handover${handed === 1 ? "" : "s"} to a new version` : ""})` });
  } else if (Number.isInteger(restarts) && last !== null && restarts < last) usedH = nowH;
  return { incidents, keep: { raised: raised.map(r => r.id), restarts: Number.isInteger(restarts) ? restarts : last, ...(usedH !== null ? { handovers: usedH } : {}) } };
}
