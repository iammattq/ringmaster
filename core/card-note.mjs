// The card chat's line to the builder (T452, D-T447g, D-T447h): Send note, Wake and Stop on a card. The host only drafts
// (`Note for the builder:`, core/card-chat.mjs draftOf); the designer sends, and this delivers by the builder's state.
// The PM is never in the delivery path; it gets one bell line for every note (a plain note in its digest, a scope change
// or a note on work in its review ringing).
//
//   Codex     a live launcher queues a targeted note. The matching hook marks it sent, including after a PC job.
//             An exited worker takes held notes on an explicit resume of the recorded thread.
//   working   its Claude runs mid-turn on this card: `ringmaster reply <member> <note>`, its hook shows it on its next
//             tool call; the note is `sent`
//   idle      its Claude runs, between turns: the note is `held` (a reply would wake it through its mailbox within ~3 s,
//             mailbox/hooks/register.ts, and a wake costs: the board shows the price); Wake sends the held notes
//   exited    its Claude has ended (a pool member exits at done): `held`; Wake resumes its conversation for the card's
//             branch (`reply --wake`); a `reply --back` on the branch folds them in too (core/reply.mjs)
//   none      no member yet, or its work is merged: the note stays on the card (`card`) for the brief
// A done card not merged yet (the PM's review runs) sends the note to the PM instead (`pm`), ringing, and refuses Wake.
//
// Whether a Claude runs is read from its process (its session file, its slot's pid), never from watch.json (T428); whether
// it is mid-turn from Claude Code's own status in that session file ("idle" between turns; "busy", "shell" or any other mid-turn; T348's), else
// from its transcript: a turn ends with a `turn_duration` line (or an interrupt).
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLAUDE_PROJECTS, stateFor } from "./paths.mjs";
import { readJson, updateJson } from "./queue-lib.mjs";
import { supersededAts } from "./stop-relay.mjs";
import { inTree, liveSessions } from "./sessions.mjs";
import { droppedAs } from "./previews.mjs";
import { proc } from "./proc.mjs";
import { PRICES } from "./stats.mjs";
import { lastContext, tail } from "./transcript.mjs";
import { CARD_ID, appendLine, memberOf, onBoard, placeOf, thread, updateLines } from "./card-chat.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** A wake under this long after the transcript's last line reads the cache; past it the context is written again. */
export const WARM_MIN = 60;
/** The output a wake is priced with. */
export const WAKE_OUTPUT = 2000;
/** The share of a cold wake's context written to the cache again: the shared start of the builder's context stays cached
 *  (T456 measured 0.72 on 20 Opus cold wakes, middle half 0.67-0.79; the PM's note: multiply by 0.7). */
export const COLD_REWRITE = 0.7;
/** How much of a note the PM's bell line carries. */
export const BELL_TEXT = 200;
const MODEL = "claude-opus-5-5";

const jsonLines = (f) => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const transcripts = (tree, projects) => path.join(projects, path.resolve(tree).replace(/[^A-Za-z0-9]/g, "-"));

/** The newest transcript in a worktree's folder (the live session's), or "". */
export function newestTranscript(tree, projects = CLAUDE_PROJECTS) {
  const d = transcripts(tree, projects);
  let best = { f: "", at: 0 };
  try { for (const f of fs.readdirSync(d)) if (f.endsWith(".jsonl")) { const at = fs.statSync(path.join(d, f)).mtimeMs; if (at > best.at) best = { f: path.join(d, f), at }; } } catch {}
  return best.f;
}

/** Whether a transcript's last turn is still running: its newest conversation line (user or assistant, not a sub-agent's)
 *  comes after its newest `turn_duration`, and isn't an interrupt. false when it can't be read. */
export function turnOpen(file) { return file ? cached("open", file, () => turnOpenRead(file)) : false; }
function turnOpenRead(file) {
  for (const line of tail(file).reverse()) {
    if (!line.includes('"type":"system"') && !line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.isSidechain) continue;
    if (j.type === "system") { if (j.subtype === "turn_duration") return false; continue; }
    if (j.type !== "user" && j.type !== "assistant") continue;
    const c = j.message?.content;
    const said = typeof c === "string" ? c : Array.isArray(c) ? c.map(b => b?.text ?? "").join("") : "";
    if (j.type === "user" && said.startsWith("[Request interrupted")) return false;
    return true;
  }
  return false;
}

/** A transcript read once per change (its size and time): the board asks for every chatted card on every push. */
const reads = new Map();
function cached(kind, file, read) {
  let st; try { st = fs.statSync(file); } catch { return read(); }
  const key = `${kind}\0${file}`, stamp = `${st.size}:${st.mtimeMs}`, hit = reads.get(key);
  if (hit?.stamp === stamp) return hit.value;
  const value = read();
  if (reads.size > 500) reads.clear();
  reads.set(key, { stamp, value });
  return value;
}

/** The transcript's last line's time (ms), and the model of its last reply. */
function lastOf(file) { return cached("last", file, () => lastOfRead(file)); }
function lastOfRead(file) {
  let at = 0, model = "";
  for (const line of tail(file, 400_000).reverse()) {
    if (!at) { const t = Date.parse(/"timestamp":"([^"]+)"/.exec(line)?.[1] ?? ""); if (t) at = t; }
    if (!model) model = /"model":"(claude-[^"]+)"/.exec(line)?.[1] ?? "";
    if (at && model) break;
  }
  if (!at) try { at = fs.statSync(file).mtimeMs; } catch {}
  return { at, model };
}

/** What a wake costs, in US dollars (stats.mjs PRICES): under WARM_MIN minutes since the last line, the context read
 *  from the cache plus WAKE_OUTPUT tokens out; else COLD_REWRITE of the context written to the 1-hour cache again. */
export function wakePrice(context, minutes, model = MODEL) {
  const pr = PRICES[model] ?? PRICES[MODEL];
  const usd = minutes < WARM_MIN ? (context * pr.read + WAKE_OUTPUT * pr.output) / 1e6 : (context * COLD_REWRITE * pr.write1h) / 1e6;
  return Math.round(usd * 10_000) / 10_000;
}

/** A transcript's wake price and what it rests on, or null when it can't be read. */
export function priceOf(file, now = Date.now()) {
  if (!file) return null;
  const context = cached("context", file, () => lastContext(file, 2_000_000));
  if (!context) return null;
  const { at, model } = lastOf(file);
  const minutes = Math.max(0, (now - at) / 60_000);
  return { usd: wakePrice(context, minutes, model || MODEL), context, minutes: Math.round(minutes), model: model || MODEL };
}

/** Whether a member's Claude runs, and whether it is mid-turn when Claude Code says: { alive, status? } (status "working"
 *  or "idle"). A live Claude Code session in its worktree, or its slot's running task (by pid and start time, as slots.mjs,
 *  but in `p`'s state folder: the board serves every project). */
export function running(p, name, tree, sessions = liveSessions()) {
  const here = sessions.filter(s => inTree(s.cwd, tree));
  if (here.length) {
    const st = here.map(s => s.status).filter(x => typeof x === "string");
    return { alive: true, ...(st.some(x => x !== "idle") ? { status: "working" } : st.includes("idle") ? { status: "idle" } : {}) };
  }
  return { alive: !!slotPid(p, name) };
}
function slotPid(p, name) {
  const slots = path.join(stateFor(p.name), "slots");
  const s = readJson(path.join(slots, `${name}.state.json`), null);
  if (!s?.loop || proc.start(s.loop) !== String(s.start)) return false;
  let pid, start;
  try { [pid, start] = fs.readFileSync(path.join(slots, `${name}.pid`), "utf8").trim().split(/\s+/); } catch { return false; }
  const now = Number(pid) ? proc.start(Number(pid)) : null;
  return now && (start === undefined || now === start) ? pid : null;
}

/** A Codex launcher owns the slot across PC jobs. Its child turn id changes on resume,
 *  but the launcher pid, assignment and thread must still agree. A fresh assignment's
 *  sid is a placeholder until Codex reports the actual conversation. */
export function codexSlot(p, name, rec, tree) {
  if (rec?.agent !== "codex" || !rec.session) return null;
  const root = stateFor(p.name), pid = slotPid(p, name);
  const a = readJson(path.join(root, "slots", name + ".run.json"), null);
  const beat = readJson(path.join(root, "codex", name + ".json"), null);
  // The launcher can record thread.started before the first hook writes its heartbeat.
  const starting = rec.run?.startsWith(pid + "-") && !beat?.run?.startsWith(pid + "-");
  if (!pid || !a?.at || a.cwd !== tree || a.branch !== rec.branch || a.env?.RINGMASTER_PROJECT !== p.project ||
      !a.cmd?.[1]?.endsWith("/codex-member.mjs") || (!starting && (beat?.conversation !== rec.session || !beat.run?.startsWith(pid + "-")))) return null;
  const resume = a.cmd.indexOf("--conversation");
  if (resume >= 0 && (a.cmd[resume + 1] !== rec.session || a.sid !== rec.session)) return null;
  return { assignment: a.at, launcher: pid, turn: starting ? rec.run : beat.run, resume: resume >= 0 };
}

/** A branch's commit read from the project's git folder (loose ref, else packed-refs), or "" when it can't be read. */
function refAt(p, branch) {
  const g = path.join(p.project, ".git");
  try { return fs.readFileSync(path.join(g, "refs/heads", branch), "utf8").trim(); } catch {}
  try { return fs.readFileSync(path.join(g, "packed-refs"), "utf8").split("\n").find(l => l.endsWith(` refs/heads/${branch}`))?.split(" ")[0] ?? ""; } catch { return ""; }
}
const branchSeen = new Map();
const gitIn = (p) => (args) => spawnSync("git", ["-C", p.project, ...args], { encoding: "utf8", timeout: 10_000 }).status === 0;
/** The card's branch: "gone", "in main" or "open". */
function branchAt(p, branch, git) {
  if (git) return branchAtGit(p, branch, git);
  const heads = ["main", "master", branch].map(b => refAt(p, b)).join(" ");
  const key = `${p.project}\0${branch}`, hit = branchSeen.get(key);
  if (heads.trim() && hit?.heads === heads) return hit.at;
  const at = branchAtGit(p, branch, gitIn(p));
  if (branchSeen.size > 500) branchSeen.clear();
  branchSeen.set(key, { heads, at });
  return at;
}
function branchAtGit(p, branch, git) {
  if (!git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])) return "gone";
  const main = ["main", "master"].find(b => git(["rev-parse", "--verify", "--quiet", `refs/heads/${b}`])) ?? "HEAD";
  return git(["merge-base", "--is-ancestor", `refs/heads/${branch}`, main]) ? "in main" : "open";
}

/** A card's held notes (sent to no one yet), oldest first. */
export function heldNotes(p, id, { readOnly = false } = {}) {
  const held = pendingNotes(p, id, { readOnly });
  if (!held.length) return [];
  const where = placeOf(p, id)?.where;
  return where === "finished" || where === "closed" ? [] : held;
}

/** Finishing or closing a card ends delivery. Keep the designer's words on the card and explain why. */
export function dropMergedNotes(p, id, where = "finished") {
  if (!CARD_ID.test(id) || !thread(p, id).some(l => l.from === "note" && l.status === "held")) return;
  let dropped = false;
  updateLines(p, id, line => {
    if (line.from !== "note" || line.status !== "held") return line;
    dropped = true;
    return { ...line, status: "card" };
  });
  if (dropped) appendLine(p, id, { at: new Date().toISOString(), from: "host", text: `This card ${where}. Its held notes stayed on the card and won’t be sent to the builder.` });
}

/**
 * The card's builder and its state (T452 step 2): { member, branch, state, onCard, reviewing, price, held, priced? }.
 *   state     working | idle | exited | none (no member, or its work merged: a done on a branch in main, or gone)
 *   onCard    the member's last open (sessions.json `last`) is on this card's branch
 *   reviewing it reported done on the branch with no send-back since, and it isn't merged: the PM's review runs
 *   price     what a Wake costs in US dollars (idle or exited), else null; priced: its context, minutes and model
 * `deps`: { running (→ { alive, status? }), git, projects, now } for the tests.
 */
export function memberState(p, id, deps = {}) {
  const held = heldNotes(p, id, deps).length;
  const read = deps.read ?? readJson, m = memberOf(p, id, read);
  if (!m) return { member: null, branch: null, state: "none", onCard: false, reviewing: false, price: null, held };
  const projects = deps.projects ?? CLAUDE_PROJECTS;
  const reg = read(path.join(stateFor(p.name), "sessions.json"), {}) ?? {};
  const last = reg.last?.[m.name];
  const rec = last?.branch === m.branch ? last : reg.history?.[m.name]?.find(r => r.branch === m.branch);
  const onCard = last?.branch === m.branch && last.session === m.session;
  const tree = m.tree || path.join(p.team, m.name);
  const on = jsonLines(path.join(p.data, "inbox", `${m.name}.jsonl`)).filter(l => l.branch === m.branch && (l.kind === "done" || (l.kind === "answer" && l.back && !l.notice)));
  const where = branchAt(p, m.branch, deps.git);
  const merged = where === "gone" || (where === "in main" && on.some(l => l.kind === "done"));
  const reviewing = !merged && on.at(-1)?.kind === "done";
  if (!merged && rec?.agent === "codex") {
    const slot = onCard && codexSlot(p, m.name, rec, tree);
    const busy = slot || slotPid(p, m.name) || fs.existsSync(path.join(stateFor(p.name), "slots", m.name + ".json"));
    const state = slot ? "working" : busy ? "idle" : "exited";
    return { member: m.name, branch: m.branch, state, onCard: onCard && (!busy || !!slot), reviewing, price: null, held,
      codex: { project: p.project, branch: m.branch, session: m.session, assignment: slot?.assignment, launcher: slot?.launcher } };
  }
  const run = merged ? { alive: false } : (deps.running ?? running)(p, m.name, tree);
  const live = run.alive ? newestTranscript(tree, projects) : "";
  const state = merged ? "none" : !run.alive ? "exited" : run.status ?? (turnOpen(live) ? "working" : "idle");
  const file = state === "idle" ? live : state === "exited" && m.session ? path.join(transcripts(tree, projects), `${m.session}.jsonl`) : "";
  const priced = file ? priceOf(file, deps.now ?? Date.now()) : null;
  return { member: m.name, branch: m.branch, state, onCard, reviewing, price: priced?.usd ?? null, held, ...(priced ? { priced } : {}) };
}

/** The board state's brief on each card chat gains its builder (T452 step 9): { member, state, onCard, price, held }.
 *  Run on every board push, so it stays cheap: a finished or closed card reads none with no git and no transcript; the
 *  live sessions are listed once; a branch's place is asked of git only when a head moved, a transcript read only when
 *  it changed. */
export function withBuilders(p, chats, deps = {}) {
  const out = {};
  let sessions;
  const run = deps.running ?? ((pp, name, tree) => running(pp, name, tree, sessions ??= liveSessions()));
  // each file read once for all the cards, not once a card (T880)
  const files = new Map();
  const read = (f, none = []) => { if (!files.has(f)) files.set(f, readJson(f, none)); return files.get(f); };
  const cards = (f) => { const v = read(f); return Array.isArray(v) ? v : []; };
  for (const [id, c] of Object.entries(chats)) {
    try {
      const where = placeOf(p, id, cards)?.where;
      if (where === "finished" || where === "closed") { out[id] = { ...c, member: memberOf(p, id, read)?.name ?? null, state: "none", onCard: false, price: null, held: 0 }; continue; }
      const s = memberState(p, id, { ...deps, running: run, read });
      out[id] = { ...c, member: s.member, state: s.state, onCard: s.onCard, price: s.price, held: s.held, ...(s.reviewing ? { reviewing: true } : {}) };
    } catch { out[id] = c; }
  }
  return out;
}

/** `node core/reply.mjs …` in the project, as the PM would run it: { ok, out }. */
export function runReply(p, args) {
  const r = spawnSync(process.execPath, [path.join(HERE, "reply.mjs"), ...args], { cwd: p.project, encoding: "utf8", timeout: 60_000, env: { ...process.env, RINGMASTER_PROJECT: p.project, RINGMASTER_STATE: stateFor(p.name) } });
  return { ok: r.status === 0, out: String(r.stderr || r.stdout || r.error?.message || "").trim() };
}

/** What the member reads for notes: framed as the designer's, from the card chat. */
export const forMember = (id, notes) => notes.length === 1
  ? `The designer, in ${id}'s card chat: ${notes[0].text}${notes[0].scope ? "\n(This changes the brief: the PM updates it.)" : ""}`
  : `The designer's notes from ${id}'s card chat:\n${notes.map(n => `- ${n.text}${n.scope ? " (this changes the brief: the PM updates it)" : ""}`).join("\n")}`;

/** Marks held notes (by `at`) sent, by `via` (wake or back). */
export function markSent(p, id, ats, via, at = new Date().toISOString()) {
  const want = new Set(ats);
  if (!want.size) return;
  updateLines(p, id, l => l.from === "note" && l.status === "held" && !l.target && want.has(l.at) ? { ...l, status: "sent", deliveredAt: at, via } : l);
}

const stoppedTargets = (lines, voided) => lines.filter(l => voided.has(l?.at))
  .flatMap(l => [l?.target, ...(l?.targets ?? [])]).filter(t => t?.key);

// A worker can exit before its hook sees the stop. Reconcile before counting or waking, too.
function pendingNotes(p, id, { stopped, member, readOnly = false } = {}) {
  const held = n => n.from === "note" && n.status === "held";
  const notes = thread(p, id).filter(held);
  const cache = new Map();
  const cancelled = notes.filter(n => {
    const t = n.target;
    if (!t?.key || t.project !== p.project || !n.member || (member && n.member !== member)) return false;
    const key = JSON.stringify([n.member, t.branch]);
    if (!stopped && !cache.has(key)) {
      const lines = jsonLines(path.join(p.inbox, n.member + ".jsonl"));
      cache.set(key, stoppedTargets(lines, supersededAts(lines, t.branch)));
    }
    return (stopped ?? cache.get(key)).some(s => s.key === t.key && s.project === p.project &&
      s.id === id && s.branch === t.branch && s.session === t.session);
  });
  if (!cancelled.length) return notes;
  const keys = new Set(cancelled.map(n => n.target.key));
  if (readOnly) return notes.filter(n => !keys.has(n.target?.key));
  return updateLines(p, id, n => held(n) && keys.has(n.target?.key) ? { ...n, status: "cancelled" } : n).filter(held);
}

/** Targeted notes have their own receipt, independent of the inbox cursor.
 *  The card lock serializes competing hooks. An explicit resume can pick up
 *  missed notes only for the same recorded thread and branch. */
export function takeCodexNotes(p, name, branch, session, turn, lines, voided) {
  const root = stateFor(p.name);
  const reg = readJson(path.join(root, "sessions.json"), {});
  const rec = reg?.last?.[name];
  if (!session || !branch || rec?.branch !== branch || rec.session !== session) return [];
  const tree = reg.members?.find(m => m.name === name)?.tree || path.join(p.team, name);
  const slot = codexSlot(p, name, rec, tree);
  if (!slot || slot.turn !== turn) return [];
  const finish = readJson(path.join(root, "codex", name + ".finish.json"), null);
  if (finish?.run === turn) return [];
  const stopped = stoppedTargets(lines, voided);
  const cancelled = new Set(stopped.map(t => t.key));
  const here = stopped.filter(t => t.project === p.project && t.branch === branch && t.session === session);
  for (const id of new Set(here.map(t => t.id))) if (CARD_ID.test(id)) pendingNotes(p, id, { stopped: here, member: name });
  const out = [];
  for (const l of lines) {
    if (l?.kind !== "answer" || l.branch !== branch || voided.has(l.at)) continue;
    const targets = l.target ? [l.target] : slot.resume && Array.isArray(l.targets) ? l.targets : [];
    for (const t of targets) {
      if (!t?.key || cancelled.has(t.key) || !CARD_ID.test(t.id) || t.project !== p.project || t.branch !== branch || t.session !== session ||
          (l.target && !slot.resume && (t.assignment !== slot.assignment || t.launcher !== slot.launcher))) continue;
      const matches = n => n.from === "note" && n.status === "held" && n.member === name && n.target?.key === t.key &&
        n.target.session === session && n.target.branch === branch && n.target.project === p.project;
      if (!heldNotes(p, t.id).some(matches)) continue;
      const m = memberOf(p, t.id);
      if (m?.name !== name || m.session !== session || m.branch !== branch) continue;
      updateLines(p, t.id, n => {
        if (!matches(n)) return n;
        out.push(forMember(t.id, [n]));
        return { ...n, status: "sent", via: l.wake ? "wake" : l.back ? "back" : "send",
          deliveredAt: new Date().toISOString(), acknowledgedBy: { assignment: slot.assignment, turn, session } };
      });
    }
  }
  return out;
}

/** The scope of the note being sent: the action's own, else the newest host draft's when it comes after the last note. */
function scopeFor(p, id, given) {
  if (typeof given === "boolean") return given;
  const all = thread(p, id), i = all.findLastIndex(l => l.from === "host" && l.draft);
  return i >= 0 && !all.slice(i + 1).some(l => l.from === "note") && !!all[i].scope;
}

/** The PM's copy of a note (step 8): every note gets one bell line. */
export const bellLine = (id, member, text, scope, delivered) => ({ kind: "card-note", id, member: member ?? null, text: String(text).slice(0, BELL_TEXT), scope, delivered });

/**
 * Send note (steps 3, 4, 8): the note delivered by the builder's state and kept on the card's thread; the PM's bell line
 * through `ring` (actions.mjs bell). Returns "" or why it was refused (nothing kept then).
 */
export function sendNote(p, id, text, { scope: given, ring = () => {}, reply = (args) => runReply(p, args), state, now = new Date().toISOString() } = {}) {
  if (!CARD_ID.test(id) || !onBoard(p, id)) return `${id || "That"} isn't a card on the board`;
  if (droppedAs(p.data, id)) return `${id} was dropped, so it takes no notes`;
  state ??= memberState(p, id);
  const words = String(text ?? "").trim();
  if (!words) return "an empty note";
  const scope = scopeFor(p, id, given);
  const s = state;
  const status = s.reviewing ? "pm" : s.state === "none" ? "card" : s.state === "working" && s.onCard ? "sent" : "held";
  // A write to the inbox is only a pending delivery. Keep the visible held mark
  // until the matching hook takes it, even if the worker exits during the write.
  if (s.codex && (status === "sent" || status === "held")) {
    const target = { ...s.codex, id, key: randomUUID() };
    appendLine(p, id, { at: now, from: "note", text: words, scope, status: "held", member: s.member, target });
    if (status === "sent") {
      const line = { at: now, kind: "answer", cardNote: true, branch: s.branch, target, text: forMember(id, [{ text: words, scope }]) };
      fs.mkdirSync(p.inbox, { recursive: true });
      fs.appendFileSync(path.join(p.inbox, s.member + ".jsonl"), JSON.stringify(line) + "\n");
    }
    ring(bellLine(id, s.member, words, scope, "held"));
    return "";
  }
  if (status === "sent") {
    const r = reply(["--card-note", s.member, "--", forMember(id, [{ text: words, scope }])]);
    if (!r.ok) return `The note didn't reach ${s.member}: ${r.out || "ringmaster reply failed"}`;
  }
  appendLine(p, id, { at: now, from: "note", text: words, ...(scope ? { scope: true } : {}), status, ...(s.member ? { member: s.member } : {}), ...(status === "sent" ? { deliveredAt: now, via: "send" } : {}) });
  ring(bellLine(id, s.member, words, scope, status));
  return "";
}

/** Why Wake is refused for this state, or "". */
export function wakeRefusal(id, s) {
  if (s.reviewing) return `${s.member} reported ${id} done and the PM's review is running: a note goes to the PM now (Needs work from the card chat), so there's nothing to wake`;
  if (s.state === "none") return `${id} has no builder to wake${s.member ? `: ${s.member}'s work on it is merged` : ""}`;
  if (!s.held) return `${id} has no held notes to send`;
  if (!s.onCard && s.state !== "exited") return `${s.member} is on another card now: its held notes ride the next send-back on ${s.branch}`;
  return "";
}

/** Wake (step 5): the held notes to the member through `reply --wake` (its mailbox when idle, its conversation for the
 *  card's branch resumed when exited), then marked sent. Returns "" or why not. */
export function wakeNotes(p, id, { reply = (args) => runReply(p, args), state, now = new Date().toISOString() } = {}) {
  if (!CARD_ID.test(id) || !onBoard(p, id)) return `${id || "That"} isn't a card on the board`;
  state ??= memberState(p, id);
  const why = wakeRefusal(id, state);
  if (why) return why;
  const held = heldNotes(p, id);
  if (!held.length) return `${id} has no held notes to send`;
  const notes = held.filter(n => !n.target || (state.codex && n.target.project === p.project &&
    n.target.session === state.codex.session && n.target.branch === state.branch && n.member === state.member));
  if (!notes.length) return "The held notes belong to another conversation";
  if (state.codex && (!state.onCard || state.state !== "exited")) return "The notes are waiting for the current Codex run";
  const target = notes.find(n => n.target)?.target;
  const r = reply(["--wake", "--branch", state.branch, state.member, "--",
    target ? `pending-note ${id} ${target.key}` : forMember(id, notes)]);
  if (!r.ok) return `${state.member} wasn't woken: ${r.out || "ringmaster reply --wake failed"}`;
  markSent(p, id, notes.filter(n => !n.target).map(n => n.at), "wake", now);
  return "";
}

/** The started card `id` in the project's taken.json, running: not finished or closed. */
const takenFile = (p) => path.join(p.data, "taken.json");
const runningCard = (p, id) => (readJson(takenFile(p), []) ?? []).find(t => t?.id === id && !t.finished && !t.closed);
/** The designer's pause on a started card, { at, why }, or null. */
export const pausedOn = (p, id) => runningCard(p, id)?.paused ?? null;
const setPaused = (p, id, paused, start = null) => updateJson(takenFile(p), [], (list) => (Array.isArray(list) ? list : []).map(t => {
  if (t?.id !== id || t.finished || t.closed) return t;
  const { paused: _, start: __, ...rest } = t;
  return paused ? { ...rest, paused } : start ? { ...rest, start } : rest;
}));

/**
 * Pause: the designer stops a started card, with their words. A member working or idling on it gets them as Stop does
 * (`reply --stop`: commit and stop); with no one on it, nothing is sent. The card then carries `paused: { at, why }` in
 * taken.json: the board shows it paused where it stands, and nothing counts it as waiting for someone (core/board/
 * progress.mjs, core/checkin.mjs). Returns "" or why not.
 */
export function pauseCard(p, id, words, { reply = (args) => runReply(p, args), state, now = new Date().toISOString() } = {}) {
  if (!CARD_ID.test(id) || !onBoard(p, id)) return `${id || "That"} isn't a card on the board`;
  if (typeof words !== "string" || !words.trim()) return "a pause needs your words: why it waits";
  if (!runningCard(p, id)) return `${id} isn't started, so there is nothing to pause`;
  const s = state ?? memberState(p, id);
  if (s.member && s.onCard && (s.state === "working" || s.state === "idle")) {
    const r = reply(["--stop", s.member, "--", words]);
    if (!r.ok) return `The pause didn't reach ${s.member}, so ${id} isn't paused: ${r.out || "ringmaster reply --stop failed"}`;
  }
  const saved = setPaused(p, id, { at: now, why: words.trim() });
  return saved.error ? `${id} wasn't marked paused: ${saved.error}` : "";
}

/**
 * Resume: the pause comes off, and the card's member carries on: one working or idling on it is told; one whose Claude
 * has ended has its conversation for the card's branch resumed (`reply --wake`). With no member to resume, the card is marked
 * `start: { at, branch? }` in taken.json and `start` runs: core/start-next.mjs starts it on the next free member.
 * Returns "" or why not; a member that couldn't be told leaves the card paused.
 */
export function resumeCard(p, id, { reply = (args) => runReply(p, args), state, start = () => {}, now = new Date().toISOString() } = {}) {
  if (!CARD_ID.test(id) || !onBoard(p, id)) return `${id || "That"} isn't a card on the board`;
  const was = pausedOn(p, id);
  if (!was) return `${id} isn't paused`;
  const s = state ?? memberState(p, id);
  const text = `The designer resumed ${id} (paused: "${was.why}"). Carry on from where you stopped.`;
  if (s.member && s.state !== "none" && (s.state === "exited" || s.onCard)) {
    const r = reply(s.state === "exited" ? ["--wake", "--branch", s.branch, s.member, "--", text] : [s.member, "--", text]);
    if (!r.ok) return `${s.member} wasn't resumed, so ${id} stays paused: ${r.out || "ringmaster reply failed"}`;
    const saved = setPaused(p, id, null);
    return saved.error ? `${id} is going again, but its pause wasn't taken off: ${saved.error}` : "";
  }
  const saved = setPaused(p, id, null, { at: now, ...(s.branch ? { branch: s.branch } : {}) });
  if (saved.error) return `${id} stays paused: ${saved.error}`;
  start();
  return "";
}

/** Stop (step 7): `reply --stop` with the designer's words exactly as typed, only while the member works or idles on this
 *  card. No model on the way, and nothing from a draft (T433). Returns "" or why not. */
export function stopMember(p, id, words, { reply = (args) => runReply(p, args), state } = {}) {
  if (!CARD_ID.test(id) || !onBoard(p, id)) return `${id || "That"} isn't a card on the board`;
  if (typeof words !== "string" || !words.trim()) return "a stop needs your words";
  const s = state ?? memberState(p, id);
  if (!s.member || !s.onCard || (s.state !== "working" && s.state !== "idle")) return `There's nothing to stop on ${id}: ${!s.member ? "no one is building it" : !s.onCard ? `${s.member} is on another card` : s.state === "exited" ? `${s.member}'s Claude has ended` : `${s.member}'s work on it is merged`}`;
  const r = reply(["--stop", s.member, "--", words]);
  return r.ok ? "" : `The stop didn't reach ${s.member}: ${r.out || "ringmaster reply --stop failed"}`;
}
