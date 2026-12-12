// Whether the PM's doorbell runs older code than the current harness's. The doorbell writes the version it runs to
// <state>/doorbell.json at each load (doorbell/hooks/register.tsx), and the board and the PM's guard compare.
//
// The live folder (T146): `ringmaster pm` passes --plugin-dir HARNESS/doorbell-live, one real folder each sync refreshes
// from the new release (updateLive); Claude Code watches it and reloads the doorbell when a file changes, so the PM runs
// the new doorbell with no restart. Such a PM ({ live: true }) is behind only when the folder couldn't be brought up to
// date: its files differ from the current release's doorbell/.
//
// A PM started before that runs the doorbell from its release's folder (HARNESS/releases/<hash>/doorbell), loaded once:
// it is behind when the current release's doorbell/ files hash differently from its own (most merges don't touch the
// doorbell), and only a restart moves it on, onto the live folder. If sync's prune removed that folder, Claude Code would
// see its hooks.json gone and unload the doorbell ("hooks.json changed — names no hooks module now", T124), so the prune
// keeps every release such a doorbell.json names (doorbellsInUse, which bin/ringmaster's sync imports).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readJson } from "./queue-lib.mjs";
import { HARNESS, MACHINE, STATE, projectPaths, stateFor } from "./paths.mjs";
import { currentVersion } from "./version.mjs";

/** The live folder's name in the harness folder. */
export const LIVE = "doorbell-live";
/** The live folder's note of the release it holds (doorbell/hooks/paths.ts reads it). */
const RELEASE = ".release";

// not the doorbell's code: build leftovers, the types Claude Code writes into a plugin folder it loads, the live note
const SKIP = new Set(["node_modules", "types"]);
const skip = (rel, name) => (SKIP.has(name) && (name !== "types" || rel.endsWith(".claude-plugin"))) || (rel === "" && name === RELEASE);

/** A doorbell folder's files, as paths relative to it, sorted. */
function files(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (skip(rel, e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(`${d}/${e.name}`, r);
      else if (e.isFile()) out.push(r);
    }
  };
  walk(dir, "");
  return out;
}

/** A hash of a doorbell folder's files (paths and contents), or null when there is no such folder. */
export function doorbellHash(dir) {
  if (!fs.existsSync(dir)) return null;
  const h = crypto.createHash("sha256");
  for (const r of files(dir)) h.update(r + "\0").update(fs.readFileSync(`${dir}/${r}`)).update("\0");
  return h.digest("hex");
}

/** Brings the live folder (HARNESS/doorbell-live) to the release's doorbell/: its note of the release first (so a reload
 *  the code starts reads the new version), then each file that differs, written beside the folder and renamed in (a reload
 *  never reads half a file), then the files the release dropped removed. A file that's the same is left alone, byte for
 *  byte: Claude Code reloads nothing for a merge that doesn't touch the doorbell. Returns the files written and removed. */
export function updateLive(harness = HARNESS, hash = currentVersion(harness)) {
  const src = `${harness}/releases/${hash}/doorbell`, dest = `${harness}/${LIVE}`, tmp = `${harness}/.${LIVE}.tmp`;
  if (!hash || !fs.existsSync(src)) throw new Error(`no doorbell in release ${hash}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  // the temp folder goes, however the copy ends: a copy that fails partway leaves no part-written file beside the folder
  try {
    fs.mkdirSync(dest, { recursive: true });
    let n = 0;
    const put = (rel, data) => {
      const t = `${tmp}/${++n}`;
      fs.writeFileSync(t, data);
      fs.mkdirSync(path.dirname(`${dest}/${rel}`), { recursive: true });
      fs.renameSync(t, `${dest}/${rel}`);
    };
    const same = (rel, data) => { try { return fs.readFileSync(`${dest}/${rel}`).equals(data); } catch { return false; } };
    const note = Buffer.from(hash + "\n");
    if (!same(RELEASE, note)) put(RELEASE, note);
    const want = files(src), written = [], removed = [];
    for (const rel of want) {
      const data = fs.readFileSync(`${src}/${rel}`);
      if (!same(rel, data)) { put(rel, data); written.push(rel); }
    }
    const keep = new Set(want);
    for (const rel of files(dest)) if (!keep.has(rel)) { fs.rmSync(`${dest}/${rel}`, { force: true }); removed.push(rel); }
    // folders the release dropped, emptied above
    for (const rel of removed) {
      for (let d = path.dirname(rel); d !== "."; d = path.dirname(d)) {
        try { fs.rmdirSync(`${dest}/${d}`); } catch { break; }
      }
    }
    return { written, removed };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** { version, current, behind, live? } for a project's state folder (live: true on the live folder). On the live folder: behind only when the folder's files
 *  differ from the current release's doorbell/ (a sync couldn't refresh it). From a release folder: behind when both
 *  versions are known and the doorbell's own files differ between them (or either release's doorbell can't be read). */
export function doorbellStatus(stateDir, harness = HARNESS) {
  const running = readJson(`${stateDir}/doorbell.json`, {}) ?? {};
  const version = running.version ?? null, live = running.live === true;
  const current = currentVersion(harness);
  if (live) {
    if (!current) return { version, current, live, behind: false };
    const [a, b] = [doorbellHash(`${harness}/${LIVE}`), doorbellHash(`${harness}/releases/${current}/doorbell`)];
    return { version, current, live, behind: !b ? false : a !== b };
  }
  if (!version || !current || version === current) return { version, current, behind: false };
  const [a, b] = [version, current].map(v => doorbellHash(`${harness}/releases/${v}/doorbell`));
  return { version, current, behind: a && b ? a !== b : true };
}

/** The releases the doorbells run from (each registered project's <state>/doorbell.json, and this process's own STATE's),
 *  without repeats: sync's prune never removes one of these (T124). A doorbell loaded from a checkout or from the live
 *  folder (T146) names none: it doesn't run from a release's folder. */
export function doorbellsInUse(projects = MACHINE.projects ?? []) {
  const states = [STATE, ...projects.map(p => stateFor(projectPaths(p).name))];
  const out = new Set();
  for (const s of new Set(states)) {
    const d = readJson(`${s}/doorbell.json`, {}), v = d?.version;
    if (d?.live === true) continue;
    if (typeof v === "string" && /^[0-9a-f]+$/.test(v)) out.add(v);
  }
  return [...out];
}

/** The board's answer lines in the last `bytes` of bell file `file` (T124; T605's answer time): [{ id, text, at }],
 *  oldest first, `text` trimmed and `at` in ms. A missing or unreadable file has none. */
export function bellAnswers(file, bytes = 1 << 18) {
  const out = [];
  try {
    const fd = fs.openSync(file, "r"), size = fs.fstatSync(fd).size, len = Math.min(size, bytes), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
    for (const l of buf.toString("utf8").split("\n")) {
      try { const b = JSON.parse(l); if (b?.kind === "answer" && typeof b.id === "string") out.push({ id: b.id, text: String(b.text ?? "").trim(), at: Date.parse(b.at) }); } catch {}
    }
  } catch {}
  return out;
}

/** When the designer gave answer `text` to item `id` on the board (T605): its newest answer line with these words in
 *  any of the bell files `files` (the data folder's, and the state folder's for a project the machine doesn't
 *  register), not before the item was asked (`asked`, ISO, when known: an id used again keeps its old lines). An ISO
 *  time, or null when the board has no such line (an answer the PM typed, a permission prompt's). */
export function givenAt(files, id, text, asked = null) {
  const t = String(text ?? "").trim(), from = asked ? Date.parse(asked) : -Infinity;
  if (!t) return null;
  const at = Math.max(...files.flatMap(f => bellAnswers(f, 1 << 20)).filter(b => b.id === id && b.text === t && Number.isFinite(b.at) && !(b.at < from)).map(b => b.at));
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/** How long an answer may sit unrung before the watchdog raises its alarm (T124). */
export const UNRUNG_MIN = 5;
/** The designer's answers the doorbell hasn't rung after UNRUNG_MIN minutes: [{ id, text, at }], oldest first. An answer
 *  counts as rung once bell-rung.json has it with this text, or a routine act holds it (bell-pending.json); one the PM
 *  cleared has left decisions-answers.json. A permission item's answer is its own hook's, and a withdrawn (empty) one
 *  rings nothing. When it was given is its newest answer line in bell.jsonl with this text; an id with no answer line
 *  there isn't one the doorbell rings as an answer (a release go, R-cut-<v>, rings as its own line and stays in
 *  decisions-answers.json until the release is tagged), so it never alarms. */
export function unrungAnswers({ answers, queue, bell, state, now = Date.now() }) {
  const given = readJson(answers, {}) ?? {};
  const rung = readJson(`${state}/bell-rung.json`, {}) ?? {};
  const pending = new Set();
  for (const e of [].concat(readJson(`${state}/bell-pending.json`, []) ?? [])) for (const [id, t] of e?.act?.answers ?? []) pending.add(`${id}\0${t}`);
  const asks = new Set((readJson(queue, {})?.run ?? []).filter(r => r?.auto === "permission").map(r => r.id));
  const left = Object.entries(given).map(([id, t]) => [id, String(t ?? "").trim()])
    .filter(([id, t]) => t && !asks.has(id) && rung[id] !== t && !pending.has(`${id}\0${t}`));
  if (!left.length) return [];
  // the bell's tail: when each answer was given
  const when = {};
  for (const b of bellAnswers(bell)) when[`${b.id}\0${b.text}`] = b.at;
  return left.map(([id, text]) => ({ id, text, at: when[`${id}\0${text}`] }))
    .filter(a => a.at && now - a.at >= UNRUNG_MIN * 60_000).sort((a, b) => a.at - b.at);
}

/** The watchdog's one alarm for answers left unrung (T124), or null: it goes when each has rung or been answered. */
export function unrungItem(left, now = Date.now()) {
  if (!left.length) return null;
  const mins = Math.round((now - left[0].at) / 60_000);
  const ids = left.map(a => a.id).join(", ");
  return {
    id: "W-unrung",
    title: `${left.length === 1 ? "An answer" : `${left.length} answers`} unrung ${mins} min: ${ids}`,
    what: `The doorbell hasn't rung the PM with ${left.length === 1 ? "your answer" : "your answers"} (${ids}) for ${mins} minutes: its hooks may have unloaded (a harness sync removed its folder, T124) or the PM isn't running. PM: act on ${left.length === 1 ? "it" : "each"}, then clear it with ringmaster answer <id>. If the doorbell has stopped, restart the PM (Restart PM on the board, or ringmaster pm --continue in its window).`,
    commands: [],
    // one Not now holds while answers stay unrung, whatever the minutes and ids say
    snooze: "unrung answers",
    auto: "watchdog",
  };
}
