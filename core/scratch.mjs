// A member cleans up after itself on the laptop (T882, D-pcdisk2): its scratch folder, SCRATCH/<name>
// (/tmp/ringmaster/<project>/<name>/), and the loose files it made in /tmp itself. core/sessions.mjs runs this: at done
// (report.sh, through `sessions shells`), when its slot or window closes, and at each sweep (the watchdog's tick), which
// takes what had to wait. /tmp is a tmpfs on Linux, so what stays there is memory.
//
// - Kept while (scratchKept): a process works in it, has a file of it open or names it in its command; the member's
//   card is still running (taken, not merged or closed), which covers a card in Review and one CONTINUE=1 may resume;
//   a decide or look about it is open; an open item on the board names a path in it. A member with no card on record
//   keeps it until it has reported done. The sweep and a close also keep it while the member's agent runs or is starting.
// - Every folder from /tmp/ringmaster down to the member's must be a real one of this user's (notOurs): a link there would
//   point the removal elsewhere. The board, its queue and the taken cards must be readable: unknown is not finished.
// - A loose file (never a folder: what others put in it can't be told) is a member's when its own transcript says so,
//   twice: a Bash command of the task's conversation writes it by its full name (`> /tmp/x`, tee, curl's -o, --out,
//   touch, the target of cp or mv) or a Write made it, AND the file was created while that very call ran. A call that
//   failed, ran in the background or has no answer yet proves nothing. A name it only reads, or a time alone, is not
//   enough: two members' calls often overlap. Names other programs own (OTHERS), another user's
//   files, and a system with no creation times (birthtime) are left out. So a file a script named by itself
//   (mktemp, `lines-<pid>`) is nobody's here and stays. What is found at done or close goes in STATE/tmp-files.json,
//   with its inode and creation time: the sweep removes a file only while both are still the same, it hasn't been
//   written since, the card that call was for is merged or closed, the member's agent doesn't run, and nothing uses it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BOARD, CLAUDE_PROJECTS, INBOX, QUEUE, SCRATCH, STATE, TAKEN, TEAM, TMP } from "./paths.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { branchCodes } from "./board/origins.mjs";
import { leadingCodes } from "./board/progress.mjs";
import { pending, slotClaude } from "./slots.mjs";
import { proc } from "./proc.mjs";
import { eachLine, transcriptDir } from "./stats.mjs";
// sessions, pool and tiers import each other and this: their exports are used only when a function runs
import { START_GRACE_MS, boardNow, entries, lastAll, liveSessions, reportedDone, seesProcesses } from "./sessions.mjs";
import { reviewWhy } from "./pool.mjs";
import { finishedCodes, runningCards } from "./tiers.mjs";

const LOG = STATE + "/agents.jsonl", FILES = STATE + "/tmp-files.json";
/** Under the test runner nothing goes from the machine's real /tmp: only from a test's own stand-in for it. */
const REAL_TMP_IN_A_TEST = Boolean(process.env.VITEST) && TMP === fs.realpathSync("/tmp"); // TMP is a real path: no other spelling of it passes
/** Names in /tmp that other programs own, whatever a member's command says of them. */
export const OTHERS = /^(\.|claude-|cc-|codex-|playwright|org\.chromium|tmux-|systemd-|ssh-|tsx-|jest_|node-compile-cache$|ringmaster$)/;
const log = (e) => { fs.mkdirSync(STATE, { recursive: true }); fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...e }) + "\n"); };
const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const size = (p) => { try { return Number(execFileSync("du", ["-sb", "--", p], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\t")[0]); } catch { return 0; } };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const under = (d, p) => d === p || d.startsWith(p + "/");

/** Who uses a path now: (path) => why, or "". Read once for a whole sweep. This process and those above it don't count
 *  by their command line: the `report.sh done` that runs this may name the folder. */
export function inUse() {
  const own = new Set();
  for (let p = process.pid; p > 1 && !own.has(p); p = proc.ppid(p)) own.add(p);
  const args = proc.list().filter(p => !own.has(p.pid)).map(p => [p.pid, p.args]).filter(([, a]) => a.includes(TMP));
  const dirs = [...proc.cwds()], open = proc.opens();
  // this process alone has files open: an empty list is one that couldn't be read
  if (!open.length) return () => "the machine's open files can't be read";
  return (p) => {
    const at = dirs.find(([, d]) => under(d, p));
    if (at) return `process ${at[0]} is in it`;
    if (open.some(f => under(f, p))) return "a process has a file of it open";
    const named = new RegExp(esc(p) + "(?![\\w.-])");
    const by = args.find(([, a]) => named.test(a));
    return by ? `process ${by[0]} names it` : "";
  };
}

/** The cards of a member's task in hand: its board line's, its worktree's branch's, its last conversation's branch's. */
function cardsOf(name, board) {
  let branch = "";
  try { branch = execFileSync("git", ["-C", `${TEAM}/${name}`, "branch", "--show-current"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  return [...new Set([...leadingCodes(boardNow(board, name) ?? ""), ...[branch, lastAll()[name]?.branch ?? ""].flatMap(b => (b && b !== "main" ? branchCodes(b) : []))])];
}
/** The board as one run reads it. `unknown`: a file of it that can't be read, so nothing is known to be finished. */
function boardState() {
  const cards = readJson(TAKEN, null), items = readJson(QUEUE, null), lines = readJson(BOARD, null);
  const unknown = !Array.isArray(cards) ? TAKEN : !lines ? BOARD : !items && fs.existsSync(QUEUE) ? QUEUE : "";
  const taken = Array.isArray(cards) ? cards : [], finished = finishedCodes(taken), queue = items ?? {};
  return { unknown, board: lines ?? { people: [] }, queue, taken, finished, running: new Set(runningCards(taken, finished).map(t => t.id)),
    open: JSON.stringify([queue?.decide ?? [], queue?.look ?? [], queue?.run ?? []]) };
}
/** Why these cards' files stay, or "": each must be on record as merged or closed; a task with no card, reported done. */
function cardWhy(codes, name, s, since = entries().find(e => e.name === name)?.started ?? Infinity) {
  if (s.unknown) return `${s.unknown} can't be read`;
  const on = codes.find(c => s.running.has(c) || !s.finished.has(c));
  if (on) return `${on} isn't merged or closed`;
  // a done from before its session opened was another task's; with that time unknown (closed since), none counts
  return codes.length || reportedDone(name, since) ? "" : "no card and no done on record";
}
/** Why the member's agent may still want its files, or "": it runs (Claude, or another agent's program in its worktree:
 *  a free slot's own loop sits there too, and doesn't count) or its task is starting. */
function agentWhy(name, now) {
  const tree = `${TEAM}/${name}`;
  if (slotClaude(name) || liveSessions().some(s => under(String(s.cwd), tree))
    || [...proc.cwds()].some(([pid, d]) => under(d, tree) && /^(claude|codex|agy|node)/.test(proc.info(pid)?.comm ?? ""))) return "its agent is running";
  const e = entries().find(x => x.name === name);
  return pending(name) || (e && now - e.started < START_GRACE_MS) ? "its task is starting" : "";
}

/** Why a member's scratch folder stays, or "". */
export function scratchKept(name, { s = boardState(), used = inUse(), since } = {}) {
  const d = `${SCRATCH}/${name}`;
  return used(d) || cardWhy(cardsOf(name, s.board), name, s, since) || boardWhy(name, s);
}
/** Why the board still needs a scratch folder's files, or "": its card is in Review, or an open item points into it. */
const boardWhy = (name, s) => reviewWhy(name, { board: s.board, queue: s.queue, taken: s.taken })
  || (s.open.includes(`${SCRATCH}/${name}/`) ? "an open item on the board points into it" : "");
/** The same for the clean-up of a filling /tmp (sessions.mjs tmpPlan), which takes whatever else is old: (name) => why. */
export function boardNeeds() { const s = boardState(); return (name) => s.unknown && fs.existsSync(s.unknown) ? `${s.unknown} can't be read` : boardWhy(name, s); }

/** Why a folder under TMP/ringmaster isn't safe to remove, or "": it and each folder above it, up to TMP/ringmaster, must
 *  be a real folder of this user's (codex-member's scratchRefusal, without making any). */
function notOurs(d) {
  // a project named with a slash or dots would put SCRATCH elsewhere
  if (path.dirname(path.resolve(SCRATCH)) !== `${TMP}/ringmaster`) return `${SCRATCH} isn't right in ${TMP}/ringmaster`;
  for (let f = d; f.startsWith(TMP + "/"); f = path.dirname(f)) {
    const st = fs.lstatSync(f, { throwIfNoEntry: false });
    if (!st?.isDirectory() || st.uid !== process.getuid()) return `${f} isn't a real folder of this user's`;
  }
  return "";
}

/** Whether this project has ever run a member by this name: nothing else under SCRATCH is touched. */
const isMember = (name) => entries().some(e => e.name === name) || Boolean(lastAll()[name]) || fs.existsSync(`${INBOX}/${name}.jsonl`);

/**
 * A member's scratch folder goes, unless something keeps it. `atDone`: its own `report.sh done` asks, so its agent is
 * running, about to end. `since`: when its session opened, from a close that has taken it off the registry. Returns { gone, bytes } or { kept }, null when there is no folder. Never throws: a tidy-up
 * fails no report and no close.
 */
export function dropScratch(name, { why = "", atDone = false, dry = false, now = Date.now(), ...read } = {}) {
  try {
    const d = `${SCRATCH}/${name}`;
    if (!/^[A-Za-z0-9][\w.-]*$/.test(name) || !fs.lstatSync(d, { throwIfNoEntry: false })?.isDirectory() || !isMember(name)) return null;
    if (REAL_TMP_IN_A_TEST) return { kept: "a test without a temp folder of its own" };
    if (!seesProcesses()) return { kept: "this process can't see the machine's processes" };
    const kept = notOurs(d) || (!atDone && agentWhy(name, now)) || scratchKept(name, read);
    if (kept) return { kept };
    const bytes = size(d);
    if (!dry) { fs.rmSync(d, { recursive: true, force: true }); log({ event: "scratch-gone", name, path: d, bytes, why }); }
    return { gone: d, bytes };
  } catch (e) { return { kept: `it couldn't be removed: ${e.message}` }; }
}

/** @typedef {{ path: string, ino: number, birth: number, seen: number, name: string, codes: string[] }} Loose */

/** Programs whose -o names a file they write (grep's and ps's don't). */
const O_WRITES = /^(curl|sort|cc|gcc|clang|pandoc|esbuild|rsvg)$/;
/** The files right in TMP a command writes by their full name, `/tmp/<name>`: never the start of one a variable, a glob
 *  or a folder's slash ends, and none it only reads. */
export function writtenIn(command, roots = [...new Set([TMP, process.env.RINGMASTER_TMP || "/tmp"])]) {
  const text = String(command ?? ""), names = new Set();
  const re = new RegExp(`(?<![\\w.~}/-])(?:${roots.map(esc).join("|")})/([\\w.+@%=-]+)(?![\\w.+@%=$*?{[/-])`, "g");
  for (const m of text.matchAll(re)) {
    const before = text.slice(0, m.index).replace(/["']$/, ""), after = text.slice(m.index + m[0].length).replace(/^["']/, "");
    const verb = /^\s*(?:sudo\s+)?(\w+)\s/.exec(before.split(/[;\n|&(]/).at(-1))?.[1];
    if (/(>\|?|\btee(\s+-a)?|\s--out(put)?[ =]|\bof=)\s*$/.test(before) || verb === "touch" || (O_WRITES.test(verb ?? "") && /\s-o\s*$/.test(before))
      || (/^(cp|mv)$/.test(verb ?? "") && /^\s*($|[;\n|&)])/.test(after))) names.add(m[1]);
  }
  return names;
}

/** The loose files in /tmp the member's transcripts since `since` say it made (see the top). Notes them in FILES. */
export function noteLoose(name, { since = entries().find(e => e.name === name)?.started ?? 0, now = Date.now() } = {}) {
  try {
    /** @type {Loose[]} */
    const had = readJson(FILES, []), loose = new Map();
    for (const f of ls(TMP)) {
      if (OTHERS.test(f)) continue;
      const st = fs.lstatSync(`${TMP}/${f}`, { throwIfNoEntry: false });
      if (!st || st.uid !== process.getuid() || !(st.birthtimeMs > 0) || st.birthtimeMs > now) continue;
      if (!st.isFile()) continue;
      if (!had.some(h => h.path === `${TMP}/${f}` && h.ino === st.ino)) loose.set(f, st);
    }
    if (!loose.size) return [];
    const dir = transcriptDir(`${TEAM}/${name}`, CLAUDE_PROJECTS), found = [];
    const files = ls(dir).filter(f => f.endsWith(".jsonl")).flatMap(f => [`${dir}/${f}`, ...ls(`${dir}/${f.slice(0, -6)}/subagents`).filter(x => x.endsWith(".jsonl")).map(x => `${dir}/${f.slice(0, -6)}/subagents/${x}`)]);
    const cards = cardsOf(name, readJson(BOARD, { people: [] }));
    for (const f of files) {
      if ((fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0) < since) continue;
      const calls = new Map();
      const born = (c, end) => {
        for (const n of c.names) {
          const st = loose.get(n);
          // a second either way: a transcript line is written a moment after its call starts and ends
          if (!st || st.birthtimeMs < c.at - 1000 || st.birthtimeMs > end + 1000) continue;
          const of = c.branch && c.branch !== "main" ? branchCodes(c.branch) : [];
          found.push({ path: `${TMP}/${n}`, ino: st.ino, birth: st.birthtimeMs, seen: now, name, codes: of.length ? of : cards });
          loose.delete(n);
        }
      };
      eachLine(f, (l) => {
        if (!l.includes('"tool_result"') && !(l.includes('"tool_use"') && l.includes("/"))) return;
        let j; try { j = JSON.parse(l); } catch { return; }
        const at = Date.parse(j.timestamp ?? ""), parts = j.message?.content;
        if (!at || !Array.isArray(parts)) return;
        for (const x of parts) {
          if (x?.type === "tool_use" && ["Bash", "Write"].includes(x.name) && !x.input?.run_in_background) {
            const names = [...writtenIn(x.name === "Bash" ? x.input?.command : `> ${x.input?.file_path}`)].filter(n => loose.has(n));
            if (names.length) calls.set(x.id, { at, names, branch: j.gitBranch });
          } else if (x?.type === "tool_result" && calls.has(x.tool_use_id)) {
            const c = calls.get(x.tool_use_id);
            calls.delete(x.tool_use_id);
            if (!x.is_error) born(c, at);
          }
        }
        return loose.size > 0;
      });
      if (!loose.size) break;
    }
    if (found.length) writeJson(FILES, [...had, ...found]);
    return found;
  } catch (e) { console.error("scratch: the loose files in /tmp weren't looked for:", e.message); return []; }
}

/** The sweep's part: each member's scratch folder nothing keeps any more, and the loose files on record whose card is
 *  merged or closed. The caller has checked it can see the machine's processes. Returns what went (or, dry, would). */
export function tidyScratch({ now = Date.now(), dry = false } = {}) {
  const names = notOurs(SCRATCH) ? [] : ls(SCRATCH).filter(isMember);
  /** @type {Loose[]} */
  const files = readJson(FILES, []);
  if (REAL_TMP_IN_A_TEST || (!names.length && !files.length)) return [];
  const s = boardState(), used = inUse(), out = [];
  for (const name of names) {
    const r = dropScratch(name, { why: "its card is merged or closed", dry, now, s, used });
    if (r?.gone) out.push({ name, path: r.gone, bytes: r.bytes });
  }
  const left = files.filter((f) => {
    const st = fs.lstatSync(f.path, { throwIfNoEntry: false });
    // gone, or another file by that name now
    if (path.dirname(f.path) !== TMP || !st?.isFile() || st.ino !== f.ino || st.birthtimeMs !== f.birth) return false;
    if (st.mtimeMs > f.seen) return true; // written since: someone uses it
    if (cardWhy(f.codes, f.name, s) || agentWhy(f.name, now) || used(f.path) || s.open.includes(f.path)) return true;
    const bytes = size(f.path);
    if (!dry) {
      try { fs.rmSync(f.path, { force: true }); } catch { return true; }
      log({ event: "tmp-file-gone", name: f.name, path: f.path, bytes, why: `${f.codes.join(", ") || "its task"} is finished` });
    }
    out.push({ name: f.name, path: f.path, bytes });
    return false;
  });
  if (!dry && left.length !== files.length) writeJson(FILES, left);
  return out;
}
