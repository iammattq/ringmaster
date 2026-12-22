// Reading and writing the harness's JSON files (the queue, the watch file) safely: a write goes to a temporary file and
// is renamed into place, so the board never reads half a file.
import fs from "node:fs";
import path from "node:path";
import { withAnswerLock } from "./answer-lock.mjs";
import { fileURLToPath } from "node:url";

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

/** A file's text, or null when it is missing. */
const readText = (file) => { try { return fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
/** Changes a JSON file from a fresh read and writes it back only if the file is still as it was read (T782 round 5): the
 *  board writes next.json and taken.json with no lock, so a whole-file write from an older read would drop a hold, an
 *  unqueue or a take made in between. `change` gets the parsed value (`fallback` when missing or not JSON) and returns the
 *  value to write; it runs again on a fresh read when the file changed, up to `tries` times, then { error }. What's left
 *  is the moment between the last compare and the rename. */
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

/** Adds a `run` item to the queue unless one with its id is there already, stamped `asked` (now: the metrics log's time
 *  to answer, T179). True if it was added. */
export function addRun(queueFile, item) {
  return withAnswerLock(queueFile, () => {
    const q = readJson(queueFile, null);
    if (!q) return false;
    q.run = Array.isArray(q.run) ? q.run : [];
    if (q.run.some(r => r.id === item.id)) return false;
    q.run.push({ ...item, asked: new Date().toISOString() });
    writeJson(queueFile, q);
    return true;
  });
}

/** A watch.json run item as the designer last saw it: its id and title. A "Not now" on the board (core/board/actions.mjs,
 *  `dismiss`) keeps exactly this pair hidden; a new spell of the same alarm (the PC-down item's "since HH:MM") differs.
 *  An item with `snooze` is keyed by it instead of its title: a member's silence alarm (W-<name>, T101) keeps one key
 *  while its minutes count up, so its Not now holds until the alarm clears. */
export const runKey = (r) => ({ id: r.id, title: r.snooze ?? r.title ?? r.what });
/** The runs the designer hasn't dismissed (`dismissed`: watch-dismissed.json's [{id, title}]); one marked `dismiss: false`
 *  (the PM's context card at red, T101) shows whatever was dismissed. */
export const notDismissed = (runs, dismissed) => runs.filter(r => r.dismiss === false || !dismissed.some(d => d.id === r.id && d.title === runKey(r).title));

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
