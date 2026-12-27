#!/usr/bin/env node
// `ringmaster previews` (D231): built previews for the designer's phone, served from one folder on localhost and
// reached over the tailnet behind `tailscale serve --set-path /preview` (which strips /preview before it proxies).
//   folder  machine config `previewsDir`, default ~/.local/share/ringmaster-previews (one subfolder per preview)
//   port    machine config `previewsPort`, default 4790; bound to 127.0.0.1 only
// It serves files under that folder and nothing else: no directory listings (a folder without index.html is a 404),
// no dotfiles, no path that leads out of the folder (through .. or a link), GET and HEAD only. Host must be loopback
// or the machine config's `remoteHost` (the tailnet name), as the board's rule.
//
// A page can't act as the board (T1041). On the tailnet name the two share one address, so each answer here tells the
// browser to run the page in a sandbox with no origin of its own (SANDBOX, no allow-same-origin): its script can't read
// what the board answers, and the board refuses its presses. The header comes from here, so pages published before are
// covered. Without an origin a page's module scripts, fonts and data files load only if any origin may read them, and at
// the plain address that would let any website read a page. So the plain address leads to /~<key>/<name>/, a key per page
// that can't be guessed and lasts until this server restarts (an old one leads to the new); only there may others read.
// IN_PAGE goes first in each page there: storage and cookies in memory, where a page without an origin has none (they
// would throw), workers from the page's own files, its own pictures readable from a canvas, and a built site's fonts.
//
//   ringmaster previews publish <name> <folder>   (T297) copies a study page's folder (it must hold index.html) into the
//        previews folder as <name>, replacing what was there, and prints its address: https://<remoteHost>/preview/<name>/,
//        or http://localhost:<port>/<name>/ when there's no remoteHost. A name is letters, digits, . _ - (no .., no /,
//        not starting with a dot). Links and dotfiles in the folder aren't copied (the server wouldn't serve them).
//        A study keeps every round (T894): each publish also stays at <address>round-N/, and <address> shows the newest.
//        They're inside the study's own folder, so removing <name> from the previews folder removes every round.
//        It records the publish (T399) in the folder's .studies.json (a dotfile, never served): the project it ran in,
//        the card when given as `--card <id>`, and when; `--note "<what it found>"` (T400) records the study's one-line
//        note, shown under its title in the board's list and on its line in the asker's and a study member's index.
//        `--study` (T436) marks the page a study whose look goes up at the member's first done: a review send-back waits
//        for that look (core/study-first.mjs). A republish without it keeps the mark; a page without it (a site or game
//        preview for a non-study card) is never waited on.
//   ringmaster previews note <name> "<text>"   (T400) adds or changes a study's note later ("" removes it).
//
// The studies (T399): the pages in the folder that are studies, for the board's Studies list and the asker's prompt. A
// page is a folder holding index.html; a built app (manifest.webmanifest or _next/ in it: the board and site builds) is
// left out (even when publish recorded it: merge publishes `site`) unless a study look links it or it's a playable study
// (T1026: its record's study mark, or rounds kept), which stays listed between its rounds.
import { droppedSaid } from "./board/drop-words.mjs";
import { execFileSync } from "node:child_process";
import { captureCard, captureLimit, checkPictures, isStudy, pictures } from "./capture-limit.mjs";
export { isStudy };
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DATA, MACHINE, NAME, PROJECT, projectPaths } from "./paths.mjs";
import { isMain } from "./queue-lib.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav",
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm",
};

/** The previews folder, port and tailnet name from the machine config. */
export const previewsDir = () => MACHINE.previewsDir || path.join(os.homedir(), ".local/share/ringmaster-previews");
export const previewsPort = () => Number(MACHINE.previewsPort || 4790);
const tailnetName = (h) => (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h ?? "") ? h.toLowerCase() : "");

/** Why `name` can't be a preview's name, or "": letters, digits, . _ -, not starting with a dot (so no .. and no /). */
export function nameProblem(name) {
  if (typeof name !== "string" || !name) return "a preview needs a name";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes("..")) return `${JSON.stringify(name)} isn't a preview name: letters, digits, . _ - only, starting with a letter or digit, no ..`;
  return "";
}

/** A preview's address: on the tailnet when the machine has a remoteHost (it opens on the laptop and the phone), else
 *  on localhost. */
export function previewUrl(name, { remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  const remote = tailnetName(remoteHost);
  return remote ? `https://${remote}/preview/${name}/` : `http://localhost:${port}/${name}/`;
}

/** Where a preview's address starts, on this machine: a link anywhere else isn't one. */
export const previewBases = ({ remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) =>
  [...(tailnetName(remoteHost) ? [`https://${tailnetName(remoteHost)}/preview/`] : []), `http://localhost:${port}/`, `http://127.0.0.1:${port}/`];

/** The preview a URL names (one previewUrl makes, on this machine's remoteHost or localhost, or that page's address as the
 *  browser shows it, with its key), or "". */
export function previewOf(url, { remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  let u;
  try { u = new URL(String(url)); } catch { return ""; }
  const remote = tailnetName(remoteHost);
  const m = u.protocol === "https:" && remote && u.host.toLowerCase() === remote ? u.pathname.match(/^\/preview\/(?:~[\w-]+\/)?([^/]+)\/(index\.html)?$/)
    : u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname) && Number(u.port) === port ? u.pathname.match(/^\/(?:~[\w-]+\/)?([^/]+)\/(index\.html)?$/) : null;
  return m && !nameProblem(m[1]) ? m[1] : "";
}

/** Whether preview `name` is up: its index.html is a file inside the previews folder (what the server answers). */
export function published(name, dir = previewsDir()) {
  if (nameProblem(name)) return false;
  try {
    const root = fs.realpathSync(dir), index = fs.realpathSync(path.join(root, name, "index.html"));
    return index.startsWith(root + path.sep) && fs.statSync(index).isFile();
  } catch { return false; }
}

// A study's rounds (T894): <name>/round-1/, round-2/ and on, each publish whole; the newest is also at <name>/ itself.
// ROUNDS_MARK (a dotfile: never copied in, never served) says the round-N folders there are kept rounds, not the page's own.
const ROUND = /^round-([1-9]\d{0,5})$/;
const ROUNDS_MARK = ".rounds";
const roundsIn = (folder) => (fs.existsSync(path.join(folder, ROUNDS_MARK)) ? fs.readdirSync(folder, { withFileTypes: true }).filter(e => e.isDirectory() && ROUND.test(e.name)).map(e => Number(e.name.match(ROUND)[1])) : []);

/** Copies a folder's files to `to` as hard links (no more disk used), leaving out links and dotfiles. */
function linkTree(from, to) {
  const entries = fs.readdirSync(from, { withFileTypes: true }); // read before `to` is made: it can be inside `from`
  fs.mkdirSync(to, { recursive: true });
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    if (e.isDirectory()) linkTree(path.join(from, e.name), path.join(to, e.name));
    else if (e.isFile()) fs.linkSync(path.join(from, e.name), path.join(to, e.name));
  }
}

/** Puts the rounds in `tmp`, a study's new page about to replace the one at `dest`: the ones kept there (its page as
 *  round 1 when it was published before rounds were kept), then the new page as the next. A `dest` or page that is a link
 *  gives no round: it can lead out of the previews folder, where the server refuses to go. */
function keepRounds(tmp, dest) {
  const at = (f) => fs.lstatSync(f, { throwIfNoEntry: false }), here = !!at(dest)?.isDirectory();
  const kept = here ? roundsIn(dest) : [], first = here && !kept.length && !!at(path.join(dest, "index.html"))?.isFile();
  linkTree(tmp, path.join(tmp, `round-${first ? 2 : Math.max(0, ...kept) + 1}`));
  if (first) linkTree(dest, path.join(tmp, "round-1"));
  for (const n of kept) linkTree(path.join(dest, `round-${n}`), path.join(tmp, `round-${n}`));
  fs.writeFileSync(path.join(tmp, ROUNDS_MARK), "");
}

// Only openProjectStudy can mark a copy discovered by the project study scan.
const projectStudyCopy = Symbol("project study copy");

/**
 * Copies `folder` into the previews folder as `name` (T297), replacing an earlier one whole; returns its URL. A study
 * (`study`, its record's mark, its card's, or one with rounds already) keeps each publish as a round (T894). Throws
 * naming why not: a bad name, no index.html in the folder, or a folder that holds the previews folder. Links and dotfiles
 * aren't copied; the new copy goes in beside under a dot name (never served) and is renamed into place.
 */
export function publishPreview(name, folder, { card, study, idea = "", [projectStudyCopy]: fromProject, dir = previewsDir(), remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  const bad = nameProblem(name);
  if (bad) throw new Error(bad);
  let src;
  try { src = fs.realpathSync(folder); } catch { throw new Error(`no folder at ${folder}`); }
  if (!fs.statSync(src).isDirectory()) throw new Error(`${folder} isn't a folder`);
  const index = path.join(src, "index.html");
  if (!fs.existsSync(index) || fs.lstatSync(index).isSymbolicLink() || !fs.statSync(index).isFile()) throw new Error(`${folder} has no index.html: a study page's folder holds its page as index.html`);
  fs.mkdirSync(dir, { recursive: true });
  const root = fs.realpathSync(dir);
  if (root === src || root.startsWith(src + path.sep)) throw new Error(`${folder} holds the previews folder itself`);
  const dest = path.join(root, name), tmp = path.join(root, `.${name}.new-${process.pid}`), old = path.join(root, `.${name}.old-${process.pid}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  let rounds = !fromProject && (study === true || readManifest(root)[name]?.study === true || fs.existsSync(path.join(dest, ROUNDS_MARK)));
  // an idea's page (T1042) has no card, and like a study's no limit on its pictures
  if (!fromProject && !idea && !builtApp(src)) {
    const policy = captureLimit(card);
    if (!card) console.error("ringmaster previews publish: no card found: default limit");
    if (policy.study) rounds = true;
    else checkPictures(pictures(src, true).size, policy.publishLimit);
  }
  // a study's round-N addresses are its kept rounds': a folder of that name in the page (made from a published one) stays out
  const taken = rounds ? fs.readdirSync(src).filter(f => ROUND.test(f.toLowerCase())) : []; // Round-1 is round-1 on a Mac's disk
  if (taken.length) console.error(`ringmaster previews publish: left out ${taken.join(", ")}: a study's earlier rounds are kept at those addresses`);
  fs.cpSync(src, tmp, { recursive: true, filter: (f) => f === src || (!path.basename(f).startsWith(".") && !fs.lstatSync(f).isSymbolicLink() && !(path.dirname(f) === src && taken.includes(path.basename(f)))) });
  if (rounds) keepRounds(tmp, dest);
  const had = fs.existsSync(dest);
  if (had) fs.renameSync(dest, old);
  fs.renameSync(tmp, dest);
  if (had) fs.rmSync(old, { recursive: true, force: true });
  return previewUrl(name, { remoteHost, port });
}

/** The folder's record of what `previews publish` published (T399): { [name]: { project?, card?, at } }. */
export const STUDIES_FILE = ".studies.json";
const readManifest = (dir) => { try { const m = JSON.parse(fs.readFileSync(path.join(dir, STUDIES_FILE), "utf8")); return m && typeof m === "object" && !Array.isArray(m) ? m : {}; } catch { return {}; } };

const writeManifest = (dir, m) => {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, STUDIES_FILE), tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + "\n");
  fs.renameSync(tmp, file);
};

/** What the manifest has of page `name`, or null. */
export const pageRecord = (name, dir = previewsDir()) => { const m = readManifest(dir); return Object.hasOwn(m, name) && m[name] && typeof m[name] === "object" ? m[name] : null; };

/** A study's note (T400): one line, what it found; whitespace folded, at most NOTE_MAX characters. */
export const NOTE_MAX = 200;
export const noteOf = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const noteProblem = (note) => (note.length > NOTE_MAX ? `a note is one line of at most ${NOTE_MAX} characters (this one is ${note.length})` : "");

/** Records `name`'s publish in the folder's manifest (T399): its project and card when known, and when. A note (T400)
 *  replaces the one there; without one, an earlier note stays (a republish keeps what the study found). `source` marks
 *  a project study's copy (T400): the folder it was copied from. */
export function recordPublish(name, { project = "", card = "", idea = "", research = false, decide = "", note, source = "", study, at = new Date().toISOString(), dir = previewsDir() } = {}) {
  const m = readManifest(dir), had = m[name] && typeof m[name] === "object" ? m[name] : {};
  const n = note === undefined ? (typeof had.note === "string" ? had.note : "") : noteOf(note);
  const bad = noteProblem(n);
  if (bad) throw new Error(bad);
  const isStudy = study === undefined ? had.study === true : study === true;
  m[name] = { ...(project ? { project } : {}), ...(card ? { card } : {}), ...(idea || had.idea ? { idea: idea || had.idea } : {}), ...(research || had.research ? { research: true } : {}), ...(decide || had.decide ? { decide: decide || had.decide } : {}), ...(n ? { note: n } : {}), ...(source ? { source } : {}), ...(isStudy ? { study: true } : {}), at };
  writeManifest(dir, m);
}

/** Adds, changes or (with "") removes study `name`'s note (T400), keeping the rest of its record. A study publish never
 *  recorded (an older page, a project study) gets a record holding only the note. */
export function setNote(name, text, { dir = previewsDir() } = {}) {
  const bad = nameProblem(name) || noteProblem(noteOf(text));
  if (bad) throw new Error(bad);
  const m = readManifest(dir), rec = m[name] && typeof m[name] === "object" ? { ...m[name] } : {};
  const n = noteOf(text);
  if (n) rec.note = n; else delete rec.note;
  if (Object.keys(rec).length) m[name] = rec; else delete m[name];
  writeManifest(dir, m);
}

/** Whether a preview folder is a built app (T399): a web manifest or Next's _next/ in it. */
export const builtApp = (folder) => fs.existsSync(path.join(folder, "manifest.webmanifest")) || fs.existsSync(path.join(folder, "_next"));

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
/** A page's <title> from the head of its HTML (its first 8 KB), entities decoded, spaces folded; "" with none. */
export function titleOf(html) {
  const m = String(html).match(/<title[^>]*>([^<]*)<\/title>/i);
  return m ? m[1].replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (e, k) => ENTITIES[k.toLowerCase()] ?? (k[0] === "#" ? String.fromCodePoint(k[1].toLowerCase() === "x" ? parseInt(k.slice(2), 16) : Number(k.slice(1))) : e)).replace(/\s+/g, " ").trim() : "";
}

// titles by index.html path and its mtime, so a board read opens only pages that changed
const titles = new Map();
const headTitle = (file, mtimeMs) => {
  const had = titles.get(file);
  if (had && had.mtimeMs === mtimeMs) return had.title;
  let title = "";
  try {
    const fd = fs.openSync(file, "r"), buf = Buffer.alloc(8192);
    try { title = titleOf(buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString("utf8")); } finally { fs.closeSync(fd); }
  } catch {}
  titles.set(file, { mtimeMs, title });
  return title;
};

/**
 * The studies (T399), newest first: { name, title, note?, project?, card?, at (ISO), path (its index.html), url, source? }.
 * The title is a study look's when one links the page (`looks`: the queue's looks), else the page's <title>, else its
 * name; `at` is when publish recorded it, else index.html's modified time; the note (T400) is the manifest's. Reads only
 * the folder's top level, each page's index.html stat, and the head of a page whose index.html changed since the last
 * read. `projects` (T400: the board's { name, root }) adds the studies kept inside them (projectStudies), each opened
 * through `open(name)` (the board's link that copies it into the folder); a copy made that way (its record has a
 * `source`) is listed once, as its project's. `project` (T403: a board's) keeps only that project's: the pages whose
 * record names it, the ones a study look in `looks` (that board's queue) links, and its own project studies. `known`
 * (T1026): the pages the designer has answered as studies there (answeredStudies), so a built one is listed as a study is.
 */
export function studiesIndex({ dir = previewsDir(), looks = [], known = [], projects = [], project = "", open = (n) => `/api/study?name=${encodeURIComponent(n)}`, remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  let names;
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && !nameProblem(e.name)).map(e => e.name); } catch { names = []; }
  const manifest = readManifest(dir);
  const recOf = (n) => (manifest[n] && typeof manifest[n] === "object" ? manifest[n] : null);
  const noteIn = (rec) => (typeof rec?.note === "string" && rec.note ? { note: rec.note } : {});
  const lookTitle = {};
  for (const l of looks) if (l?.study === true && l.link && l.title) { const n = previewOf(l.link, { remoteHost, port }); if (n && !(n in lookTitle)) lookTitle[n] = String(l.title); }
  const out = [];
  for (const name of names) {
    const folder = path.join(dir, name), index = path.join(folder, "index.html");
    let st;
    try { st = fs.statSync(index); } catch { continue; }
    if (!st.isFile()) continue;
    const rec = recOf(name);
    if (project && rec?.project !== project && !(name in lookTitle)) continue; // another project's, or not recorded (T403)
    if (typeof rec?.source === "string" && rec.source) continue; // a project study's copy: listed as its project's below
    // a built app stays out even when publish recorded it (merge publishes `site`), unless a study look links it or it's a
    // study itself, by its record, its rounds or the designer's answer: a playable one stays between its looks (T1026)
    if (!(name in lookTitle) && rec?.study !== true && !known.includes(name) && builtApp(folder) && !fs.existsSync(path.join(folder, ROUNDS_MARK))) continue;
    const at = rec && !Number.isNaN(Date.parse(rec.at)) ? new Date(rec.at).toISOString() : new Date(st.mtimeMs).toISOString();
    out.push({
      name, title: lookTitle[name] || headTitle(index, st.mtimeMs) || name, ...noteIn(rec),
      ...(typeof rec?.project === "string" && rec.project ? { project: rec.project } : {}), ...(typeof rec?.card === "string" && rec.card ? { card: rec.card } : {}), ...(typeof rec?.decide === "string" && rec.decide ? { decide: rec.decide } : {}),
      ...(typeof rec?.idea === "string" && rec.idea ? { idea: rec.idea } : {}), ...(rec?.research === true ? { research: true } : {}),
      at, path: index, url: previewUrl(name, { remoteHost, port }),
    });
  }
  // a page published by hand under a project study's name keeps it (the study can't be opened over it)
  for (const s of projectStudies(project ? projects.filter(p => p?.name === project) : projects)) if (!out.some(x => x.name === s.name)) out.push({ ...s, ...noteIn(recOf(s.name)), url: open(s.name) });
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.name.localeCompare(b.name)));
}

// The backfill (T403): the pages published before publish recorded a project (T399) get one, once, so each board lists
// only its own. Three layers, each naming a project only when exactly one fits:
//   address  a file in the project's data folder links the page (/preview/<name>/, ringmaster-previews/<name>/ or
//            `previews publish <name>`)
//   card     the name carries a card id (t225-chests: T225) and the project's brief for that card is named with a word
//            of the page's name (T225-chests-all-powerups.md)
//   task     a brief or report in the project's tasks folder names the page
// The layers that name one must agree; when two name different projects the page stays unmatched (listed on no board,
// untouched on disk). A file naming more than LIST_MAX of the pages (counting the names with a digit or a dash) is a
// list (an index, a report about studies), not a page's own, and is left out.
const LIST_MAX = 3;
const DATA_FILE = /\.(json|jsonl|md)$/;
const dataFiles = (dir) => {
  const out = [];
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === "node_modules" || e.isSymbolicLink()) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f); else if (DATA_FILE.test(e.name)) out.push(f);
    }
  };
  walk(dir);
  return out;
};
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const esc = (n) => n.replace(/[.]/g, "\\.");

/**
 * Matches the previews folder's unrecorded pages to `projects` ({ name, data, tasks }: projectPaths'): { matched:
 * [{ name, project, by }], unmatched: [{ name, title, found: { address, card, task } }] } (each layer's project, or null).
 * With `write`, records each match's project in the manifest (nothing else in its record changes); a match whose page
 * got a project since the index was read keeps that one and is marked `skipped`.
 */
export function backfillProjects({ dir = previewsDir(), projects = [], write = false, beforeWrite = () => {} } = {}) {
  const all = studiesIndex({ dir }).filter(s => !s.source), pages = all.filter(s => !s.project);
  // a list names many pages, recorded or not (so a second run counts it as the first did); only the distinctive names
  // count (a plain word, like cards, is everyday prose too)
  const counted = all.map(s => s.name).filter(n => /[-\d]/.test(n)).map(n => new RegExp(`(?<![\\w-])${esc(n)}(?![\\w-])`));
  const own = (text, re) => re.test(text) && counted.filter(r => r.test(text)).length <= LIST_MAX;
  const files = projects.map(p => ({ p, data: dataFiles(p.data).map(read), tasks: [...ls(p.tasks).map(f => path.join(p.tasks, f)), ...ls(path.join(p.tasks, "reports")).map(f => path.join(p.tasks, "reports", f))].filter(f => f.endsWith(".md")).map(read) }));
  const only = (list) => (list.length === 1 ? list[0] : null);
  const matched = [], unmatched = [];
  for (const s of pages) {
    const address = new RegExp(`(/preview/|ringmaster-previews/|previews publish )${esc(s.name)}(?![\\w-])`);
    const named = new RegExp(`(?<![\\w-])${esc(s.name)}(?![\\w-])`);
    const id = s.name.match(/(?:^|-)t(\d+)/i), words = s.name.replace(/(?:^|-)t\d+[a-z]?/i, "").split("-").filter(w => w.length > 2).map(w => w.toLowerCase());
    const found = {
      address: only(files.filter(x => x.data.some(t => own(t, address))).map(x => x.p.name)),
      card: id && words.length ? only(files.filter(x => ls(x.p.tasks).some(f => f.startsWith(`T${id[1]}-`) && words.some(w => f.toLowerCase().includes(w)))).map(x => x.p.name)) : null,
      task: only(files.filter(x => x.tasks.some(t => own(t, named))).map(x => x.p.name)),
    };
    const said = [...new Set(Object.values(found).filter(Boolean))];
    if (said.length === 1) matched.push({ name: s.name, project: said[0], by: Object.keys(found).filter(k => found[k]).join("+") });
    else unmatched.push({ name: s.name, title: s.title, found });
  }
  if (write && matched.length) {
    beforeWrite(); // (tests: a publish landing between the read and the write)
    const m = readManifest(dir);
    // read again just before writing: a project recorded since the index was read (a publish meanwhile) is never overwritten
    for (const x of matched) {
      const had = m[x.name] && typeof m[x.name] === "object" ? m[x.name] : {};
      if (typeof had.project === "string" && had.project) { x.skipped = true; continue; }
      m[x.name] = { ...had, project: x.project };
    }
    writeManifest(dir, m);
  }
  return { matched, unmatched };
}

// Project studies (T400): pages kept inside a project, outside the previews folder.
/** A folder that holds a study: named study, studies or *-study (any case). */
export const STUDY_FOLDER = /^(study|studies|.+-study)$/i;
/** Folders the scan never enters: dot folders, dependencies and build output. */
const SKIP = new Set(["node_modules", "dist", "build", "out", "coverage", "vendor", "target", "__pycache__"]);
/** How deep under a project's root the scan looks for a study folder (pages/intro-study is 2). */
export const SCAN_DEPTH = 5;
/** How long a project's scan is kept before it walks the tree again. */
const SCAN_MS = 60_000;
const scans = new Map(); // root -> { at, list }

/** The study folders under `root`: each folder named as STUDY_FOLDER says that holds an index.html, up to SCAN_DEPTH
 *  deep, not inside one another, skipping SKIP, dot folders, links and a worktree (a path through `-team/`). */
export function scanProject(root) {
  const found = [];
  if (/-team(\/|$)/.test(root)) return found;
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".") || SKIP.has(e.name) || e.name.endsWith("-team")) continue;
      const sub = path.join(dir, e.name);
      if (STUDY_FOLDER.test(e.name)) {
        try { if (fs.lstatSync(path.join(sub, "index.html")).isFile()) { found.push(sub); continue; } } catch {}
      }
      if (depth < SCAN_DEPTH) walk(sub, depth + 1);
    }
  };
  walk(root, 1);
  return found.sort();
}

/** A project study's name: `<project>--<its folder under the root, / as ->`, kept to a preview name's letters. */
export const projectStudyName = (project, rel) => `${project}--${rel.split(path.sep).join("-")}`.replace(/[^A-Za-z0-9._-]/g, "-").replace(/\.\.+/g, ".");

/** The studies kept inside `projects` ({ name, root }): { name, title, project, at, path, source }, each project's scan
 *  kept SCAN_MS. A worktree's root (`-team/`) is skipped, so one study isn't listed once per member. */
export function projectStudies(projects = [], { now = Date.now() } = {}) {
  // two folders can make one name (pages/intro-study and pages-intro-study): the first found keeps it, the other is skipped
  const out = [], seen = new Set();
  for (const p of projects) {
    if (!p?.root || !p?.name) continue;
    let had = scans.get(p.root);
    if (!had || now - had.at > SCAN_MS) { had = { at: now, list: scanProject(p.root) }; scans.set(p.root, had); }
    for (const source of had.list) {
      const index = path.join(source, "index.html");
      let st;
      try { st = fs.statSync(index); } catch { continue; }
      const name = projectStudyName(p.name, path.relative(p.root, source));
      if (nameProblem(name) || seen.has(name)) continue;
      seen.add(name);
      out.push({ name, title: headTitle(index, st.mtimeMs) || path.relative(p.root, source), project: p.name, at: new Date(st.mtimeMs).toISOString(), path: index, source });
    }
  }
  return out;
}
/** Forgets the kept scans (tests). */
export const forgetScans = () => scans.clear();

/** The newest modified time in a folder's tree (its files, no links, no dotfiles: what publish copies), its folders' too
 *  (a file deleted or renamed changes only its folder's). */
const newest = (dir) => {
  let t = 0;
  const walk = (d) => {
    try { t = Math.max(t, fs.statSync(d).mtimeMs); } catch {}
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else try { t = Math.max(t, fs.statSync(f).mtimeMs); } catch {}
    }
  };
  walk(dir);
  return t;
};

/**
 * Opens project study `name` (T400): its address in the previews folder, copying the study's folder there first when
 * there's no copy yet or a file in the study is newer than the copy (so an open doesn't rewrite it every time). The copy
 * is recorded with its project and `source` (studiesIndex lists it once, as the project's). Throws when `name` isn't one
 * of `projects`' studies, or a page of that name was published by hand (no `source` recorded).
 */
export function openProjectStudy(name, { projects = [], dir = previewsDir(), remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  const s = projectStudies(projects).find(x => x.name === name);
  if (!s) throw new Error(`no project study named ${JSON.stringify(name)}`);
  const rec = readManifest(dir)[name];
  // a page of that name published by hand (no source recorded) is never overwritten by a copy
  if (published(name, dir) && !(rec && typeof rec === "object" && rec.source)) throw new Error(`a page named ${JSON.stringify(name)} was published by hand; not copying over it`);
  const copied = rec && rec.source === s.source && published(name, dir) ? Date.parse(rec.copied ?? "") : NaN;
  if (!(copied >= newest(s.source))) {
    publishPreview(name, s.source, { [projectStudyCopy]: true, dir, remoteHost, port });
    const m = readManifest(dir), had = m[name] && typeof m[name] === "object" ? m[name] : {};
    m[name] = { project: s.project, ...(typeof had.note === "string" && had.note ? { note: had.note } : {}), source: s.source, at: s.at, copied: new Date().toISOString() };
    writeManifest(dir, m);
  }
  return previewUrl(name, { remoteHost, port });
}

// The archive (T400): the studies a project's board has put away, in its data folder as { [name]: when } (the pages stay
// where they are). Archived ones leave the Studies list for its "Archived" foot, and a study member's index.
export const archiveFile = (data) => path.join(data, "studies-archived.json");
export function readArchived(data) {
  try { const m = JSON.parse(fs.readFileSync(archiveFile(data), "utf8")); return m && typeof m === "object" && !Array.isArray(m) ? m : {}; } catch { return {}; }
}
/** Archives (`on`) or restores study `name` in the data folder's archive; "" or why not. */
export function archiveStudy(data, name, on, { at = new Date().toISOString() } = {}) {
  const bad = nameProblem(name);
  if (bad) return bad;
  const m = readArchived(data);
  if (on) m[name] = at; else delete m[name];
  fs.mkdirSync(data, { recursive: true });
  const file = archiveFile(data), tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + "\n");
  fs.renameSync(tmp, file);
  return "";
}
/** The index split by the archive: { studies, archived } (each newest first; an archived one carries `archived`, when).
 *  With `outcomes` (T406, the board's): each study carries its `round` once one went back, and `decided` once Go ahead or
 *  Drop recorded one; the decided ones go to `decided` (a dropped one too, archived as it is), not `studies` or `archived`. */
export function splitArchived(list, archived, outcomes = {}) {
  const studies = [], away = [], decided = [];
  for (const s of list) {
    const o = outcomes[s.name] ?? {}, more = { ...(o.rounds > 0 ? { round: o.rounds + 1 } : {}), ...(o.decided ? { decided: o.decided } : {}) };
    const st = s.name in archived ? { ...s, archived: String(archived[s.name]), ...more } : { ...s, ...more };
    (o.decided ? decided : s.name in archived ? away : studies).push(st);
  }
  return { studies, archived: away, decided };
}

// A study's outcome (T406), in the board's data folder as { [name]: { rounds?, decided?: { how, at, words? } } }: the
// rounds Needs work sent back (the card shows "Round n", n = rounds + 1), and Go ahead ("go") or Drop ("drop") with the
// designer's words (Drop's reason). A study is open until it's decided.
export const outcomesFile = (data) => path.join(data, "studies-outcomes.json");
export function readOutcomes(data) {
  try {
    const m = JSON.parse(fs.readFileSync(outcomesFile(data), "utf8"));
    if (!m || typeof m !== "object" || Array.isArray(m)) return {};
    return Object.fromEntries(Object.entries(m).filter(([, o]) => o && typeof o === "object").map(([n, o]) => [n, {
      ...(Number.isInteger(o.rounds) && o.rounds > 0 ? { rounds: o.rounds } : {}),
      ...(o.decided && (o.decided.how === "go" || o.decided.how === "drop") ? { decided: { how: o.decided.how, at: String(o.decided.at ?? ""), ...(typeof o.decided.words === "string" && o.decided.words ? { words: o.decided.words } : {}) } } : {}),
    }]));
  } catch { return {}; }
}
const writeOutcomes = (data, m) => {
  fs.mkdirSync(data, { recursive: true });
  const file = outcomesFile(data), tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + "\n");
  fs.renameSync(tmp, file);
};
/** Needs work on study `name` (T406): one more round sent back. Returns the round it goes back for (2 the first time). */
export function studyRound(data, name, { reopen = false } = {}) {
  const m = readOutcomes(data), { decided, ...o } = m[name] ?? {};
  m[name] = { ...o, ...(decided && !reopen ? { decided } : {}), rounds: (o.rounds ?? 0) + 1 };
  writeOutcomes(data, m);
  return m[name].rounds + 1;
}
/** Go ahead (`how` "go") or Drop ("drop") on study `name` (T406), with the designer's words (Drop's reason), when. */
export function studyDecided(data, name, how, words = "", { at = new Date().toISOString() } = {}) {
  const m = readOutcomes(data);
  m[name] = { ...(m[name] ?? {}), decided: { how, at, ...(words ? { words } : {}) } };
  writeOutcomes(data, m);
}

/** Study `name` as it was before a verdict (T867, Change): its outcome and when it was archived, each none when absent. */
export function restoreStudy(data, name, outcome, archived) {
  const m = readOutcomes(data);
  if (outcome) m[name] = outcome; else delete m[name];
  if (outcome || fs.existsSync(outcomesFile(data))) writeOutcomes(data, m);
  if (String(readArchived(data)[name] ?? "") !== String(archived ?? "")) archiveStudy(data, name, !!archived, { at: archived });
}

// The Drops (T1028), in the data folder's dropped.jsonl, one line each: { at, id, studies: [name], cards, also, alone?, stays?, by }.
// It is all that is kept of a dropped idea: which ids, no title or words. Read so that a late answer or publish isn't written
// back, a link to one says so, and a study left in the project's own folder (`stays`) isn't listed again.
export const droppedFile = (data) => path.join(data, "dropped.jsonl");
export function readDropped(data) {
  let text;
  try { text = fs.readFileSync(droppedFile(data), "utf8"); } catch { return []; }
  const names = (v) => (Array.isArray(v) ? v.filter(x => typeof x === "string") : []);
  return text.split("\n").flatMap(l => {
    try { const d = JSON.parse(l); return typeof d?.id === "string" ? [{ ...d, studies: names(d.studies), cards: names(d.cards), also: names(d.also), stays: names(d.stays) }] : []; } catch { return []; }
  });
}
/** The Drop that took `id` (an idea's id, a question's, a note's or study card's, or study:<page>), or null. One study's own
 *  Drop (`alone`) took that study, not the idea it names. */
export const droppedAs = (data, id) => readDropped(data).find(d => (!d.alone && d.id === id) || d.also.includes(id) || d.cards.includes(id) || d.studies.some(n => id === `study:${n}`)) ?? null;
/** Every id a Drop took, for the page: a link to one says so, and a ledger line of one is words (T1028). */
export const droppedIds = (data) => [...new Set(readDropped(data).flatMap(d => [...(d.alone ? [] : [d.id]), ...d.also, ...d.cards, ...d.studies.map(n => `study:${n}`)]))];
/** Those of them that went with one study's own Drop, their idea still there: a link to one says the study was dropped. */
export const droppedAlone = (data) => { const all = readDropped(data), whole = new Set(all.filter(d => !d.alone).flatMap(d => [d.id, ...d.also, ...d.cards])); return [...new Set(all.filter(d => d.alone).flatMap(d => [...d.also, ...d.cards, ...d.studies.map(n => `study:${n}`)]))].filter(id => !whole.has(id)); };
/** The studies a Drop left where they lie, which no list shows. */
export const droppedStays = (data) => new Set(readDropped(data).flatMap(d => d.stays));

/** Takes page `name` out of the folder's record and the data folder's archive and outcomes (T1028); its files aren't touched. */
export function forgetStudy(data, name, dir = previewsDir()) {
  const bad = nameProblem(name);
  if (bad) throw new Error(bad);
  const m = readManifest(dir), had = readArchived(data), o = readOutcomes(data);
  if (Object.hasOwn(m, name)) { delete m[name]; writeManifest(dir, m); }
  if (Object.hasOwn(had, name)) archiveStudy(data, name, false);
  if (Object.hasOwn(o, name)) { delete o[name]; writeOutcomes(data, o); }
}

/** A study's line in an index for a Claude (T399 asker, T400 member): title (what it found) · project and card · date ·
 *  its page on disk. */
export const studyLine = (s) => `- ${s.title}${s.note ? ` (found: ${s.note})` : ""} · ${s.project ? `${s.project}${s.card ? ` ${s.card}` : ""}` : "project not recorded"} · ${String(s.at).slice(0, 10)} · ${s.path}`;

/** The studies index a study member's start prompt carries (T400), with what to do with it; "" when the card isn't a
 *  study or there are no studies. `list`: the index, the board's archived ones left out. */
export function relatedContext({ brief = "", card = "", list = [] } = {}) {
  if (!isStudy({ brief, card }) || !list.length) return "";
  return `This is a study. Before you start, read the earlier studies related to it (title (what it found) · project · date · the page on disk, newest first), and name the ones you read in your report:\n${list.map(studyLine).join("\n")}`;
}

/** How a page runs (T1041): its script, forms and new windows work, in no origin. A window it opens stays in the sandbox
 *  too (no allow-popups-to-escape-sandbox). */
const SANDBOX = "sandbox allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock allow-popups";
/** Runs first in a page, as the page's own script: what a page without an origin would throw on, kept until it's closed. */
function inPage() {
  const memory = () => {
    const kept = new Map(), own = {
      getItem: (k) => kept.get(String(k)) ?? null, setItem: (k, v) => { kept.set(String(k), String(v)); }, removeItem: (k) => { kept.delete(String(k)); },
      clear: () => kept.clear(), key: (n) => [...kept.keys()][n] ?? null, get length() { return kept.size; },
    };
    return new Proxy(own, {
      get: (o, k) => (k in o ? o[k] : kept.get(k)), set: (o, k, v) => { kept.set(String(k), String(v)); return true; }, has: (o, k) => k in o || kept.has(k),
      deleteProperty: (o, k) => { kept.delete(k); return true; }, ownKeys: () => [...kept.keys()],
      getOwnPropertyDescriptor: (o, k) => (kept.has(k) ? { value: kept.get(k), writable: true, enumerable: true, configurable: true } : undefined),
    });
  };
  for (const k of ["localStorage", "sessionStorage"]) try { window[k]; } catch { Object.defineProperty(window, k, { value: memory(), configurable: true }); }
  try { document.cookie; } catch {
    const jar = new Map();
    Object.defineProperty(document, "cookie", { configurable: true, get: () => [...jar].map(c => c.join("=")).join("; "), set: (c) => {
      const [kv, ...how] = String(c).split(";"), [k, ...v] = kv.split("="), said = (n) => how.map(h => h.split("=")).find(([a]) => a.trim().toLowerCase() === n)?.[1];
      const age = said("max-age"), until = said("expires");
      if (age !== undefined ? Number(age) <= 0 : Date.parse(until) <= Date.now()) jar.delete(k.trim()); else jar.set(k.trim(), v.join("="));
    } });
  }
  // a page may ask whether it has a service worker, and is told no
  try { navigator.serviceWorker; } catch {
    const none = { controller: null, ready: new Promise(() => {}), register: () => Promise.reject(new DOMException("No service workers here", "NotSupportedError")), getRegistration: async () => undefined, getRegistrations: async () => [], addEventListener() {}, removeEventListener() {}, startMessages() {} };
    Object.defineProperty(navigator, "serviceWorker", { value: none, configurable: true });
  }
  // a new address the browser won't show here still gets its step in the history
  for (const k of ["pushState", "replaceState"]) {
    const native = history[k];
    history[k] = function (state, title, url) { try { return native.call(this, state, title, url); } catch (e) { if (e.name !== "SecurityError") throw e; return native.call(this, state, title); } };
  }
  // the page's own pictures and clips, asked for so that it may read them back from a canvas, as it could with an origin
  const base = /^[^?#]*?\/~[\w-]{22}\//.exec(location.href)?.[0], set = new WeakSet();
  const own = (at) => { try { return !!base && !!at && new URL(at, document.baseURI).href.startsWith(base); } catch { return false; } };
  const readable = (el, at) => {
    if (own(at)) { if (el.crossOrigin === null) { set.add(el); el.crossOrigin = "anonymous"; } } else if (at && set.delete(el)) el.crossOrigin = null;
  };
  for (const kind of [HTMLImageElement, HTMLMediaElement]) {
    const d = Object.getOwnPropertyDescriptor(kind.prototype, "src");
    Object.defineProperty(kind.prototype, "src", { ...d, set(at) { readable(this, at); d.set.call(this, at); } });
  }
  // a stylesheet named by its full plain address (a built site's) shows, but its fonts may be read only under the key: they
  // are loaded from there beside it, and the page's own text stays as it is
  const name = base && location.href.slice(base.length).split("/")[0], plain = base && `${base.replace(/~[\w-]{22}\/$/, "")}${name}/`;
  const fonts = async (at) => {
    const keyed = (u) => (u.startsWith(plain) ? base + name + "/" + u.slice(plain.length) : u);
    const faces = (await (await fetch(keyed(at))).text()).match(/@font-face\s*\{[^}]*\}/g);
    if (!faces) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(faces.join("\n").replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (_, q, u) => `url("${keyed(new URL(u, at).href)}")`));
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  };
  const look = (el) => {
    if (el.localName === "link" && el.relList.contains("stylesheet") && plain && el.href.startsWith(plain)) { fonts(el.href).catch(() => {}); return; }
    if (el.localName === "source") el = el.parentElement;
    if (el instanceof HTMLImageElement || el instanceof HTMLMediaElement) readable(el, el.getAttribute("src") ?? el.querySelector("source")?.getAttribute("src"));
  };
  new MutationObserver((all) => {
    for (const m of all) if (m.type === "attributes") look(m.target); else for (const n of m.addedNodes) if (n.nodeType === 1) { look(n); n.querySelectorAll("img,video,audio,link").forEach(look); }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  // a worker starts from a copy that names its script, so what it asks for by a relative address is told where that is
  const inWorker = (at) => {
    const to = (u) => new URL(u, at).href, { importScripts, fetch } = self, { open } = XMLHttpRequest.prototype;
    self.importScripts = (...all) => importScripts.apply(self, all.map(to));
    self.fetch = (what, how) => fetch.call(self, what instanceof Request ? what : to(what), how);
    XMLHttpRequest.prototype.open = function (method, u, ...rest) { return open.call(this, method, to(u), ...rest); };
    Object.defineProperty(self, "location", { value: new URL(at), configurable: true });
  };
  const Native = window.Worker;
  if (Native) window.Worker = class Worker extends Native {
    constructor(at, how) {
      const url = new URL(at, document.baseURI), mine = url.host === location.host && /^https?:$/.test(url.protocol), of = JSON.stringify(url.href);
      const first = `(${inWorker})(${of});`, js = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
      super(!mine ? at : how?.type === "module" ? js(`import ${JSON.stringify(js(first))}; import ${of};`) : URL.createObjectURL(new Blob([`${first} importScripts(${of});`], { type: "text/javascript" })), how);
    }
  };
  document.currentScript.remove();
}
const IN_PAGE = Buffer.from(`<script>(${inPage})()</script>`);
/** Where IN_PAGE goes in a page: right after its doctype (before it, the page would be laid out by the old rules). */
function startOf(file) {
  const b = Buffer.alloc(65536), fd = fs.openSync(file, "r");
  let s; try { s = b.toString("latin1", 0, fs.readSync(fd, b, 0, b.length, 0)); } finally { fs.closeSync(fd); }
  return /^(?:\xEF\xBB\xBF)?(?:(?:\s|<!--(?:(?!-->)[^])*-->)*<!doctype[^>]*>)?/i.exec(s)[0].length;
}
/** What a worker script is answered with: a page here can start none any more, and one left by an earlier page would go on
 *  answering for it, without the sandbox. The browser asks for its script at the next visit; this one takes its place,
 *  removes itself and loads its pages again. */
const NO_WORKER = `addEventListener("install", () => skipWaiting());
addEventListener("activate", e => e.waitUntil(registration.unregister().then(() => clients.matchAll({ type: "window" })).then(all => { for (const c of all) c.navigate(c.url); })));
`;

/** Starts it; resolves { port, close() } once it listens. */
export function startPreviews({ dir = previewsDir(), port = previewsPort(), remoteHost = MACHINE.remoteHost ?? "" } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const root = fs.realpathSync(dir);
  const remote = tailnetName(remoteHost);
  let actual = port;
  const secret = crypto.randomBytes(32);
  const keyOf = (name) => `~${crypto.createHmac("sha256", secret).update(name).digest("base64url").slice(0, 22)}`;
  const sameKey = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const hostOk = (h) => {
    h = String(h ?? "").toLowerCase();
    return h === `127.0.0.1:${actual}` || h === `localhost:${actual}` || (!!remote && (h === remote || h === `${remote}:443`));
  };
  const no = (res, code) => { res.writeHead(code, { "content-type": "text/plain; charset=utf-8" }); res.end(code === 404 ? "not found" : code === 421 ? "wrong host" : "no"); };

  // a page a Drop deleted (T1028) says so, whichever registered project it was
  const gone = (name) => { for (const r of MACHINE.projects ?? []) try { const d = droppedAs(projectPaths(r).data, `study:${name}`); if (d) return droppedSaid(d.alone); } catch { /* another project's */ } return ""; };
  const missing = (res, name) => { const said = name && gone(name); return said ? (res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }), res.end(said)) : no(res, 404); };

  const server = http.createServer((req, res) => {
    try {
      for (const [k, v] of Object.entries({ "content-security-policy": SANDBOX, "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" })) res.setHeader(k, v);
      if (!hostOk(req.headers.host)) return no(res, 421);
      if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) return no(res, 405);
      if (req.headers["service-worker"] !== undefined) { res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" }); res.end(req.method === "HEAD" ? "" : NO_WORKER); return; }
      const url = new URL(req.url ?? "/", "http://previews");
      let rel;
      try { rel = decodeURIComponent(url.pathname); } catch { return no(res, 400); }
      const parts = rel.split("/").filter(Boolean);
      const key = parts[0]?.startsWith("~") ? parts.shift() : "", keyed = !!key && parts.length > 0 && sameKey(key, keyOf(parts[0]));
      if (keyed) res.setHeader("access-control-allow-origin", "*"); // a file that isn't there too: the page is told so, as before
      // a page asks first when it sends a header of its own for one of its files
      if (req.method === "OPTIONS") return keyed ? (res.writeHead(204, { "access-control-allow-methods": "GET, HEAD", "access-control-allow-headers": "*" }), res.end()) : no(res, 405);
      if (parts.some(p => p === ".." || p.startsWith(".") || p.includes("\\") || p.includes("\0"))) return no(res, 404);
      let file = path.join(root, ...parts);
      let real;
      try { real = fs.realpathSync(file); } catch { return missing(res, parts[0]); }
      if (real !== root && !real.startsWith(root + path.sep)) return no(res, 404);
      let st = fs.statSync(real);
      if (st.isDirectory()) {
        // a folder: its index.html, with a trailing slash so the page's relative paths resolve (a relative redirect,
        // because the browser sees this under /preview/)
        if (!url.pathname.endsWith("/")) { res.writeHead(301, { location: `${parts.at(-1) ?? "."}/${url.search}` }); res.end(); return; }
        try { real = fs.realpathSync(path.join(real, "index.html")); } catch { return no(res, 404); }
        if (!real.startsWith(root + path.sep)) return no(res, 404);
        st = fs.statSync(real);
      }
      if (!st.isFile()) return no(res, 404);
      const type = TYPES[path.extname(real).toLowerCase()] ?? "application/octet-stream", page = type.startsWith("text/html");
      if (page && !keyed) {
        // relative, as above: up past the folders of this address, then the same page under its key
        const up = "../".repeat(url.pathname.split("/").length - 2), to = [keyOf(parts[0]), ...parts.map(encodeURIComponent)].join("/");
        res.writeHead(302, { location: `${up}${to}${url.pathname.endsWith("/") ? "/" : ""}${url.search}`, "cache-control": "no-store" }); res.end(); return;
      }
      const at = page ? startOf(real) : 0;
      res.writeHead(200, { "content-type": type, "content-length": st.size + (page ? IN_PAGE.length : 0), "cache-control": page ? "no-cache" : "max-age=300" });
      if (req.method === "HEAD") { res.end(); return; }
      if (!page) { fs.createReadStream(real).pipe(res); return; }
      if (at) res.write(fs.readFileSync(real).subarray(0, at));
      res.write(IN_PAGE);
      fs.createReadStream(real, { start: at }).pipe(res);
    } catch {
      if (!res.headersSent) no(res, 400); else res.destroy();
    }
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      actual = server.address().port;
      resolve({ port: actual, close: () => new Promise(r => { server.close(() => r()); server.closeAllConnections?.(); }) });
    });
  });
}

const flag = (args, name) => { const at = args.indexOf(name); return at >= 0 ? args.splice(at, 2)[1] ?? null : undefined; };
if (isMain(import.meta.url) && process.argv[2] === "publish") {
  const args = process.argv.slice(3);
  const si = args.indexOf("--study"), study = si >= 0 ? (args.splice(si, 1), true) : undefined;
  const card = flag(args, "--card"), decide = flag(args, "--decide"), note = flag(args, "--note");
  const [name, folder, ...extra] = args;
  if (!name || !folder || extra.length || card === null || decide === null || note === null || (card !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(card))) { console.error("usage: ringmaster previews publish <name> <folder> [--card <id>] [--decide <D-id>] [--study] [--note \"<what it found>\"]   (the folder holds index.html)"); process.exit(2); }
  if (note !== undefined && noteProblem(noteOf(note))) { console.error(`ringmaster previews publish: ${noteProblem(noteOf(note))}`); process.exit(2); }
  // never awaited here: followed.mjs reads this file, so an await at its top level would wait for itself
  void (async () => { try {
    let top, branch;
    try {
      [top, branch] = execFileSync("git", ["rev-parse", "--show-toplevel", "--abbrev-ref", "HEAD"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
    } catch { /* publication outside a checkout */ }
    const id = captureCard({ card, branch, top });
    if (DATA && id && droppedAs(DATA, id)) throw new Error(`the designer dropped ${id}: nothing more is published for it`);
    if (DATA && droppedAs(DATA, `study:${name}`)) throw new Error(`the designer dropped a study named ${name}: nothing more is published at it; give another study another name`);
    // the decide it followed (T1030): refused before anything is copied; its idea is started once the page is up
    if (decide && !DATA) throw new Error("--decide needs a project: run it in the project the decide was asked in");
    const { followed, ideaOf, onIdea } = decide ? await import("./board/followed.mjs") : {}, p = decide ? projectPaths(PROJECT) : null;
    const from = decide ? followed(p, decide) : null;
    if (from?.error) throw new Error(from.error);
    const url = publishPreview(name, folder, { card: id, study });
    if (from) try { const idea = ideaOf(p, from); onIdea(p, from.id, idea); if (idea && !from.idea) console.error(`Started the idea ${idea} from the designer's answer to ${from.id}`); }
    catch (e) { console.error(`ringmaster previews publish: published, but not put on the idea of ${from.id}: ${e.message}`); }
    try { recordPublish(name, { project: NAME ?? "", card: id ?? "", decide: from?.id ?? "", note, study }); } catch (e) { console.error(`ringmaster previews publish: published, but not recorded in ${STUDIES_FILE}: ${e.message}`); }
    console.log(url);
  }
  catch (e) { console.error(`ringmaster previews publish: ${e.message}`); process.exit(1); } })();
} else if (isMain(import.meta.url) && process.argv[2] === "related") {
  // `previews related <data folder> <card id>` with the brief on stdin (core/team.sh, T400): a study card's index for its
  // member's start prompt; nothing for any other card. Never fails the start: a problem prints nothing.
  try {
    const [data, id] = process.argv.slice(3);
    const brief = fs.readFileSync(0, "utf8");
    const cards = ["next.json", "taken.json"].flatMap(f => { try { const l = JSON.parse(fs.readFileSync(path.join(data, f), "utf8")); return Array.isArray(l) ? l : []; } catch { return []; } });
    const card = cards.find(c => c?.id && c.id === id)?.text ?? "";
    if (isStudy({ brief, card })) {
      // the registered projects, as the board's state.mjs projects() has them (importing it here would wait on this file)
      const projects = (MACHINE.projects ?? []).filter(r => fs.existsSync(`${r}/.ringmaster/config.json`)).map(root => ({ name: projectPaths(root).name, root }));
      const { studies } = splitArchived(studiesIndex({ projects }), readArchived(data));
      const text = relatedContext({ brief, card, list: studies });
      if (text) console.log(text);
    }
  } catch {}
} else if (isMain(import.meta.url) && process.argv[2] === "backfill") {
  // `previews backfill [--write]` (T403): matches the unrecorded pages to the registered projects; prints the matches and
  // the unmatched (each layer's answer); --write records the matches' projects in the manifest
  const args = process.argv.slice(3), write = args.includes("--write");
  if (args.some(a => a !== "--write")) { console.error("usage: ringmaster previews backfill [--write]"); process.exit(2); }
  const projects = (MACHINE.projects ?? []).filter(r => fs.existsSync(`${r}/.ringmaster/config.json`)).map(root => projectPaths(root));
  const { matched, unmatched } = backfillProjects({ projects, write });
  for (const x of matched) console.log(`${x.name}\t${x.project}\t${x.by}${x.skipped ? "\tskipped: a project was recorded meanwhile" : ""}`);
  for (const x of unmatched) console.log(`${x.name}\tunmatched\taddress ${x.found.address ?? "-"}, card ${x.found.card ?? "-"}, task ${x.found.task ?? "-"}\t${x.title}`);
  const per = {};
  for (const x of matched) if (!x.skipped) per[x.project] = (per[x.project] ?? 0) + 1;
  console.log(`${write ? "recorded" : "would record (dry run; --write records)"}: ${Object.entries(per).map(([p, n]) => `${p} ${n}`).join(", ") || "none"}; unmatched ${unmatched.length}`);
} else if (isMain(import.meta.url) && process.argv[2] === "note") {
  const [name, text, ...extra] = process.argv.slice(3);
  if (!name || text === undefined || extra.length) { console.error("usage: ringmaster previews note <name> \"<what it found>\"   (\"\" removes it)"); process.exit(2); }
  try { setNote(name, text); console.log(noteOf(text) ? `${name}: noted` : `${name}: note removed`); }
  catch (e) { console.error(`ringmaster previews note: ${e.message}`); process.exit(1); }
} else if (isMain(import.meta.url) && process.argv.length > 2) {
  console.error("usage: ringmaster previews                         serve the previews folder (the service runs this)\n       ringmaster previews publish <name> <folder> [--card <id>] [--study] [--note \"<what it found>\"]   publish a study page and print its address\n       ringmaster previews note <name> \"<what it found>\"   add or change a study's note (T400)\n       ringmaster previews backfill [--write]   match the pages with no project recorded to a project (T403)");
  process.exit(2);
} else if (isMain(import.meta.url)) {
  startPreviews().then(({ port }) => console.log(`ringmaster previews: http://127.0.0.1:${port}/`))
    .catch(e => { console.error(`ringmaster previews: ${e.code === "EADDRINUSE" ? "the port is in use (is a preview server running already?)" : e.message}`); process.exit(1); });
}
