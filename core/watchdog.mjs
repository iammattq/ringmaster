#!/usr/bin/env node
// The watchdog, for one project: run every 5 minutes for every registered project by the ringmaster-watchdog user
// timer (systemd/, `ringmaster watchdog`). For each person on the board with a worktree (`tree`), it looks at when their
// session last did anything (its Claude transcript, last commit, newest uncommitted file), whether its Claude process is
// alive, and whether it is sitting at a permission prompt. It writes what it sees to watch.json, its own file: the board
// stays the PM's.
//
// A person with a task (`now`) who has done nothing for 15 minutes gets one run item in watch.json ("eng1 silent
// 15 min: check its window"), which the board lists with the PM's run items and the PM's Stop guard raises. It goes
// away by itself once the person moves again. Someone busy on purpose is never flagged: a project whose members hold
// a lock while a long job runs names the lock files in its config, `busyFiles` (a glob on the file name, e.g.
// "/tmp/locks/heavy*.who"); a person whose name starts one of those files' text is busy, not silent. So is a person
// with a `ringmaster heavy` job started from its worktree, waiting for a slot or running (heavy.mjs's job cards, T96):
// its watch.json entry says so ("waiting for the PC", "tests running on the PC"). A waiting job covers it up to 3 hours:
// it's in the PC's line, not hung, and the slot's holder has its own alarm at 2 hours (below); the 3 hours catch a slot
// held by something with no card (CI, a leftover ~/.heavy-slots lock), which raises no such alarm. A running job
// covers it within its usual length (T365): twice the median of its label's last 5 runs on that machine in
// heavy-times.jsonl (any exit but a lost link, 255 or 76), at least 10 minutes; a label with no runs, an hour. Past that
// the silent alarm comes back naming the job. A job whose link to the PC dropped (T284, its card
// marked lost) covers nothing: its entry says "lost the PC after 41 min" with `lost: true`, for the PM to restart it,
// and the silent alarm names it. A job never hides a closed window or a permission
// prompt. Whether a session sits at a permission prompt comes from the machine's `promptStates` folder (a desktop
// hook's session files), if set, or from its permission item on the queue (core/permission.mjs, HF6); its alarm then says "eng1 waiting for permission:
// <command>", the command from that item, else the call its transcript has no result for. A permission item whose hook
// was killed outright is taken down here.
//
// A member compacting its conversation (T446) is "compacting", not at a prompt, and raises no alarm: its PreCompact hook
// (core/member-cap.mjs) stamps when it began on its latch, and it lasts until its transcript has a line stamped after
// that (15 minutes at most). One read as at a prompt before (another project's eng3, 2026-12-04); a call with no result still reads as
// a prompt.
//
// A person the PM parked (`ringmaster status --park <name> "<why>"`, the board's `park`, T101) is held or waiting on
// purpose: "parked", never silent; a permission prompt still raises its own alarm. Its job on the PC isn't covered (T769):
// one that heavy stopped for its silence or at its limit, or that is past either and still up, rings the PM once per
// job, J-<name>-<pid>-<start> in watch.json's `pm`: the PM's own alarm, off the designer's board.
//
// A person whose code is out to the designer (T119): an unanswered decide, look or run item on the queue names one of
// its codes (its brief's, from the session registry, and the run its `now` starts with), as the board's progression
// matches them (core/board/progress.mjs), or its id carries the code with the PM's suffix ("D-T112drawer", "D-T88m").
// It waits on purpose, as a parked one does: "parked", reading "waiting on the designer: D-T112drawer", never silent.
//
// A person whose latest inbox line is `done` has finished and is waiting on review (D315): its card stays in In progress
// until a merge names its code, so it's "done", never silent, however long it's quiet.
//
// The PM sitting at a prompt in its window (T171): a permission prompt or a dialog (an AskUserQuestion) for 5 minutes
// raises one alarm, W-pm-prompt, titled with what it waits on first ('pm-<project> stuck 6 min at a question: "<q>"', or
// 'at a prompt: <command>'; the full sentence in its what), gone the
// tick after the prompt goes. At a prompt the PM sees nothing: not the doorbell, not the board's answers, not members'
// reports (a project's PM sat 75 minutes at a dialog on 2026-11-25). Its session is Claude Code's live session named the
// project's pmName (as the board's PM vitals find it); the machine's promptStates file for that session says "waiting"
// and since when (the desktop hook records a dialog as it does a permission prompt), and its transcript's call with no
// result says what. While the prompt is on the board as an Allow / Deny item (T457, permission.mjs --pm), that item is
// the alarm and W-pm-prompt holds off; once the item's wait passes unanswered, the alarm fires and says it lapsed. With no promptStates, an unanswered AskUserQuestion in its transcript counts, from that call's own
// time (the doorbell's queued lines keep the file's mtime moving). The PM is never flagged silent: it waits on purpose.
//
// A heavy job that has held a slot (running) for 2 hours raises its own alarm, W-slot-<pid>, naming the job
// and its member (T117).
//
// The laptop pinned (T298, core/load.mjs): while its 5-minute load average is over its core count at two ticks in a row
// (T365: one reading was often a spike already over), one alarm, W-laptop-load, naming the top 5 processes by CPU and
// whose they are; gone the first tick the average is back under. The last reading is in STATE/laptop-load.json.
//
// The designer's answers left unrung 5 minutes (T124): one alarm, W-unrung, until each rings or is answered.
//
// A merge PR whose checks passed 30 minutes ago with no decide or look on the queue naming its branch (T387): one alarm
// per branch, W-pr-<branch>, "<card>: checks passed over 30 min ago, nothing on the designer's board". The PM's alone
// (T571, D-idlewait3): kept in watch.json's `pm`, not `runs`, so the designer's board never shows one and it has no Not
// now; the check-in rings it and the PM's Stop guard refuses every stop while it stands. Not for a branch in the landing
// queue (held-merges.json): its go is given. While one stands and the PM has ended no turn for PM_IDLE_MIN minutes
// (STATE/pm-turn.json's end, the Stop guard's stamp), the designer gets one item, W-pm-idle, "The PM isn't responding",
// naming the cards it sits on: one per spell (its Not now key is the last turn's end), gone once the PM's next turn ends.
//
// A member's Bash-tool shell waiting over an hour (until-loops, tail -f) is named once under its card (T117,
// sessions.mjs flagShells).
// Incidents (T180, M3 of the metrics plan, core/metrics-events.mjs): W-pm-prompt and each member's alarm (W-<name>)
// append one `incident` to the metrics log when raised, once per raise (not each tick it stays up; again once it has
// cleared and comes back), a Not now included. In the machine's Ringmaster project (`source` in the machine config)
// alone, since the board is the machine's, each tick also reads ringmaster-board.service's NRestarts and logs its rise
// since the last tick (area board). What the last tick saw is in STATE/incidents.json.
//
// Each tick also runs the session clean-up and the /tmp clean-up (core/sessions.mjs), and when main has moved, the rebase
// notices to members whose branches now conflict (core/notices.mjs, T65).
//
// A run that can't see the machine's processes (T432, sessions.mjs seesProcesses: a sandbox; agy's PM ran one on
// 2026-12-03) skips every check that reads them, since each would read every member as gone: the members' and the PM's
// (alive, at a prompt, silent, shells), the permission items' clean-up, the heavy jobs (whose cards it would delete),
// the session sweep, the /tmp clean-up and the laptop alarm's top processes. Its watch.json keeps the last tick's
// people, slots and those checks' alarms as they were; it logs no incident or alarm end and forgets no Not now, so the
// next tick that sees picks up where the last one left off. It says so once on stderr. The rest runs as always.
// Every tick blind leaves that view stale, so (T440) watch.json keeps when the blindness began, `blindSince`, across
// blind ticks; once it is 10 minutes old, one alarm, W-blind, says the members' status may be out of date since then.
// A Not now holds while it stays blind (keyed by the start, `snooze`); the first tick that sees drops both.
//
//   node core/watchdog.mjs          look and write watch.json
//   node core/watchdog.mjs --dry    print what it would write, and close or delete nothing
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ANSWERS, BOARD, CLAUDE_PROJECTS, CONFIG, DISMISSED, HANDOFF, HARNESS, INBOX, MACHINE, PM_NAME, PROJECT, QUEUE, STATE, WATCH, needProject, projectPaths, treeAt } from "./paths.mjs";
import { notDismissed, readJson, sameDismissal, writeJson, localIso } from "./queue-lib.mjs";
import { endedCard, freeMerged, heldSlots, jobs, line as pcLine, longSlots, notePc, pastRuns, pcDownItem, probePc } from "./heavy.mjs";
import { estimateSecs } from "./board/waiting.mjs";
import { busyLabels } from "./busy.mjs";
import { proc } from "./proc.mjs";
import { contextRuns } from "./context-warning.mjs";
import { isFinished, poolNames, poolSize, poolSource } from "./pool.mjs";
import { entries as registry, flagShells, inTree, lastAll, liveSessions, longShells, recordedFor, resumable, seesProcesses, sweep, tmpClean } from "./sessions.mjs";
import { running } from "./tool-guard.mjs";
import { PM_LAPSED, asks, callText, cut, pendingCall, pendingUse, pruneDead } from "./permission.mjs";
import { watchMain } from "./notices.mjs";
import { watchBases } from "./stack.mjs";
import { switchOn } from "./overnight.mjs";
import { bell } from "./board/actions.mjs";
import { briefCodes, leadingCodes } from "./board/progress.mjs";
import { parkGone, parkedSilence } from "./status.mjs";
import { healFile, healItem, healPlan, pmRings, queueIds, readHeal, unrungAnswers, unrungItem } from "./doorbell-check.mjs";
import { augmentedPath } from "./pm-config.mjs";
import { forceStopped, healStarted, pmFile, pmProcess, readRestart, startWindow, windowRecord } from "./pm-restart.mjs";
import { backTimes, commitTime, pmIdleItem, readPrs, sentBackBranches, stuckPrItems } from "./pr.mjs";
import { alarmEnds, alarmType, append, boardHandovers, incident, readEvents, watchIncidents } from "./metrics-events.mjs";
import { laptopLoad, pinnedItem, topProcs, twoInARow } from "./load.mjs";
import { DATA } from "./paths.mjs";
import { tail } from "./transcript.mjs";
import { treeGit } from "./tree-git.mjs";
import { summary as codexSummary } from "./codex.mjs";
import { agyOf, allowanceWords } from "./agy-member.mjs";
import { codexOf, allowanceWords as codexWords } from "./codex-member.mjs";
import { slotClaude } from "./slots.mjs";
import { label as agentLabel, status as launchdStatus } from "./launchd.mjs";

needProject();
// macOS (T272): the board runs as a launchd agent; RINGMASTER_OS stands in (tests)
const MAC = (process.env.RINGMASTER_OS || process.platform) === "darwin";
const BOARD_AGENT = { name: agentLabel("board"), count: "runs" };
const CORE = path.dirname(new URL(import.meta.url).pathname);
const SILENT_MIN = 15;
// a running heavy job with no past runs of its label covers its member this long; past it, the job may be hung
const JOB_MAX_MIN = 60;
// one with past runs (T365): twice their median, at least this long
const JOB_MIN_MIN = 10;
// a waiting one (T365): longer than a slot's holder is let run (2 hours) before its own alarm, with room to spare
const WAIT_MAX_MIN = 180;
// the PM at a prompt this long is flagged (T171)
const PM_PROMPT_MIN = 5;
// a compaction stamped longer ago than this is taken as over (T446): its end went unseen
const COMPACT_MAX_MIN = 15;
const now = Date.now();
const board = readJson(BOARD, { people: [] });
// each row's worktree as a full path (T311: rows hold it relative to the project; older ones in full); never written back
for (const p of board.people ?? []) if (p.tree) p.tree = treeAt(p.tree);
// Holders of the project's busy locks (config `busyFiles`): busy, not silent
const busy = busyLabels();
const sessionsDir = MACHINE.promptStates ?? "";
const real = (f) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
// Blind (T432, above): the last tick's watch.json stands in for what this run can't see
const SEES = seesProcesses();
const last = SEES ? null : readJson(WATCH, {}) ?? {};
if (!SEES) console.error("watchdog: can't see the machine's processes (a sandbox?): skipped the members', the PM's, heavy jobs', permission items', session and /tmp checks; kept the last tick's view of them");
/** An alarm from a check a blind run skips: a member's, the PM's prompt, a slot held long, /tmp full. */
// T440: blind this long raises W-blind
const BLIND_MIN = 10;
const blindSince = SEES ? null : Number.isFinite(Date.parse(last.blindSince)) ? last.blindSince : localIso(new Date(now));
const blindId = (id) => /^W-(pm-prompt$|slot-|tmp$)/.test(id) || (board.people ?? []).some(p => id === `W-${p.who.split(" ")[0]}`);
/** W-blind (T440): the watchdog blind since `since` (its local ISO time), named by its local time, with its day when not today's. */
function blindItem(since) {
  const at = localIso(new Date(Date.parse(since))), today = localIso(new Date(now)).slice(0, 10);
  const when = at.slice(0, 10) === today ? at.slice(11, 16) : `${at.slice(0, 10)} ${at.slice(11, 16)}`;
  return {
    id: "W-blind",
    title: `Watchdog blind since ${when}: members' status may be out of date`,
    what: `Every watchdog run since ${when} has run where it can't see the machine's processes (a sandbox?), so it kept its last view of the members, the PM, the heavy jobs' slots and /tmp. A member whose Claude stopped since then still reads active, with no alarm. It clears itself the first time the watchdog runs where it can see them (the ringmaster-watchdog timer).`,
    commands: [],
    // the Not now key (queue-lib runKey): the start, not the title, which gains the day at midnight
    snooze: `blind ${since}`,
    auto: "watchdog",
  };
}
/** The board's member whose worktree a folder is (or is below), by its short name. */
const memberOf = (tree) => {
  const t = real(tree), p = (board.people ?? []).find(x => x.tree && (real(x.tree) === t || t.startsWith(real(x.tree) + "/")));
  return p?.who.split(" ")[0];
};
// `ringmaster heavy` jobs, waiting or running, by the folder each started from; first, a job holding a slot for a branch
// that has merged into main is stopped, freeing its slot, and logged (T121, heavy.mjs freeMerged); --dry only names it
const allJobs = SEES ? jobs() : [];
const freed = freeMerged(allJobs, PROJECT, { dry: process.argv.includes("--dry"), memberOf });
for (const j of freed) console.error(`watchdog: ${process.argv.includes("--dry") ? "would free" : "freed"} the ${j.machine === "pc" ? "PC" : j.on ?? "laptop"} slot of ${j.label} (pid ${j.pid}): ${j.branch} has merged into main`);
const heavyJobs = allJobs.filter(j => !freed.includes(j));
/** A person's oldest heavy job (started in its worktree or below it), with its minutes in its current state and its
 *  words for the card, or null. */
function jobOf(tree) {
  const t = real(tree);
  // a later bench (T516) is no one's wait: its member has moved on
  const j = heavyJobs.filter(x => { if (x.later) return false; const r = real(x.tree); return r === t || r.startsWith(t + "/"); }).sort((a, b) => Date.parse(a.since) - Date.parse(b.since))[0];
  if (!j) return null;
  const where = j.machine === "pc" ? "the PC" : j.on ?? "the laptop"; // `on`: the name of a computer that was added (T988)
  // a job whose link to the PC dropped (T284), or stopped at its limit (T360): its card says so, and it no longer covers silence
  if (endedCard(j)) return { ...j, mins: Math.max(0, Math.round((now - Date.parse(j.since)) / 60000)), words: j[j.state] || (j.state === "lost" ? "lost the PC" : "stopped at its limit") };
  // on the PC (T329): "working on the PC" or (the designer's words) "waiting for PC", and what the board's box needs for its line (its kind, label, start, and its
  // estimate or its place in the PC's line), the same for a computer that was added; on the laptop (the PC down), the words as before
  const words = j.machine === "pc" ? (j.state === "running" ? "working on the PC" : "waiting for PC")
    : j.state === "running" ? `${j.kind === "suite" ? "tests" : j.kind || "job"} running on ${where}` : `waiting for ${where}`;
  const pcJob = j.machine !== "pc" && !j.on ? null : { kind: j.kind ?? null, label: j.label, state: j.state, since: j.since, ...(j.state === "running" ? { est: estimateSecs(runsSoFar(), j) } : j.on ? {} : { place: placeOf(j.pid) }) };
  return { ...j, mins: Math.max(0, Math.round((now - Date.parse(j.since)) / 60000)), words, pcJob };
}
// heavy's record of past runs, read once a tick and only when a job runs on the PC
let pastCache = null;
const runsSoFar = () => (pastCache ??= pastRuns());
/** A running job's usual length in seconds (T365): the median of its label's last 5 runs on its machine, any exit but a
 *  lost link (255, 76) or a stop at its limit (124, T360), so a capture that checked and failed still counts; null when the label has none. */
function usualSecs(runs, { label, machine }) {
  const s = (runs ?? []).filter(r => r?.label === label && r.machine === machine && Number.isFinite(r.secs) && r.code !== 255 && r.code !== 76 && r.code !== 124)
    .slice(-5).map(r => r.secs).sort((a, b) => a - b), mid = s.length >> 1;
  return !s.length ? null : s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
/** How long a job covers its member's silence, in minutes, and the words for its alarm once past it (T365, above). */
function jobLimit(j) {
  if (j.state === "waiting") return { mins: WAIT_MAX_MIN, words: "past the 3 hours a job may wait for a slot" };
  const usual = usualSecs(runsSoFar(), j);
  if (usual === null) return { mins: JOB_MAX_MIN, words: "past the hour a job normally takes" };
  const u = Math.max(1, Math.round(usual / 60));
  return { mins: Math.max(JOB_MIN_MIN, (2 * usual) / 60), words: `past twice its usual ${u} min` };
}
/** Why a job on the PC is stalled (T769), or "": stopped by heavy for its silence or at its limit, or still up though it
 *  has printed nothing for its silence limit or is past its time limit (heavy's own stop failed). heavy puts those on the
 *  card once the command has started there, so a wait for a slot never counts. A minute over, for a stop under way. */
const STALL_GRACE_MS = 60_000;
function stalledWords(j) {
  if (j.machine !== "pc" || j.later) return "";
  if (j.state === "limit") return `was ${j.limit || "stopped at its limit"}`;
  if (j.state !== "running") return "";
  const over = (from, secs) => now - Date.parse(from) > secs * 1000 + STALL_GRACE_MS;
  if (j.silentSecs && over(j.outAt, j.silentSecs)) return `has printed nothing for ${Math.round((now - Date.parse(j.outAt)) / 60000)} min and is still running`;
  if (j.limitSecs && over(j.startedAt, j.limitSecs)) return `is past its ${Math.round(j.limitSecs / 60)} min limit and still running`;
  return "";
}
/** A waiting job's place in the PC's line (its ticket's pid), or undefined. */
function placeOf(pid) {
  const i = pcLine("pc").findIndex((t) => Number(t.split("-")[1]) === pid);
  return i < 0 ? undefined : i + 1;
}

/** Claude processes and their folders (core/proc.mjs). */
const claudes = () => proc.claudes();
/** What the desktop's session hook last recorded for sessions in a folder (state "waiting" = at a permission prompt). */
function hookStates(tree) {
  if (!sessionsDir) return [];
  try {
    return fs.readdirSync(sessionsDir).filter(f => f.endsWith(".json")).map(f => readJson(`${sessionsDir}/${f}`, {})).filter(s => s.cwd === tree);
  } catch { return []; }
}
/** Since when (ms) a member's Claude has been compacting its conversation, or 0 (T446). Its PreCompact hook
 *  (core/member-cap.mjs) stamps `compacting` on its latch; the compaction is over once its transcript holds a line
 *  stamped after that (the compact boundary, or anything after a failed one), and never counts past COMPACT_MAX_MIN.
 *  A call with no result yet is a real prompt, not a compaction; a stamp from a session that isn't the tree's live one
 *  (a killed compaction, the member reopened) counts for nothing. */
function compactingSince(name, tree) {
  const latch = readJson(`${STATE}/member-cap/${name}.json`, null) ?? {};
  const at = Number(latch.compacting) || 0, session = latch.session;
  if (!at || !session || now - at > COMPACT_MAX_MIN * 60000) return 0;
  const dir = `${CLAUDE_PROJECTS}/${tree.replace(/[^A-Za-z0-9]/g, "-")}`, file = `${dir}/${session}.jsonl`;
  if (liveSession(tree, dir) !== session) return 0;
  if (tail(file, 256 * 1024).some(l => Date.parse(/"timestamp":"([^"]+)"/.exec(l)?.[1]) > at)) return 0;
  return pendingUse(file) ? 0 : at;
}
/** The session id running in a tree now (T446): its live hook record's, else its newest transcript's; "" if neither. */
function liveSession(tree, dir) {
  const live = hookStates(tree).filter(s => s.id && procs.some(c => c.pid === s.pid));
  if (live.length) return live.sort((a, b) => (Number(b.started) || 0) - (Number(a.started) || 0))[0].id;
  let best = "", at = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      const m = fs.statSync(`${dir}/${f}`).mtimeMs;
      if (m > at) { at = m; best = f.slice(0, -6); }
    }
  } catch {}
  return best;
}
/** Newest mtime (ms) of the session transcripts Claude Code keeps for a folder, sub-agents' included. */
function transcriptAt(tree) {
  const dir = os.homedir() + "/.claude/projects/" + tree.replace(/[^A-Za-z0-9]/g, "-");
  let best = 0;
  const walk = (d, depth) => {
    let names = [];
    try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      if (e.isDirectory() && depth < 2) walk(`${d}/${e.name}`, depth + 1);
      else if (e.name.endsWith(".jsonl")) { try { best = Math.max(best, fs.statSync(`${d}/${e.name}`).mtimeMs); } catch {} }
    }
  };
  walk(dir, 0);
  return best;
}
/** Last commit time (ms), branch, and newest uncommitted file's mtime (ms) in a worktree. */
function gitAt(tree) {
  try {
    const [ct, branch] = treeGit(tree, ["log", "-1", "--format=%ct%x09%D"]).trim().split("\t");
    const dirty = treeGit(tree, ["status", "--porcelain"]).split("\n").filter(Boolean).slice(0, 40);
    let edited = 0;
    for (const l of dirty) { try { edited = Math.max(edited, fs.statSync(`${tree}/${l.slice(3).replace(/^"|"$/g, "")}`).mtimeMs); } catch {} }
    return { commit: Number(ct) * 1000, edited, branch: (branch ?? "").replace(/^HEAD -> /, "").split(",")[0] || "detached" };
  } catch { return { commit: 0, edited: 0, branch: "" }; }
}

// The designer's open items (T119): the queue's decides, looks and runs with no answer yet
const answers = readJson(ANSWERS, {}) ?? {};
const queue = readJson(QUEUE, {}) ?? {};
const open = ["decide", "look", "run"].flatMap(k => queue[k] ?? []).filter(it => it?.id && !(it.id in answers));
// The items answered or withdrawn (bell-cleared.json): a park naming only those is stale (T628)
const clearedIds = readJson(`${STATE}/bell-cleared.json`, []);
const onQueue = new Set(["decide", "look", "run"].flatMap(k => (Array.isArray(queue[k]) ? queue[k] : []).map(i => i?.id)).filter(Boolean));
/** The open item naming one of a member's codes, or undefined: a word in its title, question, what or blocks (as
 *  core/board/progress.mjs matches), its id (a lower-case suffix allowed: "D-T112drawer") or its branch's words. */
function forDesigner(codes) {
  return open.find(it => codes.some(c => new RegExp(String.raw`(^|[^A-Za-z0-9])${c}(?![A-Za-z0-9])`).test([it.title, it.q, it.what, it.blocks].filter(Boolean).join(" "))
    || new RegExp(String.raw`(^|[^A-Za-z0-9])${c}(?![A-Z0-9])`).test(it.id)
    || (it.branch && String(it.branch).toLowerCase().split(/[/_-]/).includes(c.toLowerCase()))));
}

/** ringmaster-board.service's NRestarts now (T180), read in the machine's Ringmaster project alone (the board is the
 *  machine's, so one project logs it); null elsewhere or when it can't be read. WATCHDOG_SYSTEMCTL overrides the command.
 *  On a Mac (T272), the launchd agent's runs: its starts since it was loaded, which rise as NRestarts does. */
function boardRestarts() {
  if (!MACHINE.source || real(MACHINE.source) !== real(PROJECT)) return null;
  if (MAC) { const s = launchdStatus("board"); return s.state === "not-loaded" ? null : s.runs; }
  try {
    const out = execFileSync(process.env.WATCHDOG_SYSTEMCTL || "systemctl", ["--user", "show", "-p", "NRestarts", "--value", "ringmaster-board.service"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim();
    return /^\d+$/.test(out) ? Number(out) : null;
  } catch { return null; }
}

const procs = SEES ? claudes() : [];
const people = {};
/** The PM's alarms for parked members' stalled PC jobs (T769): this tick's, the last tick's, and the last one's ids. */
const jobRuns = [], jobsBefore = [].concat(readJson(WATCH, {})?.pm ?? []).filter(r => /^J-/.test(r?.id ?? "")), pmBefore = new Set(jobsBefore.map(r => r.id));
const runs = [];
// the members' alarm ids raised this tick: each raise is an incident (T180)
const memberAlarms = new Set();
/** The PM's prompt alarm, or null (T171, above). */
function pmPrompt() {
  const s = liveSessions().filter(x => x.name === PM_NAME && x.sessionId).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
  if (!s) return null;
  const h = sessionsDir ? readJson(`${sessionsDir}/claude-${s.sessionId}.json`, null) : null;
  const use = pendingUse(`${CLAUDE_PROJECTS}/${s.cwd.replace(/[^A-Za-z0-9]/g, "-")}/${s.sessionId}.jsonl`);
  const since = h && h.pid === s.pid && h.state === "waiting" && Number(h.since) > 0 ? Number(h.since) * 1000
    : !sessionsDir && use?.name === "AskUserQuestion" ? use.at : 0;
  const mins = since ? Math.floor((now - since) / 60000) : 0;
  if (mins < PM_PROMPT_MIN) return null;
  // its prompt is on the board as an Allow / Deny item (T457, permission.mjs --pm): that item is the alarm
  if (asks().some(a => a.member === PM_NAME)) return null;
  // the item's wait passed unanswered during this prompt: say so
  const lapsed = Number(readJson(PM_LAPSED, null)?.at) >= since;
  const what = use ? callText(use.name, use.input) : "";
  const dialog = use?.name === "AskUserQuestion";
  return {
    id: "W-pm-prompt",
    // what it waits on first: the card's title is clamped
    title: `${PM_NAME} stuck ${mins} min at ${dialog ? cut(what) : `a prompt: ${what ? cut(what) : "check its window"}`}`,
    what: `${PM_NAME} has been waiting at ${dialog ? "a question dialog" : "a permission prompt"} in its window for ${mins} min (since ${localIso(new Date(since)).slice(11, 16)})${what ? `, waiting on ${what}` : ""}. ${lapsed ? "Its Allow / Deny item on the board lapsed unanswered, so only its window can answer it now. " : ""}Until it's answered the PM sees nothing: not the doorbell, not your answers on the board, not members' reports. Answer it in its window${dialog ? " (or press Esc), and tell it to put the question on the board with ringmaster ask" : ""}.`,
    commands: [],
    // a Not now holds for this spell (its minutes change each tick); the next prompt shows again
    snooze: `${PM_NAME} prompt ${since}`,
    auto: "watchdog",
  };
}

// Members' permission prompts on the board (core/permission.mjs, HF6): an item whose hook was killed outright comes down;
// the rest name what each member is waiting on.
if (!process.argv.includes("--dry") && SEES) {
  try { (await import("./bench-later.mjs")).recoverBenches(); }
  catch (e) { console.error("watchdog: bench recovery failed:", e); }
  pruneDead();
}
const pending = asks();
for (const p of board.people ?? []) {
  if (!p.tree) continue;
  const name = p.who.split(" ")[0];
  if (!SEES) { if (last.people?.[name]) people[name] = last.people[name]; continue; }
  const g = gitAt(p.tree);
  // a member on agy (T235) or Codex (T645): its transcript lives under ~/.gemini or ~/.codex, and its run is the slot's
  // process, not a Claude
  const cx = codexOf(name);
  const agy = cx ? { ...cx, agent: "codex" } : agyOf(name);
  const agentWord = agy?.agent === "codex" ? "Codex" : "agy";
  const agyAt = agy ? (() => { try { return fs.statSync(agy.transcript).mtimeMs; } catch { return 0; } })() : 0;
  const lastSeen = Math.max(transcriptAt(p.tree), agyAt, g.commit, g.edited);
  const alive = procs.some(c => inTree(c.cwd, p.tree)) || (!!agy && !!slotClaude(name));
  const waiting = hookStates(p.tree).filter(s => s.state === "waiting" && procs.some(c => c.pid === s.pid));
  const ask = pending.find(a => a.member === name);
  // compacting (T446): its Claude is summarising its conversation, which read as a prompt on its card; not a prompt
  const compacting = alive && !!p.now && !isFinished(name) && compactingSince(name, p.tree) > 0;
  const prompt = alive && !compacting && (waiting.length > 0 || !!ask);
  // what it's waiting to run: its board item's command, else the last call its session's transcript has no result for
  const asked = !prompt ? "" : ask?.command || waiting.map(s => pendingCall(`${CLAUDE_PROJECTS}/${p.tree.replace(/[^A-Za-z0-9]/g, "-")}/${s.id}.jsonl`)).find(Boolean) || "";
  // A fresh assignment can precede the first transcript entry by a tick (T737).
  // Keep stopped and permission alarms on their original activity clock.
  const assigned = p.now && alive && !prompt ? Date.parse(p.since) || 0 : 0;
  const quietFrom = Math.max(lastSeen, assigned);
  const quiet = (now - quietFrom) / 60000;
  const done = !!p.now && isFinished(name);
  // parked on purpose by the PM (ringmaster status --park, T101): held or waiting, never silent
  const park = typeof p.park === "string" ? p.park : "";
  // Keep the board's stale-item hint (T628) until the PM changes the park.
  const gone = park ? parkGone(park, onQueue, clearedIds) : [];
  // its code out to the designer (T119): waiting on purpose, as parked
  const theirs = p.now && !done && !park ? forDesigner([...new Set([...briefCodes(lastAll()[name]?.task ?? "", ""), ...leadingCodes(p.now)])]) : undefined;
  const parkWhy = park || (theirs ? `waiting on the designer: ${theirs.id}` : "");
  const parked = !!p.now && !done && !!parkWhy;
  const state = !p.now ? "idle" : done ? "done" : !alive ? "stopped" : compacting ? "compacting" : prompt ? "at a prompt" : parked ? "parked" : quiet < 5 ? "active" : quiet < SILENT_MIN ? "quiet" : "silent";
  const job = jobOf(p.tree);
  // it covers silence only: a member whose Claude exited, or at a permission prompt, still raises that alarm
  const limit = job && !endedCard(job) ? jobLimit(job) : null;
  // a park doesn't cover its stalled PC job (T769): the PM's own alarm, once per job, kept up while the job's card is
  // there so a tick, or a new park, never rings it twice. Not a stop from before the park: its member had that one. A
  // wait on the designer counts as a park while its Claude runs, as in the silence alarm below
  const heldFrom = park ? p.parkSince : theirs?.asked, held = !!park || (!!theirs && alive);
  if (SEES && p.now && !done) for (const j of heavyJobs.filter(x => inTree(real(x.tree), real(p.tree)))) {
    const words = stalledWords(j), id = `J-${name}-${j.pid}-${Date.parse(j.startedAt ?? j.since)}`;
    if (!words || !(pmBefore.has(id) || (held && !(endedCard(j) && Date.parse(j.since) < Date.parse(heldFrom))))) continue;
    jobRuns.push({ id, title: `${name} is parked and its PC job ${j.label} stalled`, member: name, auto: "watchdog",
      what: `${name} ${held ? `is parked (${parkWhy})` : "was parked"}, and its ${j.kind || "heavy"} job ${j.label} on the PC ${words}. ${endedCard(j) ? "Nothing runs it again on its own: its output names the test file it was on" : `Its laptop side is pid ${j.pid}`}. Have ${name} look at why.`, commands: [] });
  }
  const jobOk = !!limit && job.mins < limit.mins && alive && !prompt;
  const lostJob = endedCard(job) ? job : null;
  const isBusy = jobOk || busy.some((h) => h.toLowerCase().startsWith(name.toLowerCase()));
  // a shell of its Claude's waiting over an hour (T117): one line under its card, each shell once; not after its done
  if (alive && !done) for (const c of procs.filter(c => inTree(c.cwd, p.tree))) {
    try { flagShells(name, longShells(c.pid), { now, dry: process.argv.includes("--dry") }); } catch (e) { console.error("watchdog: shell check failed:", e); }
  }
  people[name] = { state, lastSeen: lastSeen ? localIso(new Date(lastSeen)) : null, alive, branch: g.branch, ...(isBusy ? { busy: true } : {}), ...(jobOk ? { job: job.words, ...(job.pcJob ? { pcJob: job.pcJob } : {}) } : lostJob ? { job: lostJob.words, lost: true, ...(lostJob.state === "limit" && !lostJob.silent ? { limit: true } : {}) } : {}), ...((jobOk || lostJob) && job.on ? { on: job.on } : {}), ...(parked ? { parked: parkWhy } : {}), ...(gone.length ? { parkGone: gone } : {}), ...(agy ? (agy.agent === "codex" ? { agent: "codex", allowance: codexWords() } : { agent: "agy", allowance: allowanceWords() }) : {}) };
  // An explicit park covers stopped runs too. A designer wait alone still flags an exit.
  // nor while it compacts (T446): no prompt to answer, and its transcript is still until the compaction lands
  if (p.now && !done && !isBusy && !compacting && quiet >= SILENT_MIN && (prompt || (!park && !(theirs && alive)))) {
    const mins = quietFrom ? Math.round(quiet) : null;
    // a hidden member (T289) has no window: its screen is Watch on its board card, or its tmux session
    const tmux = registry().find(e => e.name === name)?.tmux;
    const look = tmux ? "Watch it on the board" : "check its window";
    const why = !alive ? (agy ? `its ${agentWord} run has ended without a done (each ${agentWord} run is one headless turn)` : `its Claude process isn't running (${tmux ? "its tmux session was closed" : "the window was closed"} or crashed)`)
      : prompt ? `it is waiting at a permission prompt${asked ? ` to run: ${asked}` : ""}${ask ? ` (Allow or Deny it on the board, ${ask.id}, or ${tmux ? "in its tmux session" : "in its window"})` : ""}`
      : lostJob?.silent ? `its ${job.kind || "heavy"} job ${job.label} was ${job.words} (ringmaster heavy exited 124), so it is likely stuck; its output names the test file it was on. Nothing runs it again on its own`
      : lostJob?.state === "limit" ? `its ${job.kind || "heavy"} job ${job.label} was ${job.words} (ringmaster heavy exited 124), so it ran far longer than usual. Nothing runs it again on its own: see why, then run it again, with a longer --limit <min> if it needs longer`
      : lostJob ? `its ${job.kind || "heavy"} job ${job.label} ${job.words} (ringmaster heavy exited 76): check the PC answers, then run it again`
      : job ? `its ${job.kind || "heavy"} job ${job.label} has been ${job.state} ${job.mins} minutes, ${limit?.words}: it may be hung (ringmaster heavy, pid ${job.pid})`
      : "it may be at a usage limit, waiting for an answer, or stuck";
    memberAlarms.add(`W-${name}`);
    runs.push({
      id: `W-${name}`,
      title: prompt ? `${name} waiting for permission: ${asked ? cut(asked) : look}`
        : `${name} silent ${mins === null ? "" : mins + " min"}: ${lostJob ? `its job ${job.label} ${job.words}` : alive && job ? `its job ${job.label} has been ${job.state} ${job.mins} min` : look}`.replace("  ", " "),
      what: `${name} has a task (${p.now}) but hasn't done anything for ${mins === null ? "a long time" : mins + " minutes"}: ${why}. ${tmux ? `It runs hidden: Watch on its card, or tmux -L ${tmux.server} attach -t ${tmux.session}` : `Its window is "${name} · ${g.branch}"`}.`,
      // resume only this task's own conversation (its recorded id, MP1): none recorded for this branch, no command
      commands: alive || !resumable(name, g.branch, "-").session ? [] : [`${agy ? `AGENT=${agy.agent === "codex" ? "codex" : "agy"} ` : ""}CONTINUE=1 ringmaster team ${name} ${g.branch} ${recordedFor(name, g.branch).task}`],
      // the Not now key (queue-lib runKey, T101): one per member and kind, whatever the minutes say, so a Not now on a
      // silence holds until the alarm clears; a permission prompt keeps its own title (each command is a new ask)
      ...(prompt ? {} : { snooze: `${name} ${alive ? "silent" : "stopped"}` }),
      auto: "watchdog",
    });
  }
}

// The PM at a prompt 5 minutes (T171, above).
if (SEES) { const item = pmPrompt(); if (item) runs.push(item); }
// blind: the alarms of the checks skipped, as the last tick left them
else runs.push(...(Array.isArray(last.runs) ? last.runs : []).filter(r => r?.id && blindId(r.id) && !parkedSilence(board, r)));
// blind 10 minutes or more (T440, above)
if (blindSince && now - Date.parse(blindSince) >= BLIND_MIN * 60000) runs.push(blindItem(blindSince));

// A heavy job holding a slot over 2 hours (T117, heavy.mjs longSlots): one alarm per job, naming it and its member.
runs.push(...longSlots(heavyJobs, memberOf, now));

// The laptop pinned (T298, core/load.mjs): the 5-minute load average over the core count at this tick and the last
// (T365), naming the top processes by CPU; in the machine's Ringmaster project alone, the laptop being the machine's.
if (MACHINE.source && real(MACHINE.source) === real(PROJECT)) {
  try {
    const load = laptopLoad(), file = `${STATE}/laptop-load.json`;
    const pinned = twoInARow(readJson(file, null), load, now);
    if (!process.argv.includes("--dry")) { fs.mkdirSync(STATE, { recursive: true }); writeJson(file, { at: now, ...load }); }
    const item = pinned ? pinnedItem(load, SEES ? topProcs(MACHINE.projects ?? []) : []) : null;
    if (item) runs.push(item);
  }
  catch (e) { console.error("watchdog: the laptop's load not read:", e); }
}

// The PC-down item (heavy.mjs): while `ringmaster heavy` last found the PC down, look again (2 s over SSH), so the item
// and the laptop's leave to run heavy jobs (tool-guard.mjs, D262) end within a tick of the PC answering. --dry only reads.
if (pcDownItem()) {
  const item = process.argv.includes("--dry") ? pcDownItem() : notePc(probePc());
  if (item) runs.push(item);
}

// Answers the doorbell hasn't rung for 5 minutes (T124, core/doorbell-check.mjs): one alarm, gone once each rings or is
// answered. It catches a doorbell gone deaf (a sync removed its folder at 11:05 on 2026-11-24) or a PM that isn't running.
// T614 heals it (core/doorbell-check.mjs, healPlan): an answer whose item left the queue clears; a PM that can't ring (gone,
// or its doorbell not loaded or silent) is restarted, a slow one never; W-unrung-heal when healing fails. Blind (T432) it
// can't tell a gone PM from one it can't see, so it only raises W-unrung. A PM window still coming up (pm-start.json) is
// waited for, never doubled (T978).
{
  const left = unrungAnswers({ answers: ANSWERS, queue: QUEUE, bell: projectPaths(PROJECT).bell, state: STATE, now });
  let marked = left;
  if (SEES && left.length) {
    try { marked = unrungHeal(left); } catch (e) { console.error("watchdog: unrung heal failed:", e); }
  }
  const item = unrungItem(marked, now);
  if (item) runs.push(item);
}

/** The heal's decision for answers unrung UNRUNG_MIN (T614), acted on: its record kept, a restart started (detached, in a
 *  scope of its own under the timer's service, as the board page's build: the service's end kills what's left in its
 *  control group), W-unrung-heal raised. Returns the answers still marked unrung. --dry decides and writes nothing. */
function unrungHeal(left) {
  const terminal = MACHINE.terminal ?? "", win = startWindow(STATE) ? windowRecord(STATE) : null;
  const plan = healPlan({
    left, onQueue: queueIds(QUEUE), heal: readHeal(STATE), restart: readRestart(STATE), rings: pmRings(STATE, proc, now),
    login: readJson(`${STATE}/pm-login.json`, {})?.run ?? null, terminal, window: win && { ...win, ageS: proc.ageS(win.pid) }, now,
  });
  let alarm = plan.alarm;
  const dryRun = process.argv.includes("--dry");
  if (plan.log && !dryRun) console.error(`watchdog: ${plan.log}`);
  if (plan.launch && !dryRun) {
    const pm = readJson(pmFile(STATE), null) ?? {};
    // a live PM is ended only when it is the PM's own process (as Restart anyway checks); the fresh window gets the
    // board's PATH, never pm.json's
    const own = plan.launch.gone ? {} : pmProcess(pm.pid, PROJECT, PM_NAME, STATE);
    if (typeof own === "string") alarm = healItem(plan.launch.ids, "no restart", own);
    else {
      fs.mkdirSync(STATE, { recursive: true });
      writeJson(healFile(STATE), plan.heal);
      const tmux = plan.launch.gone ? null : pm.tmux ?? null;
      healStarted(STATE, Boolean(tmux), now);
      const o = { state: STATE, project: PROJECT, name: projectPaths(PROJECT).name, pid: Number(pm.pid) || 0, start: String(pm.start ?? ""), path: augmentedPath(), terminal, ringmaster: `${HARNESS}/current/bin/ringmaster`, gone: plan.launch.gone, tmux, handoff: HANDOFF, handoffRel: path.relative(PROJECT, HANDOFF) };
      const why = launchHeal(o);
      if (why) forceStopped(STATE, new Error(`the watchdog couldn't start it: ${why}`));
    }
  } else if (!dryRun && JSON.stringify(plan.heal) !== JSON.stringify(readHeal(STATE))) {
    try { fs.mkdirSync(STATE, { recursive: true }); writeJson(healFile(STATE), plan.heal); } catch (e) { console.error("watchdog: unrung-heal.json not written:", e); }
  }
  if (alarm) runs.push(alarm);
  return plan.left;
}
/** Starts `node core/pm-restart.mjs heal <o>` detached. "" once started, else why not. */
function launchHeal(o) {
  // tests: the heal's arguments written to this file, nothing started
  if (process.env.RINGMASTER_HEAL_STUB) { writeJson(process.env.RINGMASTER_HEAL_STUB, o); return ""; }
  return detached([`${CORE}/pm-restart.mjs`, "heal", JSON.stringify(o)]);
}
/** Starts `node <args>` detached (core/detach.mjs), in a scope of its own under a systemd service, whose end would stop
 *  it. "" once started, else why not. */
function detached(args) {
  const cmd = [process.execPath, ...args];
  const scope = process.env.INVOCATION_ID && spawnSync("systemd-run", ["--user", "--scope", "--quiet", "--collect", "true"], { encoding: "utf8", timeout: 10_000 }).status === 0;
  const r = spawnSync(process.execPath, [`${CORE}/detach.mjs`, ...(scope ? ["systemd-run", "--user", "--scope", "--quiet", "--collect"] : []), ...cmd], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "ignore", "pipe"] });
  return r.status === 0 ? "" : (String(r.stderr ?? "").trim().split("\n")[0] || r.error?.message || `exit ${r.status}`);
}

// Finished work nobody was shown (T387, pr.mjs stuckPrItems): a merge PR passed 30 minutes ago and no decide or look on
// the queue names its branch. One alarm per branch, rung by the check-in like the others. Not for work back with its
// member (T428): a card in Building, or a head sent back after it was made. The PM's own (T571, above): in watch.json's `pm`.
const pmRuns = [];
try {
  const inboxes = {};
  for (const f of (() => { try { return fs.readdirSync(INBOX); } catch { return []; } })()) {
    if (!f.endsWith(".jsonl")) continue;
    inboxes[f.slice(0, -6)] = fs.readFileSync(`${INBOX}/${f}`, "utf8").split("\n").map(l => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
  }
  const landing = new Set([].concat(readJson(`${STATE}/held-merges.json`, []) ?? []).map(h => h?.branch).filter(Boolean));
  const events = readEvents(DATA);
  pmRuns.push(...stuckPrItems(readPrs(), readJson(QUEUE, {}), now, { building: sentBackBranches(inboxes), backAt: backTimes(events), headAt: commitTime, landing, answered: events }));
} catch (e) { console.error("watchdog: passed PRs not read:", e); }
// The PM sitting on them with no turn (T571, above)
{ const item = pmIdleItem(pmRuns, readJson(`${STATE}/pm-turn.json`, {}), now); if (item) runs.push(item); }
// the stalled jobs of parked members (T769, above); a tick that can't see the jobs keeps the last one's
pmRuns.push(...(SEES ? jobRuns : jobsBefore));

// The project's own watches (config `extraWatch`): scripts run each tick from the project's root, each printing run items
// for the board, one JSON object a line ({ id, title, what, commands }), nothing when all is well. A script that fails
// is reported on stderr (the timer's log) and adds nothing.
// --dry writes nothing, so the project's own watches (which may write) aren't run: they're named instead.
if (process.argv.includes("--dry") && (CONFIG.extraWatch ?? []).length) console.error(`watchdog --dry: not running the project's own watches (${CONFIG.extraWatch.join(", ")})`);
for (const w of process.argv.includes("--dry") ? [] : CONFIG.extraWatch ?? []) {
  const r = spawnSync("node", [path.resolve(PROJECT, w)], { cwd: PROJECT, encoding: "utf8", timeout: 30_000, env: { ...process.env, RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: STATE } });
  if (r.status !== 0) { console.error(`watchdog: ${w} failed: ${(r.stderr || r.error?.message || "").trim().split("\n")[0]}`); continue; }
  for (const line of (r.stdout ?? "").split("\n").map(l => l.trim()).filter(Boolean)) {
    try {
      const item = JSON.parse(line);
      if (item && typeof item.id === "string" && typeof item.title === "string") runs.push({ what: "", commands: [], ...item, auto: "watchdog" });
    } catch { console.error(`watchdog: ${w} printed a line that isn't a run item: ${line.slice(0, 80)}`); }
  }
}

// In-process sub-agents the PM started, logged by tool-guard.mjs: the running ones, shown on the board
// with their age.
const agents = running(now).map(a => ({ type: a.type, description: a.description, at: a.at }));
// Builds running at once: team sessions with a task whose Claude is alive (team.sh warns at a fourth; the board shows it).
const builds = Object.values(people).filter(p => p.alive && p.state !== "idle" && p.state !== "done").length;

// Close the members the registry started whose work is finished and who have sat idle (each close is a board `done`
// line), and keep /tmp under its quota; only a /tmp that stays full reaches the board.
const dry = process.argv.includes("--dry");
if (SEES) {
  try { sweep({ now, dry }); } catch (e) { console.error("watchdog: session sweep failed:", e); }
  try { const t = tmpClean({ now, dry }); if (t?.run) runs.push(t.run); } catch (e) { console.error("watchdog: /tmp clean-up failed:", e); }
}

// One item per id (a project's own watch may print the PC-down item too). Then the designer's "Not now"s (the board's
// dismiss): a dismissed item stays hidden while it is the same; one that cleared is forgotten, so it shows when it comes back.
const ids = new Set();
const all = runs.filter(r => !ids.has(r.id) && ids.add(r.id));
const dismissed = readJson(DISMISSED, []);
// blind: a Not now on an alarm it carried without showing (dismissed) stays, so none is forgotten
const still = !SEES ? dismissed : dismissed.filter(d => [...all, ...contextRuns(STATE)].some(r => sameDismissal(d, r)));
if (still.length !== dismissed.length && !dry) writeJson(DISMISSED, still);

// Incidents (T180, above): the stuck PM's and the members' alarms, each once per raise, and the board's restarts
// (less its handovers to a new version, T202). Not blind (T432): its member alarms aren't this run's to raise or end.
if (!dry && SEES) {
  const file = `${STATE}/incidents.json`;
  const raised = all.filter(r => r.id === "W-pm-prompt" || memberAlarms.has(r.id)).map(r => ({ id: r.id, title: r.title }));
  const restarts = boardRestarts();
  const { incidents, keep } = watchIncidents(readJson(file, {}), raised, restarts, restarts === null ? null : boardHandovers(), MAC ? BOARD_AGENT : undefined);
  for (const i of incidents) incident(DATA, i.area, i.what, i.type);
  try { fs.mkdirSync(STATE, { recursive: true }); writeJson(file, keep); } catch (e) { console.error("watchdog: incidents.json not written:", e); }
}

// What happened to each alarm (T376, D-T375b): the alarms up now (this tick's items and the context warnings; the
// release warning is no alarm since T635: it's the map's Release count); each one gone since the last tick
// logs one alarm-end event with its outcome, from the bell's dismisses and actions on it. Kept in alarms.json; never in the way of the tick. Not blind
// (T432): an alarm it carried without showing would read as ended.
if (!dry && SEES) {
  try {
    const file = `${STATE}/alarms.json`, p = projectPaths(PROJECT);
    const active = [...all, ...pmRuns, ...contextRuns(STATE)].map(r => ({ id: r.id, type: /^J-/.test(r.id) ? "job-stalled" : alarmType(r.id, memberAlarms.has(r.id)) }));
    const bellLines = () => [p.bell, `${STATE}/bell.jsonl`].flatMap(f => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } });
    const { ends, keep } = alarmEnds(readJson(file, {}), active, bellLines, new Date(now).toISOString());
    for (const e of ends) append(DATA, { kind: "alarm-end", id: e.id, type: e.type, outcome: e.outcome, since: e.since });
    fs.mkdirSync(STATE, { recursive: true });
    writeJson(file, keep);
  } catch (e) { console.error("watchdog: alarm ends not logged:", e); }
}

// the slots held now, each with its job's label and since (T121): the board shows them on the PM's card
// each card's Codex runs and the usage limit while it holds (T195): the card reads "Codex 1 of 3" or the limit's reset
let codex;
try { codex = codexSummary({ now }); } catch (e) { console.error("watchdog: codex runs not read:", e); }
// Keep observations for the PM separate from the board. A blind tick
// leaves the last PC sample alone. A member's idle clock resets on work.
if (!dry) try {
  const file = STATE + "/queue-watch.json";
  const previous = readJson(file, {}) ?? {};
  const idleSince = {};
  const pool = new Set(poolNames(poolSize(poolSource(), () => {})));
  for (const p of board.people ?? []) {
    const name = p.who.split(" ")[0];
    if (pool.has(name) && !String(p.now ?? "").trim() && !p.park) idleSince[name] = previous.idleSince?.[name] ?? now;
  }
  const pcJobs = SEES ? heavyJobs.filter(j => j.machine === "pc" && !endedCard(j)).map(j => {
    const member = memberOf(j.tree);
    return {
      pid: j.pid, label: j.label, kind: j.kind, since: j.since, state: j.state,
      branch: j.branch, later: j.later, member, own: !!member || real(j.tree) === real(PROJECT),
    };
  }) : previous.pcJobs ?? [];
  writeJson(file, { idleSince, pcJobs, at: now, blind: !SEES });
} catch (e) { console.error("watchdog: queue observations not saved:", e); }
const watch = { at: localIso(new Date(now)), people, runs: notDismissed(all, still), ...(pmRuns.length ? { pm: pmRuns } : {}), agents, builds, slots: SEES ? heldSlots(heavyJobs, memberOf) : Array.isArray(last.slots) ? last.slots : [], ...(codex && (Object.keys(codex.cards).length || codex.limit) ? { codex } : {}), ...(blindSince ? { blindSince } : {}) };
if (dry) console.log(JSON.stringify(watch, null, 2));
else writeJson(WATCH, watch);

// A finished card whose review didn't start or failed (core/card-review.mjs): on its own, as the review outlives this tick.
if (!dry) { const why = detached([`${CORE}/card-review.mjs`, "_sweep"]); if (why) console.error(`watchdog: the finished cards' reviews weren't checked: ${why}`); }
// The queued cards that can start now (core/start-next.mjs): a blocker's done, a landing or a member come free.
if (!dry) { const why = detached([`${CORE}/start-next.mjs`]); if (why) console.error(`watchdog: the queued cards weren't checked for a start: ${why}`); }
// The overnight switch (core/overnight.mjs), while the designer has it on: finished cards that others wait on go to the
// landing queue. On its own, as the queue's runner it starts outlives this tick.
if (!dry && switchOn(now)) { const why = detached([`${CORE}/overnight.mjs`, "_tick"]); if (why) console.error(`watchdog: the overnight pass didn't start: ${why}`); }

// A merge into main made some other way than `ringmaster merge` (which tells members itself): each member whose branch
// now conflicts gets its rebase notice (core/notices.mjs), once per main head and branch head. After watch.json, so an
// idle member reads as idle.
if (!dry) { try { watchMain(); } catch (e) { console.error("watchdog: rebase notices failed:", e); } }
// A member whose branch is stacked on another hears when that one is sent back, done again or dropped (T1037). After
// watchMain, which drops the unseen notices that no longer hold.
if (!dry) { try { watchBases({ ring: (id, text) => bell(projectPaths(PROJECT), { kind: "held-merge", id, text }) }); } catch (e) { console.error("watchdog: base notices failed:", e); } }
