#!/usr/bin/env node
// The PM's check-in (T65; the doorbell runs it with --ring every 10 minutes, T85, and at once when a PR's checks end: core/pr.mjs watchChecks): compares what the team looks like now with the last
// check-in's snapshot (STATE/checkin.json) and prints only what changed, so a check-in with nothing new costs one line.
//
//   ringmaster checkin        "no change since 15:24", or one line per change: member, what, and new commit subjects
//   ringmaster checkin --ring the doorbell's timer (T85): the same lines only when one of them wakes the PM (a done, a
//                             question, a blocker, a rebase, an alarm, an answer not rung) and is newer than the end of
//                             the PM's last turn (T202, T221; T239, T362: a done or rebase its member messaged about),
//                             else nothing, the snapshot kept; a first line names what's new ("new: eng3 done T354", T362)
//
// The snapshot: each member's inbox (its line count and last line), each worktree's branch and head (team-status people
// with a `tree`), each person's `now`, whether the board is stale (over 15 minutes), the designer's answers waiting
// (decisions-answers.json; not those the doorbell already rang, STATE/bell-rung.json and bell-cleared.json), the watchdog's alarms (watch.json runs, and the PM's own in `pm`, T571), and the PC's jobs (heavy-times.jsonl's last 5 lines, pc-down),
// and the held cards that can start (T125, `canStart`): one line each, kept in the snapshot so it rings once per hold (T887);
// the asker's open asks to the PM (T339, asker-asks.jsonl: a line, which rings, per new ask the doorbell hasn't rung, T444),
// and the open release PRs' checks (T309, `publishing`): a line, which rings, when they pass or fail; the same for the
// open merge PRs on the dev repo (T321, `pulls`), with CodeRabbit's open findings on each (T486), and a PR's own check that
// didn't run (T543: started again once per head when the PC answers; T592: a line, which rings, once per head, after that
// retry didn't run either, or at once when there's no retry: no PC set up, or the check run on the laptop).
// A watched change (T374, D-T374) whose week is up is compared here (core/metrics.mjs, loaded only then), its result kept
// as a `watch-result` event so it's shown once: a worse one is a line that rings ("watch: T374 back conflict: worse,
// …"); better, same and too few go to the log only.
// It is saved only when something changed, so "since" is the time of the last change. Exits 0 either way.
// Each --ring run is tallied by the hour (T389, tallyRun), so an hour that woke no one shows whether the timer ran.
// A sent-back card nobody is on (T463, D-stallwatch, `stalls`): a send-back (an inbox line with `back`) 20 minutes old
// with no live member on its branch (watch.json people) and no commit, progress or done on the card since rings once
// per send-back, "alarm: <card> sent back <n>m ago and nobody is on it: resume its member (<member>, <branch>)".
// A parked member, a card waiting on the designer (an open decide, look or run naming it) or a finished card doesn't.
// A park past PARK_LONG_MIN (60) minutes (T628, status.mjs longParks; `parks`): its line, "alarm: eng1 parked 73m: <why>: …",
// rings once per park (keyed by its parkSince). An undated park starts at first sight. Skip cards waiting for landing or the
// designer (an open decide, look or run naming its now's or branch's code).
// A running PC job, a card with no PR yet or a member's uncommitted pile well past its own history (T767,
// core/flow-watch.mjs) rings once, and again each time it doubles; what rang is kept in the snapshot's alerts.flow. Quiet
// for a parked member, and for a card waiting on the designer, queued to land or with no member on it.
// The idle alarm (T728) leaves out a card a real limit holds (T905, limitOf); with only such cards waiting it's quiet, and the
// next check-in's lines say why once: "idle: eng1, eng2; every waiting card is held by a real limit: T21 same core/x.mjs as T20".
// Another project's bench holding the whole PC while a job of ours waits (T1066) rings at the first check-in that sees it,
// not after our own bench's 30 minutes: whose it is, since when, its end from that project's own past runs of the same label
// (runEnd; "no end time known" without them), how many more of its whole-PC runs wait to start, and which of ours wait. Once
// per spell (alerts.taken): runs back to back are one, until the PC was open to us again.
// Two running cards whose branches change the same files (T765, tiers.mjs overlapAlarms) ring once per pair, and again
// when a new file joins; what rang is kept in the snapshot's alerts.overlaps. A card stacked on the other is quiet, and so
// is a test or a guide both change (T1039).
// A card taken NOBODY_MIN (30) minutes ago that the board's state marks `nobody` (T784, board/progress.mjs: no member, no
// branch ahead of main, no now line) rings once per take (`nobodyLines`); what rang is kept in the snapshot's alerts.nobody.
// A card In review (board/ideas.mjs `inReview`) REVIEW_STALE_MIN (180) minutes after its member's done with nothing on it
// (T995, `reviewLines`) rings once, until it leaves Review or something opens on it: a look, a decide, a run, a merge
// question kept back, a pull request, a landing entry, one of the PM's reviewers, another member. A running safety review leaves no record, so it isn't checked.
// A member idle IDLE_FINISHED_MIN minutes after its card landed or closed (T561, `idleWatch`), slot registry or not, gets
// one run item asking the designer to close it (never twice per member and card; it never closes one itself).
// `node core/checkin.mjs idle [--dry]` lists who it flags now.
// Once a day it raises the flaky test files (T490, core/flaky.mjs) as one To do item, and checks the Knowledge documents
// against the ledger (T865, core/knowledge-check.mjs): two decisions that disagree are one question in For you.
// The dev Mac runs a Cut waits on (T511, STATE/mac-runs.json, written by `release ready` and the board's Release): a
// pass posts the Cut to Your work while its version is still ready, or, once the designer said go, rings the tag
// command at the tested commit; a fail posts none, naming the run's link and its failed step; a run never found or
// still going past MAC_STALL_MIN is lost. Each settles at once, the first check-in too: its line rings, the record goes,
// releases.json's `mac` says how it ended and the release-prep/<v> branch is deleted from the dev repo (T511 r1).
import { spawn } from "node:child_process";
import { codexReplyChoices } from "./member-bell.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANSWERS, BOARD, CONFIG, DATA, INBOX, NEXT, PROJECT, projectPaths, QUEUE, STATE, TAKEN, WATCH, findProject, needProject, stateFor, treeAt } from "./paths.mjs";
import { branchCodes } from "./board/origins.mjs";
import { cardCode, leadingCodes, progressFor } from "./board/progress.mjs";
import { ideasOf } from "./board/ideas.mjs";
import { addRun, isMain, localIso, pastBand, readJson, stateFile, writeJson } from "./queue-lib.mjs";
import { READY_RUNG, blockerDone, briefOf, finishedCodes, folderOverlap, harnessRoom, holdKey, isCapacityHold, onHarnessLine, outsideReason, overlapAlarms, ownFiles, parseTouches, pmHold, refreshHolds, rungHold, runningBranches, runningCards, startWords, startableHolds } from "./tiers.mjs";
import { flowWatch, runEnd } from "./flow-watch.mjs";
import { dirtyCount } from "./pool.mjs";
import { isTree, treeGit } from "./tree-git.mjs";
import { dropPrepBranch, MAC_FILE, MAC_RUNS, macExpired, macLost, macRun, prChecks, publicResult } from "./publish.mjs";
import { heldVersion, releaseItem } from "./board/release-item.mjs";
import { releasesFor } from "./release.mjs";
import { readPrs, sentBackBranches, GH_CALL_MS, pollChecks, retryUnrun } from "./pr.mjs";
import { codesOf, kickLanding, readHeld, reviveLanding, ringStuck } from "./suite.mjs";
import { keptAsks } from "./kept-asks.mjs";
import { openAsks } from "./asker.mjs";
import { dueWatches, readEvents } from "./metrics-events.mjs";
import { longParks, parkedSilence, readBoardFile, writeBoardFile } from "./status.mjs";

const FILE = () => `${STATE}/checkin.json`;
const STALE_MIN = 15;
const cut = (t, n = 160) => { const s = String(t ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const short = w => String(w).split(" ")[0];
function git(tree, ...a) {
  try { return treeGit(tree, a).trim(); } catch { return ""; }
}
function lines(file) {
  try { return fs.readFileSync(file, "utf8").split("\n").filter(Boolean); } catch { return []; }
}

/**
 * What really keeps a held card waiting while members sit idle (T905), for the idle alarm and the Stop check's idle rule: a
 * function of the queued card, giving the words, or "" when a member could take it now or another hold would free it.
 * The limits: the designer's answer or a release its reason names; the harness line having no room for an H card
 * (harnessRoom, the check its take is refused by); a file in its Touches that a running card touches too (not a test or a
 * guide, T1039). A done card
 * limits nothing, waited for or not: this one can stack on its branch. A missing Touches line is
 * the PM's to write, so it's no limit; nor is another card's code with no file in common. The running cards' files (git; not
 * those of a branch theirs is stacked on) are read once, on the first card that needs them. `facts` as holdFacts gives them.
 */
export function limitOf(facts = {}) {
  const { taken = [], finished = finishedCodes(taken), inbox = {} } = facts;
  let running;
  const theirs = () => running ??= (() => {
    const cards = runningCards(taken, finished).filter(t => !blockerDone(t.id, facts));
    const files = new Map(cards.length ? runningBranches({ running: cards, inbox }).flatMap(b => b.ids.map(id => [id, ownFiles(b.branch, b.base)])) : []);
    return cards.map(t => ({ id: t.id, touches: [...(files.get(t.id) ?? []), ...parseTouches(briefOf(t.id))] }));
  })();
  const wide = f => f.includes("*") || f.endsWith("/"); // a folder or a pattern: "core/", "core/**", "core/*.mjs"
  return item => {
    const hold = pmHold(item) ?? item.hold;
    if (outsideReason(hold?.reason)) return cut(hold.reason, 80);
    if (onHarnessLine(item)) {
      const done = [...new Set([...(hold?.after ?? []), ...taken.map(t => t.id)])].filter(c => c && blockerDone(c, facts));
      const full = harnessRoom(item, { stackedOn: [...(hold?.stacked ?? []), ...done], taken, inbox });
      if (full && !/no Touches line/.test(full.why)) return full.reason;
    }
    const mine = [...(Array.isArray(item.touches) ? item.touches : []), ...(item.id ? parseTouches(briefOf(item.id)) : [])];
    for (const t of mine.length ? theirs() : []) {
      if (t.id === item.id) continue;
      const f = folderOverlap(mine, t.touches, wide); // as harnessBlock has it; here two patterns needn't touch one file either
      if (f) return `same ${f} as ${t.id}`;
    }
    return "";
  };
}

const ANOTHER = "another project";
/** The PC sample's jobs with whose each foreign bench is (T1066), read from the job's own card (heavy.mjs noteJob: its
 *  folder is the machine's, shared by every project; read only, as heavy's `jobs` would clear cards). `project` is
 *  ANOTHER's words when its card or folder is gone. One of this project's (a closed member's worktree) is no other's:
 *  `ours`, and `own` while it runs. A bench waiting for its overnight window is left as it is. */
export function withProjects(jobs = []) {
  const dir = `${process.env.HEAVY_LOCK_DIR || `/tmp/claude-${os.userInfo().uid}`}/heavy-jobs`;
  return jobs.map(j => {
    if (j.own || j.kind !== "bench" || (j.later && j.state !== "running")) return j;
    const card = readJson(`${dir}/${j.pid}.json`, null);
    const root = card?.tree && card.label === j.label ? findProject(card.tree) : "";
    if (root && root === PROJECT) return { ...j, ours: true, own: j.state === "running" };
    return { ...j, project: (root && projectPaths(root).name) || ANOTHER };
  });
}
/** A project's past runs (heavy-times.jsonl), [] for one that can't be told or read. */
function runsOf(project) {
  if (!project || project === ANOTHER) return [];
  try { return lines(`${process.env.HEAVY_STATE || stateFor(project)}/heavy-times.jsonl`).map(parse).filter(Boolean); } catch { return []; }
}

// PM-only alarms. Keep identity separate from the words: a blocker moving
// into review or a new job joining the line must not ring an old alarm.
// `limit` (limitOf's, T905): the idle alarm leaves out the cards a real limit holds; with nothing else waiting it's quiet, and
// `waits` is the line that says why, for a check-in the PM runs or one that rings for something else.
// `past` gives a project's past runs, asked only when its bench rings; `ranAt` is when our latest finished PC run started.
export function queueAlerts({ now, list, idleSince = {}, jobs = [], past = () => [], ranAt = 0, cut: release, landing = new Set(), prs = {}, facts = {}, limit = () => "" }, previous = {}) {
  const lines = [], seen = {};
  let waits = "";
  const idle = Object.keys(idleSince).filter(name => now - idleSince[name] > 20 * 60000);
  const held = list.filter(x => x.hold && !x.hold.auto && !isCapacityHold(x.hold) && !outsideReason(x.hold.reason));
  const why = new Map(idle.length >= 2 ? held.map(x => [x, limit(x)]) : []);
  // a card with no hold can start: it's named when a real limit holds every held one (else those ring, and with no held
  // card it's the Stop check's, queued-no-reason); it's kept as seen either way, so the change between the two is no news
  // an automatic hold on shared files that is ready (T1038) can start too: the Stop check asks for it as well
  const free = held.length ? list.filter(x => !x.hold || x.hold.auto?.base) : [], open = held.filter(x => !why.get(x)), loose = open.length ? open : free;
  if (idle.length >= 2 && !loose.length && list.length && list.every(x => x.hold && !isCapacityHold(x.hold) && !x.hold.auto?.base))
    waits = `idle: ${idle.join(", ")}; every waiting card is held by a real limit: ${list.map(x => `${x.id || cut(x.text, 40)} ${why.get(x) || cut(x.hold.reason, 80)}`).join("; ")}`;
  if (idle.length >= 2 && loose.length) {
    const keysOf = l => l.map(x => JSON.stringify([x.id || x.text, x.hold?.reason, x.hold?.after, x.hold?.merged])).sort();
    const keys = keysOf(loose);
    seen.holds = JSON.stringify(keysOf([...open, ...free]));
    seen.idle = Object.fromEntries(idle.map(name => [name, idleSince[name]]));
    // a card leaving the list (a limit holds it now) is no news; a new one, or a changed hold, is
    const was = new Set(JSON.parse(previous.holds ?? "[]"));
    if (keys.some(k => !was.has(k)) || idle.filter(name => previous.idle?.[name] === idleSince[name]).length < 2) {
      const back = new Set([...sentBackBranches(facts.inbox)].flatMap(branchCodes));
      const review = new Set(Object.keys(prs).filter(b => prs[b]?.state === "open").flatMap(branchCodes));
      const state = code => {
        const done = blockerDone(code, facts)?.state;
        if (done === "merged" || done === "closed") return done;
        if (landing.has(code)) return "queued to land";
        if (back.has(code)) return "sent back";
        if (review.has(code)) return "in review";
        return done || (list.some(x => x.id === code) ? "queued" : "building");
      };
      const words = loose.map(x => {
        const ids = x.hold?.after ?? (x.hold?.auto?.base ? x.hold.auto.cards : []) ?? [];
        return [x.id || x.text, x.hold?.reason ?? "no hold", ...ids.map(c => c + " " + state(c))].join(" · ");
      });
      lines.push(`alarm: ${idle.join(", ")} idle over 20 min. Holds: ${words.join("; ")}`);
    }
  }
  // Deferred benches wait for their overnight window outside the PC line.
  const waitingForPc = j => j.state === "waiting" && !j.later;
  const waiting = jobs.filter(waitingForPc).sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  const name = j => `${j.label} (${j.later || branchCodes(j.branch).join(", ") || j.member || j.branch || "no card"})`;
  // A bench may relinquish its slots and retry with a new "since".
  // Keep both warnings for its lifetime, including during that retry.
  const jobId = j => JSON.stringify([j.pid, j.label, j.branch, j.later]);
  const live = new Set(jobs.map(jobId));
  const warned = (previous.pc ?? []).filter(entry => live.has(entry.id));
  for (const j of jobs) {
    const wait = waitingForPc(j);
    if (!j.own || (!wait && (j.state !== "running" || j.kind !== "bench"))) continue; // another project's: below
    const id = jobId(j);
    if (!(now - Date.parse(j.since) > (wait ? 15 : 30) * 60000)) continue;
    if (warned.some(entry => entry.id === id && entry.state === j.state)) continue;
    warned.push({ id, state: j.state });
    const behind = wait ? waiting.slice(waiting.indexOf(j) + 1) : waiting;
    lines.push(`alarm: ${name(j)} ${wait ? "waiting for the PC over 15 min" : "holding the whole PC over 30 min"}. Behind it: ${behind.map(name).join(", ") || "nothing"}`);
  }
  if (warned.length) seen.pc = warned;
  // another project's bench (T1066): once per spell. Between two of its runs the PC isn't ours yet while a job still waits;
  // it was open to us once one of ours runs, or ran since the ring, between two samples (not since this one was taken: its
  // holder is gone by then, and the same sample would ring at each check-in)
  const theirs = jobs.filter(j => !j.own && !j.ours && j.kind === "bench"), ours = waiting.filter(j => j.own);
  const holder = theirs.find(j => j.state === "running");
  const between = !jobs.some(j => j.own && j.state === "running") && (ours.length || theirs.some(waitingForPc));
  const ran = ranAt > previous.taken?.at && ranAt <= now;
  if (previous.taken && !ran && (holder || between)) seen.taken = previous.taken;
  else if (holder && ours.length) {
    seen.taken = { at: now };
    const project = holder.project ?? ANOTHER, card = holder.later || branchCodes(holder.branch).join(", ");
    const more = theirs.filter(j => waitingForPc(j) && (j.project ?? ANOTHER) === project).length;
    const end = runEnd(holder, past(project), now), clock = t => localIso(new Date(t)).slice(11, 16);
    lines.push(`alarm: ${project} has the whole PC: ${cut(holder.label, 60)}${card ? ` (${card})` : ""}, since ${clock(holder.since)}; `
      + (end ? `ends about ${clock(end.at)}, from its last ${end.runs === 1 ? "run" : `${end.runs} runs`}` : "no end time known")
      + `. ${more || "No"} more of its whole-PC runs ${more === 1 ? "waits" : "wait"} to start. Ours waiting: ${ours.map(name).join(", ")}`);
  }
  const item = releaseItem(list, release);
  if (item) {
    seen.release = item.title;
    if (previous.release !== item.title) lines.push("alarm: " + item.title);
  }
  return { seen, lines, waits };
}

/** What the team looks like now. `now` in ms. */
export function snapshot(now = Date.now(), previous = {}, alerts = []) {
  let board = readJson(BOARD, { people: [] });
  const needsStamp = p => typeof p.park === "string" && p.park.trim() && !p.parkSince;
  if (board.people?.some(needsStamp)) {
    // Recheck the latest status before writing. A PM may have changed or cleared the park.
    board = readBoardFile();
    const undated = board.people?.filter(needsStamp) ?? [];
    if (undated.length) {
      for (const p of undated) p.parkSince = new Date(now).toISOString();
      writeBoardFile(board, board.updated);
    }
  }
  const people = {}, heads = {}, inbox = {};
  for (const p of board.people ?? []) {
    const who = short(p.who);
    people[who] = p.now || "";
    const tree = treeAt(p.tree);
    if (tree && isTree(tree)) heads[who] = { tree, branch: git(tree, "branch", "--show-current"), head: git(tree, "rev-parse", "HEAD") };
  }
  let files = [];
  try { files = fs.readdirSync(INBOX).filter(f => f.endsWith(".jsonl")); } catch {}
  const boxes = {};
  const last = readJson(`${STATE}/sessions.json`, {})?.last;
  for (const f of files) {
    const all = lines(path.join(INBOX, f));
    const who = f.slice(0, -6);
    inbox[who] = { n: all.length, tail: all.slice(-50), agent: last?.[who]?.agent };
    boxes[f.slice(0, -6)] = all.map(parse).filter(Boolean);
  }
  const list = readJson(NEXT, []);
  const taken = readJson(TAKEN, []);
  const finished = finishedCodes(taken);
  // the automatic holds on shared files as they stand now (T1038), on a copy read only for them: nothing written or logged
  const holds = Array.isArray(list) ? structuredClone(list) : [];
  if (holds.some(x => x.hold?.auto?.cards)) refreshHolds(holds, { taken, board, members: () => ({ size: 0, free: [], busy: [], since: {} }), log: () => {}, saveStates: () => {} });
  // the copy's cards with no hold on disk either start first: with no member counted free, the copy has them waiting for one
  const free = holds.filter((x, i) => !list[i].hold && (!x.hold || isCapacityHold(x.hold)));
  const held = canStart({ list: holds, free, taken, finished, inbox: boxes, branchOf: who => heads[who]?.branch || "" });
  // not a card on the harness line (onHarnessLine) while it has no room for it (T887): its take would be refused; it rings once there is room
  const card = (id) => holds.find(x => x.id === id);
  for (const id of Object.keys(held)) if (onHarnessLine(card(id)) && harnessRoom(card(id))) delete held[id];
  const holdKeys = Object.fromEntries(holds.filter(x => x.id && (rungHold(x)?.auto || rungHold(x)?.after?.length)).map(x => [x.id, holdKey(rungHold(x))]));
  const age = (now - Date.parse(board.updated)) / 60000;
  // the PM's own alarms (watch.json `pm`, T571: the passed-PR ones, off the designer's board) ring like the rest
  const w = readJson(WATCH, {}) ?? {};
  const raised = [...(Array.isArray(w.runs) ? w.runs : []), ...(Array.isArray(w.pm) ? w.pm : [])].filter(r => !parkedSilence(board, r));
  const runs = Object.fromEntries(raised.map(r => [r.id, r.title ?? r.what ?? r.id]));
  const levels = Object.fromEntries(raised.filter(r => Number.isFinite(r.level)).map(r => [r.id, r.level]));
  const answers = readJson(ANSWERS, {}) ?? {};
  const times = lines(`${process.env.HEAVY_STATE || STATE}/heavy-times.jsonl`);
  const down = readJson(`${process.env.HEAVY_STATE || STATE}/pc-down.json`, {}).since ?? null;
  const asks = Object.fromEntries(openAsks({ data: DATA }).map(x => [`${x.id} ${x.at}`, x.text]));
  const queue = readJson(QUEUE, {}) ?? {};
  const designer = ["decide", "look", "run"].flatMap(k => Array.isArray(queue[k]) ? queue[k] : []).filter(it => it?.id && !(it.id in answers));
  const parked = (board.people ?? []).filter(p => typeof p.park === "string" && p.park).map(p => short(p.who));
  const stalled = stalls({ inboxes: boxes, now, people: readJson(WATCH, {})?.people ?? {}, parked, designer, finished, commitAt: b => Number(git(PROJECT, "log", "-1", "--format=%ct", b, "--")) * 1000 || 0 });
  // a park past PARK_LONG_MIN (T628): once per park, not while its card waits on the designer
  const landing = new Set(readHeld().filter(h => !h.back).flatMap(codesOf));
  const parks = longParks(board, { now, landing, designer: codes => designer.some(it => codes.some(c => names(it, c))), branchOf: who => heads[who]?.branch || "", branchCodes, open: new Set(designer.map(it => it.id)) });
  const queued = Array.isArray(list) ? list : [];
  let releaseCut = null, releaseUnknown = false;
  if (queued.some(heldVersion)) {
    try { releaseCut = releasesFor(projectPaths(PROJECT)).cut; }
    catch (e) {
      releaseUnknown = true;
      console.error("checkin: release plan unavailable:", e.message);
    }
  }
  const sample = readJson(STATE + "/queue-watch.json", {}) ?? {};
  const stale = !(now - sample.at < STALE_MIN * 60000);
  const idleSince = Object.fromEntries(Object.entries(sample.idleSince ?? {}).filter(([name]) => people[name] === "" && !parked.includes(name)));
  const facts = { taken, finished, inbox: boxes };
  const { seen, lines: alarms, waits } = queueAlerts({
    now: Math.min(now, sample.at ?? now), list: queued, landing, facts, limit: limitOf(facts), prs: readPrs(),
    idleSince: stale ? {} : idleSince, jobs: stale || sample.blind ? [] : withProjects(sample.pcJobs),
    past: runsOf, ranAt: Math.max(0, ...times.slice(-50).map(parse).filter(r => r?.machine === "pc" && Number.isFinite(r.secs)).map(r => Date.parse(r.at) - r.secs * 1000).filter(Number.isFinite)),
    cut: releaseCut,
  }, previous);
  if (releaseUnknown && previous.release) seen.release = previous.release;
  if (stale && previous.holds) {
    seen.holds = previous.holds;
    seen.idle = previous.idle;
  }
  for (const k of ["pc", "taken"]) if ((sample.blind || stale) && previous[k]) seen[k] = previous[k];
  // a job, card or worktree well past its own history (T767)
  // a card rings only while a member works on it: one done and waiting, its member moved on, has had its own ring
  const on = id => Object.keys(people).find(who => who !== "PM" && leadingCodes(people[who]).includes(id));
  const quiet = id => { const who = on(id); return !who || parked.includes(who) || landing.has(id) || designer.some(it => names(it, id)); };
  const running = runningCards(Array.isArray(taken) ? taken : [], finished), events = readEvents(DATA);
  const flow = flowWatch({
    now, jobs: stale || sample.blind ? null : sample.pcJobs ?? [], jobsAt: sample.at, runs: times.map(parse).filter(Boolean), events,
    cards: Object.fromEntries(running.map(t => [t.id, quiet(t.id)])),
    trees: Object.entries(heads).filter(([who]) => who !== "PM").map(([who, h]) => ({ who, ...h, dirty: dirtyCount(h.tree), merging: !!git(h.tree, "rev-parse", "-q", "--verify", "MERGE_HEAD"), quiet: !people[who] || parked.includes(who) })),
  }, previous.flow);
  if (Object.keys(flow.seen).length) seen.flow = flow.seen;
  // two running cards whose branches change the same files (T765): once per pair, again when a new file joins
  const members = Object.values(heads).filter(h => h.branch && h.branch !== "main" && h.branch !== "master");
  const shared = overlapAlarms(runningBranches({ running, members, events, inbox: boxes }), previous.overlaps);
  if (Object.keys(shared.seen).length) seen.overlaps = shared.seen;
  // a taken card nobody is on (T784), as the board's state marks it: once per take
  let nobody = { seen: previous.nobody ?? {}, lines: [] }, review = { seen: previous.review ?? {}, lines: [] };
  try {
    const progress = !running.length ? {} : progressFor(projectPaths(PROJECT), {
      now, held: readHeld(), landing: readJson(`${STATE}/landing.json`, null), work: board, queue, answers, next: queued, taken: running,
      registry: readJson(`${STATE}/sessions.json`, {})?.members ?? [], git: {},
    });
    nobody = nobodyLines({ running, stages: progress.stages, now }, previous.nobody);
    // a card In review with nothing on it (T995): once, until it leaves Review or something opens on it
    const done = (Array.isArray(board.done) ? board.done : []).map(t => ({ text: String(t?.text ?? t ?? "") }));
    const { inReview } = ideasOf({ next: queued, taken: running, queue, answers, progress, completed: { lines: done, releases: [] } }, now);
    review = reviewLines({ inReview, running, facts: progress.facts, busy: onCard({ queue, parked, queued, agents: w.agents, now }), now }, previous.review);
  } catch (e) { console.error(`checkin: the taken cards nobody is on and the cards In review weren't checked (${e.message})`); }
  if (Object.keys(nobody.seen).length) seen.nobody = nobody.seen;
  if (Object.keys(review.seen).length) seen.review = review.seen;
  alerts.push(...alarms, ...flow.lines, ...shared.lines, ...nobody.lines, ...review.lines);
  return { alerts: seen, ...(waits ? { waits } : {}), at: new Date(now).toISOString(), people, heads, inbox, stale: !(age <= STALE_MIN), runs, levels, answers, asks, pc: { last: times.slice(-5), down }, canStart: held, holdKeys, publishing: publishing(), pulls: pulled(), stalls: stalled, parks };
}

/** The taken cards nobody is on (T784): `stages` is the board's, `running` the taken cards not finished. A line per card
 *  marked `nobody` that hasn't rung since it was taken; a rung one stays in `seen` while it runs, so a member who came and
 *  went doesn't ring it again. The queue's own hold and unqueue refuse a taken card, so the line says how. */
export function nobodyLines({ running = [], stages = {}, now = Date.now() }, previous = {}) {
  const seen = {}, lines = [];
  for (const t of running) {
    // one taken under a sentence is on the board by its real code (cardCode); `next close` takes the id it was taken as
    const key = `${t.id} ${t.at}`, code = cardCode(t) ?? t.id, id = /\s/.test(t.id) ? JSON.stringify(t.id) : t.id;
    if (!previous[key] && !stages[code]?.nobody) continue;
    seen[key] = previous[key] ?? new Date(now).toISOString();
    if (!previous[key]) lines.push(`alarm: ${code} was taken ${Math.floor((now - Date.parse(t.at)) / 60000)} min ago and nobody is on it: start it, hold it, or unqueue it (it's off the queue: ringmaster next close ${id} "<why>", then next add to hold it)`);
  }
  return { seen, lines };
}

/** How long a card may sit In review with nothing on it before it rings (T995). */
export const REVIEW_STALE_MIN = 180;
/** A PM's reviewer older than this ended without a word (tool-guard.mjs RUN_LIMIT_MS), or watch.json is an old one. */
const REVIEWER_MIN = 60;

/** The cards In review with nothing on them (T995): `inReview` is the board's (ideasOf), `facts` its progression's, `busy(card)`
 *  whether something is open on it. A line per card REVIEW_STALE_MIN past its member's done; a rung one stays in `seen`
 *  until it leaves Review or something opens on it, so it can ring again after that. */
export function reviewLines({ inReview = [], running = [], facts = {}, busy = () => false, now = Date.now() }, previous = {}) {
  const seen = {}, lines = [];
  for (const card of inReview) {
    // `next close` takes the id the card was taken as (nobodyLines); one that isn't taken has nothing to close
    const t = running.find(x => cardCode(x) === card.id);
    // no doneAt: another member has the card since that done (progress.mjs factsOf), so it isn't left
    const min = (now - Date.parse(facts[card.id]?.doneAt)) / 60000;
    if (!t || !Number.isFinite(min) || busy(card)) continue;
    if (!previous[card.id] && !(min > REVIEW_STALE_MIN)) continue;
    seen[card.id] = previous[card.id] ?? new Date(now).toISOString();
    if (!previous[card.id]) lines.push(`alarm: ${card.id} in Review ${Math.floor(min / 60)}h with nothing open on it: close it (ringmaster next close ${/\s/.test(t.id) ? JSON.stringify(t.id) : t.id} "<why>"), or post what it waits for`);
  }
  return { seen, lines };
}

/** Whether something is open on a card In review (T995): a look, decide or run naming it, until it leaves the queue (one
 *  answered waits on the PM, whom the Stop guard tells); a merge question kept back (kept-asks.mjs); an open pull request, at an older head too; a landing entry, a sent-back one too (it has
 *  its own ring); one of the PM's reviewers running for it (watch.json `agents`); its member parked; or queued again. */
function onCard({ queue, parked, queued, agents, now }) {
  const open = [...["decide", "look", "run"].flatMap(k => Array.isArray(queue[k]) ? queue[k] : []).filter(it => it?.id), ...keptAsks().map(e => ({ ...e.item, id: e.id, branch: e.branch }))];
  const landing = new Set(readHeld().flatMap(codesOf));
  const pulls = new Set(Object.entries(readPrs()).filter(([, pr]) => pr?.state === "open").flatMap(([branch, pr]) => [...branchCodes(branch), ...(Array.isArray(pr.codes) ? pr.codes : [])]));
  const reviewers = (Array.isArray(agents) ? agents : []).filter(a => now - Date.parse(a?.at) < REVIEWER_MIN * 60000);
  return ({ id, who }) => landing.has(id) || pulls.has(id) || (who && parked.includes(short(who))) || queued.some(t => cardCode(t) === id)
    || open.some(it => names(it, id)) || reviewers.some(a => names({ title: a.description }, id));
}

/** The open PRs' checks (pollChecks), and the landing queue's runner (T517) started when cards wait and none is
 *  going (a reboot, a PC that was down, checks that passed since): it lands what is ready. A runner that died mid-round
 *  is noticed first (T531: set idle, logged, an incident), and a card stuck past the limit rings the PM once. Never
 *  throws: the check-in goes on. */
function pulled() {
  const pulls = pollChecks();
  // a PR check that didn't run, run again once per head now that the PC answers (T543)
  // its words to stderr: the check-in's lines are what changed, and the retry's own result rings as the checks do
  try { retryUnrun({ log: (l) => console.error(`checkin: ${l}`) }); } catch (e) { console.error(`checkin: the not-run PR checks weren't retried (${e.message})`); }
  try { reviveLanding(); } catch (e) { console.error(`checkin: the landing queue's dead runner wasn't checked (${e.message})`); }
  try { kickLanding(); } catch (e) { console.error(`checkin: the landing queue's runner wasn't started (${e.message})`); }
  try { ringStuck(); } catch (e) { console.error(`checkin: the landing queue's stuck cards weren't checked (${e.message})`); }
  return pulls;
}

/** The dev Mac runs a Cut waits on (T511): { <v>: { state: pass | fail | lost | pending | unknown, id, url, failed, sha,
 *  at } } for each record in STATE/mac-runs.json, `sha` and `at` the record's own (settleMac settles only that record);
 *  gh is asked only while one is there. Unknown: gh failed; a record gh can't read past MAC_STALL_MIN (its run deleted,
 *  or gh failing all along) is lost (CodeRabbit on #137). */
export function macRuns(gh = process.env.RINGMASTER_GH || "gh", state = STATE, now = Date.now()) {
  const out = {};
  for (const [v, rec] of Object.entries(readJson(`${state}/${MAC_RUNS}`, {}) ?? {})) {
    let r = { state: "unknown", id: rec.id ?? null, url: rec.url ?? "", failed: "" };
    try { r = macRun(gh, rec, GH_CALL_MS); if (macLost(rec, r, now)) r = { ...r, state: "lost" }; } catch { if (macExpired(rec, now)) r = { ...r, state: "lost" }; }
    out[v] = { state: r.state, id: r.id ?? rec.id ?? null, url: r.url || rec.url || "", failed: r.failed, sha: rec.sha, at: rec.at };
  }
  return out;
}

/** The finished Mac runs (`mac`, macRuns') settled (T511): the lines to ring, one per run. A pass says the version is
 *  ready in the map's Release details while `plan` (releases.json) has it ready (T636: no Cut item in Your work), or, the
 *  designer having said go, rings the tag command (its record's Cut, at the tested commit) for the PM. Each one's record leaves
 *  STATE/mac-runs.json, the plan's `mac` says how it ended, and its dev branch is deleted. A verdict read from another
 *  record than the one there now (its `sha` or `at` differ) is skipped: the next check-in reads the new one. */
export function settleMac(mac, { state = STATE, plan = `${DATA}/releases.json`, gh = process.env.RINGMASTER_GH || "gh", now = Date.now() } = {}) {
  const file = `${state}/${MAC_RUNS}`, runs = readJson(file, null), out = [];
  if (!runs) return out;
  const list = readJson(plan, null), at = new Date(now).toISOString();
  let changed = false, planned = false;
  for (const [v, x] of Object.entries(mac ?? {})) {
    const rec = runs[v];
    if (!rec || !["pass", "fail", "lost"].includes(x.state)) continue;
    // read from an older record: a newer run replaced it meanwhile (release plan, ready), so this verdict isn't its
    if (x.sha !== undefined && (rec.sha !== x.sha || rec.at !== x.at)) continue;
    const pv = Array.isArray(list) ? list.find(r => r?.version === v) : null;
    const url = x.url || rec.url || `${MAC_FILE} on ${rec.repo}, branch ${rec.branch}`;
    if (x.state === "pass") {
      if (pv?.status === "ready" && pv.go) out.push(`release ${v}: Mac run passed (${url}): the designer said go, so tag it now: ${rec.cut?.commands?.[0] ?? "(no tag command kept: ringmaster release ready " + v + ")"}; then ringmaster release tagged ${v}`);
      else if (pv?.status === "ready") out.push(`release ${v}: Mac run passed (${url}): the board's Release details read ${v} ready; its Release… is the designer's go`);
      else out.push(`release ${v}: Mac run passed (${url}), but ${v} is no longer ready (held or renumbered): nothing to say ready`);
    }
    if (x.state === "fail") out.push(`release ${v}: Mac run failed at ${x.failed} (${url}): no tag; the fix is a card: once it lands, ringmaster release plan ${v} <its card> moves the cut to it and starts a new run`);
    if (x.state === "lost") out.push(`release ${v}: Mac run lost or stalled (${url}, started ${rec.at}): its record is dropped, no tag; ringmaster release ready ${v} starts a new one`);
    if (pv && (!pv.mac || pv.mac.sha === rec.sha)) {
      pv.mac = { state: x.state === "pass" ? "passed" : x.state === "fail" ? "failed" : "lost", sha: rec.sha, url, at };
      planned = true;
    }
    dropPrepBranch(gh, rec, GH_CALL_MS);
    delete runs[v]; changed = true;
  }
  if (planned) writeJson(plan, list);
  if (changed) { if (Object.keys(runs).length) writeJson(file, runs); else fs.rmSync(file, { force: true }); }
  return out;
}

/** The open release PRs' checks (T309): { <v>: { pr, url, state: pass | fail | pending | unknown, failed } } for each
 *  version `release publish` left a PR open for (STATE/publishing.json); gh is asked only while one is open. */
export function publishing(gh = process.env.RINGMASTER_GH || "gh") {
  const out = {};
  for (const [v, r] of Object.entries(readJson(`${STATE}/publishing.json`, {}) ?? {})) {
    let c = { state: "unknown", failed: [] };
    // the checks its publish waits for (T398, stored by release publish); a record from before has none: the two
    try { c = prChecks(gh, r.repo, r.pr, Array.isArray(r.required) ? r.required : undefined, GH_CALL_MS, { macCheck: CONFIG.macCheck }); } catch {}
    out[v] = { pr: r.pr, url: r.url, ...publicResult(c), reported: r.reported };
  }
  return out;
}

/**
 * A blocker's state for a stacked hold (T125, D-T130), or null while it's neither done nor finished:
 *   "T105 merged" / "T105 closed"   finished (a taken card's `finished`, or a merge on main naming it in its final
 *                                   parenthetical; never a done line, T131), or closed by the PM (`ringmaster next close`)
 *   "T105 is done (stack on <branch>)"   a done or rebased line led by its code in a member's inbox, with no send-back
 *                                   (an answer with `back`: `reply --back` or a rebase notice) after it. The branch is the
 *                                   done line's own (report.sh records it), else the member's worktree's
 */
export function blockerState(code, facts, { merged = false } = {}) {
  // the one reading of "done" (core/tiers.mjs blockerDone, T435): the PM guard's ready holds use it too. A --merged hold
  // waits for the merge or close, so a done that isn't merged yet isn't its blocker cleared
  const b = blockerDone(code, facts);
  if (!b || (merged && b.state === "done")) return null;
  return b.state === "done" ? `${code} is done (${b.branch ? `stack on ${b.branch}` : b.who})` : `${code} ${b.state}`;
}

/** The held cards whose `--after` blockers (T116) are all done or finished (T125): { <card>: "<card> can start: …" }.
 *  Of the automatic holds only those on shared files are listed, once they can start on one branch (T1038, startableHolds),
 *  with the command; the others clear themselves. `free`: the cards with no hold, when `list`'s own don't show them. Nor is a hold written after they were all done (T887):
 *  the PM held it knowing that. */
export function canStart({ list = [], free, ...facts }) {
  const out = {};
  for (const r of list.some(x => x.hold?.auto?.base) ? startableHolds(list, facts, harnessRoom, { free }) : [])
    if (r.id && r.base) out[r.id] = `${r.id} can start: ${r.blockers.map(b => `${b.code} is done`).join("; ")}; ${startWords(r)}`;
  for (const item of list) {
    const after = item.hold?.auto ? [] : item.hold?.after ?? [];
    if (!item.id || !after.length) continue;
    const words = after.map(c => blockerState(c, facts, { merged: !!item.hold.merged }));
    if (!words.every(Boolean)) continue;
    const ends = after.map(c => { const b = blockerDone(c, facts); return item.hold.merged ? b.end : b.at; });
    if (Date.parse(item.hold.at) > Math.max(...ends)) continue;
    out[item.id] = `${item.id} can start: ${words.join("; ")}`;
  }
  return out;
}

/** How long a sent-back card may sit with nobody on it before it rings (T463). */
export const STALL_MIN = 20;
const ACTS = new Set(["progress", "done", "question", "blocked", "rebased"]);
/** An open decide, look or run naming a code (as the watchdog's forDesigner reads them): the card waits on the designer. */
const names = (it, c) => new RegExp(String.raw`(^|[^A-Za-z0-9])${c}(?![A-Za-z0-9])`).test([it.title, it.q, it.what, it.blocks].filter(Boolean).join(" "))
  || new RegExp(String.raw`(^|[^A-Za-z0-9])${c}(?![A-Z0-9])`).test(it.id)
  || (it.branch && String(it.branch).toLowerCase().split(/[/_-]/).includes(c.toLowerCase()));
/**
 * The sent-back cards nobody is on (T463, D-stallwatch): { "<branch> <back's at>": "alarm: <card> sent back <n>m ago and
 * nobody is on it: resume its member (<member>, <branch>)" }, keyed by the send-back so each rings once.
 * A branch's latest send-back (`inboxes`' answer lines with `back` and a `branch`) counts while no done on that branch
 * came after it, it is STALL_MIN minutes old, no member is alive on the branch (`people`: watch.json's, { alive, branch
 * }), and nothing happened on the card for STALL_MIN minutes: a commit on the branch (`commitAt(branch)`, ms) or an
 * inbox line (progress, done, question, blocker, rebase) carrying the branch, leading with the card's code or naming the
 * branch. Not when the member it went to (or one on the branch) is parked, an open designer item (`designer`) names the
 * card, or the card is finished (`finished` codes).
 */
export function stalls({ inboxes = {}, now = Date.now(), people = {}, parked = [], designer = [], finished = new Set(), commitAt = () => 0 } = {}) {
  const backs = new Map();
  for (const [who, lines] of Object.entries(inboxes)) for (const l of lines ?? []) {
    if (l?.kind !== "answer" || l.back !== true || !l.branch) continue;
    const at = Date.parse(l.at);
    if (Number.isFinite(at) && !(backs.get(l.branch)?.at >= at)) backs.set(l.branch, { at, who });
  }
  const out = {};
  for (const [branch, back] of backs) {
    const code = branchCodes(branch)[0] ?? null;
    if (now - back.at < STALL_MIN * 60_000) continue;
    if (code && (finished.has(code) || designer.some(it => names(it, code)))) continue;
    const on = Object.entries(people ?? {}).filter(([, p]) => p?.branch === branch);
    if (on.some(([, p]) => p.alive)) continue;
    if (parked.includes(back.who) || on.some(([n]) => parked.includes(n))) continue;
    let last = Math.max(back.at, commitAt(branch) || 0), done = false;
    for (const lines of Object.values(inboxes)) for (const l of lines ?? []) {
      const at = Date.parse(l?.at);
      if (!ACTS.has(l?.kind) || !(at > back.at)) continue;
      const mine = l.branch ? l.branch === branch : (code && leadingCodes(l.text).includes(code)) || String(l.text ?? "").includes(branch);
      if (!mine) continue;
      if (l.kind === "done") done = true;
      last = Math.max(last, at);
    }
    if (done || now - last < STALL_MIN * 60_000) continue;
    out[`${branch} ${new Date(back.at).toISOString()}`] = `alarm: ${code ?? branch} sent back ${Math.floor((now - back.at) / 60_000)}m ago and nobody is on it: resume its member (${back.who}, ${branch})`;
  }
  return out;
}

/** How long a member may sit idle after its card landed or closed before the designer is asked to close it (T561). */
export const IDLE_FINISHED_MIN = 15;
/**
 * The members idle IDLE_FINISHED_MIN minutes after their card landed or closed (T561): a live Claude session in a team
 * worktree (`sessions`: Claude Code's own session files, so one the slot registry didn't start counts too), idle, whose
 * worktree's branch (`branchOf(tree)`) carries a card that is finished or closed in `taken`, or merged into main
 * (`mergedAt(branch)`, ms, else 0: pool.mjs's branchMerge). Idle counts from the later of its last status change and the landing. Never one
 * waiting on someone: at a permission prompt (`waiting(pid)`), with a question or blocker still open (`asks(name)`: its
 * latest line's ask, "" for none or a stale blocker; a question is never stale), or with a decide or look about its branch open on the queue
 * (`designerAbout(branch)`). Returns [{ name, code, branch, pid, idleMin, how, at }]: `how` "merged" or "closed", `at` the
 * landing (ms).
 */
export function idleFinished({ sessions = [], team = "", taken = [], branchOf = () => "", mergedAt = () => 0, waiting = () => false, asks = () => "", designerAbout = () => null, dirty = () => 0, member = (name) => /^eng\d+$/.test(name), now = Date.now(), min = IDLE_FINISHED_MIN } = {}) {
  const out = [];
  if (!team) return out;
  const root = path.resolve(team) + "/";
  for (const s of sessions) {
    const cwd = path.resolve(String(s?.cwd ?? ""));
    if (!cwd.startsWith(root) || s.status !== "idle") continue;
    const name = cwd.slice(root.length).split("/")[0], tree = root + name;
    // a role member (fable, lev, a config keep or roles name, T597) holds no pool slot: not flagged
    if (!member(name)) continue;
    const branch = branchOf(tree);
    if (!branch || branch === "main" || branch === "master") continue;
    const codes = branchCodes(branch);
    const card = taken.find(t => codes.includes(t?.id) && (t.finished || t.closed));
    const merged = mergedAt(branch);
    const at = card ? Date.parse((card.finished ?? card.closed).at) || 0 : merged;
    if (!card && !merged) continue;
    const since = Math.max(Number(s.statusUpdatedAt) || 0, at);
    if (now - since < min * 60_000) continue;
    if (waiting(s.pid) || asks(name) || designerAbout(branch)) continue;
    // merged: its branch's merge, or a card `ringmaster merge` finished; a card closed, or finished by a done line (T597), closed
    const how = merged || card?.finished?.by === "merge" ? "merged" : "closed";
    const files = dirty(tree);
    out.push({ name, code: card?.id ?? codes[0] ?? branch, branch, pid: s.pid, idleMin: Math.floor((now - since) / 60_000), how, at, ...(files ? { dirty: files, tree } : {}) });
  }
  return out;
}
/** How long idle-finished.json keeps a pair no longer flagged (T597): long past any idle spell, so the file shrinks. */
export const IDLE_ASKED_DAYS = 7;
/** The run item asking the designer to close an idle finished member (T561): `ringmaster close` when the registry
 *  opened it, else its window by hand (the registry can't close a session it didn't start). */
export function idleRun(m, { registered = false } = {}) {
  const landed = new Date(m.at).toISOString().slice(0, 16).replace("T", " ");
  // uncommitted files make ringmaster close refuse (T597): said, and the command forces it; the files stay in the worktree
  const files = m.dirty ? ` Its worktree keeps ${m.dirty} uncommitted file${m.dirty === 1 ? "" : "s"} (${m.tree}): ringmaster close refuses that without --force, which ends the Claude and leaves the files where they are; look at them first if they might be work.` : "";
  return {
    id: `R-idle-${m.name}-${m.code}`,
    title: `Close ${m.name}: idle ${m.idleMin} min since ${m.code} ${m.how}`,
    what: `${m.name}'s Claude (pid ${m.pid}) has sat idle since ${m.code} ${m.how} (${landed} UTC, ${m.branch}), holding its slot. ${registered ? "Close it with the command." : "The slot registry didn't start it, so ringmaster close can't: close its window by hand (or end the Claude, pid " + m.pid + ")."}${registered ? files : ""} The harness never closes it itself.`,
    commands: registered ? [`ringmaster close ${m.name}${m.dirty ? " --force" : ""}`] : [],
    checked: `the check-in saw ${m.name}'s session idle in its worktree, its card ${m.how}, nothing open for it`,
    by: "harness",
  };
}
/**
 * The idle-finished watch (T561), once per check-in: each member idleFinished names gets one run item on the queue,
 * never twice for the same member and card (STATE/idle-finished.json keeps the pairs asked). Never closes anything.
 * `dry` posts and keeps nothing. Returns [{ ...member, run, posted }]. Never throws.
 */
export async function idleWatch({ dry = false, now = Date.now() } = {}) {
  try {
    const { liveSessions, entries } = await import("./sessions.mjs");
    const { branchMerge, dirtyCount, staleAsk, queueAbout } = await import("./pool.mjs");
    const { askOf, latestLine } = await import("./board/asks.mjs");
    const { MACHINE, TEAM } = await import("./paths.mjs");
    const hookDir = MACHINE.promptStates ?? "";
    const waiting = (pid) => { if (!hookDir) return false; try { return fs.readdirSync(hookDir).some(f => { const h = readJson(`${hookDir}/${f}`, {}); return h.pid === pid && h.state === "waiting"; }); } catch { return false; } };
    const asks = (name) => {
      const l = latestLine(lines(`${INBOX}/${name}.jsonl`).slice(-20).map(parse));
      return askOf(l, now) && !staleAsk(name, l) ? l.kind : "";
    };
    // the time of the merge that brought the branch in (pool's branchMerge, the same read as the pool's stale blocker)
    const mergedAt = (branch) => branchMerge(branch)?.at ?? 0;
    const roles = new Set([...(Array.isArray(CONFIG.keep) ? CONFIG.keep : []), ...Object.keys(CONFIG.roles ?? {})]);
    const member = (name) => /^eng\d+$/.test(name) && !roles.has(name);
    const found = idleFinished({ sessions: liveSessions(), team: TEAM, taken: readJson(TAKEN, []), branchOf: (t) => git(t, "branch", "--show-current"), mergedAt, waiting, asks, designerAbout: (b) => queueAbout(b), dirty: dirtyCount, member, now });
    const file = `${STATE}/idle-finished.json`, kept = readJson(file, {}) ?? {};
    // the pairs asked (T597): one flagged now stays, so it isn't asked again; one not flagged for IDLE_ASKED_DAYS goes
    const flagged = new Set(found.map(m => `${m.name} ${m.code}`));
    const asked = Object.fromEntries(Object.entries(kept).filter(([k, at]) => flagged.has(k) || now - Date.parse(at) < IDLE_ASKED_DAYS * 86_400_000));
    const registered = new Set(entries().map(e => e.name));
    const out = [];
    for (const m of found) {
      const key = `${m.name} ${m.code}`, run = idleRun(m, { registered: registered.has(m.name) });
      const posted = !dry && !(key in asked) && addRun(QUEUE, run);
      if (posted) asked[key] = new Date(now).toISOString();
      out.push({ ...m, run, posted, asked: key in asked });
    }
    if (!dry && (found.length || Object.keys(asked).length !== Object.keys(kept).length)) writeJson(file, asked);
    return out;
  } catch (e) { console.error(`checkin: the idle-finished watch failed (${e.message})`); return []; }
}

/** The inbox kinds that wake the PM in a check-in (T85). */
const WAKES = new Set(["done", "question", "blocked", "rebased"]);
const parse = l => { try { return JSON.parse(l); } catch { return null; } };
const jobKey = j => `${j.label}\t${j.at}`;

/** The inbox file of feedback.mjs's notices (its NOTICES; not imported: the Stop guard loads this file). */
export const NOTICES = "feedback";
const isNotice = l => l?.kind === "notice";
/** What a notice can say, whole (feedback.mjs tellReporters). A project's inbox is open to its own agents, so any other
 *  words there aren't the harness's and are left out. */
const NOTICE = /^R-\d+ (closed: (dropped, no fix planned|not a bug)|fixed in v\d+(\.\d+)* \([A-Z]+\d+[a-z]?\), installed (\d{4}-\d\d-\d\d )?\d\d:\d\d)$/;
/** The new notices to this project about its own feedback reports (T822): "harness: R-3 fixed in v0.57.0 (T900), …". The
 *  harness's lines, not a member's: every one is shown, once, and none wakes the PM. */
function noticeLines(a, b) {
  const box = b.inbox[NOTICES], was = a.inbox?.[NOTICES]?.n ?? 0;
  const n = !box ? 0 : box.n < was ? box.n : box.n - was;
  return n > 0 ? box.tail.slice(-n).map(parse).filter(l => isNotice(l) && NOTICE.test(l.text)).map(l => `harness: ${cut(l.text)}`) : [];
}

/** Whether the alarm `id` has a level in both snapshots and it hasn't risen past the next band since it last rang (T887). */
const sameBand = (a, b, id) => Number.isFinite(a.levels?.[id]) && Number.isFinite(b.levels?.[id]) && !pastBand(b.levels[id], a.levels[id]);

/** The changes from `a` to `b`, one line each (empty when nothing changed). */
/** `stamps`, when given, gets each inbox line's time (ms) by its printed line. */
export function delta(a, b, rang = { rung: {}, cleared: [] }, stamps = new Map()) {
  const out = [];
  for (const [who, h] of Object.entries(b.heads)) {
    const was = a.heads?.[who];
    if (!was) { out.push(`${who}: new worktree on ${h.branch || "a detached head"}`); continue; }
    if (was.branch !== h.branch) out.push(`${who}: now on ${h.branch || "a detached head"}`);
    if (was.head && h.head && was.head !== h.head) {
      const subjects = git(h.tree, "log", "--format=%s", "-n", "6", `${was.head}..${h.head}`).split("\n").filter(Boolean);
      if (subjects.length) out.push(`${who}: ${subjects.length > 5 ? "6+" : subjects.length} new commit${subjects.length === 1 ? "" : "s"}: ${subjects.slice(0, 5).map(s => cut(s, 120)).join(" | ")}`);
      else out.push(`${who}: head moved to ${h.head.slice(0, 10)} (rewritten history)`);
    }
  }
  out.push(...noticeLines(a, b));
  for (const [who, box] of Object.entries(b.inbox)) {
    // a file that shrank (cleared or started afresh) counts from its start
    const was = a.inbox?.[who]?.n ?? 0, n = box.n < was ? box.n : box.n - was;
    if (n <= 0) continue;
    // every new line that wakes the PM (a done, a question, a blocker, a rebase, T85), however many progress lines
    // follow it; of the rest, the last 3
    const lines = box.tail.slice(-Math.min(n, box.tail.length)).map(parse).filter(Boolean);
    // the notices are said above; the file's other lines are those of a member who has its name
    const batch = who === NOTICES ? lines.filter(l => !isNotice(l)) : lines;
    // The PM may have closed an ask before this check-in saw it.
    const closed = batch.findLastIndex(l => l.kind === "ack" || (l.kind === "answer" && l.end));
    const ask = l => l.kind === "blocked" || l.kind === "question";
    const fresh = batch.filter((l, i) => i > closed || !ask(l));
    const others = fresh.filter(l => !WAKES.has(l.kind)), shown = new Set(others.slice(-3));
    for (const l of fresh) if (WAKES.has(l.kind) || shown.has(l)) {
      const choices = box.agent === "codex" && ask(l) ? " " + codexReplyChoices(who) : "";
      const line = `${who} ${l.kind}: ${cut(l.text)}${choices}`;
      out.push(line);
      stamps.set(line, Date.parse(l.at));
    }
    const more = n - (lines.length - batch.length) - fresh.filter(l => WAKES.has(l.kind)).length - shown.size;
    if (more > 0) out.push(`${who}: ${more} more inbox line${more === 1 ? "" : "s"}`);
  }
  for (const [who, now] of Object.entries(b.people)) {
    if (!(who in (a.people ?? {})) || a.people[who] === now) continue;
    out.push(now ? `${who} now: ${cut(now, 120)}` : `${who}: now cleared`);
  }
  if (b.stale && !a.stale) out.push(`board: not updated for over ${STALE_MIN} minutes`);
  // an answer the doorbell already rang (or `ringmaster answer` cleared) is the PM's already
  for (const [id, text] of Object.entries(b.answers)) {
    if (a.answers?.[id] === text || rang.cleared.includes(id) || rang.rung[id] === String(text).trim()) continue;
    out.push(`answered ${id}: ${cut(text)}`);
  }
  // the asker's one-line ask (T339): once per ask; it has no time, so it rings whenever it's new (the asker waits 30 min).
  // One the doorbell has rung already (T444: bell-rung.json's "ask <id> <at>") was the PM's then: this is the fallback
  for (const [key, text] of Object.entries(b.asks ?? {})) {
    if (key in (a.asks ?? {}) || `ask ${key}` in rang.rung) continue;
    const id = key.split(" ")[0];
    out.push(`asker question: ${id}: ${cut(text)} (answer: ringmaster reply asker ${id} "<answer>")`);
  }
  // an alarm with a level (/tmp's, T887) rings again only past the next band above the level it last rang at
  for (const [id, title] of Object.entries(b.runs)) if (a.runs?.[id] !== title && !sameBand(a, b, id)) out.push(`alarm: ${cut(title)}`);
  // a sent-back card nobody is on (T463): once per send-back
  for (const [key, line] of Object.entries(b.stalls ?? {})) if (!(key in (a.stalls ?? {}))) out.push(line);
  // a park past an hour (T628): once per park, by its start
  for (const [key, line] of Object.entries(b.parks ?? {})) if (!(key in (a.parks ?? {}))) out.push(line);
  for (const id of Object.keys(a.runs ?? {})) if (!(id in b.runs)) out.push(`alarm cleared: ${cut(a.runs[id])}`);
  // a job is its line (label and start time, T119): only those the last snapshot's lines don't hold are new. (A count
  // of lines once did this, and with none new, slice(-0) showed every old line again: D-checkinNoise.)
  const seen = new Set((a.pc?.last ?? []).map(parse).filter(Boolean).map(jobKey));
  for (const j of b.pc.last.map(parse).filter(j => j && !seen.has(jobKey(j)))) out.push(`pc job ${j.label} (${j.kind ?? "job"}) on ${j.on ?? `the ${j.machine}`}: exit ${j.code}, ${Math.round(j.secs)} s`);
  if (b.pc.down && !a.pc?.down) out.push(`pc: down since ${b.pc.down}`);
  // a held card that can start (T125): once per hold (T887, holdKey), not again as its blocker is merged or sent back and
  // done again, nor after the Stop guard named it (`rang.holds`). A snapshot from before T887 has only the line
  for (const [id, line] of Object.entries(b.canStart ?? {})) {
    const key = b.holdKeys?.[id];
    if (a.canStartRung ? a.canStartRung[id] === key : a.canStart?.[id] === line) continue;
    if (!key || rang.holds?.[id] !== key) out.push(line);
  }
  // members idle beside cards that really can't start (T905): said once, and never rings
  if (b.waits && b.waits !== a.waits) out.push(b.waits);
  if (!b.pc.down && a.pc?.down) out.push("pc: answering again");
  out.push(...publicLines(a, b));
  // a merge PR's checks finished (T321): once per outcome on each head (T387: review fixes pushed after a pass, passing
  // again, rang nothing); a snapshot from before T387 has no head, and only its state counts
  for (const [br, x] of Object.entries(b.pulls ?? {})) {
    const was = a.pulls?.[br];
    if (was?.state === x.state && (!was.head || !x.head || was.head === x.head)) continue;
    if (x.state === "pass") out.push(`pr ${br}: PR #${x.pr}'s checks passed (${x.url}): it merges on the designer's answer`);
    if (x.state === "fail") out.push(`pr ${br}: PR #${x.pr}'s checks failed (${x.failed.join(", ")}; ${x.url}): back to its member`);
  }
  // a merge PR's own check that didn't run (T543: the PC down, its rerun not started): once per head, with the why and
  // what to do; T592: only after the check-in's retry (pr.mjs retryUnrun) didn't run either, or with no retry possible
  for (const [br, x] of Object.entries(b.pulls ?? {})) {
    if (!x.unrun?.head || x.unrun.head === a.pulls?.[br]?.unrun?.head) continue;
    // a retry that couldn't start says so itself: "nor on the check-in's retry: its retry couldn't start" said it twice (T595)
    const said = /^its retry\b/.test(x.unrun.why ?? "") ? `, and ${cut(x.unrun.why, 140)}` : `${x.unrun.retried ? ", nor on the check-in's retry" : ""}: ${cut(x.unrun.why, 140)}`;
    out.push(`pr ${br}: PR #${x.pr}'s check didn't run at ${x.unrun.head.slice(0, 10)}${said}; run it again: ringmaster pr open ${br}`);
  }
  // CodeRabbit's open findings the PM hasn't seen (T486; one project's PR #5 had two nobody read): one line per PR whose
  // findings grew since the last snapshot, naming each new one
  for (const [br, x] of Object.entries(b.pulls ?? {})) {
    const seen = new Set((a.pulls?.[br]?.findings ?? []).map(f => f.id));
    const fresh = (x.findings ?? []).filter(f => !seen.has(f.id));
    if (fresh.length) out.push(`pr ${br}: PR #${x.pr}: ${fresh.length} new CodeRabbit finding${fresh.length === 1 ? "" : "s"}: ${fresh.map(f => cut(f.text, 140)).join("; ")} (${x.url}; ringmaster pr status ${br})`);
  }
  return out;
}

const hhmm = iso => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

/** Whether a delta wakes the PM (T85): a member's done, question, blocker or rebase, a new alarm (a silent member, the
 *  watchdog's others), an answer the doorbell didn't ring, a held card that can start (T125), or a release PR's checks
 *  finishing (T309), or a watched change that got worse (T374). Commits, progress,
 *  `now` changes, PC jobs don't. */
export const RINGS = /^(?:\S+ (?:done|question|blocked|rebased): |\S+ can start: |alarm: |answered |release \S+: (?:PR |Mac run )|pr \S+: PR |watch: )/;
export const rings = lines => lines.some(l => RINGS.test(l));

/** Whether a delta rings for something newer than the PM's last turn (T202, T221). A question or blocker from before
 *  that turn ended (`since`: STATE/pm-turn.json's end, the Stop guard's stamp) was the PM's already: it has a bell line,
 *  so the doorbell rang it. A done has none: only the member's own message brings it, and one written mid-turn without
 *  it would never ring, so a done counts from the turn's start (`doneSince`), as T202 had it. A rebase is meant for
 *  the inbox only, so it rings, unless its member messaged the PM after it (`heard`) and before the turn's end (T362:
 *  3 of 10 rebases in four days were messaged too). A line with no time (an alarm, an answer, a card that can start) counts as new.
 *  In v0.14.0, 11 check-ins rang for a done or ask; every one predated the turn before's end, 9 its start. */
export function ringsSince(lines, stamps, since, doneSince = since, heard = {}) {
  return newSince(lines, stamps, since, doneSince, heard).length > 0;
}
/** The lines that ring by ringsSince's rule: what's new to the PM. */
export function newSince(lines, stamps, since, doneSince = since, heard = {}) {
  const cutoff = l => /^\S+ rebased: /.test(l) ? doneDealt(l, stamps.get(l), since, heard) ?? -Infinity
    : /^\S+ done: /.test(l) ? doneDealt(l, stamps.get(l), since, heard) ?? doneSince : since;
  return lines.filter(l => RINGS.test(l) && !(stamps.get(l) <= cutoff(l)));
}
/** The --ring output's first line (T362): what's new, short ("new: eng3 done T354; alarm: PC down"). A member's line
 *  gives its card code, else its words; any other line, itself. */
export function newLine(lines) {
  return "new: " + lines.map(l => {
    const m = /^(\S+) (done|question|blocked|rebased): (.*)$/.exec(l);
    if (!m) return cut(l.replace(/ \([^)]*\)/g, ""), 80);
    const code = /\b[A-Z][A-Za-z]*-?\d+[a-z0-9]*\b/.exec(m[3])?.[0];
    return `${m[1]} ${m[2]} ${code ?? `"${cut(m[3], 50)}"`}`;
  }).join("; ");
}
/** T239 (v0.16.0: 12 of 14 check-ins answered "already handled", nearly all for a done): a done the PM heard about from
 *  its member's own message is the PM's, and counts from the turn's end like an ask. That message comes into the PM's
 *  turn as a note (Claude Code's cross-session message, isMeta), so the turn's start is the prompt before it. `heard`
 *  ({ member: ISO }, pm-turn.json, the Stop guard's) is when each member's newest message came in. The cutoff to use, or
 *  undefined when no message came in after the done. */
function doneDealt(line, at, since, heard) {
  const h = Date.parse(heard?.[line.split(" ")[0]]);
  return h >= at ? since : undefined;
}
/** When each member's newest message came into a PM transcript's lines ({ member: ISO }): Claude Code's cross-session
 *  messages (`<cross-session-message … from-name="<project>-<member>">`), the project's prefix taken off. */
export function heardFrom(lines, project) {
  const out = {};
  for (const line of lines) {
    if (!line.includes("cross-session-message")) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const c = j?.message?.content, text = typeof c === "string" ? c : Array.isArray(c) ? c.map(b => b?.text ?? "").join("\n") : "";
    const at = Date.parse(j?.timestamp);
    if (!at) continue;
    for (const m of text.matchAll(/<cross-session-message\b[^>]*\bfrom-name="([^"]+)"/g)) {
      const who = project && m[1].startsWith(project + "-") ? m[1].slice(project.length + 1) : m[1];
      if (!(Date.parse(out[who]) >= at)) out[who] = new Date(at).toISOString();
    }
  }
  return out;
}
/** The time the check-in counts asks and blockers from (T221): the PM's last turn's end, else its start (a stamp from
 *  before T221), else 0. */
export function lastTurn(stamp) {
  return Date.parse(stamp?.end) || Date.parse(stamp?.start) || 0;
}
/** The time it counts a done from (T221 review): the PM's last turn's start, else 0. */
export function turnBegan(stamp) {
  return Date.parse(stamp?.start) || 0;
}

function publicLines(a, b) {
  const out = [];
  // a release PR's checks finished (T309): once per outcome
  for (const [v, x] of Object.entries(b.publishing ?? {})) {
    const prev = a?.publishing?.[v];
    if (prev?.pr === x.pr && prev.state === x.state) {
      // Older snapshots only stored names. Learn the links on this poll.
      if (x.state !== "fail" || (prev.jobs
        ? JSON.stringify(prev.jobs) === JSON.stringify(x.jobs)
        : JSON.stringify([...prev.failed].sort()) === JSON.stringify(x.failed))) continue;
    }
    if (x.state === "pass") out.push(`release ${v}: PR #${x.pr}'s checks passed: run \`ringmaster release publish ${v} --finish\` to merge, tag and release it`);
    if (x.state === "fail") out.push(`release ${v}: PR #${x.pr}'s checks failed (${x.failed.join(", ")}; ${x.url}): nothing merged or tagged; tell the designer`);
  }
  return out;
}

/** The check-in: the lines to print, and the snapshot saved when anything changed. With `ring` (the doorbell's timer,
 *  T85) it prints nothing unless the delta rings for something newer than the PM's last turn (T202), and keeps the old
 *  snapshot meanwhile, so the quiet changes come with the next ring; when it rings, a first line names what's new (T362).
 *  `watch`: the worse watched changes' lines (T374, watchLines), first. */
export function checkin(now = Date.now(), { ring = false, watch = [] } = {}) {
  const a = readJson(FILE(), null);
  watch = [...watch];
  const b = snapshot(now, a?.alerts, watch);
  // the last one said stays known while members work or the queue's sample is old, so the same words aren't said again
  if (!b.waits && a?.waits) b.waits = a.waits;
  // the holds said ready already (T887) stay said while they are the same holds, ready or not in between
  b.canStartRung = Object.fromEntries(Object.entries(b.holdKeys).filter(([id, key]) => id in b.canStart || a?.canStartRung?.[id] === key));
  // an alarm's level stays the one it last rang at, until it rings again or clears (T887)
  for (const id of Object.keys(b.levels)) if (a && sameBand(a, b, id)) b.levels[id] = a.levels[id];
  const previous = { ...a?.publishing };
  for (const [v, x] of Object.entries(b.publishing)) {
    if (previous[v]?.pr !== x.pr) delete previous[v];
    if (x.reported && x.reported.at !== previous[v]?.reported?.at) {
      previous[v] = { ...x, ...x.reported };
    }
    // A temporary GitHub error says nothing about the last observed result.
    if (x.state === "unknown" && previous[v]) b.publishing[v] = previous[v];
  }
  for (const [br, x] of Object.entries(b.pulls ?? {})) if (x.state === "unknown" && a?.pulls?.[br]) b.pulls[br] = a.pulls[br];
  // a finished Mac run (T511) is acted on now, whatever rings, and its line comes first, untimed, so it rings (r1: the
  // first check-in's too)
  if (CONFIG.macCheck !== false) watch = [...settleMac(macRuns(undefined, STATE, now), { now }), ...watch];
  // a worse result (T374) is kept already, so its line is new once: it comes first, untimed, so it rings
  if (!a) watch.push(...publicLines({ publishing: previous }, b));
  if (!a) {
    // a notice (T822) that waited for the first check-in is shown by it, or, when it prints nothing, by the next that does
    const quiet = ring && !watch.length, told = noticeLines({}, b);
    if (quiet) { delete b.inbox[NOTICES]; delete b.waits; }
    writeJson(FILE(), b);
    if (b.waits) told.push(b.waits);
    return quiet ? [] : ring ? [newLine(watch), ...watch, ...told] : [...watch, ...told, `first check-in: snapshot saved at ${hhmm(b.at)}; the next one shows what changed`];
  }
  const stamps = new Map();
  const out = [...watch, ...delta({ ...a, publishing: previous }, b, { rung: readJson(`${STATE}/bell-rung.json`, {}) ?? {}, cleared: [].concat(readJson(`${STATE}/bell-cleared.json`, []) ?? []), holds: readJson(`${STATE}/${READY_RUNG}`, {}) ?? {} }, stamps)];
  const turn = readJson(`${STATE}/pm-turn.json`, {});
  const fresh = ring ? newSince(out, stamps, lastTurn(turn), turnBegan(turn), turn?.heard) : [];
  if ((ring && !fresh.length) || !out.length) {
    // Keep pending transitions and cleared alarms even on a quiet poll,
    // without consuming unrelated changes held for the next doorbell.
    if (JSON.stringify(a.publishing ?? {}) !== JSON.stringify(b.publishing) ||
        (!watch.length && JSON.stringify(a.alerts ?? {}) !== JSON.stringify(b.alerts))) {
      writeJson(FILE(), { ...a, alerts: watch.length ? a.alerts : b.alerts, publishing: b.publishing });
    }
    return ring ? [] : [`no change since ${hhmm(a.at)}`];
  }
  writeJson(FILE(), b);
  if (!ring) return out;
  const hints = [];
  if (fresh.some(l => /^\S+ (done|rebased): |^pr \S+: PR /.test(l))) hints.push("ringmaster guide review");
  if (fresh.some(l => /^release \S+: (?:PR |Mac run )/.test(l))) hints.push("ringmaster guide release");
  if (fresh.some(l => /^alarm: (?:PC down|PC set up but unreachable|Laptop pinned|\S+ silent\b)/i.test(l))) hints.push("ringmaster guide recovery");
  return [newLine(fresh), ...out, ...hints];
}

/** T374: the watched changes whose week is up compared and kept (core/metrics.mjs, imported only when one is due: the
 *  Stop guard imports this file); the worse ones' lines, "watch: <words>". [] when none is due, after one read of the
 *  log. */
export async function watchLines(dataDir, project, now = Date.now()) {
  if (!dueWatches(readEvents(dataDir), now).length) return [];
  const { runDueWatches, watchWords } = await import("./metrics.mjs");
  const { projectPaths } = await import("./paths.mjs");
  return (await runDueWatches(projectPaths(project), now)).filter(r => r.result === "worse").map(r => `watch: ${watchWords(r)}`);
}

/** T389: the doorbell's timer runs, tallied by UTC hour in `file` (STATE/checkin-runs.json: { "<YYYY-MM-DDTHH>": [runs,
 *  rang] }, the newest TALLY_HOURS kept). The PM's transcripts show each check-in that woke it; this shows the ones that
 *  didn't, so a quiet hour reads as "ran 6 times, rang none" rather than nothing at all (the timer down looks the same
 *  there). Never throws: the check-in has done its work. */
export const TALLY_HOURS = 14 * 24;
export function tallyRun(file, rang, now = Date.now()) {
  try {
    const t = readJson(file, {}) ?? {}, h = new Date(now).toISOString().slice(0, 13);
    const [n = 0, r = 0] = Array.isArray(t[h]) ? t[h] : [];
    t[h] = [n + 1, r + (rang ? 1 : 0)];
    const keys = Object.keys(t).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - TALLY_HOURS))) delete t[k];
    writeJson(file, t);
  } catch {}
}

if (isMain(import.meta.url) && process.argv[2] === "idle") {
  // T561: who the idle-finished watch flags now; --dry posts nothing
  needProject();
  const dry = process.argv.includes("--dry"), found = await idleWatch({ dry });
  console.log(found.length ? found.map(m => `${m.name}: ${m.run.title} (${m.branch}, pid ${m.pid})${dry ? "" : m.posted ? ": posted" : ": asked already"}`).join("\n") : "none: no member idle after its card landed or closed");
} else if (isMain(import.meta.url)) {
  needProject();
  const ring = process.argv.includes("--ring");
  const out = checkin(Date.now(), { ring, watch: await watchLines(DATA, PROJECT) });
  if (ring) tallyRun(`${STATE}/checkin-runs.json`, out.length > 0);
  if (out.length) console.log(out.join("\n"));
  // T561: a member idle after its card landed or closed gets one run item asking the designer to close it
  await idleWatch();
  // T490: flaky test files raised as one To do item, at most once a day; never fails the check-in
  try { await (await import("./flaky.mjs")).run(PROJECT, { state: process.env.HEAVY_STATE || STATE }); } catch (e) { console.error(e.message); }
  // T865: the Knowledge documents against the ledger, at most once a day; never fails the check-in
  try { (await import("./knowledge-check.mjs")).run(PROJECT); } catch (e) { console.error(`knowledge check: ${e.message}`); }
  // T936: the merge questions kept back, whose base may have been withdrawn or landed with no answer or merge after it.
  // On its own: it may ask for 20 seconds, and a check-in is cut off after 15 (core/pm-interactive.mjs), its lines lost;
  // what it says goes to STATE/kept-asks.log
  try {
    if ((await import("./kept-asks.mjs")).keptAsks().length) {
      const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW } = fs.constants, log = fs.openSync(stateFile(STATE, "kept-asks.log"), O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW);
      spawn(process.execPath, [fileURLToPath(new URL("./kept-asks.mjs", import.meta.url))], { detached: true, stdio: ["ignore", "ignore", log], env: { ...process.env, RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: STATE }, cwd: PROJECT })
        .on("error", e => console.error(`kept questions: ${e.message}`)).unref();
      fs.closeSync(log);
    }
  } catch (e) { console.error(`kept questions: ${e.message}`); }
}
