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
import { restartRunning } from "./pm-restart.mjs";
import { proc } from "./proc.mjs";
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

/** Codex has a live external doorbell but its hooks invoke the launcher's absolute script (T760).
 *  current can move between bin/ringmaster resolving it and the doorbell stamping its version.
 *  Match the recorded launcher even while idle, using its start time to exclude reused pids. */
export function codexPmRelease(pm, info = proc.info, harness = HARNESS) {
  if (pm?.harness !== "codex" || !Number.isInteger(pm.pid) || pm.pid <= 0 || !pm.start) return null;
  const p = info(pm.pid);
  if (!p || p.state === "Z" || p.start !== pm.start) return null;
  const argv = p.argv;
  // Linux exposes individual arguments. On macOS ps supplies one line, including spaces in the harness path.
  const script = argv?.length
    ? (path.basename(argv[0]) === "node" && argv[2] === "run" ? argv[1] : null)
    : /^(?:[^ ]*\/)?node (.+?\/core\/pm-codex\.mjs) run(?: |$)/.exec(p.args ?? "")?.[1];
  const match = /^(.*)\/releases\/([0-9a-f]+)\/core\/pm-codex\.mjs$/.exec(script ?? "");
  if (!match) return null;
  return match[1] === fs.realpathSync(harness) ? match[2] : null;
}

/** The releases the doorbells and Codex hooks run from (each registered project's state and this process's own STATE),
 *  without repeats: sync's prune never removes one of these (T124). A doorbell loaded from a checkout or from the live
 *  folder (T146) names none itself. Check the Codex launcher independently of the doorbell stamp. */
export function doorbellsInUse(projects = MACHINE.projects ?? []) {
  const states = [STATE, ...projects.map(p => stateFor(projectPaths(p).name))];
  const out = new Set();
  for (const s of new Set(states)) {
    const hook = codexPmRelease(readJson(path.join(s, "pm.json"), null));
    if (hook) out.add(hook);
    const d = readJson(`${s}/doorbell.json`, {}), v = d?.version;
    if (d?.live === true) continue;
    if (typeof v === "string" && /^[0-9a-f]+$/.test(v)) out.add(v);
  }
  return [...out];
}

/** The releases the landing runners run from (T622): each registered project's (and this process's) <state>/landing.lock
 *  names its runner's pid, and a live runner's command line names its release (`node …/releases/<hash>/core/suite.mjs
 *  _land`: kickLanding spawns it from the release's real path). A landing spawns merge.mjs and its suite from that
 *  folder for as long as it runs, so sync's prune keeps it; a dead runner (or a pid another process took since) names
 *  none, so a stale lock never keeps a release. */
export function landingsInUse(projects = MACHINE.projects ?? [], info = proc.info) {
  const states = [STATE, ...projects.map(p => stateFor(projectPaths(p).name))];
  const out = new Set();
  for (const s of new Set(states)) {
    const pid = Number(String(readJson(`${s}/landing.lock`, {})?.pid ?? ""));
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const p = info(pid);
    if (!p || p.state === "Z") continue;
    const m = /\/releases\/([0-9a-f]+)\/core\/suite\.mjs _land\b/.exec(p.args ?? "");
    if (m) out.add(m[1]);
  }
  return [...out];
}
/** Every release sync's prune keeps whatever its age: the doorbells' (T124) and the running landings' (T622). */
export const releasesInUse = (projects = MACHINE.projects ?? []) => [...new Set([...doorbellsInUse(projects), ...landingsInUse(projects)])];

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

// The unrung alarm heals itself (T614). Past UNRUNG_MIN the watchdog decides, for the answers still unrung:
// - an answer whose item has left the queue (the PM took it off by hand, the answer left behind) has nothing to ring:
//   its mark clears, no alarm, no restart;
// - a PM that can ring (its process alive, its doorbell loaded and beating) is slow, never restarted: W-unrung as before;
// - a PM that can't (its process gone, or its doorbell not loaded, behind, or silent) is restarted: the restart goes
//   through pm-restart.json (core/pm-restart.mjs, healRestart), so the board's Restart PM is refused while it runs, and
//   the watchdog starts none while any restart runs. Nor does it while a PM window opened before is open with no PM in it
//   (T978): it waits WINDOW_WAIT_MIN for that one, then W-unrung-heal says to look at it or close it. One restart per
//   answer id, two an hour across all answers, both kept in <state>/unrung-heal.json (the watchdog's and the heal's own
//   file, never the board's).
// When healing fails (the restart stopped or went silent, the fresh PM never came up or is logged out, the answer still
// unrung HEAL_WAIT_MIN after a done restart, or a cap or the machine stops a restart), one alarm, W-unrung-heal, says
// what was tried and why it failed; it goes once each of its answers rings or is answered.

/** How often the doorbell rewrites its beat in doorbell.json (doorbell/hooks/register.tsx, core/pm-interactive.mjs). */
export const BEAT_MS = 30_000;
/** A beat older than this: the doorbell's hooks aren't running (unloaded mid-session, or the process is hung). */
export const BEAT_STALE_MS = 2 * 60_000;
/** How long an answer may stay unrung after a done restart before W-unrung-heal goes up. */
export const HEAL_WAIT_MIN = 5;
/** T978: how long, from when it opened, a PM window with no PM in it yet is waited for before W-unrung-heal goes up. No
 *  second window is opened beside it even then: that would be a second PM once the first got going. */
export const WINDOW_WAIT_MIN = 5;
/** The most watchdog restarts in any rolling hour, across all answers. */
export const HOUR_CAP = 2;
export const healFile = (state) => `${state}/unrung-heal.json`;
const HOUR = 60 * 60_000;

/** The ids on the queue (decide, look, run): an answer whose id isn't among them has nothing left to ring. */
export function queueIds(queue) {
  const q = readJson(queue, {}) ?? {};
  return new Set(["decide", "look", "run"].flatMap(k => (Array.isArray(q[k]) ? q[k] : []).map(i => i?.id)).filter(Boolean));
}

/**
 * Whether the PM can ring an answer: { can: true } or { can: false, gone, why, pm }. `pm` is pm.json (the PM's process as
 * `ringmaster pm` recorded it). Gone: no record, or its process has ended. A beat under BEAT_STALE_MS can ring, behind
 * or not; an older one can't. With no `beat` (a doorbell from before the beat): no version, a doorbell behind the
 * harness, or a doorbell.json written before this PM process started can't ring. A doorbell.json that doesn't parse (read
 * mid-write) is unknown: counted as able to ring, so nothing is restarted on it.
 * @param {{ alive: (pid: number, start?: string) => boolean }} p
 */
export function pmRings(state, p, now = Date.now(), harness = HARNESS) {
  const pm = readJson(`${state}/pm.json`, null);
  if (!pm?.pid) return { can: false, gone: true, why: "there is no record of the PM's process (pm.json)", pm: null };
  if (!p.alive(pm.pid, pm.start)) return { can: false, gone: true, why: `the PM's process (pid ${pm.pid}) is gone`, pm };
  const hookless = (why) => ({ can: false, gone: false, why, pm });
  // read as text first: a doorbell.json caught mid-write (empty, or half a line) is unknown, never hookless, so a live
  // PM is never restarted on a torn read
  let raw = null;
  try { raw = fs.readFileSync(`${state}/doorbell.json`, "utf8"); } catch { /* none: never loaded */ }
  let running = {};
  if (raw !== null) {
    try { running = JSON.parse(raw) ?? {}; } catch { return { can: true, unknown: true }; }
    if (typeof running !== "object") return { can: true, unknown: true };
  }
  // a fresh beat means its hooks run, behind or not (a release-folder doorbell beats until the PM restarts onto the live one)
  if (running.beat !== undefined) {
    const beat = Date.parse(running.beat);
    if (!(now - beat < BEAT_STALE_MS)) return hookless(`its doorbell's last beat was ${Number.isFinite(beat) ? `${Math.round((now - beat) / 60_000)} min ago` : "unreadable"}`);
    return { can: true };
  }
  // a doorbell from before the beat: no version, or behind the harness, can't ring; else loaded in this process when
  // doorbell.json was written after the process started
  if (!running.version) return hookless("its doorbell isn't running (no version in doorbell.json)");
  if (doorbellStatus(state, harness).behind) return hookless("its doorbell is older than the harness");
  if (!(Date.parse(running.at) >= Date.parse(pm.at))) return hookless("its doorbell hasn't loaded since the PM started");
  return { can: true };
}

/** The heal's own record: { tried: { id: ms }, restarts: [ms], last: { at, ids, why } | null, waited?: the PM window the
 *  log has said it waits for, "<pid> <start>" (T978) }. */
export function readHeal(state) {
  const h = readJson(healFile(state), {}) ?? {};
  return {
    tried: h.tried && typeof h.tried === "object" ? h.tried : {},
    restarts: Array.isArray(h.restarts) ? h.restarts.filter(Number.isFinite) : [],
    last: h.last && Array.isArray(h.last.ids) ? h.last : null,
    ...(typeof h.waited === "string" ? { waited: h.waited } : {}),
  };
}

const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

/**
 * The watchdog's heal decision (T614, above), pure. `left`: unrungAnswers' list; `onQueue`: queueIds; `heal`: readHeal;
 * `restart`: the newest pm-restart.json (readRestart); `rings`: pmRings; `login`: the PM-logged-out run (pm-login.json's
 * `run`) or null; `terminal`: the machine's; `window`: the PM window opened last while it is still open ({ pid, start,
 * ageS }, core/pm-restart.mjs windowRecord) or null. Returns { left (the answers still marked, for W-unrung), alarm
 * (W-unrung-heal or null), launch ({ ids, why, gone } or null), heal (the record to keep), log (a line for the watchdog's
 * log, or "") }.
 */
export function healPlan({ left, onQueue, heal, restart, rings, login = null, terminal = "", window = null, now = Date.now() }) {
  const marked = left.filter(a => onQueue.has(a.id));
  const kept = {
    // an answer's one restart is kept a day (an id asked again later is a new question)
    tried: Object.fromEntries(Object.entries(heal.tried).filter(([, t]) => now - t < 24 * HOUR)),
    restarts: heal.restarts.filter(t => now - t < HOUR),
    last: heal.last,
    // kept while that window is open, so its wait is logged once
    ...(window && heal.waited === `${window.pid} ${window.start}` ? { waited: heal.waited } : {}),
  };
  const out = (alarm = null, launch = null, h = kept, log = "") => ({ left: marked, alarm, launch, heal: h, log });
  if (!marked.length || restartRunning(restart, now)) return out();
  const ids = marked.map(a => a.id);
  // a PM window open with no PM in it (T978): it may still come up, so nothing here says to start another
  const coming = rings.gone && window;
  const alarm = (tried, why, next = coming ? LOOK_OR_CLOSE : undefined) => healItem(ids, tried, why, next);
  const last = kept.last, covered = last ? ids.filter(id => last.ids.includes(id)) : [];
  // how the last restart went, while any answer it was for is still unrung
  const rec = covered.length && restart?.by === "watchdog" && Date.parse(restart.at) >= last.at ? restart : null;
  if (rec) {
    const tried = `restarted the PM at ${clock(last.at)} because ${last.why}${rec.handoff ? ` (handoff: ${rec.handoff})` : ""}`;
    if (rec.step === "stopped") return out(alarm(tried, `the restart stopped: ${rec.why ?? "no reason given"}`));
    if (rec.step !== "done") return out(alarm(tried, `the restart went silent at its ${rec.step} step (no word from it in over a minute)`));
    if (login) return out(alarm(tried, `the fresh PM is logged out: run /login in its window`));
    if (rings.gone) return out(alarm(tried, `the fresh PM came up, then its process ended (${rings.why}): its window says why, e.g. a usage limit or a login`));
    const mins = Math.floor((now - Date.parse(rec.updated ?? rec.at)) / 60_000);
    if (mins >= HEAL_WAIT_MIN) return out(alarm(tried, `${covered.join(", ")} still unrung ${mins} min after the restart finished`));
    // done, and the fresh PM has a few minutes to ring
    return out();
  }
  if (rings.can) return out();
  const fresh = ids.filter(id => !(id in kept.tried));
  const refused = !fresh.length ? `each of these answers has had its one restart, and the PM still can't ring: ${rings.why}`
    : kept.restarts.length >= HOUR_CAP ? `the watchdog has restarted the PM ${kept.restarts.length} times in the last hour, its most; the PM can't ring: ${rings.why}`
    : !terminal ? `the machine config has no terminal to open a fresh PM in; the PM can't ring: ${rings.why}` : "";
  if (coming) {
    const mins = Math.floor(window.ageS / 60);
    if (mins >= WINDOW_WAIT_MIN) return out(alarm("no restart", `a PM window has been open ${mins} min with no PM in it, and a second one could start a second PM`, refused ? undefined : LOOK_OR_CLOSE_REOPENS));
    const waited = `${window.pid} ${window.start}`;
    return kept.waited ? out() : out(null, null, { ...kept, waited }, `${ids.join(", ")} unrung and the PM is gone, but a PM window is still coming up (pid ${window.pid}): waiting for it, up to ${WINDOW_WAIT_MIN} min from when it opened`);
  }
  if (refused) return out(alarm("no restart", refused));
  return out(null, { ids, why: rings.why, gone: rings.gone }, {
    tried: { ...kept.tried, ...Object.fromEntries(ids.map(id => [id, now])) },
    restarts: [...kept.restarts, now],
    last: { at: now, ids, why: rings.why },
  });
}

/** What to do about a PM window that is open with no PM in it (T978), and when the watchdog opens the next one itself. */
const LOOK_OR_CLOSE = "Look at the PM's window, it may be asking you something, or close it and press Start the PM on the board";
const LOOK_OR_CLOSE_REOPENS = "Look at that window, it may be asking you something, or close it: the watchdog opens a fresh one at its next check";
/** W-unrung-heal: the self-heal failed for answers `ids`; `tried` what the watchdog did, `why` why it didn't ring them,
 *  `next` what the designer can do. */
export function healItem(ids, tried, why, next = "Look at the PM's window, or start it with ringmaster pm --continue") {
  const list = ids.join(", ");
  return {
    id: "W-unrung-heal",
    title: `The PM couldn't be restarted to ring ${list}`,
    what: `${ids.length === 1 ? "An answer" : "Answers"} (${list}) stayed unrung and the watchdog tried to heal it. Tried: ${tried}. Failed: ${why}. ${next}. This clears once ${ids.length === 1 ? "the answer rings or is answered" : "each answer rings or is answered"}.`,
    commands: [],
    snooze: "unrung heal",
    auto: "watchdog",
  };
}
