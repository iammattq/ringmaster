#!/usr/bin/env node
// A member's permission prompt on the board (HF6, D325). The PermissionRequest hook in core/settings/team-settings.json:
// Claude Code runs it when a member's call needs the designer's yes. It puts one run item on the queue (decisions.json),
// "<member> asks: <command>", with Allow / Deny, waits for the board's answer (decisions-answers.json), and returns it to
// Claude Code as the hook's decision. Allow is for this one call only; a Deny's notes go to Claude as the reason, and
// words alone (no button) are a deny with those words. Never an allow it wasn't given, nor one without the designer's
// signature once it is asked for (T803): then there is no decision, and the window asks.
//
// The window's own prompt shows beside the hook the whole time (Claude Code runs the two together; whichever answers
// first wins), so the window is the fallback. The item comes down, with no decision, when the call is answered in the
// window (its tool result lands in the transcript), when the wait passes RINGMASTER_PERMISSION_TIMEOUT_S (600), or when
// Claude Code stops the hook. No project, or no queue: no item, no decision.
//
// The PM's prompts too (T457): core/settings/pm-settings.json runs the same hook with `--pm`, so the item is the PM's,
// "PM asks: <command>", its member the project's pmName (the PM isn't a person on the board). When the PM's wait passes
// unanswered, the hook notes it in STATE/pm-permission-lapsed.json, so the watchdog's W-pm-prompt alarm (T171), held
// off while the item is up, says the board's item lapsed.
//
// Input on stdin (Claude Code's PermissionRequest hook input): { cwd, transcript_path, tool_name, tool_input, ... }.
import fs from "node:fs";
import path from "node:path";
import { AnswerLockTimeout, withAnswerLock } from "./answer-lock.mjs";
import { ANSWERS, BOARD, DATA, PM_NAME, PROJECT, QUEUE, STATE, treeAt } from "./paths.mjs";
import { checkPress } from "./press-sign.mjs";
import { addRun, isMain, readJson, writeJson } from "./queue-lib.mjs";

/** The id prefix of a permission item: P-<member>-<pid>. */
export const PREFIX = "P-";
const TITLE_MAX = 60;
/** How much of the transcript, before the hook started, is looked through for the call (bytes). */
const TAIL = 512 * 1024;

/** One line for a call: a Bash command as it is, a file tool's path, else the tool and its input. */
export function callText(tool, input = {}) {
  if (tool === "Bash" || tool === "Monitor") return String(input.command ?? "");
  // a dialog (T171): its first question's words
  if (tool === "AskUserQuestion" && input.questions?.[0]?.question) return `a question: "${input.questions[0].question}"`;
  const target = input.file_path ?? input.notebook_path ?? input.path ?? input.url ?? input.pattern;
  return target ? `${tool} ${target}` : `${tool} ${JSON.stringify(input)}`;
}
/** Text cut to `max` characters on one line, with "…" when cut. */
export const cut = (text, max = TITLE_MAX) => {
  const one = String(text).replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1).trimEnd() + "…" : one;
};

/** The board's name for the session in `cwd`: the person whose worktree it is, else the folder's name. */
export function memberAt(cwd, board = readJson(BOARD, { people: [] })) {
  const p = (board.people ?? []).find(x => x.tree && path.resolve(treeAt(x.tree)) === path.resolve(cwd));
  return p ? p.who.split(" ")[0] : path.basename(cwd);
}

/** Where the PM's hook notes a wait that passed unanswered (T457): { at (ms), command }. */
export const PM_LAPSED = `${STATE}/pm-permission-lapsed.json`;

/** The run item for a request; `pm`: the PM's own (T457), titled "PM asks:", its member the pmName. */
export function permissionItem(member, tool, input, id, { pm = false } = {}) {
  const text = callText(tool, input);
  return {
    id, title: `${pm ? "PM" : member} asks: ${cut(text)}`,
    what: `${member}${pm ? " (the PM)" : ""} wants to use ${tool}${input?.description ? ` (${input.description})` : ""}. Allow is for this call only; a Deny's notes go to ${member} as the reason. Unanswered, its window still asks.`,
    commands: [text], options: ["Allow", "Deny"], member, auto: "permission",
  };
}

/** The hook's decision for a board answer: the Allow button ("Allow", or "Allow: <notes>") allows; the Deny button
 *  ("Deny[: <notes>]") or any other words deny, with the notes or the words as the reason. */
export function decisionFor(answer) {
  const a = String(answer).trim();
  if (/^allow\s*(:|$)/i.test(a)) return { behavior: "allow" };
  const m = /^deny\s*(?::|$)(.*)$/is.exec(a);
  const note = (m ? m[1] : a).trim();
  return { behavior: "deny", message: note ? `The designer denied this on the board: ${note}` : "The designer denied this on the board." };
}

/** Keys sorted, so two inputs compare by content. */
const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

/** The transcript's lines from byte `from` on, as objects (bad lines, and a cut first line, skipped). */
function lines(file, from = 0) {
  let text = "";
  try {
    const fd = fs.openSync(file, "r");
    try { const n = Math.max(0, fs.fstatSync(fd).size - from), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, from); text = b.toString("utf8"); } finally { fs.closeSync(fd); }
  } catch { return []; }
  const out = [];
  for (const l of text.split("\n")) { if (!l) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
}
/** The ids of a transcript's calls with this tool and input, oldest first, and the ids of the calls with a result. */
export function calls(file, tool, input, from = 0) {
  const want = canon(input), ids = [], results = new Set();
  for (const l of lines(file, from)) for (const b of Array.isArray(l?.message?.content) ? l.message.content : []) {
    if (b?.type === "tool_use" && b.name === tool && canon(b.input) === want) ids.push(b.id);
    if (b?.type === "tool_result") results.add(b.tool_use_id);
  }
  return { ids, results };
}

/** Watches a transcript for the asked call being answered in the window: a call with this tool and input whose result
 *  lands after the hook started (the results already there belong to earlier calls; ours can't have one yet). Returns
 *  the check. */
export function windowWatch(file, tool, input) {
  // only the transcript's tail: the call was written just before the hook started, or is still to come
  let from = 0;
  try { from = Math.max(0, fs.statSync(file).size - TAIL); } catch {}
  const earlier = calls(file, tool, input, from).results;
  return () => { const { ids, results } = calls(file, tool, input, from); return ids.some(i => !earlier.has(i) && results.has(i)); };
}

/** The newest call in a session's transcript with no result yet, or null: { name, input, at } (`at`: its line's
 *  timestamp in ms, 0 if it has none). */
export function pendingUse(file) {
  let from = 0;
  try { from = Math.max(0, fs.statSync(file).size - TAIL); } catch { return null; }
  const uses = [], results = new Set();
  for (const l of lines(file, from)) for (const b of Array.isArray(l?.message?.content) ? l.message.content : []) {
    if (b?.type === "tool_use") uses.push({ name: b.name, input: b.input ?? {}, id: b.id, at: Date.parse(l.timestamp) || 0 });
    if (b?.type === "tool_result") results.add(b.tool_use_id);
  }
  const last = uses.reverse().find(b => !results.has(b.id));
  return last ? { name: last.name, input: last.input, at: last.at } : null;
}
/** What a session's transcript last asked to run and has no result for yet ("" if none): the call at its prompt. */
export function pendingCall(file) {
  const u = pendingUse(file);
  return u ? callText(u.name, u.input) : "";
}

/** The permission items on the queue: [{ id, member, command, pid }]. */
export function asks(q = readJson(QUEUE, {})) {
  return (q?.run ?? []).filter(r => r.auto === "permission").map(r => ({ id: r.id, member: r.member ?? "", command: r.commands?.[0] ?? "", pid: Number(r.id.split("-").pop()) }));
}
/** Whether a pid is running: signal 0 checks without sending, on any Unix (T269: no /proc on a Mac). EPERM is a process
 *  that is there but not ours to signal; ESRCH, none. */
export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
/** Takes down the permission items whose hook is gone (killed outright, so it couldn't clear its own): the watchdog's
 *  tick. Returns the ids taken down. */
export function pruneDead(alive = pidAlive) {
  const dead = asks().filter(a => !(a.pid > 0 && alive(a.pid))).map(a => a.id);
  for (const id of dead) clear(id);
  return dead;
}

/** Takes an item, and its answer, off the queue. */
export function clear(id, answeredOnly = false) {
  return withAnswerLock(QUEUE, () => {
    const a = readJson(ANSWERS, null);
    const answer = a?.[id];
    if (answeredOnly && !(typeof answer === "string" && answer.trim())) return;
    const q = readJson(QUEUE, null);
    if (q && (q.run ?? []).some(r => r.id === id)) { q.run = q.run.filter(r => r.id !== id); writeJson(QUEUE, q); }
    if (a && id in a) { delete a[id]; writeJson(ANSWERS, a); }
    return answer;
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, "utf8")); } catch {}
  if (!PROJECT || !input.tool_name) return;
  const cwd = input.cwd || process.cwd();
  const pm = process.argv.includes("--pm");
  const member = pm ? PM_NAME : memberAt(cwd);
  const id = `${PREFIX}${member}-${process.pid}`;
  // the transcript's results before the item goes up (T491): a result that lands once the item is on the board is
  // the window's answer to this call. Taken after it, a result written in between (a busy machine can pause the hook
  // there) counted as an earlier call's, and the hook waited out its whole timeout.
  const inWindow = input.transcript_path ? windowWatch(input.transcript_path, input.tool_name, input.tool_input ?? {}) : () => false;
  // the prompt as it is asked here: a row changed on the queue since isn't what an Allow is checked against (T803)
  const filed = { ...permissionItem(member, input.tool_name, input.tool_input ?? {}, id, { pm }), asked: new Date().toISOString() };
  if (!addRun(QUEUE, filed)) return;
  let done = false;
  const quit = () => { if (!done) { done = true; clear(id); } process.exit(0); };
  for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, quit);
  // a pause once the item is up (tests only: stands in for a busy machine's delay, T491)
  await sleep(Number(process.env.RINGMASTER_PERMISSION_UP_PAUSE_MS ?? 0));

  const timeout = Number(process.env.RINGMASTER_PERMISSION_TIMEOUT_S ?? 600) * 1000;
  const poll = Number(process.env.RINGMASTER_PERMISSION_POLL_MS ?? 1000);
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const answer = readJson(ANSWERS, {})[id];
    if (typeof answer === "string" && answer.trim()) {
      // The poll is only a hint. Consume the latest decision under the lock.
      let current;
      try { current = clear(id, true); }
      catch (e) {
        if (!(e instanceof AnswerLockTimeout)) throw e;
        // A busy writer does not cancel the prompt. Re-read on the next poll
        // within the original deadline, without holding the lock as we wait.
        await sleep(Math.min(poll, Math.max(0, until - Date.now())));
        continue;
      }
      if (!current) continue;
      done = true;
      const decision = decisionFor(current);
      if (decision.behavior === "allow") {
        const press = checkPress("permission", { project: PROJECT, data: DATA, state: STATE }, { id, words: current, item: filed });
        if (!press.ok) { console.error(`${press.why}. Answer it in this window`); return; }
      }
      fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));
      return;
    }
    // the item went (the PM cleared it): no decision, the window asks
    if (!(readJson(QUEUE, {}).run ?? []).some(r => r.id === id)) { done = true; return; }
    if (inWindow()) { done = true; clear(id); return; }
    await sleep(Math.min(poll, Math.max(0, until - Date.now())));
  }
  // the wait passed unanswered: the window still asks; for the PM, the watchdog's alarm says the item lapsed
  done = true;
  clear(id);
  if (pm) { try { fs.mkdirSync(STATE, { recursive: true }); writeJson(PM_LAPSED, { at: Date.now(), command: callText(input.tool_name, input.tool_input ?? {}) }); } catch {} }
}
if (isMain(import.meta.url)) main().catch(() => {}).finally(() => process.exit(0));
