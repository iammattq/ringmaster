// Reading and writing the harness's JSON files (the queue, the watch file) safely: a write goes to a temporary file and
// is renamed into place, so the board never reads half a file.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { withAnswerLock } from "./answer-lock.mjs";
import { fileURLToPath } from "node:url";

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

export function writeJson(file, value, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  if (mode !== undefined) fs.rmSync(tmp, { force: true }); // a file left there would keep its own mode
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode });
  if (mode !== undefined) fs.chmodSync(tmp, mode); // the umask may have taken some of it
  fs.renameSync(tmp, file);
}

/** Where `at` really is, as the system follows its links (fs.realpathSync itself drops a ".." in a link's text before
 *  following the link in front of it, so it can name another place). */
const realPath = (at) => fs.realpathSync.native(at);
/** Whether `at` is a link that leads out of `folder` (a real path), or to nothing. */
function leadsOut(at, folder) {
  try { if (!fs.lstatSync(at).isSymbolicLink()) return false; } catch (e) { if (e.code === "ENOENT") return false; throw e; }
  try { return !realPath(at).startsWith(path.join(folder, path.sep)); } catch { return true; }
}

/** Where the file `name` directly in a project's state folder `state` (stateFor) is really written: its path in the real
 *  folder. Throws when the folder is a link leading outside the one it is in, or the file a link leading outside the
 *  folder (T911), or `name` isn't one file's name. Changes nothing, so an action that writes one last can ask before it writes anything (T932). `top`:
 *  `state` is the state root itself, which the user may keep elsewhere through a link. */
export function stateFile(state, name, { top = false } = {}) {
  if (!name || name === "." || name === ".." || name !== path.basename(name)) throw new Error(`not a state file's name: ${JSON.stringify(name)}`);
  const refuse = (at) => { throw new Error(`${at} is a link that leads outside the state folder`); };
  /** `at`'s real path, or null when it isn't there yet. */
  const real = (at) => { try { return realPath(at); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
  const parent = top ? null : real(path.dirname(state));
  if (parent && leadsOut(state, parent)) refuse(state);
  const folder = real(state);
  if (!folder) return path.join(state, name);
  const file = path.join(folder, name);
  if (leadsOut(file, folder)) refuse(path.join(state, name));
  return file;
}

/** stateFile, its folder made when missing (`dirMode`: its permissions then, and those of any folder made above it). */
function stateFileMade(state, name, { top = false, dirMode } = {}) {
  stateFile(state, name, { top });
  if (!top) fs.mkdirSync(path.dirname(state), { recursive: true, mode: dirMode });
  fs.mkdirSync(state, { recursive: true, mode: dirMode });
  return stateFile(state, name, { top });
}

/** Writes `text` as the state file `name`, never through a link (stateFile's rules, T911): it throws with nothing
 *  written. The temporary file is always made new, so a link put in its place isn't followed either. `mode`: the file's
 *  permissions from the start (a secret's). */
export function writeStateText(state, name, text, { mode, ...how } = {}) {
  const file = stateFileMade(state, name, how), tmp = `${file}.${process.pid}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, text, { flag: "wx", mode });
  fs.renameSync(tmp, file);
}
/** writeJson for the state file `name`, by writeStateText. */
export const writeState = (state, name, value, how) => writeStateText(state, name, JSON.stringify(value, null, 2) + "\n", how);

/** The file stateFile's `at` leads to, through a link that stays in its folder: opened with O_NOFOLLOW, a link put there
 *  since isn't followed. */
function followed(at) {
  let file = at;
  try { file = realPath(at); } catch (e) { if (e.code !== "ENOENT") throw e; }
  if (!file.startsWith(path.join(path.dirname(at), path.sep))) throw new Error(`${at} is a link that leads outside the state folder`);
  return file;
}

/** Adds `text` at the end of the state file `name`, by stateFile's rules (T932). A link put there after the check isn't
 *  followed. */
export function appendState(state, name, text, how) {
  const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW } = fs.constants;
  fs.appendFileSync(followed(stateFileMade(state, name, how)), text, { flag: O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW });
}

/** Copies the state file `name` to `to` beside it, with its permissions, both by stateFile's rules (T932): an older copy is
 *  replaced. */
export function copyState(state, name, to) {
  const from = fs.openSync(followed(stateFile(state, name)), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const file = stateFileMade(state, to);
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, fs.readFileSync(from), { flag: "wx", mode: fs.fstatSync(from).mode & 0o777 });
  } finally { fs.closeSync(from); }
}

/** A file's text, or null when it is missing. */
const readText = (file) => { try { return fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
/** Changes a JSON file from a fresh read and writes it back only if the file is still as it was read (T782 round 5), so
 *  a whole-file write from an older read never drops one made in between. The queue's own files are changed under
 *  withQueueLock as well (T896), which closes what is left here: the moment between the last compare and the rename.
 *  `change` gets the parsed value (`fallback` when missing or not JSON) and returns the value to write; it runs again on a
 *  fresh read when the file changed, up to `tries` times, then { error }. */
export function updateJson(file, fallback, change, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const before = readText(file);
    let value = fallback;
    try { if (before != null) value = JSON.parse(before); } catch { value = fallback; }
    const next = change(value);
    if (readText(file) !== before) continue;
    writeJson(file, next);
    return { value: next };
  }
  return { error: `${path.basename(file)} changed while it was being written, ${tries} times over` };
}

/** The queue's lock couldn't be had in time (T896): nothing was written. */
export class QueueBusy extends Error {}
const holding = new Set();
/** Runs `change` (synchronous) holding the lock on the queued, taken and To do cards in data folder `dir` (T896), and on its
 *  chats and ideas' marks (T1031: questions.json, ideas.json): next.json,
 *  taken.json and todo.json are each read and written whole, by `ringmaster next`, the board and the harness, so whoever
 *  changes one holds this from the read to the write, and a move between two holds it once around both. Throws QueueBusy
 *  after `seconds`. A holder may take it again (a press numbers its cards). flock, as the answer lock (answer-lock.mjs): it
 *  ends with its holder, killed too. That one locks the data folder itself and a verdict changes cards while it holds it, so
 *  this one has a folder of its own, always empty (git never shows it). The answer lock comes first: nothing takes it
 *  while holding this one (a report's own, on the feedback folder, is taken inside; its holders never take this). The asker's comes first too, but for Pick up on a parked idea, which drops the idea's session
 *  inside its hold, and Dismiss, which stops the question's worker in it: both waits end by themselves, so the two orders can only be slow, never stuck. */
export function withQueueLock(dir, change, seconds = 3) {
  const lock = path.join(path.resolve(dir), ".queue-lock");
  if (holding.has(lock)) return change();
  let fd;
  // a link or a file in its place is refused: two holders could be locking different things
  try { fs.mkdirSync(lock, { recursive: true }); fd = fs.openSync(lock, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW); }
  catch (e) { throw new Error(`Could not lock the queue: ${lock} isn't a folder that can be opened (${e.code})`); }
  try {
    const got = spawnSync("flock", ["-w", String(seconds), "-E", "75", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    if (got.status === 75) throw new QueueBusy("The queue is busy, try again");
    if (got.status !== 0) throw new Error("Could not lock the queue. Try again.");
    holding.add(lock);
    return change();
  } finally {
    holding.delete(lock);
    fs.closeSync(fd);
  }
}

/** Adds a `run` item to the queue unless one with its id is there already, stamped `asked` (now: the metrics log's time
 *  to answer, T179). True if it was added. */
export function addRun(queueFile, item) {
  return withAnswerLock(queueFile, () => {
    const q = readJson(queueFile, null);
    if (!q) return false;
    q.run = Array.isArray(q.run) ? q.run : [];
    if (q.run.some(r => r.id === item.id)) return false;
    q.run.push({ ...item, asked: item.asked ?? new Date().toISOString() });
    writeJson(queueFile, q);
    return true;
  });
}

/** A watch.json run item as the designer last saw it: its id and title. A "Not now" on the board (core/board/actions.mjs,
 *  `dismiss`) keeps exactly this pair hidden; a new spell of the same alarm (the PC-down item's "since HH:MM") differs.
 *  An item with `snooze` is keyed by it instead of its title: W-pm-idle's is the last turn's end, so its Not now
 *  holds while its minutes count up. One with a `level` (a percentage) keeps the level it was answered at too. A
 *  member's, a slot's, the laptop's, /tmp's and the blind alarm are the PM's and take none (T1096). */
export const runKey = (r) => ({ id: r.id, title: r.snooze ?? r.title ?? r.what, ...(Number.isFinite(r.level) ? { level: r.level } : {}) });
/** Whether an alarm's level has risen past the next 5-point band above `from`, the level it was answered or last rung at
 *  (T887): from 83 or 84 that is above 85, from 85 above 90. */
export const pastBand = (level, from) => level > (Math.floor(from / 5) + 1) * 5;
/** Whether the Not now `d` (a runKey) is still about the alarm `r`: the same id and title, and a level, when both have
 *  one, that hasn't risen past the next band (T887). */
export const sameDismissal = (d, r) => { const k = runKey(r); return d.id === k.id && d.title === k.title && !(Number.isFinite(k.level) && Number.isFinite(d.level) && pastBand(k.level, d.level)); };
/** The runs the designer hasn't dismissed (`dismissed`: watch-dismissed.json's [{id, title}]); one marked `dismiss: false`
 *  (the PM logged out, T152) shows whatever was dismissed. */
export const notDismissed = (runs, dismissed) => runs.filter(r => r.dismiss === false || !dismissed.some(d => sameDismissal(d, r)));

/** Local date and time with offset, as the board writes it ("2026-11-22T07:03:00-05:00"). */
export function localIso(d = new Date()) {
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", pad = n => String(Math.floor(Math.abs(n))).padStart(2, "0");
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

/** True when the module at `metaUrl` (its `import.meta.url`) is the script node was started with. Compares real paths:
 * the harness runs scripts through the `current` link, so `process.argv[1]` is the link path, not the module's. */
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl)); } catch { return false; }
}

/** A `link` as the board opens it (T239, PM review v0.16.0, finding 9): a path (relative to `root`, the project, or
 *  absolute) to a file or folder that exists becomes its file:// link; anything else (a URL, a file:// link, a path to
 *  nothing) comes back as it was, for the caller to accept or refuse. */
export function fileLink(link, root) {
  if (typeof link !== "string" || !link.trim() || /^[a-z][a-z0-9+.-]*:\/\//i.test(link)) return link;
  const p = path.resolve(root, link);
  return fs.existsSync(p) ? `file://${p}` : link;
}

/** The unanswered Your work items a member's code can name (the waiting box's "you", T187): decides, looks that pass
 *  the gate (`queue` has the others taken out) and runs, each with its kind. */
export function openItems(queue, answers) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  return [["Decide", queue.decide], ["Look", queue.look], ["Run", queue.run]].flatMap(([kind, l]) =>
    arr(l).filter(x => x && typeof x.id === "string" && !(x.id in answers)).map(x => ({ ...x, kind })));
}
