#!/usr/bin/env node
// Discovery workers (T1042): what an idea's chat asks to have made, a prototype or research, made in the background by a
// Claude of its own while the designer goes on talking. No card, branch, review or landing; its guide is
// playbook/DISCOVERY.md, its limit on what it can write is the system's (core/discovery-box.mjs).
//
// startWork puts a run in <data>/discovery.json and starts `node core/discovery.mjs run <project> <W#>` detached, as an
// answer is started. That one, outside the box:
//   waits     for one of three places over every project on this computer (takeSeat: <state root>/discovery/line/)
//   runs      Claude in the box for at most an hour, the time spent kept so a run picked up again has what is left
//   publishes the page when it ends, copied to the idea's folder as round-<n> first (core/idea-folder.mjs)
// What the worker writes is never written to, or followed through a link, from out here.
//
// stopWork ends one, whoever asks (Stop, Park, Done, Discard, Drop): the run is marked first, under the lock every write of
// its result takes, so nothing of it is published after; then everything in the box is killed and seen to be gone. When it
// isn't, that is what comes back, and the caller deletes nothing. sweepWork, before each read of the board's state, starts a
// run again whose process is gone (a restart), once if it had begun, and else says it stopped.
//
//   node core/discovery.mjs pictures …    inside the box: asks the one outside for pictures of the page, made on the PC by a
//                                         heavy job that waits behind every other (core/discovery-shoot.mjs)
//
// Easy to change: the machine config's `discovery`: { "most": 3, "minutes": 60, "model": "opus" }.
import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askerOn, withLock } from "./asker.mjs";
import { conversationLines } from "./card-chat.mjs";
import { CODE, PORT, SOCKET, boxArgs, boxProblem, claudeBinary, designersGuide, startRelay } from "./discovery-box.mjs";
import { joinsOf, topOf } from "./board/idea-joins.mjs";
import { copyPage, ideaFolder, makeIdeaFolder, roundsOf } from "./idea-folder.mjs";
import { MACHINE, projectPaths, stateFor, stateRoot } from "./paths.mjs";
import { NOTE_MAX, droppedAs, noteOf, pageRecord, previewsDir, publishPreview, published, recordPublish, titleOf } from "./previews.mjs";
import { proc } from "./proc.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";

const SELF = fileURLToPath(import.meta.url);
export const KINDS = ["prototype", "research"];
/** Pictures asked for in one round, and how much a worker's folders may hold. */
const PICTURES = 10, MOST_BYTES = 2 * 1024 ** 3;
/** How long a started run may take to claim its record before it is taken for lost. */
export const CLAIM_MS = 60_000;

/** How many at once over all projects, how long each, and the model: the machine config's, else these. */
export function limits(m = MACHINE) {
  const d = m?.discovery ?? {}, n = (v, or) => (Number.isFinite(v) && v > 0 ? v : or);
  return { most: Math.floor(n(d.most, 3)) || 1, minutes: n(d.minutes, 60), model: typeof d.model === "string" && d.model ? d.model : "opus" };
}

/* ---------------- the record ---------------- */

export const runsFile = (p) => path.join(p.data, "discovery.json");
const book = (p) => { const v = readJson(runsFile(p), null); return { n: Number.isInteger(v?.n) ? v.n : 0, runs: Array.isArray(v?.runs) ? v.runs.filter(r => r && typeof r === "object") : [] }; };
/** Every run of the project, oldest first, each with the idea it is on now (`chat`) when that isn't the one it was asked for
 *  in, whose folder it keeps (`idea`): the two were joined (T1031). */
export function runsOf(p) {
  const { runs } = book(p), joins = runs.length ? joinsOf(p) : [];
  return joins.length ? runs.map(r => { const chat = topOf(joins, r.idea); return chat === r.idea ? r : { ...r, chat }; }) : runs;
}
/** The idea one of runsOf's is on. */
export const chatOf = (r) => r.chat ?? r.idea;
/** Whether the designer dropped a run's idea, or its page alone. */
const dropped = (p, r) => !!(droppedAs(p.data, r.idea) || droppedAs(p.data, `study:${r.name}`));
/** Whether the designer's Drop of idea `idea`, or of its page `name`, is on its way (core/board/idea-drop.mjs keeps them). */
const dropping = (p, idea, name) => [].concat(readJson(path.join(stateFor(p.name), "drops.json"), []) ?? []).some(d => d?.id === idea && !d.failed && (!d.study || d.study === name));
/** Whether idea `idea` was put aside or ended after `at`, when it was asked for. */
const shutSince = (p, idea, at) => { const m = readJson(path.join(p.data, "ideas.json"), {})?.[idea]; return [m?.parked?.at, m?.done?.at].some(t => t && at && t > at); };
export const isLive = (r) => r?.state === "waiting" || r?.state === "running";
/** Changes run `id` by `fn` under the asker's lock: `fn` gives the new record, or null for no change. Returns what it gave. */
function change(p, id, fn) {
  return withLock(p, () => {
    const b = book(p), i = b.runs.findIndex(r => r.id === id), next = i < 0 ? null : fn(b.runs[i]);
    if (next) { b.runs[i] = next; writeJson(runsFile(p), b); }
    return next;
  });
}
/** A run that has ended keeps nothing of its processes. */
const ended = ({ pid, start, box, stopping, launched, full, sent, ...r }, state, extra, now = Date.now()) => ({ ...r, state, endedAt: new Date(now).toISOString(), ...extra });
/** Takes an idea's runs out of the record, or one piece's (Drop, Discard): what was asked and what it was called go with them. */
export function forgetWork(p, idea, name = "") {
  const dir = path.join(stateFor(p.name), "discovery"), piece = name && runsOf(p).find(r => r.idea === idea && r.name === name)?.piece;
  let own = []; try { own = fs.readdirSync(dir); } catch { /* none yet */ }
  // its worker's conversation, scratch and log (workDir)
  if (!name || piece) for (const d of own) if (piece ? d === `${idea}-${piece}` : d.startsWith(`${idea}-`)) fs.rmSync(path.join(dir, d), { recursive: true, force: true });
  withLock(p, () => { const b = book(p), runs = b.runs.filter(r => r.idea !== idea || (name && r.name !== name)); if (runs.length !== b.runs.length) writeJson(runsFile(p), { ...b, runs }); });
}

/** How a run is started; the tests put their own in place. */
let starter = { spawn: nodeSpawn, problem: boxProblem };
export const setWorkStarter = (to) => { starter = to ?? { spawn: nodeSpawn, problem: boxProblem }; };
const slug = (s, max = 40) => String(s).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
/** Where a piece's worker keeps its own: Claude's config and conversation, scratch, its log. */
export const workDir = (p, r) => path.join(stateFor(p.name), "discovery", `${r.idea}-${r.piece}`);

/**
 * Starts one: `idea` (the chat's id), `ask` (the message it came from), `kind`, its `title` and the designer's `words`.
 * `name`: a published page of its own to go on with, the next round by the same worker. Returns { run }, or { no } with why
 * none was started, in words for the chat. The same message never starts two; `again`: a press, which can be made again after
 * one that stopped with nothing to show. `since`: when it was asked, for a Park or Done given meanwhile. `option`: the answer's
 * option that was pressed, `on` that answer.
 */
export function startWork(p, { idea, ask, kind, title, words, name = "", since = "", again = false, on = "", option = "" }, { spawn = starter.spawn, now = Date.now(), problem = starter.problem } = {}) {
  if (!askerOn(p)) return { no: "Nothing was started: the chat's agent is off in this project." };
  if (!KINDS.includes(kind)) return { no: `Nothing was started: ${kind} isn't something a worker makes.` };
  const why = problem();
  const got = withLock(p, () => {
    if (droppedAs(p.data, idea) || dropping(p, idea, name)) return { no: "Nothing was started: this idea was dropped." };
    const b = book(p), joins = joinsOf(p), had = b.runs.findLast(r => r.ask === ask && (!name || r.name === name));
    if (had && !(again && had.state === "stopped" && !had.url)) return { run: had, old: true };
    if (shutSince(p, idea, since)) return { no: "Nothing was started: the idea was put aside meanwhile." };
    const before = name ? b.runs.findLast(r => r.name === name && topOf(joins, r.idea) === idea) : null;
    if (name && !before) return { no: "Nothing was started: that page isn't one a worker made." };
    if (before && dropped(p, before)) return { no: "Nothing was started: that page was dropped." };
    if (before && isLive(before)) return { no: "Its next round is already being made." };
    let piece = before?.piece, page = before?.name;
    if (!before) {
      const base = slug(title) || kind, taken = new Set(b.runs.filter(r => r.idea === idea).map(r => r.piece));
      const called = (x) => `${slug(p.name, 30) || "project"}-${idea.toLowerCase()}-${x}`;
      piece = base;
      for (let i = 2; taken.has(piece) || published(called(piece)) || pageRecord(called(piece)) || droppedAs(p.data, `study:${called(piece)}`); i++) piece = `${base}-${i}`;
      page = called(piece);
    }
    const run = {
      id: `W${b.n + 1}`, idea: before?.idea ?? idea, ask, kind: before?.kind ?? kind, title: String(before?.title ?? title).replace(/\s+/g, " ").trim().slice(0, 120), words: String(words).slice(0, 20_000), piece, name: page,
      round: (b.runs.findLast(r => r.name === page && r.url)?.round ?? 0) + 1, state: "waiting", at: new Date(now).toISOString(), launched: now,
      ...(before?.session ? { session: before.session } : {}), ...(option ? { on, option } : {}), ...(inLine() >= limits().most ? { full: limits().most } : {}),
    };
    if (why) Object.assign(run, ended(run, "stopped", { why }, now)), delete run.launched, delete run.full;
    writeJson(runsFile(p), { n: b.n + 1, runs: [...b.runs, run] });
    return { run };
  });
  if (got.run && !got.old && isLive(got.run)) launch(p, got.run, spawn, now);
  return got.no ? { no: got.no } : { run: got.run };
}

/** Detached, in a scope of its own when the board is a service, as an answer is (core/asker.mjs launch). */
function launch(p, run, spawn, now) {
  const args = [SELF, "run", p.project, run.id];
  const options = { detached: true, stdio: "ignore", env: { ...process.env, RINGMASTER_PROJECT: p.project, RINGMASTER_STATE: stateFor(p.name) } };
  const go = (bin, argv) => { const c = spawn(bin, argv, options); c.on?.("error", e => logLine(p, `${run.id}: ${e.message}`)); c.unref?.(); return c; };
  const scoped = process.env.INVOCATION_ID && (process.env.PATH ?? "").split(":").some(d => { try { fs.accessSync(path.join(d || "/nowhere", "systemd-run"), fs.constants.X_OK); return true; } catch { return false; } });
  if (!scoped) return go(process.execPath, args);
  const c = go("systemd-run", ["--user", "--scope", "--unit", `ringmaster-${slug(p.name) || "project"}-discovery-${run.id}-${now}`, "--", process.execPath, ...args]);
  c.once?.("close", () => { const r = runsOf(p).find(x => x.id === run.id); if (isLive(r) && !r.pid && r.launched === run.launched) go(process.execPath, args); });
}
function logLine(p, line) {
  try { const d = path.join(stateFor(p.name), "discovery"); fs.mkdirSync(d, { recursive: true }); fs.appendFileSync(path.join(d, "discovery.log"), `${new Date().toISOString()} ${line}\n`); } catch {}
}

/* ---------------- stopping, and what a restart left ---------------- */

/** Whether process `pid`, started at `start`, is gone (another may have its number since). */
function gone(pid, start) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return true;
  const live = proc.info(pid);
  if (live) return live.state === "Z" || Boolean(start && live.start && String(live.start) !== String(start));
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === "ESRCH"; }
}
/** The way out of the box of the keeper with process `pid`; one that was killed leaves the file behind. */
const socketOf = (p, r, pid) => path.join(process.env.XDG_RUNTIME_DIR && fs.existsSync(process.env.XDG_RUNTIME_DIR) ? process.env.XDG_RUNTIME_DIR : workDir(p, r), `rm-discovery-${pid}.sock`);
const processes = (r) => [[r.pid, r.start], [r.box?.pid, r.box?.start], [r.box?.inner, r.box?.innerStart]].filter(([pid]) => pid);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** What a killed picture job had sent to the PC goes from there too: by heavy itself, on its own, so nobody waits for it. */
function unsend(p, name, spawn = starter.spawn) {
  if (!name) return;
  const c = spawn(process.execPath, [path.join(CODE, "core/heavy.mjs"), "--unsend", name], { cwd: p.project, detached: true, stdio: "ignore", env: { ...process.env, RINGMASTER_PROJECT: p.project } });
  c.on?.("error", e => logLine(p, `${name} may still be on the PC: ${e.message}`)); c.unref?.();
}

/** Stops run `id` and sees it gone. Returns "" (also when it had ended), or why it couldn't be, in words. */
export function stopWork(p, id, why, { kill = (pid, s) => process.kill(pid, s), waitMs = 5000 } = {}) {
  // marked under the lock first: a result on its way is refused from here on (finish)
  const r = change(p, id, x => (isLive(x) ? { ...x, stopping: true } : null));
  if (!r) return "";
  const hit = (pid) => { try { kill(pid, "SIGKILL"); } catch {} };
  const until = Date.now() + waitMs;
  // the inner one is the box's first process: the system ends every other in there before it goes itself
  for (const [pid, start] of processes(r)) if (!gone(pid, start)) { if (pid === r.pid) hit(-pid); hit(pid); }
  let left = processes(r);
  while ((left = left.filter(([pid, start]) => !gone(pid, start))).length && Date.now() < until) pause(25);
  if (left.length) {
    change(p, id, x => { if (!isLive(x)) return null; const { stopping, ...y } = x; return y; });
    logLine(p, `${id}: couldn't be stopped (process ${left.map(([pid]) => pid).join(", ")} is still there)`);
    return `“${r.title}” is still being made and couldn't be stopped`;
  }
  leaveLine(p, id);
  if (r.pid) fs.rmSync(socketOf(p, r, r.pid), { force: true });
  unsend(p, r.sent);
  change(p, id, x => (isLive(x) ? ended(x, "stopped", { why, pressed: true }) : null));
  logLine(p, `${id}: stopped (${why})`);
  return "";
}
/** Stops everything being made for `idea`, or its page `name` alone. Returns "" or the first that couldn't be. */
export function stopFor(p, idea, why, { name = "", ...how } = {}) {
  for (const r of runsOf(p)) if ((r.idea === idea || chatOf(r) === idea) && isLive(r) && (!name || r.name === name)) { const no = stopWork(p, r.id, why, how); if (no) return no; }
  return "";
}

/** Goes on with, or ends, each run whose process is gone. */
export function sweepWork(p, { spawn = starter.spawn, now = Date.now() } = {}) {
  for (const seen of runsOf(p)) {
    const lost = (r) => isLive(r) && (r.pid ? gone(r.pid, r.start) : now - (r.launched ?? 0) > CLAIM_MS);
    if (!lost(seen)) continue;
    // a box outlives its keeper only for the moment the system takes to end it
    if (processes(seen).some(([pid, start]) => !gone(pid, start))) continue;
    if (seen.pid) fs.rmSync(socketOf(p, seen, seen.pid), { force: true });
    unsend(p, seen.sent, spawn);
    const next = change(p, seen.id, r => {
      if (!lost(r)) return null;
      const { pid, start, box, stopping, sent, ...rest } = r;
      // a stop that was cut off was still a stop
      if (stopping || dropped(p, r)) return ended(r, "stopped", { why: "It was stopped.", pressed: true }, now);
      if (r.state === "running" && r.tries) return ended(r, "stopped", { why: "The computer or Ringmaster restarted while it was made, twice. Ask again to have it made." }, now);
      return { ...rest, launched: now, ...(r.state === "running" ? { tries: 1 } : {}) };
    });
    if (next && isLive(next)) { logLine(p, `${next.id}: its process was gone; started again`); launch(p, next, spawn, now); } else if (next) leaveLine(p, next.id);
  }
}

/* ---------------- the places, over all projects ---------------- */

const lineDir = () => path.join(stateRoot(), "discovery", "line");
const seatName = (p, run) => `${Date.parse(run.at)}-${slug(p.name) || "project"}-${run.id}.json`;
function withLine(fn) {
  const lock = `${lineDir()}.lock`;
  fs.mkdirSync(lineDir(), { recursive: true });
  for (const until = Date.now() + 10_000; ;) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) { fs.rmdirSync(lock); continue; } } catch {}
      if (Date.now() > until) throw new Error("the discovery workers' line is held");
      pause(50);
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch {} }
}
/** A place for `name` ({ pid, start }: its keeper), or false: the oldest waiting one gets the next that is free. One whose
 *  process is gone holds none. */
export function takeSeat(name, me, most) {
  return withLine(() => {
    const at = (n) => path.join(lineDir(), n), mine = readJson(at(name), null);
    if (mine?.seat && mine.pid === me.pid) return true;
    writeJson(at(name), { ...me, seat: false });
    const all = fs.readdirSync(lineDir()).filter(n => /^\d+-.*\.json$/.test(n)).map(n => ({ n, ...readJson(at(n), {}) }))
      .filter(e => { if (!gone(e.pid, e.start)) return true; fs.rmSync(at(e.n), { force: true }); return false; });
    const next = all.filter(e => !e.seat).sort((a, b) => parseInt(a.n) - parseInt(b.n) || a.n.localeCompare(b.n))[0];
    if (all.filter(e => e.seat).length >= most || next?.n !== name) return false;
    writeJson(at(name), { ...me, seat: true });
    return true;
  });
}
/** How many have a place or wait for one, over all projects. */
function inLine() {
  let all = []; try { all = fs.readdirSync(lineDir()); } catch { /* none yet */ }
  return all.filter(n => n.endsWith(".json")).map(n => readJson(path.join(lineDir(), n), {})).filter(e => !gone(e?.pid, e?.start)).length;
}
function leaveLine(p, id) {
  const r = runsOf(p).find(x => x.id === id);
  if (r) try { fs.rmSync(path.join(lineDir(), seatName(p, r)), { force: true }); } catch {}
}

/* ---------------- the one that keeps a run ---------------- */

/** The last `Note:` line of what it said, the line the chat shows beside the page. */
export const noteIn = (text) => noteOf([...String(text ?? "").matchAll(/^[\s>*_-]*note[*_]*[ \t]*:[*_ \t]*(.+)$/gim)].at(-1)?.[1]?.replace(/[*_]+$/, "") ?? "").slice(0, NOTE_MAX);

/** What the first turn is told. The chat is there to be read; only what the designer asked is an instruction. */
export function firstPrompt(p, run, { folder, others = [], guide = "" }) {
  let said = conversationLines(p, topOf(joinsOf(p), run.idea)).map(l => `${l.who === "you" ? "The designer" : l.who === "conclusion" ? "What was settled" : "The agent"}: ${l.full ?? l.text}`).join("\n\n");
  if (said.length > 30_000) said = `(earlier turns left out)\n\n${said.slice(-30_000)}`;
  return [
    `Make ${run.kind === "research" ? "research" : "a prototype"} for an idea in the project ${p.name}: “${run.title}”.`,
    `What the designer asked for, in their words:\n\n${run.words}`,
    `Your folder, where you are now: ${folder}\nThe project: ${p.project}\nIts data folder: ${p.data}\nWhat build workers follow: ${path.join(CODE, "playbook/MEMBER.md")}`,
    others.length ? `Made for this idea before:\n${others.map(o => `- ${o.title}: ${o.path}`).join("\n")}` : "",
    guide ? `The idea's build guide as it stands: ${guide}` : "",
    said ? `The chat so far, to read:\n\n<chat>\n${said.replaceAll("</chat>", "")}\n</chat>` : "",
  ].filter(Boolean).join("\n\n");
}
export const roundPrompt = (run) => `The designer looked at round ${run.round - 1} of “${run.title}” and wants round ${run.round}. Your folder is as you left it. What they said, in their words:\n\n${run.words}`;
const AGAIN = "You ended without a page to show: there must be an index.html in your folder that opens. Go on from what is there, and end as the guide says.";
const PICKED_UP = "You were cut off: the computer or Ringmaster restarted. Your folder is as you left it. Go on from there, and end as the guide says.";

/** Everything a folder holds in bytes, links not followed; stops counting past `most`. */
function sizeOf(dir, most = Infinity) {
  let n = 0;
  const walk = (d) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch {} for (const e of es) { if (n > most) return; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else try { n += fs.lstatSync(f).size; } catch {} } };
  walk(dir);
  return n;
}

/** Whether copyPage of `page` would give what `round` holds: the same files, each the same. */
export function samePage(page, round) {
  const files = (at) => fs.readdirSync(at, { withFileTypes: true, recursive: true }).filter(f => f.isFile()).map(f => path.relative(at, path.join(f.parentPath, f.name))).filter(f => !f.split("/").some(x => x.startsWith("."))).sort();
  try {
    const a = files(page), b = files(round);
    return a.length === b.length && a.every((f, i) => f === b[i] && fs.statSync(path.join(page, f)).size === fs.statSync(path.join(round, f)).size && fs.readFileSync(path.join(page, f)).equals(fs.readFileSync(path.join(round, f))));
  } catch { return false; }
}

/** What a run that was cut off has to show, from its `page` and the `round` shown before it ("" with none): { show, says }. */
export function hadBy(page, round = "") {
  if (!madeAt(page)) return { show: false, says: "It had no page to show yet." };
  return round && samePage(page, round) ? { show: false, says: "It had changed nothing yet, so the page is as it was." } : { show: true, says: "This is what it had by then." };
}
const madeAt = (page) => fs.lstatSync(path.join(page, "index.html"), { throwIfNoEntry: false })?.isFile() === true;

/** The time worked, `ms` more: a gap between two ticks this long is the computer asleep, and isn't counted. */
export const worked = (spent, ms) => spent + (ms > 0 && ms < 90_000 ? ms : 0);

async function keep(project, id) {
  const p = projectPaths(project), me = { pid: process.pid, start: proc.start(process.pid) };
  const log = (l) => logLine(p, `${id}: ${l}`);
  // one keeper: a late starter finds another's process there
  const run = change(p, id, r => (isLive(r) && !r.stopping && (!r.pid || gone(r.pid, r.start)) ? { ...r, ...me } : null));
  if (!run) return;
  let box = null, end = "";
  const mine = () => { const r = runsOf(p).find(x => x.id === id); return !!r && r.pid === me.pid && isLive(r) && !r.stopping && !dropped(p, r); };
  for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => { log(`ended by ${s}`); try { box?.kill("SIGKILL"); } catch {} process.exit(143); });
  const { most, minutes, model } = limits(), dir = workDir(p, run), at = (n) => path.join(dir, n);
  const seat = seatName(p, run);
  let relay = null, shooter = null, shots = null, over = false; // (the picture job on its way, and its end; whether anyone still waits for it)
  try {
    for (let told = false; !takeSeat(seat, me, most); told = true) { if (!told) change(p, id, r => ({ ...r, full: most })); if (!mine()) return; await new Promise(ok => setTimeout(ok, 2000)); }
    const picked = run.state === "running", spentFile = at("spent.json"), had = readJson(spentFile, null);
    let spent = picked && had?.id === id ? Number(had.ms) || 0 : 0;
    if (!change(p, id, r => (r.pid === me.pid && !r.stopping ? { ...(({ full: _, ...x }) => x)(r), state: "running", startedAt: r.startedAt ?? new Date().toISOString() } : null))) return;
    const piece = makeIdeaFolder(p, run.idea, run.piece), page = path.join(piece, "page"), made = () => madeAt(page);
    let session = run.session, got = null, cost = 0; // what its conversation has cost so far, every round of it: a resumed one says the whole
    for (const d of [page, at("config"), at("pictures"), at("keep")]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    if (!picked) {
      fs.rmSync(at("scratch"), { recursive: true, force: true }); fs.rmSync(at("pictures"), { recursive: true, force: true }); fs.mkdirSync(at("pictures"), { mode: 0o700 });
      fs.appendFileSync(path.join(piece, "asked.md"), `## Round ${run.round}, ${run.at.slice(0, 10)}\n\n${run.words}\n\n`);
    }
    // settings of its own making would change its next round's tools: the box holds either way
    for (const f of [path.join(page, ".claude"), at("config/settings.json"), at("config/settings.local.json"), at("config/CLAUDE.md")]) fs.rmSync(f, { recursive: true, force: true });
    const guide = designersGuide();
    if (guide) fs.copyFileSync(guide, at("config/CLAUDE.md"));

    const claude = claudeBinary();
    if (!claude) return finish("stopped", "Claude Code isn't installed on this computer, or couldn't be found.");
    const socket = socketOf(p, run, process.pid);
    relay = await startRelay({ socket, search: run.kind === "research", log });
    // (the idea's build guide is in the data folder, or outside the project when that has no repo of its own)
    const buildGuide = path.join(path.dirname(piece), "guide.md"), guided = fs.lstatSync(buildGuide, { throwIfNoEntry: false })?.isFile() === true;
    const node = fs.realpathSync(process.execPath), read = [p.project, p.data, CODE, claude, node, at("pictures"), ...(guided ? [buildGuide] : []), ...(fs.existsSync(previewsDir()) ? [previewsDir()] : [])];
    // a folder in another read one is there already
    const reads = read.map(r => fs.realpathSync(r)).filter((r, i, all) => !r.startsWith("/usr/") && !all.some((o, j) => j !== i && (r.startsWith(o + "/") || (o === r && j < i))));
    const tools = ["Bash", "Read", "Edit", "Write", "Grep", "Glob", ...(run.kind === "research" ? ["WebSearch"] : [])].join(",");
    const env = {
      PATH: [...(node.startsWith("/usr/") ? [] : [path.dirname(node)]), "/usr/local/bin", "/usr/bin"].join(":"), CLAUDE_CONFIG_DIR: at("config"), TMPDIR: at("scratch"),
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}`, CLAUDE_CODE_OAUTH_TOKEN: "none-in-here", DISABLE_TELEMETRY: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1",
      RINGMASTER_DISCOVERY: "1", RINGMASTER_CODE: CODE, RINGMASTER_PROJECT: p.project, RINGMASTER_DISCOVERY_PAGE: page, RINGMASTER_DISCOVERY_PICTURES: at("pictures"),
    };

    const turn = (prompt, resume, session) => new Promise(done => {
      const args = boxArgs({
        write: [page, at("scratch"), at("config")], read: reads, home: os.homedir(), socket, keep: at("keep"), env,
        command: [node, path.join(CODE, "core/discovery-box.mjs"), "inner", String(PORT), SOCKET, "--", claude, "-p", "--model", model, "--permission-mode", "dontAsk", "--tools", tools, "--allowedTools", tools, "--strict-mcp-config",
          "--settings", path.join(CODE, "core/settings/discovery-settings.json"), "--append-system-prompt-file", path.join(CODE, "playbook/DISCOVERY.md"), "--add-dir", p.project, ...(resume ? ["--resume", session] : ["--session-id", session]),
          "--output-format", "stream-json", "--verbose", "--", prompt],
      });
      const c = nodeSpawn("bwrap", ["--info-fd", "3", ...args], { stdio: ["ignore", "pipe", "pipe", "pipe"], env: { PATH: process.env.PATH } });
      box = c;
      let info = "", rest = "", err = "", result = null, spoke = false;
      const out = fs.createWriteStream(at("log.jsonl"), { flags: "a", mode: 0o600 });
      out.on("error", () => {});
      if (!change(p, id, r => (r.pid === me.pid && !r.stopping ? { ...r, session, box: { pid: c.pid, start: proc.start(c.pid) } } : null))) c.kill("SIGKILL");
      c.stdio[3].setEncoding("utf8").on("data", t => {
        info += t;
        let inner; try { inner = JSON.parse(info)["child-pid"]; } catch { return; }
        if (!change(p, id, r => (r.pid === me.pid && r.box ? { ...r, box: { ...r.box, inner, innerStart: proc.start(inner) } } : null))) c.kill("SIGKILL");
      }).on("error", () => {});
      c.stdout.setEncoding("utf8").on("data", t => {
        out.write(t);
        const lines = (rest + t).split("\n"); rest = lines.pop().slice(-(16 << 20));
        for (const l of lines) { let m; try { m = JSON.parse(l); } catch { continue; } if (m?.type === "assistant") spoke = true; if (m?.type === "result") result = m; }
      });
      c.stderr.setEncoding("utf8").on("data", t => { err = (err + t).slice(-4000); });
      let ticks = 0, last = Date.now();
      const count = () => { const now = Date.now(); spent = worked(spent, now - last); last = now; };
      const clock = setInterval(() => {
        count();
        if (ticks++ % 5 === 0) { try { writeJson(spentFile, { id, ms: spent }); } catch {} if (!mine()) end = "stopped"; }
        if (ticks % 30 === 0 && sizeOf(page, MOST_BYTES) + sizeOf(at("scratch"), MOST_BYTES) > MOST_BYTES) end ||= "size";
        if (spent >= minutes * 60_000) end ||= "hour";
        if (end) c.kill("SIGKILL"); else pictures(spent);
      }, 1000);
      c.once("error", e => { err = e.message; });
      c.once("close", code => { clearInterval(clock); out.end(); count(); box = null; done({ code, result, spoke, err: err.trim().split("\n").at(-1) }); });
    });

    // its pictures: asked for in its scratch folder, made outside, handed back in a folder it can only read
    let shot = 0, shooting = false;
    for (const d of fs.readdirSync(dir)) if (d.startsWith("shoot-")) fs.rmSync(at(d), { recursive: true, force: true });
    const pictures = (ms) => {
      if (shooting) return;
      const ask = readAsk(at("scratch/pictures.json"));
      if (!ask || ask.n <= shot) return;
      shot = ask.n; shooting = true;
      shots = shoot(p, run, { ask, page, dir, job: c => { shooter = c; }, wanted: () => !over, no: shot > PICTURES ? `That was the last of ${PICTURES} in this round.` : "", waitS: Math.max(60, Math.floor((minutes * 60_000 - ms) / 1000)) })
        .catch(e => ({ why: String(e.message ?? e) })).then(got => { if (!over) try { writeJson(at(`pictures/${ask.n}.json`), got); } catch {} shooting = false; });
    };
    for (const f of fs.readdirSync(at("pictures"))) shot = Math.max(shot, parseInt(f) || 0);

    const whole = () => {
      const chat = topOf(joinsOf(p), run.idea), others = runsOf(p).filter(r => chatOf(r) === chat && r.url && r.name !== run.name).filter((r, i, all) => all.findLastIndex(x => x.name === r.name) === i).map(r => ({ title: r.title, path: path.join(previewsDir(), r.name) }));
      return firstPrompt(p, run, { folder: page, others, guide: guided ? buildGuide : "" }) + (run.round > 1 ? `\n\n${roundPrompt(run)}` : "");
    };
    const go = async (prompt, resume) => { got = await turn(prompt, resume, session); cost = Number(got.result?.total_cost_usd) || cost; };
    if (session) await go(picked ? PICKED_UP : roundPrompt(run), true);
    // no conversation to go on with (its folder was cleared, or it never began): a new one, told everything
    if (!end && (!session || (!got.spoke && got.code !== 0))) { session = crypto.randomUUID(); await go(whole(), false); }
    if (!end && got.result && !got.result.is_error && !made()) await go(AGAIN, true);
    // pictures nobody waits for any more: heavy stops the job, and takes what it sent off the PC, while this goes on
    over = true; shooter?.kill("SIGTERM");
    log(`ended: ${end || `exit ${got.code}`}, ${Math.round(spent / 1000)} s, $${cost.toFixed(2)}${got.err ? ` (${got.err})` : ""}`);

    const said = String(got.result?.result ?? ""), note = noteIn(said);
    if (end === "stopped") return;
    if (end === "hour") return finish("stopped", `It reached its ${minutes === 60 ? "hour" : `${minutes} minutes`}.`, note);
    if (end === "size") return finish("stopped", "It wrote more than its folder may hold.", note);
    if (!got.result || got.result.is_error) return finish("stopped", `Claude stopped: ${(said || got.err || `exit ${got.code}`).split("\n")[0].slice(0, 300).replace(/[.\s]*$/, ".")}`, note);
    return made() ? finish("done", "", note) : finish("stopped", "It ended by itself.", note);

    /** The run's end, all of it under the lock a stop and a Drop take first: copied to its round, published, recorded. One
     *  that was cut off says what it had: a page, none yet, or the round before's as it was, which isn't shown as a new one;
     *  one too big for its folder isn't shown. */
    function finish(state, why, note = "") {
      const done = change(p, id, r => {
        if (r.pid !== me.pid || !isLive(r) || r.stopping || dropped(p, r)) return null;
        let url = "", title = r.title;
        const to = path.join(piece, `round-${r.round}`), last = runsOf(p).findLast(x => x.name === r.name && x.url && x.round < r.round);
        const had = end === "size" ? { show: false } : state === "done" ? { show: true } : hadBy(page, last && path.join(piece, `round-${last.round}`));
        if (had.says) why += ` ${had.says}`;
        if (had.show) try {
          copyPage(page, to);
          url = publishPreview(r.name, to, { study: true, idea: r.idea });
          recordPublish(r.name, { project: p.name, idea: r.idea, research: r.kind === "research", study: true, note });
          title = titleOf(fs.readFileSync(path.join(to, "index.html"), "utf8")) || title;
        } catch (e) { log(`not published: ${e.stack ?? e}`); url = ""; state = "stopped"; why = `Its page couldn't be shown: ${String(e.message ?? e).split("\n")[0]}`; }
        return ended(r, state, { title: title.slice(0, 120), ...(why ? { why } : {}), ...(url ? { url } : {}), ...(note ? { note } : {}), cost: Math.round(cost * 100) / 100 });
      });
      log(done ? `${done.state}${done.url ? `, round ${done.round} published` : ""}` : "its result was refused: it was stopped or its idea dropped");
    }
  } catch (e) {
    log(String(e.stack ?? e));
    change(p, id, r => (r.pid === me.pid && isLive(r) && !r.stopping ? ended(r, "stopped", { why: `It couldn't go on: ${String(e.message ?? e).split("\n")[0].slice(0, 300)}` }) : null));
  } finally {
    try { box?.kill("SIGKILL"); } catch {}
    relay?.close();
    fs.rmSync(path.join(lineDir(), seat), { force: true });
    over = true;
    if (shooter) {
      shooter.kill("SIGTERM"); await shots;
      // discarded or dropped meanwhile: nothing of its folder is made again
      if (!runsOf(p).some(r => r.name === run.name)) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

/* ---------------- pictures of its page, on the PC ---------------- */

/** What the worker asked pictures of, or null. Its folder is its own, so the file is opened as nothing but a small plain
 *  one, and only numbers, switches and a page's name are taken from it. */
export function readAsk(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const s = fs.fstatSync(fd);
    if (!s.isFile() || s.size > 2000) return null;
    const j = JSON.parse(fs.readFileSync(fd, "utf8"));
    const wide = (Array.isArray(j.wide) ? j.wide : []).filter(w => Number.isInteger(w) && w >= 280 && w <= 2560).slice(0, 3), page = String(j.file ?? "index.html");
    if (!Number.isInteger(j.n) || j.n < 1 || !/^[\w][\w./-]{0,200}\.html$/.test(page) || page.includes("..")) return null;
    return { n: j.n, file: page, wide: wide.length ? wide : [1440, 390], dark: j.dark === true, full: j.full === true };
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
/** The page packed for the PC, in a small box of its own that holds nothing but the page: the worker can put a link in
 *  place of a file at any moment, and from there none leads anywhere. */
export function packPage(page, to) {
  const fd = fs.openSync(to, "w", 0o600);
  try {
    const link = ["bin", "lib", "lib64", "sbin"].flatMap(d => { try { return ["--symlink", fs.readlinkSync(`/${d}`), `/${d}`]; } catch { return ["--ro-bind-try", `/${d}`, `/${d}`]; } });
    const r = spawnSync("bwrap", ["--unshare-all", "--die-with-parent", "--clearenv", "--setenv", "PATH", "/usr/bin", "--ro-bind", "/usr", "/usr", ...link, "--ro-bind", page, "/page", "--proc", "/proc", "--dev", "/dev", "--chdir", "/page", "--",
      "/bin/sh", "-c", "find . -name '.?*' -prune -o -type f -print0 | tar --null --no-recursion --hard-dereference -T - -cf -"], { stdio: ["ignore", fd, "pipe"], timeout: 60_000 });
    if (r.status !== 0) throw new Error(`the page couldn't be packed: ${String(r.stderr ?? "").trim().split("\n").at(-1) || r.error?.message || `exit ${r.status}`}`);
    if (fs.fstatSync(fd).size > 200 * 1024 ** 2) throw new Error("the page is over 200 MB: too large to take pictures of");
  } finally { fs.closeSync(fd); }
}
async function shoot(p, run, { ask, page, dir, no, waitS, job, wanted }) {
  if (no) return { why: no };
  // a folder of this job's own, its pictures moved to the worker's once they are all there: a job that is stopped late leaves
  // nothing among the next round's
  const own = path.join(dir, `shoot-${run.id}-${ask.n}`), send = path.join(own, "in"), out = path.join(own, "out"), to = path.join(dir, "pictures", String(ask.n));
  const sent = `.heavy-seed-${crypto.randomBytes(12).toString("hex")}`, note = (sent) => change(p, run.id, r => (isLive(r) && r.pid === process.pid ? { ...(({ sent: _, ...x }) => x)(r), ...(sent ? { sent } : {}) } : null));
  fs.rmSync(own, { recursive: true, force: true }); for (const d of [send, out]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  try {
    packPage(page, path.join(send, "page.tar"));
    writeJson(path.join(send, "ask.json"), ask);
    fs.copyFileSync(path.join(CODE, "core/discovery-shoot.mjs"), path.join(send, "shoot.mjs"));
    const { HEAVY_RESULT, HEAVY_ENV, HEAVY_COMMIT, ...env } = process.env;
    // in this one's process group, so a stop ends it too; its link to the PC ending stops the job there. What it sends there
    // has its name in the record first, for a stop to take away (unsend)
    if (!note(sent)) return { why: "It was stopped." };
    const r = await new Promise(ok => {
      let said = "";
      const c = nodeSpawn(process.execPath, [path.join(CODE, "core/heavy.mjs"), `discovery-${run.id}`, "--kind", "capture", "--on", "pc", "--behind", "--in", send, "--out", out, "--limit", "5", "sh", "-c", 'node "$HEAVY_IN/shoot.mjs"'],
        { cwd: p.project, stdio: ["ignore", "pipe", "pipe"], env: { ...env, HEAVY_BRANCH: "", HEAVY_WAIT: String(waitS), HEAVY_SENT: sent, HEAVY_RECOVERY_MS: "1", RINGMASTER_PROJECT: p.project } });
      job(c);
      for (const s of [c.stdout, c.stderr]) s.setEncoding("utf8").on("data", t => { said = (said + t).slice(-8000); });
      c.once("error", e => ok({ code: 1, said: e.message }));
      c.once("close", code => ok({ code, said }));
    });
    job(null);
    if (!wanted()) return { why: "Its round is over." };
    if (r.code === 0) { fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(out, to); }
    const files = r.code !== 0 ? [] : fs.readdirSync(to).filter(f => /^\d+-(light|dark)\.png$/.test(f)).map(f => path.join(to, f));
    if (r.code !== 0 || !files.length) { logLine(p, `${run.id}: no pictures (exit ${r.code}): ${r.said.trim().split("\n").slice(-3).join(" / ")}`); return { why: r.code === 75 ? "The PC didn't take it: it isn't answering, or it stayed busy." : `No pictures were taken (exit ${r.code}).` }; }
    return { files, errors: readJson(path.join(to, "said.json"), {}).errors ?? [] };
  } finally { note(""); fs.rmSync(own, { recursive: true, force: true }); }
}
/** The worker's side of it, inside the box. */
async function askPictures(argv) {
  const out = process.env.RINGMASTER_DISCOVERY_PICTURES, tmp = process.env.TMPDIR;
  if (process.env.RINGMASTER_DISCOVERY !== "1" || !out || !tmp) { console.error("this is a discovery worker's own command"); process.exit(2); }
  const flag = (n) => argv.includes(n), wide = argv.includes("--wide") ? argv[argv.indexOf("--wide") + 1] : "";
  const file = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--wide") ?? "index.html", asked = path.join(tmp, "pictures.json");
  const wait = argv.includes("--wait") ? Number(readJson(asked, {}).n) : 0;
  const n = wait || Math.max(Number(readJson(asked, {}).n) || 0, 0, ...fs.readdirSync(out).map(f => parseInt(f) || 0)) + 1;
  if (!wait) {
    writeJson(asked, { n, file, wide: String(wide).split(",").filter(Boolean).map(Number), dark: flag("--dark"), full: flag("--full") });
    if (!readAsk(asked)) { console.error("usage: pictures [page.html] [--wide 1440,390] [--dark] [--full], the page a file in your folder, widths 280 to 2560"); process.exit(2); }
  }
  for (const until = Date.now() + 9.5 * 60_000; Date.now() < until; await new Promise(ok => setTimeout(ok, 1000))) {
    const r = readJson(path.join(out, `${n}.json`), null);
    if (!r) continue;
    if (r.why) { console.log(r.why); process.exit(1); }
    console.log([...r.files, ...(r.errors.length ? ["The page's own errors:", ...r.errors.map(e => `- ${e}`)] : ["The page gave no errors."])].join("\n"));
    return;
  }
  console.log("Still waiting for the PC: it is behind the build workers' jobs. Go on, and ask again with `pictures --wait`.");
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "pictures") return askPictures(rest);
  if (cmd !== "run" || rest.length !== 2) { console.error("usage: node core/discovery.mjs run <project> <W#> | pictures [page.html] [--wide 1440,390] [--dark] [--full]"); process.exit(2); }
  await keep(rest[0], rest[1]);
  process.exit(0);
}
if (isMain(import.meta.url)) main();
