#!/usr/bin/env node
// Sets people's `now` on the board (team-status.json in the data folder) and stamps `updated`.
// usage: ringmaster status '{"eng1":"text"|null, ...}' [time]   keys match `who` exactly, else the start of it, case-insensitive; null
// or "" clears `now`. time is the board's `updated` and the new `since` (an ISO date with offset); left out, now.
// Every write tidies the board's people: no empty `now`, and `next` only as a non-empty list (never `next: ""`, T65),
// and each `tree` relative to the project root (T311: no home path in a data folder that is pushed).
// A pool member (eng<n>, n within the pool's size) with no row gets one when its now is set or it is parked (T165):
// { who, tree } in pool order; so does a worker with a name of its own while its session is open (T1089). Any other name
// no row matches is refused.
//        ringmaster status --park <name> "<why>"   park a member on purpose (held, waiting on something): the watchdog raises
//        no silence alarm for it and its card says "Parked: <why>" (T101); "" unparks it. A new or cleared `now` unparks it too.
//        ringmaster status --park <name> "<why>" --on <project>   parked waiting on another project (T187, e.g. levain): kept as
//        the park's `parkOn`; its card's Waiting box names the project, and the board alerts the designer hourly until it's unparked.
// A now whose leading code a merge on main already names gets a warning (T114), not a refusal: codes are reused, but a
// now naming merged work is more often one left standing after the merge.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { BOARD, PROJECT, STATE, TEAM, needProject, treeRow } from "./paths.mjs";
import { isPoolName, poolSize, poolSource } from "./pool.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { finalCodes, leadingCodes } from "./board/progress.mjs";
import { logPm } from "./pm-log.mjs";

/** The one person `key` names: an exact `who` wins; the prefix only when there's none (eng1 is not also eng10). */
export function personOf(board, key) {
  const k = key.toLowerCase();
  const exact = board.people.filter(p => p.who.toLowerCase() === k);
  const p = exact.length ? exact : board.people.filter(p => p.who.toLowerCase().startsWith(k));
  return p.length === 1 ? p[0] : null;
}

/** The names with an open session in the registry (core/sessions.mjs). */
const openNames = () => (readJson(`${STATE}/sessions.json`, {})?.members ?? []).map(e => e?.name).filter(Boolean);
const engN = (who) => { const m = /^eng(\d+)$/.exec(String(who ?? "").split(" ")[0]); return m ? Number(m[1]) : null; };
/**
 * The person `key` names, adding a pool member's missing row first (T165): when no row matches `key` at all and it is
 * a pool name within `size`, a row { who, tree } goes in pool order (after the highest lower eng row, else before the
 * lowest higher one, else last). So does a worker with a name of its own while its session is open (`open`, the
 * registry's names, T1089), last: only `ringmaster team` makes such a name known. A pool member's existing row with no `tree` gets one when <team>/<name> exists (T207).
 * null when `key` names no one person and isn't such a name.
 */
export function personOrPoolRow(board, key, { size = poolSize(poolSource(), () => {}), team = TEAM, open = openNames() } = {}) {
  const found = personOf(board, key);
  if (found) {
    // a pool member's row older than T165 has no `tree` (T207): fill it in when its worktree is in the team folder
    const name = String(found.who).split(" ")[0].toLowerCase();
    if (!found.tree && team && isPoolName(name, size) && fs.existsSync(`${team}/${name}`)) found.tree = `${team}/${name}`;
    return found;
  }
  const k = key.toLowerCase();
  if (board.people.some(p => p.who.toLowerCase().startsWith(k))) return null;
  if (!isPoolName(k, size)) {
    const who = open.find(o => o.toLowerCase() === k && engN(o) === null);
    if (!who) return null;
    const own = { who, ...(team ? { tree: `${team}/${who}` } : {}) };
    board.people.push(own);
    return own;
  }
  const n = engN(k), row = { who: k, ...(team ? { tree: `${team}/${k}` } : {}) };
  const ix = board.people.map(p => engN(p.who));
  const below = ix.reduce((at, m, i) => (m !== null && m < n ? i : at), -1);
  const above = ix.findIndex(m => m !== null && m > n);
  board.people.splice(below >= 0 ? below + 1 : above >= 0 ? above : board.people.length, 0, row);
  return row;
}

/** Drops the fields a write must never leave: an empty `now` (with its `since`), a `next` that isn't a non-empty list.
 *  And a `tree` goes in relative to the project root (T311, paths.mjs treeRow): an older row's full path is rewritten. */
export function tidy(board, root = PROJECT) {
  for (const p of board.people ?? []) {
    if (p.tree) p.tree = treeRow(p.tree, root);
    if (p.now === "" || p.now === null) { delete p.now; delete p.since; }
    if (p.next !== undefined) {
      const list = (Array.isArray(p.next) ? p.next : [p.next]).filter(x => typeof x === "string" && x.trim());
      if (list.length) p.next = list; else delete p.next;
    }
  }
  return board;
}

/** Sets (text) or clears (null, "") a person's `now` in the board object; false when `key` names no one person. Setting
 *  one for a pool member with no row adds the row (personOrPoolRow; `pool` is its { size, team }). */
export function setNow(board, key, value, t, pool) {
  const clear = value === null || value === "" || value === undefined;
  const p = clear ? personOf(board, key) : personOrPoolRow(board, key, pool);
  if (!p) return false;
  if (clear) { delete p.now; delete p.since; } else { p.now = value; p.since = t; }
  delete p.park; delete p.parkOn; delete p.parkSince;
  return true;
}

/** The warnings for nows naming merged work: each now's leading codes against main's merge subjects (newest first). */
export function mergedWarnings(nows, merges) {
  const out = [];
  for (const [who, now] of nows) {
    for (const code of leadingCodes(now)) {
      const m = merges.find(s => finalCodes(s).includes(code));
      if (m) out.push(`warning: ${who}'s now leads with ${code}, already merged on main (${m}); is this new work?`);
    }
  }
  return out;
}

/** Parks (why) or unparks ("", null) a person; false when `key` names no one person. Parking a pool member with no row
 *  adds the row, as setNow does. `on`: the project it waits on (T187), kept as `parkOn`; a park without one drops it.
 *  `parkSince` is when the park began (`t`, T628); a re-park with the same why keeps it. */
export function setPark(board, key, why, pool, on = "", t = new Date().toISOString()) {
  const w = String(why ?? "").replace(/\s+/g, " ").trim();
  const o = String(on ?? "").trim();
  const p = w ? personOrPoolRow(board, key, pool) : personOf(board, key);
  if (!p) return false;
  // when it began (T628: a long one rings the PM once); the same why again keeps its start
  if (w && (p.park !== w || !p.parkSince)) p.parkSince = t;
  if (!w) delete p.parkSince;
  if (w) p.park = w; else delete p.park;
  if (w && o) p.parkOn = o; else delete p.parkOn;
  return true;
}

/** An earlier tick's silence alarm can outlive the decision to park (T688). Keep permission prompts. */
export function parkedSilence(board, run) {
  return (board.people ?? []).some(p => {
    const name = String(p.who).split(" ")[0];
    return typeof p.park === "string" && p.park && run.id === `W-${name}` && run.title?.startsWith(`${name} silent `);
  });
}

/** A park's words, split on anything but letters, digits, "-" and "_" (ids like D-T112drawer). */
const parkWords = park => String(park ?? "").split(/[^A-Za-z0-9_-]+/).map(w => w.replace(/^-+|-+$/g, "")).filter(Boolean);

/** The queue items a park names that have gone (T628): each word of `park` that was an item (answered or withdrawn:
 *  `cleared`, STATE/bell-cleared.json's ids) and isn't on the queue now (`onQueue`, ids). A park naming only cards, or
 *  any item still up (it still waits on that one), has none. */
export function parkGone(park, onQueue, cleared) {
  const was = new Set(Array.isArray(cleared) ? cleared : []);
  const words = parkWords(park);
  if (words.some(w => onQueue.has(w))) return [];
  return [...new Set(words.filter(w => was.has(w)))];
}

/** How long a park may sit before it rings the PM (T628), in minutes. */
export const PARK_LONG_MIN = 60;

/**
 * The long parks (T628): { "<who> <parkSince>": "alarm: <who> parked <n>m: <why>: …" } for each person on `board` whose
 * park began PARK_LONG_MIN or more minutes before `now`, keyed by its start so each park rings once. Not a park with no
 * start, nor one whose card waits for landing or the designer: `designer(codes)` true for its codes (its
 * `now`'s leading codes and its branch's, `branchOf(who)`), nor one whose words name an open designer item (`open`, ids).
 */
export function longParks(board, { now = Date.now(), landing = new Set(), designer = () => false, branchOf = () => "", branchCodes = () => [], open = new Set() } = {}) {
  const out = {};
  for (const p of board?.people ?? []) {
    const park = typeof p.park === "string" ? p.park.trim() : "";
    const at = Date.parse(p.parkSince ?? "");
    if (!park || !Number.isFinite(at) || now - at < PARK_LONG_MIN * 60_000) continue;
    const who = String(p.who).split(" ")[0];
    const codes = [...new Set([...leadingCodes(p.now ?? ""), ...branchCodes(branchOf(who))])];
    if (codes.length && (codes.some(c => landing.has(c)) || designer(codes))) continue;
    // a park naming an open designer item ("waiting on your pick, D-foo") waits on the designer too
    if (parkWords(park).some(w => open.has(w))) continue;
    out[`${who} ${p.parkSince}`] = `alarm: ${who} parked ${Math.floor((now - at) / 60_000)}m: ${park}: is it still waiting on that? Unpark it (ringmaster status --park ${who} "") or give it its next step`;
  }
  return out;
}

/** `--park`'s arguments: the name, the why (the rest, joined) and `--on <project>` from anywhere after the name, or
 *  { error } for an `--on` with no project. */
export function parkArgs(args) {
  const [who, ...rest] = args;
  const why = [];
  let on = "";
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--on") { on = String(rest[i + 1] ?? "").trim(); if (!on || on.startsWith("--")) return { error: "--on needs a project" }; i++; }
    else why.push(rest[i]);
  }
  return { who, why: why.join(" "), on };
}

export const readBoardFile = () => JSON.parse(fs.readFileSync(BOARD, "utf8"));
export function writeBoardFile(board, t = new Date().toISOString()) {
  board.updated = t;
  const tmp = `${BOARD}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(tidy(board), null, 2) + "\n");
  fs.renameSync(tmp, BOARD);
}

const USAGE = `usage: ringmaster status '{"<name>":"<now>"|null, ...}' [time]   sets (null or "" clears) each name's board line
       ringmaster status --park <name> "<why>" [--on <project>]   ("" unparks)
The harness refreshes the PM's own line itself (T363): set it only to correct it.`;

if (isMain(import.meta.url)) {
  // --help, -h or no argument: the usage, before the project or board is read (T465: it crashed on the JSON parse)
  if (!process.argv[2] || /^(--help|-h|help)$/.test(process.argv[2])) { (process.argv[2] ? console.log : console.error)(USAGE); process.exit(process.argv[2] ? 0 : 2); }
  needProject();
  const s = readBoardFile();
  if (process.argv[2] === "--park") {
    const { who, why, on, error } = parkArgs(process.argv.slice(3));
    if (!who || error) { console.error(`${error ? "ringmaster status: " + error + "\n" : ""}usage: ringmaster status --park <name> "<why>" [--on <project>]   ("" unparks)`); process.exit(2); }
    if (on && !why.trim()) { console.error("ringmaster status: --on needs a why: what it waits for on " + on); process.exit(2); }
    if (!setPark(s, who, why, undefined, on)) { console.error("NO UNIQUE MATCH for " + who); process.exit(1); }
    writeBoardFile(s);
    const p = personOf(s, who);
    console.log(!p.park ? `${p.who} unparked.` : p.parkOn ? `${p.who} parked on ${p.parkOn}: ${p.park}. No silence alarm for it; the designer is alerted hourly until it's unparked or its now changes.` : `${p.who} parked: ${p.park}. No silence alarm for it until it's unparked or its now changes.`);
    process.exit(0);
  }
  let u;
  try { u = JSON.parse(process.argv[2]); } catch { console.error(`ringmaster status: not JSON: ${process.argv[2]}\n${USAGE}`); process.exit(2); }
  if (!u || typeof u !== "object" || Array.isArray(u)) {
    console.error(`ringmaster status: expected a JSON object '{"<name>":"<now>"|null, ...}'`);
    process.exit(2);
  }
  for (const [k, v] of Object.entries(u)) {
    if (v !== null && typeof v !== "string") {
      console.error(`ringmaster status: value for "${k}" must be a string or null, not ${Array.isArray(v) ? "array" : typeof v} (usage: ringmaster status '{"<name>":"<now>"|null}')`);
      process.exit(2);
    }
  }
  const t = process.argv[3] ?? new Date().toISOString();
  for (const [k, v] of Object.entries(u)) if (!setNow(s, k, v, t)) { console.error("NO UNIQUE MATCH for " + k); process.exit(1); }
  writeBoardFile(s, t);
  // the PM's line goes on its log too (T137), its kind read from the words
  for (const [k, v] of Object.entries(u)) if (v && personOf(s, k)?.who.split(" ")[0] === "PM") logPm(v, undefined, { at: t });
  const nows = Object.entries(u).filter(([, v]) => v).map(([k, v]) => [personOf(s, k).who.split(" ")[0], v]);
  if (nows.some(([, v]) => leadingCodes(v).length)) {
    let merges = [];
    try { merges = execFileSync("git", ["-C", PROJECT, "log", "--merges", "--format=%s", "-n", "2000", "main"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean); } catch {}
    for (const w of mergedWarnings(nows, merges)) console.error(w);
  }
  console.log(s.people.map(p => p.who.split(" ")[0] + ": " + (p.now ? "busy" : "-")).join(" | "));
}
