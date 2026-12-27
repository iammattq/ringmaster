#!/usr/bin/env node
// The board server: `ringmaster board`. One server, on localhost only (D212), for every registered project; the data
// files' one writer. See core/types.d.ts for the API:
//   GET  /api/state?project=<name>    the board (BoardState)
//   WS   /api/live?project=<name>     first this page's key (T566), then a fresh state whenever a data file changes, the
//                                     pulse every few seconds
//   POST /api/action?project=<name>   a BoardAction; replies ActionReply. A task with a model needs x-board-key: a live key.
//                                     x-board-press: <id> (T908) is applied once, however often it is sent
//                                     428 { sign } (T803): the press approves something and needs a passkey's touch: nothing
//                                     was done; it comes again with `signed`, or `unsigned` and why
//   GET  /api/card-chat?project=&id=  a card's chat (T451): CardChatReply; while a reply streams, the live socket gets
//                                     { type: "card-chat-delta", id, text } with its text so far
//   GET  /api/knowledge?project=&slug=   a saved concept (T508), <knowledge dir>/<slug>.md as plain text; or a release's
//                                        notes (T536): slug releases/<version> or releases/index, nothing else under it
//   GET  /api/knowledge-docs?project=    the Knowledge documents (T859, core/knowledge-docs.mjs readDocs), by subject, each with
//                                        its rules, sources, open questions and domain: { ok, documents, domains? }, `domains`
//                                        the project's own, when it has a list; a badly formed document has `error`
//   GET  /api/file?project=&path=     an image or video a queue item names (a look's screenshot or target, an item's
//                                     link): only those paths, only those types (checked by their bytes), with range
//                                     requests so a video can seek
//   POST /api/upload?project=         a to-do's image (D257; a question's, any answer's in Your work, T382, T396), its bytes as the body (image/png, image/jpeg, image/webp or
//                                     image/svg+xml): 5 MB at most, PNG, JPEG, WebP or SVG (T200) by its bytes; or a screen
//                                     recording (T229: video/mp4, video/quicktime or video/webm), 30 MB at most, MP4, MOV or
//                                     WebM by its bytes; or a long paste (T654: text/plain or text/markdown), 1 MB at most,
//                                     UTF-8 with no NUL; kept in <data>/attachments/; replies
//                                     { ok, image } with its path from the data folder, for a `todo` or `edit` action's `images`
//   GET  /api/attachment?project=&path=   a to-do's image or recording, by that path (a recording in ranges); an SVG with a CSP
//                                     that runs and loads nothing; a pasted text (T654) as text/plain
//   POST /api/client-error            an open page's error (T62: board/src/report.ts), written to this server's journal
//                                     with the page's version and user agent; JSON, 8 KB at most, 30 a minute a page
//                                     (core/board/client-error.mjs), and an incident on the metrics log of the machine's
//                                     Ringmaster project (`source`; T180, area board), unless read-only
//   GET  /api/usage                   the designer's Claude and Codex usage against their limits (T184), from the board's
//                                     own collector's cache (T188, core/board/usage-collect.mjs; the fixture folder when
//                                     RINGMASTER_USAGE_DIR is set): { claude, codex }, each trimmed, or null while it has
//                                     none (core/board/usage.mjs)
//   GET  /api/repos                   what this computer could add as a project (T959, T1058, core/setup/projects.mjs), from the
//                                     folder it keeps projects in: FoldersReply (core/setup/folders.d.ts), its git repos and the
//                                     folders that aren't in Git yet
//   GET  /api/folders?at=<path>       the folders in one place, to choose that folder: BrowseReply (T1058)
//   POST /api/folders                 { at }: keeps it, as `projectsFolder` in this computer's settings; { ok, where }. Needs
//                                     x-board-key as an add does
//   POST /api/add-project             AddFolder (core/setup/folders.d.ts), from that list or a new one's name: `ringmaster init`
//                                     in it, with Git started first where there is none; Added. A repo's own commands come back
//                                     first (T975). Needs x-board-key once a project is served
//   POST /api/save-files              { project } (T1069): what is in that project's folder and not saved in Git yet, SaveList
//                                     (core/setup/folders.d.ts); with its `seen`, saves that list: Saved. Refused as an add is
//   POST /api/github                  { project } (T1069): what putting it on GitHub would do, GitHubLook; with { name, account, head }
//                                     from that, makes a private repo and uploads what is saved: GitHubDone. Refused as an add is
//   POST /api/pair                    { code, subscription?, touch? } (T957): approves this browser with `ringmaster phone`'s code,
//                                     once; its cookie comes with the reply. `subscription`: the notifications it has on
//                                     already; `touch`: its screen takes several fingers (an iPad says it's a Mac). The
//                                     one route a device that isn't approved may call. The iPhone app (T1000) sends
//                                     { code, app: true } and nothing a browser adds, and gets { ok, token }, no cookie
//   GET  /api/devices                 the approved phones (T957): DevicesReply, { ok, host, devices: [{ id, name, added, seen, here }] }
//   POST /api/devices/remove          { id }: that phone is refused from its next request, its open pages are cut off, and its
//                                     notifications stop; replies DevicesReply
//   GET  /api/computers               the PC and the Mac, and what adding another computer needs first (T991,
//                                     core/board/computers.mjs): ComputersReply. With `line=linux` or `line=mac`, the line to
//                                     paste on that kind of computer instead: JoinLineReply. Making it runs `ringmaster
//                                     join-line`, so only the board's own page may ask, and a read-only board makes none
//   GET  /api/computers/asking        the computers that ask to join now (T987): AskingReply, never with a code
//   POST /api/computers/approve       { id, code, projects, signed? }: 403 { left } for a wrong code, 410 { gone } once the
//                                     request is over, 428 { sign } for the designer's key; approved only with its signature
//   POST /api/computers/refuse        { id }: "Not mine"; that computer can't ask again for a day
//   POST /api/computers/check         { id }: checks an added computer and tries it out again (T988, core/join/trial.mjs), as
//                                     an approval does by itself; GET /api/computers says "trying" meanwhile
//   POST /api/computers/settings      { id, kinds: { suite, build, capture } }: how many of each it runs at once, 0 for none
//   POST /api/computers/remove        { id, browsers? }: removes an added computer (T989, core/join/removal.mjs), and ends the
//                                     approval of those of its browsers named by id. It is gone once it refuses studio's key
//   GET  /join                        the page with the line to paste on a new computer (T987, core/join/page.mjs); HEAD: whether
//                                     this board takes join requests. With the next, all a computer that isn't an approved
//                                     device can open, and neither makes it one
//   POST /api/join                    { v: 1, key }, from core/join/join.sh over tailscale serve only: asks to join with its
//                                     SSH server's key. One reply that stays open, as text: `code <code>`, then
//                                     `no <why>` (core/join/ask.mjs) or, approved, a login for each project
//                                     (approvedReply, core/join/computer.mjs)
//   GET  /api/hello                   what this Ringmaster is (T955), with or without a project: Hello, { version, release,
//                                     computer, projects: [{ name, pmRunning }] }; the page asks it when it has no board to show
//   GET  /api/feedback?project=       the feedback intake (T819, core/board/feedback.mjs), on Ringmaster's own project only (404
//                                     elsewhere): { ok, reports }, each report's checked fields and evidence, none of its words; why one is held
//                                     (`held`, `failed`) only with x-board-key
//   GET  /api/feedback-quote?project=&id=   one report's own words: { ok, id, quote: true, from, words }. Needs x-board-key, a
//                                     live page's key (T566), else 403: the one route that returns them
//   GET  /api/story?project=&id=     a card's story (T570, core/board/holder.mjs cardStory): { ok, id, lines }, newest first
//   GET  /api/screen?project=&member= a hidden member's screen (T289, core/board/screen.mjs): { ok, text, cols, at }, its tmux
//                                     pane's lines with their ANSI colours; 404 for a member not running hidden. The PM's also
//                                     has `attach` (its tmux attach command) and `ssh` ({ on, via, user, host } or null while
//                                     unread: whether the laptop takes SSH, T618, read at most once per 30 s)
//   POST /api/terminal?project=&member=   Open terminal (T289): a terminal window attached to that member's tmux session;
//                                     from the laptop itself only (localhost Host and Origin, no proxy headers), else 403
//   GET  /…                           the page, built into <harness copy>/board/dist by `ringmaster sync`; a missing
//                                     /assets/ file is a 404, never the page (a reload's asset check, board/src/update.ts)
// The journal (T908): a job that holds the thread over 250 ms, the event loop over 1 s late, and each socket's close, one
// line each (`board: slow job: …`, `board: event loop …`, `board: socket closed: …`), 20 a minute of each at most. A
// close also says what the page was sent (T912): its states, their size on the wire and their size uncompressed.
// The port is the machine config's `port` (default 4777); RINGMASTER_BOARD_PORT (0: any free port), RINGMASTER_BOARD_DIST and
// RINGMASTER_BOARD_PULSE_MS override, RINGMASTER_BOARD_SHARE_MS (3000) how long one built state serves the GETs and new
// sockets after it when no watched file changed and nothing was pressed (T912), and RINGMASTER_BOARD_KEY_GRACE_MS (T885) how long a closed page's key still stamps an answer.
// `--read-only` writes nothing at all (no action, no card numbers, no folders: the switch-over's step 2, the board beside
// a project's live files); `--project <dir>` serves that project alone, registered or not.
// Updates: a server started from a harness release (HARNESS/releases/<hash>, as `ringmaster board` from the installed
// copy is) restarts itself when `ringmaster sync` moves HARNESS/current to a newer release. It takes the actions that
// have already reached it, lets the ones in flight finish, closes its sockets, and exits: under systemd
// (ringmaster-board.service) the unit starts the new version; started by hand, it starts the new version itself.
// The state carries the server's `version`, so an open page can tell that it should reload.
// Requests must name this server as their Host, and a write or a socket must come from its own page (Origin), so
// another site open in the browser can neither read the board nor act on it. A task carrying a model (New task's pick) also needs
// the key the page's own socket was sent (T566, header x-board-key): Origin is only the browser's word, and a local
// curl can send any. The phone (RM3): `tailscale serve` on
// this machine proxies https://<its tailnet name> to the board, still bound to 127.0.0.1; the machine config's
// `remoteHost` names that tailnet name, and only then is it accepted too, as Host and as an https Origin.
// Each phone is approved once (T957): what tailscale serve passes on needs the cookie of an approved device (devices.mjs),
// or it gets the page that says how to approve it (pair-page.mjs), and 403 { unpaired: true } from every /api route.
// Whatever comes from this computer itself is let in as before.
// The iPhone app (T1000) is approved with the same code and sends its token in `x-board-app`, at `remoteHost` alone. That way in
// stands beside the browser's: a request with anything a browser adds (Origin, a cookie, sec-fetch-*) can't use it, it
// reaches APP_ROUTES only, and an approval that needs a key is always refused there (428, no `sign`): Safari has the key.
// Its notifications (T1006) go straight to Apple (apns.mjs), to the address it gives at POST /api/app-push.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { FEEDBACK, HARNESS, MACHINE, MACHINE_FILE, PROJECT, lookAt, projectPaths, stateFor } from "../paths.mjs";
import { recentSteps } from "./worker.mjs";
import { saidElsewhere } from "./said-elsewhere.mjs";
import { isMain, readJson } from "../queue-lib.mjs";
import { set as setMachine } from "../machine.mjs";
import { chosen, networkNames, suggestion, usedNames } from "../setup/computer.mjs";
import { browse, place, problem, projectsFolder, unknownWho } from "../setup/folders.mjs";
import { UNREADABLE, addProject, addable, listed, withGitHub } from "../setup/projects.mjs";
import { putOnGitHub } from "../setup/github.mjs";
import { saveFiles } from "../setup/save.mjs";
import { IMAGE, RECORDING, SVG_CSP, TAKES, TEXT, WENT_WRONG, applyOnce, imageFile, imageKind, isPlainText, isText, pageWords, pressedBefore, saveImage, saveText, tooBig, touchOf, videoKind } from "./actions.mjs";
import { keysShown, newKey, touch } from "./press-touch.mjs";
import { openShown } from "./press-open.mjs";
import { enforced, pressKeys, pressRows } from "../press-sign.mjs";
import { pulse } from "./pulse.mjs";
import { check as notifyCheck, checkRepeats, silence, silenceUntil, workItems } from "./notify.mjs";
import { desktopOn, desktopSender } from "./desktop.mjs";
import { giveTo, pushChannel, pushDir, subjectFor, subscribe, subscriptions, unsubscribe, unsubscribeDevice } from "./push.mjs";
import { appChannel, apps, buttons, dropApp, giveApp, hasAppleKey, pauseApp, registerApp } from "./apns.mjs";
import { APP_NAME, deviceOf, deviceOn, devices, devicesDir, deviceName, redeem, removeDevice, sawDevice } from "./devices.mjs";
import { NOT_APPROVED, pairHeaders, pairPage } from "./pair-page.mjs";
import { added, checks, computers, connects, joinLines, knocker, removing, trials } from "./computers.mjs";
import { askedFrom, asking, JOINS, keyIn, MOST_BYTES as ASK_BYTES, spaced, whois } from "../join/ask.mjs";
import { approve, approved as approvedComputers, leaving, letGo } from "../join/approved.mjs";
import { approvedReply, loginFor } from "../join/computer.mjs";
import { PORT as JOBS_PORT, saveKinds } from "../join/jobs.mjs";
import { joinPage, systemFor } from "../join/page.mjs";
import { removals } from "../join/removal.mjs";
import { askerOn, sweepAskers } from "../asker.mjs";
import { sweepWork } from "../discovery.mjs";
import { pmSession } from "./pm.mjs";
import { machine, projects, readState, releaseOf, warmUp } from "./state.mjs";
import { askDrop, dropWords } from "./idea-drop.mjs";
import { sweepDrops } from "./idea-delete.mjs";
import { countFeedback, hasFeedback, listFeedback, quoteOf, syncHeld } from "./feedback.mjs";
import { droppedAs, openProjectStudy, previewsDir, previewUrl, published } from "../previews.mjs";
import { droppedSaid } from "./drop-words.mjs";
import { accept, message } from "./ws.mjs";
import { clientOf, harmless, journalText, MOST_BYTES, rateLimit, rateLimitBy } from "./client-error.mjs";
import { countHandover, incident, sourceData } from "../metrics-events.mjs";
import { readUsage, servedUsage, usageDir } from "./usage.mjs";
import { claudeCacheFile, collector, usageDaysDir } from "./usage-collect.mjs";
import { dayParam, monthParam, readMonth } from "./month.mjs";
import { readLanded } from "./landed.mjs";
import { readFlow } from "./flow.mjs";
import { rowsScanner } from "./usage-days.mjs";
import { currentVersion, ownVersion } from "../version.mjs";
import { execFile, spawn } from "node:child_process";
import { capture, forwarded, fromLaptop, openTerminal, PM_WATCH, sshCache } from "./screen.mjs";
import { CARD_ID, cardHistory, cardsSaying, chatsDir, parsedLines, streamDir, threadOf } from "../card-chat.mjs";
import { cardStory, verdictOf } from "./holder.mjs";
import { leadingCodes } from "./progress.mjs";
import { knowledgeFile } from "../knowledge.mjs";
import { readDocs } from "../knowledge-docs.mjs";

/** This server's harness release, or null when it runs from a checkout (then it never restarts itself). */
export const VERSION = ownVersion(import.meta.url);

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
const IMAGES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif" };
const VIDEOS = { ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm" };
/** Whether the laptop takes SSH, for the PM's Watch (T618): cached, at most one read per 30 s. */
const ssh = sshCache();
/** Whether the PC and the Mac answer (T991), each asked once a minute at most; and the line for a new computer. */
const reach = knocker(), joinLine = joinLines();
/** The same for the computers that were added (T988), at the SSH server they have for jobs. */
const reachAdded = knocker({ ask: (address) => connects(address, JOBS_PORT) });

/** The file at `asked` when a current queue item names it (a look's screenshot, target or recording, any item's link or links,
 *  as a path or file:// URL, absolute or from the project) and it is an image or a video; else null. */
function itemFile(root, asked) {
  const p = projectPaths(root);
  const q = readJson(p.queue, {});
  const named = [];
  for (const k of ["decide", "look", "run"]) for (const it of q[k] ?? []) {
    named.push(it.screenshot, it.target, it.recording, it.phone, it.still, it.link, ...(it.links ?? []).map(l => l?.url));
  }
  // from the project, `~/…` or full (T314, paths.mjs lookAt)
  const local = (s) => (typeof s === "string" && s && !/^https?:/.test(s) ? path.resolve(lookAt(s, root)) : null);
  const want = local(asked);
  const ext = want ? path.extname(want).toLowerCase() : "";
  if (!want || !(IMAGES[ext] || VIDEOS[ext])) return null;
  let real, home;
  try { real = fs.realpathSync(want); home = fs.realpathSync(root); } catch { return null; }
  // a link may not lead out of the project: outside it, the path must be the file itself, with no link on the way
  if (real !== want && !real.startsWith(home + path.sep)) return null;
  const ok = named.map(local).filter(Boolean).some(n => { try { return fs.realpathSync(n) === real; } catch { return false; } });
  if (!ok || !fs.statSync(real).isFile() || !(IMAGES[ext] ? looksLikeImage(real) : looksLikeVideo(real))) return null;
  return real;
}

/** The file's first bytes are an image's (png, jpeg, gif, webp, avif): the extension alone isn't trusted. */
function looksLikeImage(file) {
  const b = Buffer.alloc(16);
  let n = 0;
  try { const fd = fs.openSync(file, "r"); n = fs.readSync(fd, b, 0, 16, 0); fs.closeSync(fd); } catch { return false; }
  const s = b.subarray(0, n).toString("latin1");
  return s.startsWith("\x89PNG\r\n\x1a\n") || s.startsWith("\xff\xd8\xff") || s.startsWith("GIF8")
    || (s.startsWith("RIFF") && s.slice(8, 12) === "WEBP") || (s.slice(4, 8) === "ftyp" && /^avi[fs]$/.test(s.slice(8, 12)));
}

/** A file's first `n` bytes (fewer when it is shorter; none when it can't be read). */
function firstBytes(file, n) {
  const b = Buffer.alloc(n);
  let got = 0;
  try { const fd = fs.openSync(file, "r"); got = fs.readSync(fd, b, 0, n, 0); fs.closeSync(fd); } catch { return Buffer.alloc(0); }
  return b.subarray(0, got);
}

/** The file's first bytes are a video's (mp4/mov: an ftyp box that isn't an AVIF image; webm: EBML). */
function looksLikeVideo(file) {
  const b = Buffer.alloc(12);
  let n = 0;
  try { const fd = fs.openSync(file, "r"); n = fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd); } catch { return false; }
  const s = b.subarray(0, n).toString("latin1");
  return (s.slice(4, 8) === "ftyp" && !/^avi[fs]$/.test(s.slice(8, 12))) || s.startsWith("\x1a\x45\xdf\xa3");
}

/** Sends a file, honouring one `Range: bytes=a-b` (what a video element asks for to seek); else the whole file. */
function sendFile(req, res, file, type, extra = {}) {
  const size = fs.statSync(file).size;
  const head = { "content-type": type, "cache-control": "no-store", "accept-ranges": "bytes", "x-content-type-options": "nosniff", ...extra };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? "").trim());
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { ...head, "content-range": `bytes */${size}` }); res.end(); return; }
    res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
    if (req.method === "HEAD") { res.end(); return; }
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...head, "content-length": size });
  if (req.method === "HEAD") { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

const PLACEHOLDER = `<!doctype html><meta charset="utf-8"><title>Ringmaster</title><body style="font:14px system-ui;padding:2rem">The board's page isn't built yet: <code>ringmaster sync</code> builds it. The API is up: <a href="/api/state">/api/state</a>.</body>`;

/** How long a changed file waits for its rebuild (T880), in ms: 100, or after a rebuild that took long (`took`, ended
 *  `since` ago) until three times that has passed, 2 s at most. A burst of changes then keeps the one thread busy a
 *  quarter of the time, so answers still get through. */
export const pushWait = (since, took) => Math.max(100, Math.min(3 * took, 2000) - since);

/** T908: a job that holds the one thread longer than this is named in the journal, and so is the event loop running this
 *  late, whatever held it; at most JOURNAL_RATE lines a minute of each sort. */
const SLOW_JOB_MS = 250, LATE_LOOP_MS = 1000, LOOP_TICK_MS = 250, JOURNAL_RATE = { most: 20, perMs: 60_000 };

/**
 * The board's stalls, for the journal (T908). `say(sort, text)` writes a line, within JOURNAL_RATE for its sort; the next
 * one written says how many were left out. `job(name, project, fn)` runs `fn` and says so when it was slow; a job inside
 * another is a part of its line. A name is the code's own or checked, never a page's words. `stop()` ends the loop's watch.
 */
function stalls() {
  const sorts = new Map();
  const say = (sort, text) => {
    if (!sorts.has(sort)) sorts.set(sort, { ok: rateLimit(JOURNAL_RATE), left: 0 });
    const s = sorts.get(sort);
    if (!s.ok()) { s.left++; return; }
    console.error(`board: ${text}${s.left ? ` (${s.left} more like it not written)` : ""}`);
    s.left = 0;
  };
  let parts = null, busy = 0;
  const job = (name, project, fn) => {
    const outer = parts, mine = parts = [], t = performance.now();
    try { return fn(); } finally {
      parts = outer;
      const ms = performance.now() - t;
      if (outer) { if (ms > SLOW_JOB_MS / 5) outer.push(`${name} ${Math.round(ms)}`); }
      else {
        busy += ms;
        if (ms > SLOW_JOB_MS) {
          const of = typeof project === "function" ? project() : project;
          say("job", `slow job: ${name}${of ? `, project ${of}` : ""}, ${Math.round(ms)} ms${mine.length ? ` (${mine.slice(0, 6).join(", ")})` : ""}`);
        }
      }
    }
  };
  let last = performance.now();
  const watch = setInterval(() => {
    const now = performance.now(), late = now - last - LOOP_TICK_MS;
    if (late > LATE_LOOP_MS) say("loop", `event loop ${Math.round(late)} ms late, ${Math.round(Math.min(busy, late))} ms of it in the board's timed jobs`);
    last = now; busy = 0;
  }, LOOP_TICK_MS);
  watch.unref();
  return { say, job, stop: () => clearInterval(watch) };
}

/** How long a project's first state waits for its warm-up at most (T912), in ms: a page gives up after 8 s of silence. */
const WARM_MS = 4000;
/** How often a Drop whose study is still stopping is looked at (T1028). */
const DROP_LOOK_MS = 3000;

/** A reply of this many characters or more is gzipped (T912). */
const ZIP_FROM = 1024;

/** T957: an approved device's cookie. The browser keeps a `__Host-` one to this very name, over https. It is set again at
 *  each load of the page, as browsers keep one 400 days at most. */
const COOKIE = "__Host-ringmaster";
const cookie = (token) => `${COOKIE}=${token}; Path=/; Max-Age=${400 * 86400}; Secure; HttpOnly; SameSite=Lax`;
const cookieOf = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{1,100})(?:;|$)`).exec(String(req.headers.cookie ?? ""))?.[1] ?? "";
/** T1000: the header the iPhone app's token comes in. A page of another site can't send it: the browser would ask this server
 *  first (a preflight), and it never says yes. */
const APP = "x-board-app";
/** Whether a request has what a browser adds and the app never does. */
const browserLike = (req) => ["origin", "cookie", "referer"].some(k => req.headers[k] !== undefined) || Object.keys(req.headers).some(k => k.startsWith("sec-fetch-"));
/** All the app may ask for, beside its socket: what its screens read, answering, and its notifications with their Silence. */
const APP_ROUTES = new Set([...["hello", "state", "usage", "flow", "knowledge", "knowledge-docs", "month", "landed", "devices", "computers", "press-keys", "file", "attachment", "feedback", "feedback-quote", "idea-drop", "card-chat"].map(r => `GET /api/${r}`),
  "POST /api/action", "POST /api/touch", "POST /api/press-keys", "POST /api/upload", "POST /api/app-push", "POST /api/silence"]);
/** `line` (/api/computers) starts a program here and `save` (/api/press-keys) writes a root command: for the page alone. A key
 *  the app sends there is only shown, until the designer saves it on the page and as root (T1013). */
const appMay = (req, url) => APP_ROUTES.has(`${req.method} ${url.pathname}`) && !["line", "save"].some(k => url.searchParams.has(k));
/** The files a browser asks for with no cookie (a Home Screen app's name and icons): they say nothing of any project. */
const OPEN_FILES = ["/manifest.webmanifest", "/favicon.svg", "/apple-touch-icon.png", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"];
/** Pairing codes tried, from every device together: far too few to find one of 31^8 in its ten minutes. */
const PAIR_RATE = { most: 30, perMs: 60_000, all: 300 };
/** How often a waiting join request's reply says something, so nothing in between takes it for dead (T987). */
const JOIN_BEAT_MS = 15_000;

/** How long a page's key still counts for an action once its socket has gone (T885). */
const KEY_GRACE_MS = Number(process.env.RINGMASTER_BOARD_KEY_GRACE_MS || 15_000);

/**
 * Starts the server. Returns { port, close() } once it listens.
 * @param {{ port?: number, dist?: string, pulseMs?: number, shareMs?: number }} [o]
 */
export function start({ notifyMs = Number(process.env.RINGMASTER_NOTIFY_MS || 3000), senders = null, desktopSend = null, pushLib = null, appleHosts = undefined, readOnly = false, project = "", plusRegistered = false, onUpdate = null, remoteHost = MACHINE.remoteHost ?? "", port = Number(process.env.RINGMASTER_BOARD_PORT || MACHINE.port || 4777), dist = process.env.RINGMASTER_BOARD_DIST || `${HARNESS}/current/board/dist`, pulseMs = Number(process.env.RINGMASTER_BOARD_PULSE_MS || 3000), usage = null, shareMs = Number(process.env.RINGMASTER_BOARD_SHARE_MS || 3000), readKeys = pressKeys, tryOut = trials(), removed = removals() } = {}) {
  /** The projects served: the registered ones, else the one this was started in. */
  const one = (root) => [{ name: projectPaths(root).name, root: path.resolve(root) }];
  // --project serves that one alone; with --plus-registered, beside the registered ones (a switch-over: a project served
  // through a config from elsewhere until it is registered itself)
  const all = () => {
    if (project && plusRegistered) { const r = projects(), me = one(project)[0]; return [me, ...r.filter(p => path.resolve(p.root) !== me.root)]; }
    if (project) return one(project);
    const r = projects(); return r.length ? r : PROJECT ? one(PROJECT) : [];
  };
  /** Goes on with a Drop not finished (T1028): one a stopped board left partway, or whose study is still stopping. That one is
   *  looked at every few seconds, whether or not a page is open. */
  const drops = new Map();
  const goOnDropping = root => {
    if (drops.has(root)) return; // looked at soon anyway
    try {
      if (!sweepDrops(projectPaths(root)).waiting) return;
      drops.set(root, setTimeout(() => { drops.delete(root); goOnDropping(root); outdate(root); watchers.get(root)?.soon(); }, DROP_LOOK_MS).unref());
    } catch (e) { console.error("board: a Drop couldn't be gone on with:", e); }
  };
  const recover = root => {
    if (readOnly) return;
    try {
      const p = projectPaths(root);
      if (askerOn(p)) { sweepAskers(p); sweepWork(p); }
    } catch (e) { console.error("board: asker recovery failed:", e); }
    goOnDropping(root);
  };
  /** The held reports on the designer's list (T819), as they stand now. */
  const holdItems = root => {
    if (readOnly || !hasFeedback(root)) return;
    try { syncHeld(projectPaths(root)); } catch (e) { console.error("board: held reports not listed:", e.message); }
  };
  const { say, job, stop: stopStalls } = stalls();
  const kb = (n) => Math.ceil(n / 1024);
  const nameOf = root => projectPaths(root).name;
  const read = root => job("state", () => nameOf(root), () => {
    recover(root); // before readState settles the project's answers
    holdItems(root);
    return { ...readState(root, { readOnly, later: () => { outdate(root); watchers.get(root)?.soon(); } }), ...(hasFeedback(root) ? { feedback: countFeedback() } : {}), version: VERSION };
  });
  /**
   * Each project's last state (T912), as sent: root -> { n, body, text, msg, time, watched, stale }. `body` is its JSON without `at`, and `n` goes up
   * only when that differs from the build before, so a page that has `n` needs no other build of it. `text` is the whole
   * state's JSON, `msg()` the socket message for every page, made and compressed once: nothing of one page's own is in it.
   * `lately` serves it again until `shareMs` is over, a file its project watches changes or anything is pressed.
   */
  const kept = new Map();
  const warm = new Map(); // root -> { from, most, done, ready, said }: its warm-up, once after a start
  /** Null once a project's state can be built without a long hold, else a promise of it: what its first state after a
   *  start needs is read ahead (state.mjs, warmUp), so other requests are answered in between (T912). */
  const ready = (root) => {
    let w = warm.get(root);
    if (!w) {
      warm.set(root, w = { from: performance.now(), most: 0, done: false, ready: null, said: false });
      const run = (part, fn) => job(`warm-up ${part}`, () => nameOf(root), () => {
        const t = performance.now();
        try { return fn(); } finally { w.most = Math.max(w.most, performance.now() - t); }
      });
      let timer;
      w.ready = Promise.race([warmUp(root, { run, readOnly }), new Promise(go => { timer = setTimeout(go, WARM_MS); })])
        .catch(e => console.error("board: warm-up failed:", e))
        .then(() => { clearTimeout(timer); w.done = true; });
    }
    return w.done ? null : w.ready;
  };
  /** Builds a project's state, always from its files as they are now. */
  /** What /keys shows for a project: the keys, and what was approved there without one (T803). `save`: the ticked codes. */
  const keysNow = (root, save = []) => {
    const keys = readKeys(), shown = { ...keysShown(keys, save), open: [] };
    try { return keys.state === "ok" ? { ...shown, open: openShown(root, keys) } : shown; } catch (e) { return { ...shown, openError: pageWords(e, "the board can't read its files") }; }
  };
  /** How many open approvals wait for a confirming touch, once the project's cut-over refuses them; 0 before it. A record
   *  that can't be read never stops the board: /keys says why. */
  const unsignedOpen = (root) => {
    const keys = readKeys();
    try { return keys.state === "ok" && enforced(keys, root) ? openShown(root, keys).length : 0; } catch (e) { console.error(`board: the open approvals can't be read: ${e.code ?? e.message}`); return 0; }
  };
  const build = (root) => {
    const from = performance.now(), w = warm.get(root);
    const { at, ...plain } = read(root), left = unsignedOpen(root), rest = left ? { ...plain, unsignedOpen: left } : plain;
    const body = JSON.stringify(rest), last = kept.get(root);
    const text = `${body.slice(0, -1)},"at":${JSON.stringify(at)}}`;
    let msg;
    const k = { n: last?.body === body ? last.n : (last?.n ?? 0) + 1, body, text, msg: () => msg ??= message(`{"type":"state","state":${text}}`), time: performance.now(), watched: watchers.has(root), stale: false };
    kept.set(root, k);
    if (w?.done && !w.said) {
      w.said = true;
      const now = performance.now(), ms = n => Math.round(n);
      say("first", `first state of ${nameOf(root)} ready ${ms(now - w.from)} ms after it was asked for: ${ms(now - from)} ms to build it, ${ms(w.most)} ms the longest step before, ${kb(Buffer.byteLength(text))} KB`);
    }
    return k;
  };
  /** The state for a GET or a new socket: the last one while it still holds, so many asking at once cost one build. */
  const lately = (root) => { const k = kept.get(root); return k && k.watched && !k.stale && performance.now() - k.time < shareMs ? k : build(root); };
  /** Something was written: no kept state is served again. A press on one project shows in every other's switcher, so all. */
  const outdate = (root) => { for (const [r, k] of kept) if (root === undefined || r === root) k.stale = true; };
  let updating = false, inFlight = 0, taken = 0; // taken: every write this server took, for the hand-over
  /** What this computer is called: the name chosen at setup (T961), else its host name's first part. */
  const computer = () => chosen(machine()) ?? os.hostname().split(".")[0];
  /** What this Ringmaster is, with no project needed (T955). @returns {import("../types").Hello} */
  const hello = () => ({
    version: VERSION, release: releaseOf(readJson(path.join(HARNESS, "sync.json"), null)?.commit), computer: computer(), boardTheme: machine().boardTheme ?? null,
    projects: all().map(p => ({ name: p.name, pmRunning: !!pmSession(projectPaths(p.root)) })),
  });
  const pick = (url) => { const name = url.searchParams.get("project"), list = all(); return name ? list.find(p => p.name === name) : list[0]; };
  const clients = new Map(); // root -> Set<socket>
  const has = new WeakMap(); // socket -> the `n` of the state it was sent last
  /** A state to a page, unless it has that one already: only its `at` would be new. */
  const give = (c, k) => { if (has.get(c) === k.n) return; has.set(c, k.n); c.state(k.msg()); };
  const pages = new Map(); // socket -> { project, v }: the page version each open page said it runs
  // T566: each open page's key, sent over its own socket alone (no file, no GET), live while that socket is: key -> root.
  // A task carrying a model needs one (x-board-key), so only the board page picks a card's model, Fable above all
  const keys = new Map();
  // T885: a key whose socket has just gone, for KEY_GRACE_MS more: it stamps an answer sent as the page closes, or held
  // across a switch to another project, and does nothing else (a model, a verdict and the feedback need a live one)
  const gone = new Map();
  const ofPage = (req, root, answer) => { const key = String(req.headers["x-board-key"] ?? ""); return (keys.get(key) ?? (answer ? gone.get(key) : undefined)) === root; };
  const watchers = new Map(); // root -> { close() }
  let actual = port;

  const push = (root) => job("push", () => nameOf(root), () => {
    const set = clients.get(root), w = warm.get(root);
    if (!set?.size || (w && !w.done)) return; // still warming up: each page is given its first state after it
    let k;
    try { k = build(root); } catch (e) { console.error("board: state failed:", e); return; }
    for (const c of set) give(c, k);
  });
  /** A card's streamed reply so far (<state>/asker/stream/<ID>.json) to the project's open pages: { type:
   *  "card-chat-delta", id, text }. Nothing when the file is gone (the reply was saved: its state push follows). */
  const delta = (root, p, f) => {
    const set = clients.get(root), id = f.endsWith(".json") ? f.slice(0, -5) : "";
    if (!set?.size || !CARD_ID.test(id)) return;
    const s = readJson(path.join(streamDir(p), f), null);
    if (typeof s?.text !== "string") return;
    const msg = message(JSON.stringify({ type: "card-chat-delta", id, text: s.text }));
    for (const c of set) c.send(msg);
  };
  /** The folders `watch` is on, made by it when missing. */
  const foldersOf = (p, root) => [p.data, p.inbox, path.join(stateFor(p.name), "codex/activity"), previewsDir(), chatsDir(p), streamDir(p), ...(hasFeedback(root) ? [FEEDBACK] : [])];
  /** Watches a project's data folder and inbox while anyone is looking at it; a change pushes a fresh state. */
  function watch(root) {
    if (watchers.has(root)) return;
    const p = projectPaths(root);
    // before any watcher starts: a name stateFor refuses throws here, and would leave them running (T911)
    const activity = path.join(stateFor(p.name), "codex/activity");
    // changes close together make one rebuild, and a rebuild that took long is given room before the next (T880)
    let timer = null, ended = 0, took = 0;
    const soon = () => {
      outdate(root);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const t = performance.now();
        push(root);
        ended = performance.now();
        took = ended - t;
      }, pushWait(performance.now() - ended, took));
    };
    const ws = [];
    for (const d of [p.data, p.inbox]) { try { if (!readOnly) fs.mkdirSync(d, { recursive: true }); ws.push(fs.watch(d, soon)); } catch {} }
    try { ws.push(fs.watch(HARNESS, (_e, f) => { if (f === "sync.json") soon(); })); } catch {}
    // Launcher activity changes independently of the inbox, including during a PC job.
    try { if (!readOnly) fs.mkdirSync(activity, { recursive: true }); ws.push(fs.watch(activity, soon)); } catch {}
    // an approval held until the PM's turn ends, or let go (T1080): the card's line comes and goes with it
    try { ws.push(fs.watch(stateFor(p.name), (_e, f) => { if (f === "bell-pending.json") soon(); })); } catch {}
    // a study published (T399): its folder renamed into the previews folder, or the manifest written
    // made first (even read-only: it is ours, not the project's) so a missing folder doesn't drop the watch for good
    try { fs.mkdirSync(previewsDir(), { recursive: true }); ws.push(fs.watch(previewsDir(), soon)); } catch {}
    // a card chat's line saved (T451): its folder is inside the data folder, which fs.watch doesn't see into
    try { if (!readOnly) fs.mkdirSync(chatsDir(p), { recursive: true }); ws.push(fs.watch(chatsDir(p), soon)); } catch {}
    // a card host's reply as it streams (T451): only that card's text so far goes out, never a whole state (T426)
    try { fs.mkdirSync(streamDir(p), { recursive: true }); ws.push(fs.watch(streamDir(p), (_e, f) => delta(root, p, String(f ?? "")))); } catch {}
    // a report filed, sorted or settled (T819)
    if (hasFeedback(root)) try { if (!readOnly) fs.mkdirSync(FEEDBACK, { recursive: true, mode: 0o700 }); ws.push(fs.watch(FEEDBACK, soon)); } catch {}
    // one pulse at a time (T880): on a busy laptop a slow one is waited for, never piled on
    let beating = false;
    const beat = setInterval(async () => {
      if (beating || !clients.get(root)?.size) return;
      beating = true;
      try {
        const msg = message(JSON.stringify({ type: "pulse", live: await job("pulse", p.name, () => pulse(p)) }));
        for (const c of clients.get(root) ?? []) c.send(msg);
      } catch {} finally { beating = false; }
    }, pulseMs);
    watchers.set(root, { soon, close: () => { clearTimeout(timer); clearInterval(beat); for (const w of ws) w.close(); } });
  }

  // the tailnet name, when configured: as tailscale serve passes it on (with or without :443), and from https only
  const remote = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(remoteHost) ? remoteHost.toLowerCase() : "";
  const atRemote = (req) => { const h = String(req.headers.host ?? "").toLowerCase(); return !!remote && (h === remote || h === `${remote}:443`); };
  const hostOk = (req) => {
    const h = String(req.headers.host ?? "").toLowerCase();
    return h === `localhost:${actual}` || h === `127.0.0.1:${actual}` || atRemote(req);
  };
  const originOk = (req) => {
    const o = req.headers.origin;
    // T1041: a browser names the page's origin with every press, so one without it comes from the app or a program, never a
    // page. Node's own fetch says `sec-fetch-mode: cors` and nothing else of a browser's
    if (!o && !["GET", "HEAD"].includes(req.method)) { const { "sec-fetch-mode": mode, ...rest } = req.headers; return !browserLike(mode === "cors" ? { headers: rest } : req); }
    return !o || o === `http://localhost:${actual}` || o === `http://127.0.0.1:${actual}` || (!!remote && String(o).toLowerCase() === `https://${remote}`);
  };
  /** T957: the approved device a request comes from: { ok, device?, token? }. This computer's own needs none: it names localhost and
   *  nothing forwarded it (a phone can name localhost too, through tailscale serve). The app's header is never passed over:
   *  a request that has it comes in by it or not at all (T1000). */
  const approved = (req) => {
    const h = String(req.headers.host ?? "").toLowerCase(), app = req.headers[APP] !== undefined;
    if (app && (!atRemote(req) || browserLike(req))) return { ok: false, token: "" };
    if (!app && (h === `localhost:${actual}` || h === `127.0.0.1:${actual}`) && !forwarded(req)) return { ok: true };
    const token = app ? String(req.headers[APP]) : cookieOf(req), device = deviceOf(devicesDir(), token, app);
    if (!device) return { ok: false, token };
    if (!readOnly) try { if (sawDevice(devicesDir(), device) && !app) placeDevice(req, device.id); } catch (e) { console.error(`board: a phone's last visit wasn't kept: ${e.message}`); }
    return { ok: true, device, token };
  };
  /** T989: keeps which computer a browser is on: Tailscale's own answer for the address its request came from. */
  const placeDevice = (req, id) => {
    const ip = askedFrom(req.headers["x-forwarded-for"]);
    if (ip) whois(ip, { cfg: machine().tailscale }).then((w) => { if (w) deviceOn(devicesDir(), id, w.node); }).catch((e) => console.error(`board: which computer a browser is on wasn't kept: ${e.message}`));
  };
  const onDevice = new Map(); // an approved device's open sockets: socket -> its id
  const cutOff = (id) => { for (const [c, d] of onDevice) if (d === id) c.close(); };
  /** Ends a device's approval and all that goes with it: "" or why its notifications may go on. */
  const endDevice = (id) => { removeDevice(devicesDir(), id); cutOff(id); dropApp(pushDir(), id); return unsubscribeDevice(pushDir(), id); };
  const triesOk = rateLimitBy(PAIR_RATE);
  // T987: a limit of its own, so a computer that asks to join too often keeps no phone from pairing
  const joinsOk = rateLimitBy(PAIR_RATE), joins = asking(), pageLines = new Map();
  const reportsOk = rateLimitBy();
  /** T62: an open page's error, written to the journal (core/board/client-error.mjs). JSON only, so another site's
   *  plain form can't post one; small; RATE a minute per page (its `client` id), so one page in a loop neither floods
   *  the journal nor silences the others; ALL_RATE across every page. */
  function clientError(req, res) {
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) { req.resume(); return json(res, 415, { ok: false, error: "JSON only" }); }
    if (Number(req.headers["content-length"]) > MOST_BYTES) { req.resume(); res.setHeader("connection", "close"); return json(res, 413, { ok: false, error: "too big" }); }
    let body = "", over = false;
    req.on("data", (d) => { if (over) return; body += d; if (body.length > MOST_BYTES) { over = true; res.setHeader("connection", "close"); json(res, 413, { ok: false, error: "too big" }); res.once("finish", () => req.destroy()); } });
    req.on("end", () => {
      if (over) return;
      let r = null, text = null;
      try { r = JSON.parse(body); text = journalText(r, req.headers["user-agent"]); } catch {}
      if (text && !reportsOk(clientOf(r))) return json(res, 429, { ok: false, error: "too many reports: try later" });
      if (!text) return json(res, 400, { ok: false, error: "not an error report" });
      console.error(text);
      // a board incident (T180): the board is the machine's, so the Ringmaster project's log takes it
      const data = readOnly ? "" : sourceData(MACHINE, projectPaths);
      if (data && !harmless(r)) incident(data, "board", text.split("\n")[0].replace(/^board: /, ""));
      json(res, 200, { ok: true });
    });
  }
  const json = (res, code, v) => reply(res, code, JSON.stringify(v));
  /** A JSON reply from its text; gzipped, off the thread, for a page that takes it and when it is worth it (T912). */
  const reply = (res, code, text) => {
    const head = { "content-type": "application/json", "cache-control": "no-store", vary: "accept-encoding" };
    const plain = () => { res.writeHead(code, head); res.end(text); };
    if (text.length < ZIP_FROM || !/\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(String(res.req.headers["accept-encoding"] ?? ""))) return plain();
    zlib.gzip(text, { level: 1 }, (e, b) => {
      if (res.headersSent || res.destroyed) return;
      if (e) return plain();
      res.writeHead(code, { ...head, "content-encoding": "gzip", "content-length": b.length });
      res.end(b);
    });
  };

  // a request the handler can't make sense of (a malformed %-escape, say) is a 400, never a crash: any page open in
  // the browser can send one to localhost
  const server = http.createServer((req, res) => {
    // named by its path when it is one of the API's (T908): a file's name is not for the journal
    const at = String(req.url ?? "").split("?")[0], named = /^\/api\/[a-z-]{1,30}$/.test(at) ? at : at.startsWith("/api/") ? "/api" : "the page";
    try { job(`${req.method} ${named}`, () => asked(req), () => handle(req, res)); }
    catch { broken(res); }
  });
  /** The answer to a request whose handling threw. */
  const broken = (res) => {
    if (!res.headersSent) { res.writeHead(400, { "content-type": "text/plain" }); res.end("bad request"); }
    else res.destroy();
  };
  /** The served project a request names, for the journal: its registered name, "" when it names none. */
  const asked = (req) => { try { const n = new URL(req.url ?? "/", "http://localhost").searchParams.get("project"); return n && all().some(p => p.name === n) ? n : ""; } catch { return ""; } };
  /** Settings' Computers (T991): the list and the checks, or the line for a new one. */
  const checked = (m) => checks({ machine: m, host: remote, port: actual, phones: devices(devicesDir()).length, keys: readKeys() });
  function computersApi(req, res, url, from) {
    const failed = (e) => { if (!res.headersSent) json(res, 500, { ok: false, error: pageWords(e, "The computers can’t be listed") }); };
    const system = url.searchParams.get("line");
    if (system === null) {
      const m = machine();
      Promise.all([computers({ machine: m, projects: all(), reach }), checked(m), added(approvedComputers(readKeys()), { reach: reachAdded, trying: tryOut.trying })])
        .then(([list, checked, more]) => {
          const off = leaving(), own = [...more.filter((c) => !Object.hasOwn(off, c.id)), ...removing(off)], there = devices(devicesDir()).filter((d) => d.node && !d.app);
          const browsers = (id) => { const l = there.filter((d) => d.node === id).map((d) => ({ id: d.id, name: d.name, ...(d.id === from.device?.id ? { here: true } : {}) })); return l.length ? { browsers: l } : {}; };
          const gone = removed.gone().filter((g) => !own.some((c) => c.id === g.id));
          json(res, 200, { ok: true, computer: computer(), host: remote, checks: checked, computers: [...list, ...own.map((c) => ({ ...c, ...browsers(c.id) }))], ...(gone.length ? { removed: gone } : {}) });
        }).catch(failed);
      return;
    }
    // a GET another site's page can send too: it would start a program here, and may make the jobs' key
    if (!["", "same-origin"].includes(String(req.headers["sec-fetch-site"] ?? ""))) return json(res, 403, { ok: false, error: "not from the board" });
    if (readOnly) return json(res, 403, { ok: false, error: "the board is read-only" });
    if (system !== "linux" && system !== "mac") return json(res, 400, { ok: false, error: "line must be linux or mac" });
    joinLine(system).then((r) => json(res, 200, r.line ? { ok: true, line: r.line } : { ok: false, ...r })).catch(failed);
  }
  /** T987: a new computer's request, on the board's own pages: what asks now, the typed code with the designer's signature,
   *  and "Not mine". Unlike the two addresses the computer has, these are for an approved device. */
  function askingApi(req, res, url) {
    if (url.pathname === "/api/computers/asking") {
      if (req.method !== "GET") return json(res, 405, { ok: false, error: "GET only" });
      const { asking, ended } = joins.list(), had = asking.length || ended.length ? approvedComputers(readKeys()) : [];
      const names = (node) => had.find((c) => c.ok && c.id === node)?.projects.map((p) => p.name) ?? [];
      return json(res, 200, { ok: true, ended: ended.map(({ node, ...e }) => ({ ...e, had: names(node) })), projects: all().map((p) => p.name), asking: asking.map(({ node, ...r }) => {
        const was = had.find((c) => c.ok && c.id === node);
        return { ...r, had: names(node), ...(was && was.key !== r.key ? { changed: true } : {}) };
      }) });
    }
    if (url.pathname === "/api/computers/refuse") return small(req, res, ({ id }) => {
      const r = joins.refuse(String(id));
      if (r.error) { console.error("board: joins:", r.error); return json(res, 500, { ok: false, gone: r.gone, error: "The board couldn’t save that: its log says why" }); }
      return r.ok ? json(res, 200, { ok: true }) : json(res, 410, { ok: false, gone: r.gone, error: "The request is gone" });
    });
    // T988: tries an added computer out again, and how many jobs it takes. Neither says which projects: only a signature does
    if (url.pathname === "/api/computers/check" || url.pathname === "/api/computers/settings") return small(req, res, ({ id, kinds }) => {
      if (!approvedComputers(readKeys()).some((c) => c.ok && c.id === id)) return json(res, 404, { ok: false, error: "That computer isn’t approved any more" });
      if (url.pathname.endsWith("/check")) { tryOut.start(id); return json(res, 200, { ok: true }); }
      const error = saveKinds(id, kinds);
      json(res, error ? 400 : 200, error ? { ok: false, error } : { ok: true });
    });
    // T989: from here on nothing starts there; what runs there is stopped, and studio tries whether it can still get in. No
    // key is asked: this only takes access away. `browsers`: those of its browsers the designer said to end too, by id
    if (url.pathname === "/api/computers/remove") return small(req, res, ({ id, browsers }) => {
      const gone = typeof id === "string" ? letGo(id) : null;
      if (!gone) return json(res, 404, { ok: false, error: "That computer isn’t on the board any more" });
      console.error(`board: ${gone.name} is being removed`);
      tryOut.stop(id);
      removed.go(id);
      const ends = Array.isArray(browsers) ? devices(devicesDir()).filter((d) => d.node === id && !d.app && browsers.includes(d.id)) : [];
      const error = ends.map((d) => endDevice(d.id)).find(Boolean);
      if (error) console.error(`board: a removed computer's browser may still get notifications: ${error}`);
      json(res, 200, { ok: true });
    });
    if (url.pathname !== "/api/computers/approve") return json(res, 404, { ok: false, error: "no such endpoint" });
    small(req, res, ({ id, code, projects, signed }) => {
      const picked = Array.isArray(projects) ? all().filter((p) => projects.includes(p.name)) : [];
      if (!picked.length) return json(res, 400, { ok: false, error: "Pick at least one project" });
      if (projects.some((n) => !picked.some((p) => p.name === n))) return json(res, 400, { ok: false, error: "A project you picked isn’t on this board any more. Look again" });
      const twice = picked.find((p, i) => picked.some((q, j) => j < i && q.name === p.name)); // the pick and what the key signs go by name
      if (twice) return json(res, 400, { ok: false, error: `Two projects on this board are called ${twice.name}, so the board can’t tell which one you mean. Give one another name in its .ringmaster/config.json` });
      const t = joins.typed(String(id), code);
      if (t.gone) return json(res, 410, { ok: false, gone: t.gone, error: "The request is gone" });
      if (!t.request) return json(res, 403, { ok: false, left: t.left, error: "That isn’t the code" });
      const r = approve({ request: t.request, projects: picked, signed, keys: readKeys(), origin: atRemote(req) ? `https://${remote}` : `http://${String(req.headers.host).toLowerCase()}` });
      if (r.sign) return json(res, 428, { ok: false, sign: r.sign });
      if (!r.ok) return json(res, 403, { ok: false, ...r });
      console.error(`board: ${t.request.who.name} was approved for ${picked.map((p) => p.name).join(", ")}`);
      joins.end(t.request.id, "approved", { names: picked.map((p) => p.name.replace(/[\x00-\x1f\x7f]/g, "")).join(", "), logins: picked.map(loginFor) });
      if (t.request.who.system === "Linux") tryOut.start(t.request.who.node, { fresh: true });
      json(res, 200, { ok: true });
    });
  }
  /** The page's line for a system, or null: making one goes online, so it's kept ten minutes, and "there is none" one. */
  function pageLine(system) {
    const had = pageLines.get(system);
    if (had && had.until > Date.now()) return had.line;
    const kept = { until: Date.now() + 60_000 };
    kept.line = joinLine(system).then((r) => { if (r.line) kept.until = Date.now() + 10 * 60_000; return r.line ?? null; }, () => null);
    pageLines.set(system, kept);
    return kept.line;
  }
  /** T987: GET /join, the page with the line to paste, for a computer that isn't an approved device. HEAD says only whether
   *  this board takes join requests now, which the script asks before it changes anything. */
  function joinPageApi(req, res, url) {
    req.resume();
    if (req.headers["tailscale-funnel-request"] !== undefined) return refuse(req, res, url);
    // opened as a page only: as another site's picture it would start a program here, as /api/computers?line= would
    // The board's own service worker (sw.js) passes a page load on with an empty destination, still marked as a page load
    // or as the board's own: another site's picture or script can say neither.
    const [dest = "", mode, site] = ["dest", "mode", "site"].map((k) => req.headers[`sec-fetch-${k}`]);
    if (!["", "document"].includes(dest) && !(dest === "empty" && (mode === "navigate" || ["none", "same-origin"].includes(site)))) return json(res, 403, { ok: false, error: "open it as a page" });
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { ok: false, error: "GET only" });
    if (!joinsOk(String(req.headers["x-forwarded-for"] ?? ""))) { res.writeHead(429, { "content-type": "text/plain" }); return res.end("Too many tries. Wait a minute, then try again\n"); }
    const nonce = crypto.randomBytes(16).toString("base64"), system = systemFor(url.searchParams.get("for"), req.headers["user-agent"]);
    void (async () => {
      const open = !readOnly && await checked(machine()).then((list) => list.every((c) => c.ok), () => false);
      const line = open && req.method === "GET" ? await pageLine(system) : null;
      res.writeHead(200, { ...pairHeaders(nonce), "x-ringmaster-join": open ? JOINS : "closed" });
      res.end(req.method === "HEAD" ? undefined : joinPage({ nonce, studio: computer(), system, line }));
    })();
  }
  /** T987: POST /api/join, a new computer's one request: its SSH server's key, and nothing about who it is. The reply stays
   *  open: `code K7Q-4MX`, an empty line now and then, and how it ended (approvedReply, or `no <why>`). It gives no cookie
   *  and no device, so the board stays shut to that computer. */
  function joinApi(req, res) {
    const no = (code, why) => { req.resume(); if (res.headersSent) return; res.writeHead(code, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); res.end(`no ${why}\n`); };
    const from = askedFrom(req.headers["x-forwarded-for"]);
    if (req.method !== "POST") return no(405, "post");
    // as `tailscale serve` sends it, from a program: not a browser's page, nor Funnel. A program on this computer can write
    // these headers itself, and so end or crowd out a request; it can't approve one, which takes the code and the key
    if (!atRemote(req) || !from || browserLike(req) || req.headers[APP] !== undefined || req.headers["tailscale-funnel-request"] !== undefined) return no(403, "tailscale");
    if (!joinsOk(from)) return no(429, "often");
    if (readOnly) return no(403, "ready");
    if (String(req.headers["content-type"] ?? "") !== "application/json") return no(400, "request");
    let body = "", gone = false;
    res.on("close", () => { gone = true; });
    req.on("data", (d) => { body += d; if (body.length > ASK_BYTES) { no(413, "request"); req.destroy(); } });
    req.on("end", () => void (async () => {
      const key = keyIn(body);
      if (!key) return no(400, "request");
      const m = machine();
      // asked again for each request: Funnel may have been turned on since the line was made
      if (!(await checked(m)).every((c) => c.ok)) return no(503, "ready");
      const who = await whois(from, { cfg: m.tailscale });
      if (!who) return no(403, "tailscale");
      if (who.host === remote) return no(403, "itself");
      if (gone || res.headersSent) return;
      let beat;
      const asked = joins.ask(who, key, (why, extra) => { clearInterval(beat); res.end(why === "approved" ? approvedReply({ approval: asked.id, ...extra }) : `no ${why}\n`); });
      if (asked.no) return no(asked.no === "full" ? 429 : 403, asked.no);
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
      res.write(`code ${spaced(asked.code)}\n`);
      beat = setInterval(() => res.write("\n"), JOIN_BEAT_MS);
      res.on("close", () => { clearInterval(beat); joins.end(asked.id, "left"); });
      console.error(`board: ${who.name} (${who.address}) asks to join`);
    })().catch((e) => { console.error("board: join:", e); no(500, "ready"); }));
  }
  function handle(req, res) {
    // T1041: no page but the board's own loads what the board answers, or lays the board under a click. A published page
    // (core/previews.mjs) shares its address on the phone and counts as another site
    res.setHeader("cross-origin-resource-policy", "same-origin"); res.setHeader("x-frame-options", "SAMEORIGIN");
    if (!hostOk(req)) { res.writeHead(421); res.end("wrong host"); return; }
    const url = new URL(req.url ?? "/", `http://localhost:${actual}`), from = approved(req);
    if (url.pathname === "/api/pair") return pairApi(req, res, from);
    // the two a new computer may open (T987), and it stays unapproved: everything below is shut to it
    if (url.pathname === "/join") return joinPageApi(req, res, url);
    if (url.pathname === "/api/join") return joinApi(req, res);
    if (!from.ok && !OPEN_FILES.includes(url.pathname)) return refuse(req, res, url);
    if (from.device?.app && !appMay(req, url)) { req.resume(); return json(res, 403, { ok: false, error: "The app can’t do that. Open the board’s page instead" }); }
    if (url.pathname === "/pair" && from.device) return sendPairPage(req, res); // an approved one scanning again
    if (from.device && url.pathname === "/") res.setHeader("set-cookie", cookie(from.token));
    if (url.pathname.startsWith("/api/")) {
      if (!originOk(req)) return json(res, 403, { ok: false, error: "not from the board" });
      if (url.pathname === "/api/devices" || url.pathname === "/api/devices/remove") return devicesApi(req, res, url, from);
      if (url.pathname.startsWith("/api/push")) return pushApi(req, res, url, from);
      if (url.pathname === "/api/app-push") return appPushApi(req, res, from);
      if (url.pathname === "/api/client-error" && req.method === "POST") return clientError(req, res);
      if (url.pathname === "/api/silence" && req.method === "POST") return silenceApi(req, res, url);
      if (url.pathname === "/api/usage" && req.method === "GET") return json(res, 200, usageDir() ? readUsage() : servedUsage(usage?.records()));
      // the Month screen (T471): the 30 local days ending on `end` (today when absent), from the daily rows alone; the
      // whole machine's, as the weekly limit is
      // and (T495) every served project's finished cards; `month=YYYY-MM` gives that calendar month instead
      if (url.pathname === "/api/month" && req.method === "GET") {
        const end = url.searchParams.get("end"), month = url.searchParams.get("month");
        if (end !== null && !dayParam(end)) return json(res, 400, { ok: false, error: "end must be a date, YYYY-MM-DD" });
        if (month !== null && !monthParam(month)) return json(res, 400, { ok: false, error: "month must be YYYY-MM" });
        return json(res, 200, readMonth({ dir: usageDaysDir(), projects: all(), ...(month ? { month } : end ? { end } : {}) }));
      }
      if (url.pathname === "/api/hello" && req.method === "GET") return json(res, 200, hello());
      if (url.pathname === "/api/computers" && req.method === "GET") return computersApi(req, res, url, from);
      if (url.pathname.startsWith("/api/computers/")) return askingApi(req, res, url);
      if (url.pathname === "/api/repos" && req.method === "GET") {
        const not = addsNone(all());
        if (not) return json(res, not[0], { ok: false, error: not[1] });
        void addList(all()).then((v) => json(res, 200, v)).catch((e) => { if (!res.headersSent) json(res, 500, { ok: false, error: pageWords(e, "The folders on this computer can’t be read") }); });
        return;
      }
      if (url.pathname === "/api/folders" && (req.method === "GET" || req.method === "POST")) return foldersApi(req, res, url);
      if (url.pathname === "/api/add-project" && req.method === "POST") return addApi(req, res);
      if (url.pathname === "/api/save-files" && req.method === "POST") return addedApi(req, res, (v) => (v.seen === undefined ? "A project’s files are being looked through" : "Files are being saved"), (root, v) => saveFiles(root, v.seen === undefined ? undefined : { seen: v.seen, take: v.take, leave: v.leave }));
      if (url.pathname === "/api/github" && req.method === "POST") return addedApi(req, res, (v) => (v.name === undefined ? "A project is being looked at for GitHub" : "A project is being put on GitHub"), (root, v) => putOnGitHub(root, v.name === undefined ? undefined : { name: v.name, account: v.account, head: v.head, anyway: v.anyway }), 2e7); // what is let through can be a long list
      const proj = pick(url);
      if (!proj) return json(res, 404, { ok: false, error: "no such project" });
      // done to main for the project (T525): Metrics' Releases tile and Month chart; Month's window (`end`, `month`)
      if (url.pathname === "/api/landed" && req.method === "GET") {
        const end = url.searchParams.get("end"), month = url.searchParams.get("month");
        if (end !== null && !dayParam(end)) return json(res, 400, { ok: false, error: "end must be a date, YYYY-MM-DD" });
        if (month !== null && !monthParam(month)) return json(res, 400, { ok: false, error: "month must be YYYY-MM" });
        return json(res, 200, readLanded({ root: proj.root, ...(month ? { month } : end ? { end } : {}) }));
      }
      if (url.pathname === "/api/flow" && req.method === "GET") return json(res, 200, readFlow(proj.root, url.searchParams.getAll("id")));
      if ((url.pathname === "/api/feedback" || url.pathname === "/api/feedback-quote") && req.method === "GET") {
        if (!hasFeedback(proj.root)) return json(res, 404, { ok: false, error: "no feedback on this board" });
        const designer = keys.get(String(req.headers["x-board-key"] ?? "")) === proj.root;
        if (url.pathname === "/api/feedback") return json(res, 200, listFeedback(projectPaths(proj.root), { designer }));
        if (!designer) return json(res, 403, { ok: false, error: "a report's own words are for the designer, on the board" });
        const quote = quoteOf(url.searchParams.get("id") ?? "");
        return quote ? json(res, 200, quote) : json(res, 404, { ok: false, error: "no such report" });
      }
      if (url.pathname === "/api/state" && req.method === "GET") {
        // a GET makes no folder: with one missing, or on a read-only board, nothing is watched yet and each GET builds
        if (!readOnly && foldersOf(projectPaths(proj.root), proj.root).every(d => fs.existsSync(d))) watch(proj.root);
        const answer = () => reply(res, 200, lately(proj.root).text), warming = ready(proj.root);
        if (!warming) return answer();
        inFlight++; // a hand-over waits for it
        res.on("close", () => inFlight--);
        return void warming.then(() => { if (!res.destroyed) return job("GET /api/state", proj.name, answer); }).catch(() => broken(res));
      }
      // a card's chat (T451): its thread, oldest first, under every id it has had, and its history (T503) (CardChatReply)
      if (url.pathname === "/api/card-chat" && req.method === "GET") {
        const id = url.searchParams.get("id") ?? "";
        if (!CARD_ID.test(id)) return json(res, 400, { ok: false, error: "no such card" });
        const pp = projectPaths(proj.root);
        return json(res, 200, { ok: true, id, lines: threadOf(pp, id), history: cardHistory(pp, id) });
      }
      // the Features list's search on the cards' words and chats (T1031), which the board's state hasn't got (FindCardsReply)
      if (url.pathname === "/api/find-cards" && req.method === "GET") return json(res, 200, { ok: true, ...cardsSaying(projectPaths(proj.root), (url.searchParams.get("q") ?? "").slice(0, 200)) });
      // what was said about an idea outside its chat (T1030), read where it is stored, once the chat is open (SaidElsewhereReply)
      if (url.pathname === "/api/said-elsewhere" && req.method === "GET") {
        const id = url.searchParams.get("id") ?? "";
        return json(res, 200, { ok: true, id, rows: saidElsewhere(projectPaths(proj.root), id) });
      }
      // a card's story (T570): Watch on a card whose member isn't working on it now
      if (url.pathname === "/api/story" && req.method === "GET") {
        const id = url.searchParams.get("id") ?? "";
        if (!CARD_ID.test(id)) return json(res, 400, { ok: false, error: "no such card" });
        const p = projectPaths(proj.root);
        const reply = { ok: true, id, lines: storyFor(p, id) };
        if (url.searchParams.get("activity") === "1") {
          const steps = readJson(path.join(stateFor(p.name), "codex/steps", id + ".json"), []);
          reply.activity = recentSteps(steps);
        }
        return json(res, 200, reply);
      }
      // a project study's card (T400): its folder copied into the previews folder (when newer than the copy there), then
      // the page there; no project folder is served. A link from another site never copies anything. Only this board's
      // project's studies open (T403).
      if (url.pathname === "/api/study" && req.method === "GET") {
        if (String(req.headers["sec-fetch-site"] ?? "") === "cross-site") return json(res, 403, { ok: false, error: "not from the board" });
        const name = url.searchParams.get("name") ?? "";
        let to;
        const went = droppedAs(projectPaths(proj.root).data, `study:${name}`);
        if (went) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }); return res.end(droppedSaid(went.alone)); }
        try { to = readOnly ? (published(name) ? previewUrl(name) : "") : openProjectStudy(name, { projects: projects().filter(x => x.name === proj.name) }); }
        catch (e) { return json(res, 404, { ok: false, error: e.message }); }
        if (!to) return json(res, 403, { ok: false, error: "the board is read-only" });
        res.writeHead(302, { location: to, "cache-control": "no-store" }); res.end(); return;
      }
      // what a Drop would delete now (T1028), in the confirm's words, with the key its press must carry; reads only
      if (url.pathname === "/api/idea-drop" && req.method === "GET") {
        if (String(req.headers["sec-fetch-site"] ?? "") === "cross-site") return json(res, 403, { ok: false, error: "not from the board" });
        const r = askDrop(projectPaths(proj.root), readState(proj.root, { readOnly: true }).ideas, { id: url.searchParams.get("id") ?? "", study: url.searchParams.get("study") ?? "" });
        return json(res, r.error ? 409 : 200, r.error ? { ok: false, error: r.error } : { ok: true, id: r.list.id, whole: r.list.whole, key: r.list.key, ...dropWords(r.list) });
      }
      // a saved concept (T508): <knowledge dir>/<slug>.md only (core/knowledge.mjs conceptFile: a slug, no path), as text;
      // or a release's notes (T536, notesFile): releases/<version> and releases/index, no other path under the folder
      if (url.pathname === "/api/knowledge" && (req.method === "GET" || req.method === "HEAD")) {
        const file = knowledgeFile(projectPaths(proj.root), url.searchParams.get("slug") ?? "");
        if (!file) return json(res, 404, { ok: false, error: "no such concept or release notes" });
        return sendFile(req, res, file, "text/plain; charset=utf-8");
      }
      // the Knowledge documents (T859): the project's own folder, no path or name taken from the request
      if (url.pathname === "/api/knowledge-docs" && req.method === "GET") {
        const docs = readDocs(projectPaths(proj.root));
        return json(res, docs.ok ? 200 : 500, docs);
      }
      if (url.pathname === "/api/file" && (req.method === "GET" || req.method === "HEAD")) {
        const file = itemFile(proj.root, url.searchParams.get("path") ?? "");
        if (!file) return json(res, 404, { ok: false, error: "not an image or video a queue item names" });
        const ext = path.extname(file).toLowerCase();
        return sendFile(req, res, file, IMAGES[ext] ?? VIDEOS[ext]);
      }
      if (url.pathname === "/api/attachment" && (req.method === "GET" || req.method === "HEAD")) {
        const file = imageFile(proj.root, url.searchParams.get("path") ?? "");
        // a pasted text (T654): plain UTF-8 by its bytes, sent as text that never renders as a page
        if (file && isText(file)) {
          if (!isPlainText(fs.readFileSync(file))) return json(res, 404, { ok: false, error: "no such text" });
          return sendFile(req, res, file, "text/plain; charset=utf-8", { "content-security-policy": SVG_CSP });
        }
        // a recording (T229): its first bytes say which, and it is sent in ranges as a video element asks
        const video = file && /\.(mp4|mov|webm)$/.test(file) ? videoKind(firstBytes(file, 64)) : "";
        if (video) return sendFile(req, res, file, VIDEOS["." + video]);
        // the first bytes tell a raster image; only when they don't (or the name says .svg) is the whole file read
        let kind = file && !/\.(mp4|mov|webm)$/.test(file) ? imageKind(firstBytes(file, 16)) : "";
        if (file && (!kind || file.endsWith(".svg"))) kind = imageKind(fs.readFileSync(file));
        if (!file || !["png", "jpg", "webp", "svg"].includes(kind)) return json(res, 404, { ok: false, error: "no such image" });
        // an SVG can carry script (T200): kept as uploaded, served so that even opened in its own tab it runs nothing and
        // fetches nothing; the board itself shows it only through <img>, which never runs it
        if (kind === "svg") return sendFile(req, res, file, "image/svg+xml", { "content-security-policy": SVG_CSP });
        return sendFile(req, res, file, IMAGES["." + kind]);
      }
      if (url.pathname === "/api/upload" && req.method === "POST") {
        // a type a plain form can't send, so another site can't post one without the browser asking this server first
        // a screen recording (T229) is sent as video/mp4, video/quicktime or video/webm, and has its own limit
        const type = String(req.headers["content-type"] ?? "").split(";")[0].trim();
        const recording = /^video\/(mp4|quicktime|webm)$/.test(type);
        // a long paste kept as a file (T654): text/plain or text/markdown, 1 MB at most
        const text = /^text\/(plain|markdown)$/.test(type);
        if (!recording && !text && !/^image\/(png|jpeg|webp|svg\+xml)$/.test(type)) return json(res, 400, { ok: false, error: type.startsWith("video/") ? TAKES.video : type.startsWith("text/") ? TAKES.text : TAKES.image });
        const most = text ? TEXT.bytes : recording ? RECORDING.bytes : IMAGE.bytes;
        const what = text ? "text" : recording ? "recording" : "image";
        if (readOnly) return json(res, 403, { ok: false, error: "the board is read-only" });
        const told = Number(req.headers["content-length"]);
        if (tooBig(told, recording, text)) { res.setHeader("connection", "close"); return json(res, 413, { ok: false, error: tooBig(told, recording, text) }); }
        inFlight++; taken++;
        res.on("close", () => inFlight--);
        const parts = []; let size = 0, over = false;
        req.on("data", (d) => {
          if (over) return;
          size += d.length;
          if (size > most) { over = true; parts.length = 0; res.setHeader("connection", "close"); json(res, 413, { ok: false, error: `That ${what} is over ${most / 1024 / 1024} MB, the most` }); res.once("finish", () => req.destroy()); return; }
          parts.push(d);
        });
        req.on("end", () => {
          if (over) return;
          const r = job(`upload ${what}`, proj.name, () => {
            const body = Buffer.concat(parts);
            return text ? saveText(proj.root, body, type === "text/markdown" ? "md" : "txt") : saveImage(proj.root, body, recording);
          });
          json(res, r.error ? 400 : 200, r.error ? { ok: false, error: r.error } : { ok: true, image: r.image });
        });
        return;
      }
      // a hidden member's screen (T289, core/board/screen.mjs): only a member the registry has in tmux
      if (url.pathname === "/api/screen" && req.method === "GET") {
        // the PM's carries whether the laptop takes SSH (T618, cached: never waits on the read)
        const member = url.searchParams.get("member") ?? "";
        capture(proj.name, member).then((r) => json(res, r.error ? 404 : 200, r.error ? { ok: false, error: r.error } : { ok: true, ...r, ...(member === PM_WATCH ? { ssh: ssh() } : {}) }));
        return;
      }
      // Open terminal (T289): from the laptop itself only, never the phone through tailscale serve
      if (url.pathname === "/api/terminal" && req.method === "POST") {
        req.resume();
        if (!fromLaptop(req, actual)) return json(res, 403, { ok: false, error: "Open terminal works on the laptop only" });
        if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return json(res, 403, { ok: false, error: "not from the board" });
        if (readOnly) return json(res, 403, { ok: false, error: "the board is read-only" });
        openTerminal(proj.name, url.searchParams.get("member") ?? "").then((r) => json(res, r.error ? 400 : 200, r.error ? { ok: false, error: r.error } : { ok: true }));
        return;
      }
      if (url.pathname === "/api/version" && req.method === "GET") return json(res, 200, { version: VERSION, current: currentVersion(), pages: [...pages.values()] });
      if (url.pathname === "/api/press-keys" && req.method === "GET") return json(res, 200, keysNow(proj.root, url.searchParams.getAll("save")));
      // /api/press-keys (T803) takes a new key to show on /keys; /api/touch takes an action and only says whether it needs one,
      // to the app with what its own key is to sign (T1013)
      if (["/api/action", "/api/touch", "/api/press-keys"].includes(url.pathname) && req.method === "POST") {
        if (!originOk(req) || !String(req.headers["content-type"] ?? "").startsWith("application/json")) return json(res, 403, { ok: false, error: "not from the board" });
        if (readOnly) return json(res, 403, { ok: false, error: "the board is read-only", state: read(proj.root) });
        inFlight++; taken++;
        res.on("close", () => inFlight--);
        let body = "";
        req.on("data", (d) => { body += d; if (body.length > 1e6) req.destroy(); });
        // whatever an action holds, taking it never ends the server: what is thrown here nothing else would catch
        req.on("end", () => { try { take(); } catch (e) { if (!res.headersSent) json(res, 400, { ok: false, error: `bad action: ${pageWords(e, WENT_WRONG)}` }); else res.destroy(); } });
        const take = () => {
          const app = from.device?.app ? `https://${remote}` : "";
          let a, error;
          try { a = JSON.parse(body); } catch (e) { error = `bad action: ${e.message}`; }
          if (url.pathname === "/api/press-keys") { error ??= newKey(a, app ? { app } : { origin: String(req.headers.origin ?? "") }); return json(res, error ? 400 : 200, error ? { ok: false, error } : { ok: true, ...keysNow(proj.root) }); }
          if (url.pathname === "/api/touch") {
            const keys = readKeys(), of = error || keys.state === "none" ? { lines: [] } : touchOf(proj.root, a, keys);
            const { sign, error: no, page } = app && of.lines.length ? touch({ keys, project: proj.root, a: { ...a, signed: undefined }, ...of, app, rows: [] }) : {};
            return json(res, 200, { ok: true, touch: of.lines.length > 0, ...(sign ? { sign } : no && !page ? { refused: no } : {}) });
          }
          // its kind, never its words, for the journal (T908)
          const named = typeof a?.kind === "string" && /^[a-z-]{1,30}$/.test(a.kind) ? `action ${a.kind}` : "action";
          job(named, proj.name, () => {
            const live = ofPage(req, proj.root), designer = ofPage(req, proj.root, a?.kind === "answer" || a?.kind === "answers");
            // T885: the page's link dropped, or this server is new, and the page asks to be told: nothing is done, and it
            // sends the action again with the key its next socket brings. Anything else is taken as it is, unstamped
            // T908: a press sent again (its ID was seen) was already taken, so it is answered as it was then, whatever its key
            const id = String(req.headers["x-board-press"] ?? ""), before = error ? null : pressedBefore(proj.root, id, a);
            if (before === null && !live && req.headers["x-board-key-wait"]) return json(res, 409, { ok: false, error: "the page's key is out of date" });
            // T803: an approval waits for a touch of the designer's key. Nothing is done or kept yet, so the same press comes again
            let touched = {};
            if (!error && before === null) {
              const keys = readKeys(), of = keys.state === "none" ? { lines: [] } : touchOf(proj.root, a, keys), { data } = projectPaths(proj.root);
              // T1000, T1013: the app's own key signs, once it is saved; with none it never gets past this, in the trial neither
              touched = touch({ keys, project: proj.root, a, ...of, origin: req.headers.origin, app, rows: of.lines.length && a.signed ? pressRows(data) : [] });
              if (touched.page) return json(res, 428, { ok: false, error: touched.error });
              if (touched.sign) return json(res, 428, { ok: false, error: "This approval needs a touch of your key", sign: touched.sign });
              error = touched.error;
            }
            // what an unsigned one approved is kept only from the designer's page: the confirm list ticks by it (press-open.mjs)
            if (!error) try { error = before ?? applyOnce(proj.root, a, { designer, live, signed: touched.signed, unsigned: touched.unsigned, lines: designer ? touched.lines : undefined }, id); } finally { outdate(); }
            // the page reads nothing from this reply (T912): each item seen cost a whole build
            if (a?.kind === "viewed") return json(res, error ? 400 : 200, error ? { ok: false, error } : { ok: true });
            const answer = () => {
              // a board that can't be read now changes nothing about how the press went: the page keeps its own
              let k; try { k = build(proj.root); } catch (e) { console.error("board: state failed:", e.message); }
              const said = JSON.stringify(error ? { ok: false, error } : { ok: true });
              reply(res, error ? 400 : 200, k ? `${said.slice(0, -1)},"state":${k.text}}` : said);
            };
            // the press is done; as the first thing after a start, only its answer waits for the warm-up (T912)
            const warming = ready(proj.root);
            if (!warming) return answer();
            warming.then(() => { if (!res.destroyed) job(named, proj.name, answer); }).catch(() => broken(res));
          });
        };
        return;
      }
      return json(res, 404, { ok: false, error: "no such endpoint" });
    }
    // the page
    const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    let file = path.join(dist, rel === "/" ? "index.html" : rel);
    if (!file.startsWith(dist + path.sep) && file !== dist) { res.writeHead(403); res.end(); return; }
    const missing = !fs.existsSync(file) || fs.statSync(file).isDirectory();
    // an asset another version named (an old page's chunk, or a page checking a new one before it reloads): a 404, not
    // the page with a 200, which a script tag would take for a script (T62)
    if (missing && rel.startsWith("/assets/")) { res.writeHead(404, { "content-type": "text/plain" }); res.end("no such asset"); return; }
    if (missing) file = path.join(dist, "index.html");
    if (!fs.existsSync(file)) { res.writeHead(200, { "content-type": MIME[".html"] }); res.end(PLACEHOLDER); return; }
    // the page itself is asked for afresh each time (its asset names change with each version); the hashed assets may be kept
    const fresh = path.basename(file) === "index.html" ? { "cache-control": "no-cache" } : {};
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", ...fresh });
    fs.createReadStream(file).pipe(res);
  }

  /** T957: what a device that isn't approved gets: at a page's address the page that says how to approve it, else a 403.
   *  That page goes with a 200: with an error, a service worker already on the phone shows its own page instead, which
   *  says something else answered (board/public/sw.js, `wrong`). */
  function refuse(req, res, url) {
    req.resume();
    if (url.pathname.startsWith("/api/")) return json(res, 403, { ok: false, unpaired: true, error: NOT_APPROVED });
    if ((req.method === "GET" || req.method === "HEAD") && !path.extname(url.pathname)) return sendPairPage(req, res);
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end(NOT_APPROVED);
  }
  function sendPairPage(req, res) {
    const nonce = crypto.randomBytes(16).toString("base64");
    res.writeHead(200, pairHeaders(nonce));
    res.end(pairPage(nonce, req.headers["user-agent"]));
  }
  /** T957: a small JSON body from the board's own page, given to `take`; anything else is refused. */
  function small(req, res, take) {
    const no = (code, error) => { req.resume(); json(res, code, { ok: false, error }); };
    if (req.method !== "POST") return no(404, "no such endpoint");
    if (!originOk(req) || !String(req.headers["content-type"] ?? "").startsWith("application/json")) return no(403, "not from the board");
    if (readOnly) return no(403, "the board is read-only");
    let body = "";
    req.on("data", (d) => { body += d; if (body.length > 1e4) req.destroy(); });
    req.on("end", () => {
      let v;
      try { v = JSON.parse(body); } catch { return json(res, 400, { ok: false, error: "bad request" }); }
      try { take(v ?? {}); } catch (e) { console.error("board: phones:", e); if (!res.headersSent) json(res, 500, { ok: false, error: "The board couldn’t save that: its log says why" }); }
    });
  }
  /** T957: POST /api/pair, the one route open to a device that isn't approved. */
  function pairApi(req, res, from) {
    small(req, res, ({ code, subscription, touch, app }) => {
      const isApp = app === true;
      // T1000: the app is given its token to keep, so nothing a page could have sent is answered with one
      if (isApp ? !atRemote(req) || browserLike(req) : req.headers[APP] !== undefined) return json(res, 403, { ok: false, error: "not from the app" });
      if (from.ok && !from.device) return json(res, 400, { ok: false, error: "This is the board’s own computer: it needs no approval" });
      // by the address tailscale serve says it came from, so one device's tries don't keep another out
      if (!triesOk(String(req.headers["x-forwarded-for"] ?? ""))) return json(res, 429, { ok: false, error: "Too many codes were tried. Wait a minute, then try again" });
      const r = redeem(devicesDir(), typeof code === "string" ? code : "", { name: isApp ? APP_NAME : deviceName(req.headers["user-agent"], touch === true), was: from.token, app: isApp });
      if (!r && from.device) return json(res, 200, { ok: true }); // an old code, opened again on an approved phone
      if (!r) return json(res, 403, { ok: false, unpaired: true, error: "That code is wrong, too old or already used. Run ringmaster phone on the computer for a new one." });
      if (r.replaced) { giveTo(pushDir(), r.device.id, r.replaced); giveApp(pushDir(), r.device.id, r.replaced); cutOff(r.replaced); }
      if (subscription && !isApp) subscribe(pushDir(), subscription, r.device.id);
      console.error(`board: a phone was approved: ${r.device.name}`);
      if (isApp) return json(res, 200, { ok: true, token: r.token });
      placeDevice(req, r.device.id);
      res.setHeader("set-cookie", cookie(r.token));
      json(res, 200, { ok: true });
    });
  }
  /** T957: the approved phones, for Settings: GET /api/devices, and POST /api/devices/remove { id }. */
  function devicesApi(req, res, url, from) {
    const list = () => {
      const key = hasAppleKey(pushDir()), l = devices(devicesDir()), ours = apps(pushDir()).filter(a => l.some(d => d.app && d.id === a.device)), web = new Set(subscriptions(pushDir()).map(s => s.device));
      json(res, 200, { ok: true, host: remote, ...(key ? { appleKey: true } : {}), devices: l.map(({ id, name, added, seen, app }) => ({
        id, name, added, seen, here: id === from.device?.id, ...(app ? { app: true } : {}),
        ...((app ? ours.some(a => a.device === id) : web.has(id)) ? { notify: true } : {}), ...(key && ours.some(a => a.replaces.includes(id)) ? { inApp: true } : {}),
        ...(app && id === from.device?.id ? { replaces: ours.find(a => a.device === id)?.replaces ?? [] } : {}),
      })) });
    };
    if (url.pathname === "/api/devices" && req.method === "GET") return list();
    if (url.pathname === "/api/devices") { req.resume(); return json(res, 404, { ok: false, error: "no such endpoint" }); }
    small(req, res, ({ id }) => {
      if (typeof id !== "string" || !id) return json(res, 400, { ok: false, error: "no such phone" });
      const error = endDevice(id);
      if (error) return json(res, 500, { ok: false, error: `The phone is removed, but its notifications may go on: ${error}` });
      list();
    });
  }

  /** T1006: the iPhone app's own notifications: POST /api/app-push { token, sandbox, replaces? } says where Apple finds it and
   *  which approved browsers are on the same phone, { off: true } that it wants none. Replies { ok, key }: whether this
   *  computer has an Apple key to send with. */
  function appPushApi(req, res, from) {
    if (!from.device?.app) { req.resume(); return json(res, 403, { ok: false, error: "not from the app" }); }
    small(req, res, ({ token, sandbox, replaces, off: none }) => {
      const now = approved(req);
      if (!now.ok || !now.device?.app) return json(res, 403, { ok: false, error: NOT_APPROVED, unpaired: true }); // removed while it sent this
      const browsers = new Set(devices(devicesDir()).filter(d => !d.app).map(d => d.id));
      const error = none === true ? (pauseApp(pushDir(), now.device.id), "") : registerApp(pushDir(), { device: now.device.id, token, sandbox, replaces: Array.isArray(replaces) ? replaces.filter(id => browsers.has(id)) : undefined });
      json(res, error ? 400 : 200, error ? { ok: false, error } : { ok: true, key: hasAppleKey(pushDir()) });
    });
  }

  /** Silence (T187): POST /api/silence { project?, key, for: "1h" | "4h" | "tomorrow" | "off" } (or `until`, ms), JSON
   *  from the board's page, its service worker or the iPhone app (an alert's action): `key`'s repeat alerts stop until then; the item
   *  stays. Open pages get the new state. */
  function silenceApi(req, res, url) {
    if (!originOk(req) || !String(req.headers["content-type"] ?? "").startsWith("application/json")) { req.resume(); return json(res, 403, { ok: false, error: "not from the board" }); }
    if (readOnly) { req.resume(); return json(res, 403, { ok: false, error: "the board is read-only" }); }
    let body = "";
    req.on("data", (d) => { body += d; if (body.length > 1e4) req.destroy(); });
    req.on("end", () => {
      let v;
      try { v = JSON.parse(body); } catch { return json(res, 400, { ok: false, error: "bad request" }); }
      if (!approved(req).ok) return json(res, 403, { ok: false, error: NOT_APPROVED, unpaired: true }); // removed while it sent this
      const proj = typeof v?.project === "string" && v.project ? all().find(p => p.name === v.project) : pick(url);
      if (!proj) return json(res, 404, { ok: false, error: "no such project" });
      const until = v?.for === "off" ? 0 : typeof v?.for === "string" ? silenceUntil(v.for) : Number(v?.until);
      if (until === null) return json(res, 400, { ok: false, error: "silence for 1h, 4h, tomorrow or off" });
      const error = silence(proj.name, v?.key, until);
      if (error) return json(res, 400, { ok: false, error });
      outdate();
      push(proj.root);
      json(res, 200, { ok: true, until: until > Date.now() ? new Date(until).toISOString() : null });
    });
  }

  let adding = ""; // what is being done now, in words: one at a time
  /** Why this board, serving `served`, adds no projects, and so lists no repos either (T959): [status, words], or null when it does. */
  const addsNone = (served) => {
    if (readOnly) return [403, "the board is read-only"];
    if (project && !plusRegistered) return [409, "This board shows one project only"];
    if (served.length) return null;
    // none served, so no page has a key: only a computer that lists no project yet goes without one
    const known = listed(MACHINE_FILE);
    return !known ? [403, UNREADABLE] : known.length ? [403, "This computer’s projects can’t be opened, so none can be added from the board. Run ringmaster init in the repo’s folder"] : null;
  };
  /** GET /api/repos (T959, T1058): what can be added from the folder this computer keeps projects in (core/setup/folders.d.ts). */
  async function addList(served) {
    const m = machine(), home = fs.realpathSync.native(os.homedir()), spot = place(undefined, { machine: m, home });
    const ask = chosen(m) ? {} : await networkNames(m).then((names) => ({ ask: suggestion(m, names, { used: usedNames(m, projectsFolder(m, home)) }) }));
    const who = await unknownWho((cmd, args) => new Promise((done) => execFile(cmd, args, { encoding: "utf8", timeout: 10_000 }, (e, out) => done({ code: e ? 1 : 0, out: String(out) }))));
    const stuck = spot.error ? "" : problem(path.join(spot.at, "new"), "new", { machine: m, home });
    return { ok: true, computer: computer(), where: spot.where, ...(spot.missing && { missing: true }), ...(spot.error && { problem: spot.error }), ...(stuck && { stuck: `Git can’t be started in a folder here: ${stuck}` }), ...ask, ...(who.length && { who }), ...(await withGitHub(addable(served, home, m, process.env, spot), served)) };
  }
  /** The body of a press on the Add a project screen, given to `take` with the served projects: JSON from the board's page. With a
   *  project served the page has a live key, and must send it; with none (the welcome) there is no socket to have sent one,
   *  and addsNone lets only a computer that lists no project past. `most`: the longest it can be. */
  function addPress(req, res, take, most = 1e4) {
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) { req.resume(); return json(res, 415, { ok: false, error: "JSON only" }); }
    let body = "";
    req.setEncoding("utf8").on("data", (d) => { body += d; if (body.length > most) req.destroy(); });
    req.on("end", () => {
      let v;
      try { v = JSON.parse(body); } catch { return json(res, 400, { ok: false, error: "bad request" }); }
      const served = all(), not = addsNone(served);
      if (not) return json(res, not[0], { ok: false, error: not[1] });
      if (served.length && !keys.has(String(req.headers["x-board-key"] ?? ""))) return json(res, 403, { ok: false, error: "Projects are added on the board. Reload it and try again" });
      if (adding) return json(res, 409, { ok: false, error: `${adding}. Try again in a moment` });
      take(v, served);
    });
  }
  /** T1058: the folders in one place, GET /api/folders?at=<path> (left out: where projects are kept), and POST { at }, which keeps
   *  that one as where this computer's projects are: `projectsFolder` in its settings. Refused as the list and an add are. */
  function foldersApi(req, res, url) {
    if (req.method === "POST") return addPress(req, res, (v) => {
      const said = browse(v?.at ?? "", { machine: machine() });
      if (!said.ok) return json(res, 400, said);
      // written over settings that can't be read, they would be lost
      if (!listed(MACHINE_FILE)) return json(res, 403, { ok: false, error: UNREADABLE });
      try { setMachine("projectsFolder", said.where); } catch (e) { console.error(`board: the projects folder wasn't kept: ${e.message}`); return json(res, 500, { ok: false, error: "The board couldn’t save that: its log says why" }); }
      json(res, 200, { ok: true, where: said.where });
    });
    const not = addsNone(all()), said = not ? { ok: false, error: not[1] } : browse(url.searchParams.get("at") ?? undefined, { machine: machine() });
    json(res, not ? not[0] : said.ok ? 200 : 400, said);
  }
  /** Add a project (T959): POST /api/add-project { folder, in?, start?, make?, who?, computer?, anyway?, agree? } (core/setup/folders.d.ts), a name
   *  from GET /api/repos or a new one's (T1058). Replies { ok, project, warning?, commit?, files?, github? }, its name on the board, which serves it at once: the
   *  machine's config is read anew each time; or { ok: false, error }, with { commands, agree } for a repo that brings commands of
   *  its own (T975), until `agree` is sent back. */
  function addApi(req, res) {
    addPress(req, res, (v, served) => {
      adding = "Another project is being added";
      inFlight++; taken++; // a hand-over waits for it, whether or not the page does
      addProject(v?.folder, served, { in: v?.in, start: v?.start === true, make: v?.make === true, who: v?.who, computer: v?.computer, anyway: v?.anyway === true, agree: v?.agree }).then((r) => {
        if (!r.ok) return json(res, 400, r);
        const now = all().find((p) => fs.realpathSync(p.root) === r.root);
        if (!now) return json(res, 500, { ok: false, error: "It was set up, but the board can’t open it: its log says why" });
        outdate();
        for (const root of clients.keys()) push(root); // every open board's project menu
        json(res, 200, { ok: true, project: now.name, ...(r.warning ? { warning: r.warning } : {}), ...(r.commit ? { commit: r.commit } : {}), ...(r.files ? { files: true } : {}), ...(r.github ? { github: true } : {}) });
      }).catch((e) => { if (!res.headersSent) json(res, 500, { ok: false, error: pageWords(e, WENT_WRONG) }); })
        .finally(() => { adding = ""; inFlight--; });
    });
  }
  /** A press on the screen after an add (T1069): JSON { project, … }, a served project's name, whose folder `work` gets with the rest.
   *  A long one is sent spaces while it runs, which JSON allows: a phone gives up on a reply that stays silent for a minute. */
  function addedApi(req, res, words, work, most) {
    addPress(req, res, (v, served) => {
      const at = served.find((p) => p.name === v?.project);
      if (!at) return json(res, 404, { ok: false, error: "no such project" });
      const doing = words(v);
      adding = doing;
      inFlight++; taken++;
      const beat = setInterval(() => {
        if (res.destroyed) return;
        if (!res.headersSent) res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        res.write(" ");
      }, 20_000);
      const say = (code, r) => { clearInterval(beat); if (res.headersSent) res.end(JSON.stringify(r)); else json(res, code, r); };
      Promise.resolve(work(at.root, v)).then((r) => say(r.ok ? 200 : 400, r))
        .catch((e) => { console.error(`board: ${doing}: ${e.message}`); say(500, { ok: false, error: pageWords(e, WENT_WRONG) }); })
        .finally(() => { clearInterval(beat); adding = ""; inFlight--; });
    }, most);
  }

  /** The phone's subscriptions (T59): GET /api/push?project= { on, key, desktop: whether the laptop shows them itself,
   *  desktopOn: whether it does for that project (T108) }; POST /api/push/subscribe { subscription } and
   *  /api/push/unsubscribe { endpoint }, JSON from the board's own page. */
  function pushApi(req, res, url, from) {
    if (url.pathname === "/api/push" && req.method === "GET") {
      const proj = desktop ? pick(url) : null;
      const desktopNow = !!proj && desktopOn(projectPaths(proj.root).data);
      void pushing.then(c => json(res, 200, { on: !!c, key: c?.key ?? null, desktop: !!desktop, desktopOn: desktopNow }));
      return;
    }
    const kind = { "/api/push/subscribe": "subscribe", "/api/push/unsubscribe": "unsubscribe" }[url.pathname];
    if (!kind || req.method !== "POST") return json(res, 404, { ok: false, error: "no such endpoint" });
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return json(res, 403, { ok: false, error: "not from the board" });
    if (readOnly) return json(res, 403, { ok: false, error: "the board is read-only" });
    let body = "";
    req.on("data", (d) => { body += d; if (body.length > 1e4) req.destroy(); });
    req.on("end", () => {
      let v;
      try { v = JSON.parse(body); } catch { return json(res, 400, { ok: false, error: "bad request" }); }
      if (!approved(req).ok) return json(res, 403, { ok: false, error: NOT_APPROVED, unpaired: true }); // removed while it sent this
      const error = kind === "unsubscribe" ? unsubscribe(pushDir(), String(v?.endpoint ?? "")) : subscribe(pushDir(), v?.subscription, from.device?.id);
      json(res, error ? 400 : 200, error ? { ok: false, error } : { ok: true });
    });
  }

  server.on("upgrade", (req, socket) => {
    try { job("connect", () => asked(req), () => upgrade(req, socket)); } catch { socket.destroy(); }
  });
  function upgrade(req, socket) {
    const url = new URL(req.url ?? "/", `http://localhost:${actual}`);
    const from = hostOk(req) && originOk(req) ? approved(req) : null;
    if (from && !from.ok) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
    const proj = from && url.pathname === "/api/live" ? pick(url) : null;
    const c = proj ? accept(req, socket) : null;
    if (!c) { socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return; }
    if (!clients.has(proj.root)) clients.set(proj.root, new Set());
    clients.get(proj.root).add(c);
    if (from.device) onDevice.set(c, from.device.id);
    pages.set(c, { project: proj.name, v: url.searchParams.get("v") });
    const key = crypto.randomBytes(24).toString("base64url");
    keys.set(key, proj.root);
    c.onClose(({ why, age, unsent, states, wrote, full }) => {
      clients.get(proj.root)?.delete(c); pages.delete(c); onDevice.delete(c); keys.delete(key); gone.set(key, proj.root); setTimeout(() => gone.delete(key), KEY_GRACE_MS).unref();
      say("socket", `socket closed: ${why}, project ${proj.name}, open ${age < 10_000 ? (age / 1000).toFixed(1) : Math.round(age / 1000)} s, ${unsent} bytes unsent, sent ${states} state${states === 1 ? "" : "s"}, ${kb(wrote)} KB for ${kb(full)} KB`);
    });
    watch(proj.root);
    try { c.send(JSON.stringify({ type: "key", key })); } catch {}
    // a page that gave up while the thread was busy has its goodbye waiting behind this request: two turns of the loop read
    // it, and then it costs no build (T912)
    const first = () => job("connect", proj.name, () => { if (c.open()) try { give(c, lately(proj.root)); } catch (e) { console.error("board: state failed:", e); } });
    Promise.resolve(ready(proj.root)).then(() => setImmediate(() => setImmediate(first)));
  }

  // notifications (T59): every project served, every few seconds, whether or not a page is open; never when read-only
  // the phone's channel: web-push, loaded once (missing, the phone's notifications are off and the board runs on)
  const off = readOnly || process.env.RINGMASTER_NOTIFY === "off";
  const pushing = off ? Promise.resolve(null) : (pushLib ? Promise.resolve(pushLib) : import("web-push").then(m => m.default ?? m))
    .then(lib => pushChannel({ lib, subject: subjectFor(remote) }))
    .catch(e => { console.error(`board: phone notifications off: ${e.message}`); return null; });
  // the laptop's channel (`desktopSend` stands in for notify-send in the tests); per project, skipped while the
  // laptop's Notifications switch is off (T108: settings.json `desktopNotify`, read at each send)
  const silenceFrom = (n, choice) => { const u = silenceUntil(choice); const e = u === null ? "no such choice" : silence(n.project, n.key, u); if (e) console.error(`board: silence failed: ${e}`); else { const x = all().find(p => p.name === n.project); outdate(); if (x) push(x.root); } };
  const desktop = off ? null : desktopSend ?? (senders ? null : desktopSender({ silence: silenceFrom }));
  const desktopIfOn = (n) => { const x = all().find(p => p.name === n.project); if (!x || desktopOn(projectPaths(x.root).data)) desktop(n); };
  // the phone's: the app's straight from Apple (T1006), the browsers' beside it. A browser on a phone the app is on waits to
  // hear whether Apple took the app's, and gets its own when it didn't. A hand-over waits for that too: the next version
  // announces nothing twice, so a fallback lost to a restart would never come
  const apple = appChannel({ hosts: appleHosts });
  const phones = (n) => {
    const later = apple.replaced(), web = (wants) => pushing.then(c => c?.send(n, wants));
    void web(d => !later.has(d));
    inFlight++;
    void apple.send(n, () => { const x = all().find(p => p.name === n.project); return x ? buttons(x.root, n, readKeys()) : null; })
      .then(took => later.size && web(d => later.has(d) && !took.has(d)))
      .finally(() => inFlight--);
  };
  const channels = off ? [] : [desktop && desktopIfOn, ...(senders ?? [phones])].filter(Boolean);
  const announce = () => {
    const list = all().map(x => ({ ...x, p: projectPaths(x.root) }));
    const out = (n) => {
      const at = `/?project=${encodeURIComponent(n.project)}&open=${encodeURIComponent(n.id)}`;
      for (const send of channels) { try { send({ ...n, path: at, url: `http://localhost:${actual}${at}` }); } catch (e) { console.error("board: notify failed:", e); } }
    };
    for (const x of list) holdItems(x.root);
    // each project's items read once for both (T880)
    const had = new Map(), items = (p) => { if (!had.has(p)) had.set(p, workItems(p)); return had.get(p); };
    notifyCheck(list, out, items);
    // blocked items again, hourly, until they clear or are silenced (T187)
    checkRepeats(list, out, Date.now(), items);
  };
  const notifier = channels.length ? setInterval(() => { try { job("notifications", "", announce); } catch (e) { console.error("board: notify failed:", e); } }, notifyMs) : null;

  // A legacy job can still be inside its 30-minute grace period at startup.
  const recoverAll = () => job("asker recovery", "", () => { for (const { root } of all()) recover(root); });
  let recovery;
  const close = () => new Promise(r => {
    clearInterval(recovery);
    clearInterval(notifier);
    stopStalls();
    usage?.stop();
    for (const set of clients.values()) for (const c of set) c.close();
    for (const t of drops.values()) clearTimeout(t);
    for (const w of watchers.values()) w.close();
    joins.close();
    tryOut.close();
    removed.close();
    clearInterval(versionCheck);
    try { versionWatch?.close(); } catch {}
    server.close(() => r());
    server.closeAllConnections?.();
  });

  /** A newer release is current: hand over once nothing is in flight and no write came for 200 ms (5 s at most). Closing
   *  drops whatever hasn't been read yet, and a server that was busy has answers waiting (T880), so those are taken first. */
  let versionWatch = null, versionCheck = null;
  async function update() {
    if (updating) return;
    updating = true;
    for (let i = 0, quiet = 0, had = taken; i < 50 && quiet < 2; i++, had = taken) {
      await new Promise(r => setTimeout(r, 100));
      quiet = inFlight > 0 || taken !== had ? 0 : quiet + 1;
    }
    await close();
    (onUpdate ?? handOver)();
  }
  const check = () => { const cur = currentVersion(); if (VERSION && cur && cur !== VERSION) void update(); };

  // the port may still be held for a moment by the version this one replaces: try for 10 s
  return new Promise((resolve, reject) => {
    let tries = 0;
    const listen = () => server.listen(port, "127.0.0.1");
    server.on("error", (e) => { if (e.code === "EADDRINUSE" && port !== 0 && ++tries < 50) setTimeout(listen, 200); else reject(e); });
    server.on("listening", () => {
      actual = server.address().port;
      if (!readOnly) {
        recoverAll();
        recovery = setInterval(recoverAll, 60_000);
        removed.start();
      }
      if (VERSION) {
        try { versionWatch = fs.watch(HARNESS, (_e, f) => { if (f === "current" || f === "sync.json") check(); }); } catch {}
        versionCheck = setInterval(check, 5000);
        check();
      }
      resolve({ port: actual, close });
    });
    listen();
  });
}

/** After an update: under systemd the unit starts the new version (the process just ends, and the handover is counted,
 *  so the watchdog doesn't log systemd's restart as a breakage, T202); by hand, start it here. */
function handOver() {
  if (process.env.INVOCATION_ID) countHandover();
  else {
    const child = spawn(`${HARNESS}/current/bin/ringmaster`, ["board", ...process.argv.slice(2)], { detached: true, stdio: "ignore", env: process.env });
    child.unref();
  }
  console.log(`ringmaster board: ${VERSION} hands over to ${currentVersion()}`);
  process.exit(0);
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2), at = argv.indexOf("--project");
  const opts = { readOnly: argv.includes("--read-only"), project: at >= 0 ? argv[at + 1] ?? "" : "", plusRegistered: argv.includes("--plus-registered") };
  if ((at >= 0 && !opts.project) || (opts.plusRegistered && !opts.project)) { console.error("usage: ringmaster board [--read-only] [--project <dir> [--plus-registered]]"); process.exit(2); }
  // the usage ring's collector (T188): the board process's alone, so the tests' servers never spawn codex or read a login;
  // it also keeps the daily rows (T468) for the registered projects
  start({ ...opts, usage: usageDir() ? null : collector({ cacheFile: claudeCacheFile(), rows: rowsScanner({ projects }) }) }).then(({ port }) => console.log(`ringmaster board: http://localhost:${port}${opts.readOnly ? " (read-only)" : ""}`))
    .catch(e => { console.error(`ringmaster board: ${e.code === "EADDRINUSE" ? "the port is in use (is the board running already?)" : e.message}`); process.exit(1); });
}

/**
 * A card's story (T570, cardStory) from the files: its history (card-chat.mjs cardHistory), its members' progress lines
 * led by its code, its review files (tasks/reports/<id>-review*.md: each one's verdict line, at its last write) and the
 * newest PR carrying it (prs.json).
 */
export function storyFor(p, id) {
  const progress = [];
  let files = [];
  try { files = fs.readdirSync(p.inbox).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files) for (const l of parsedLines(path.join(p.inbox, f))) if (l?.kind === "progress" && leadingCodes(l.text).includes(id)) progress.push({ at: l.at, text: String(l.text) });
  const dir = path.join(p.tasks, "reports"), reviews = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter(f => new RegExp(`^${id}-review[\\w-]*\\.md$`).test(f)); } catch {}
  for (const name of names) {
    try { reviews.push({ name, at: fs.statSync(path.join(dir, name)).mtime.toISOString(), verdict: verdictOf(fs.readFileSync(path.join(dir, name), "utf8")) }); } catch {}
  }
  const prs = Object.values(readJson(path.join(stateFor(p.name), "prs.json"), {}) ?? {}).filter(r => (r?.codes ?? []).includes(id));
  const pr = prs.sort((a, b) => String(b.opened ?? "").localeCompare(String(a.opened ?? "")))[0] ?? null;
  return cardStory({ history: cardHistory(p, id), progress, reviews, pr });
}
