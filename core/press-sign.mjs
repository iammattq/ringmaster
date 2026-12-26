// Signed presses (T803, D-T803how): an approving press on the board is signed by the designer's passkey (a USB security
// key on the laptop, the phone's own on the phone), and what acts on one checks the signature here before it does.
//
//   the page    asks the server to press; an approving press comes back with what to sign (pressPayload, challengeOf)
//   the browser asks the key for a touch over that challenge (WebAuthn), and the page sends the press again with it
//   the server  checks it is for this very press (board/press-touch.mjs) and keeps it on the press's row in
//               <data>/answer-presses.jsonl (`signed`) and on its bell line
//   a reader    (merge.mjs, stack.mjs, bell.ts…) asks checkPress whether the answer it is about to act on was signed
//
// What is signed: the text of { v, project, at, nonce, items: [{ id, title, words, question, card?, rule?, branch?, head? } or
// { task, words, pick }] }, its SHA-256 the WebAuthn challenge. `question` and `card` are digests of what the page showed.
//
// The iPhone app signs that same text with a key of its own, in the iPhone's secure chip (T1013): over appMessage, with no
// browser in between. Which of the two a key is, its record in the file says, never the signature; one kind's never passes as
// the other's. It signs presses alone. Nothing here can tell that the phone asked for Face ID: the key was made so that iOS
// asks at every use, and only the phone knows that.
//
// The public keys and the cut-over are in KEYS_FILE, which only root can write: { keys: [{ id, name, origin, alg,
// publicKey }], cutover: { "<project folder>": "<ISO time>" } }; the app's key has { kind: "app", board } in place of `origin`. Its path is fixed here on purpose, never read from the
// environment; the tests pass theirs in. With no file nothing is asked for or checked. With one, a missing or bad
// signature is written to <state>/press-misses.jsonl, and refused once the project's cut-over has passed by the clock at
// the check (a press's own date is never asked: an agent could write it). A file that is there and can't be trusted
// refuses, and says why.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { appendState, stateFile } from "./queue-lib.mjs";

export const KEYS_FILE = "/etc/ringmaster/press-keys.json";
/** The COSE names of the two signatures taken: ES256 (P-256) and EdDSA (Ed25519). */
export const ALGS = { ES256: -7, EdDSA: -8 };
/** How long after the board asked for a touch its press is still taken. */
export const FRESH_MS = 10 * 60_000;

const sha256 = (v) => crypto.createHash("sha256").update(v).digest();
const digest = (v) => sha256(JSON.stringify(v)).toString("hex");
const fold = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const BASE64URL = /^[\w-]+$/;
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const places = new Map();
const OWN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
/** A project as every name for it says it: the main checkout of the repo git works on there, by a link in its path, from a
 *  folder inside it or from a worktree (its git folder, when that is kept elsewhere); with no repo, the folder itself. A
 *  cut-over is the repo's, whatever folder is named. `env`: the folder's own repo, unless given one that names another. */
export function place(p, env = OWN_ENV) {
  if (env === OWN_ENV && places.has(p)) return places.get(p);
  let common = "";
  try { common = execFileSync("git", ["-C", p, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env }).trim(); } catch {}
  if (!common) return real(p);
  common = real(common);
  const at = path.basename(common) === ".git" ? path.dirname(common) : common;
  if (env === OWN_ENV) places.set(p, at); // kept, as a repo stays where it is; no repo is asked about again
  return at;
}
const bytes = (s) => (typeof s === "string" && BASE64URL.test(s) ? Buffer.from(s, "base64url") : null);

// ---- the root-owned file ----

/** Why `at` can't be trusted to be root's alone, or "": a link, another owner, or writable by a group or everyone. */
function notRoots(at, owner, folder = false) {
  const s = fs.lstatSync(at);
  if (folder ? !s.isDirectory() : !s.isFile()) return `${at} isn't a plain ${folder ? "folder" : "file"}`;
  if (s.uid !== owner) return `${at} isn't owned by root`;
  return s.mode & 0o022 ? `${at} can be written by others than root` : "";
}

/** One key of the file as { id, name, origin, rpId, alg, key }, the app's as { id, name, kind: "app", board, alg, key }, or why
 *  it can't be used. The app's has no `origin`: what looks for a key by its web address never finds it. */
export function keyOf(k) {
  const der = bytes(k?.publicKey);
  if (!bytes(k?.id) || !der) return "a key has no id or public key";
  const app = k.kind === "app", at = app ? k.board : k.origin;
  if (k.kind !== undefined && !app) return `key ${k.id} is of a kind this release doesn't know`;
  if (app && k.origin !== undefined) return `key ${k.id} is the app's and has a web address`;
  let origin, key;
  try { origin = new URL(at); } catch { return `key ${k.id} has no ${app ? "board's" : "web"} address`; }
  if (origin.origin !== at || !(origin.protocol === "https:" || !app && at.startsWith("http://localhost:"))) return `key ${k.id}'s address isn't https${app ? "" : " or this machine's own localhost"}`;
  try { key = crypto.createPublicKey({ key: der, format: "der", type: "spki" }); } catch { return `key ${k.id}'s public key can't be read`; }
  if (app && k.alg !== ALGS.ES256) return `key ${k.id} is the app's and isn't ES256`;
  const fits = k.alg === ALGS.ES256 ? key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1" : k.alg === ALGS.EdDSA && key.asymmetricKeyType === "ed25519";
  return fits ? { id: k.id, name: String(k.name ?? ""), ...(app ? { kind: "app", board: at } : { origin: at, rpId: origin.hostname }), alg: k.alg, key } : `key ${k.id} isn't ES256 or EdDSA`;
}

/** The registered keys: { state: "none" } with no file, { state: "bad", why } for one that can't be trusted, else
 *  { state: "ok", keys, cutover }. `file` and `owner` are the tests' own. */
export function pressKeys({ file = KEYS_FILE, owner = 0 } = {}) {
  let text;
  try {
    const why = notRoots(path.dirname(file), owner, true) || notRoots(file, owner);
    if (why) return { state: "bad", why };
    text = fs.readFileSync(file, "utf8");
  } catch (e) { return e.code === "ENOENT" ? { state: "none" } : { state: "bad", why: `${file} can't be read (${e.code ?? e.message})` }; }
  let v;
  try { v = JSON.parse(text); } catch { return { state: "bad", why: `${file} isn't JSON` }; }
  const keys = (Array.isArray(v?.keys) ? v.keys : []).map(keyOf), wrong = keys.find(k => typeof k === "string");
  if (wrong || !keys.length) return { state: "bad", why: `${file}: ${wrong ?? "it names no keys"}` };
  const cutover = v.cutover ?? {};
  if (typeof cutover !== "object" || Array.isArray(cutover) || Object.entries(cutover).some(([p, t]) => !path.isAbsolute(p) || !Number.isFinite(Date.parse(t)))) return { state: "bad", why: `${file}: a cut-over isn't a project's folder and a time` };
  return { state: "ok", keys, cutover };
}

/** Whether `project` refuses an unsigned approval now: its cut-over has passed, or the file can't be trusted. */
export function enforced(keys, project, now = Date.now()) {
  if (keys.state !== "ok") return keys.state === "bad";
  // the earliest, when two names for the project have one each
  const on = Object.entries(keys.cutover).filter(([, at]) => now >= Date.parse(at)).map(([p]) => place(p));
  // the folder's repo, and the one git's own variables (GIT_DIR) would have it work on instead
  return on.includes(place(project)) || (process.env.GIT_DIR || process.env.GIT_COMMON_DIR) !== undefined && on.includes(place(project, process.env));
}

// ---- what is signed ----

/** A question as the designer read it, the parts a later change to the queue can't alter unseen. Its head isn't one of
 *  them: it is signed beside this, and carries over a merge of main. */
export const questionHash = (item) => digest(["question", ...["id", "title", "q", "what", "rec", "options", "rule", "branch", "for", "asked", "commands", "member", "supersedes", "sendBack"].map(k => item?.[k] ?? null)]);
/** A card's words and pictures. */
export const cardHash = (card) => digest(["card", String(card?.text ?? ""), card?.images ?? []]);

/** The words signed for the worker picked on a card made from the thread `root`: its text is written later. */
export const taskFrom = (root) => `A card made from ${root}`;

/** The text to sign for `items`, one Submit's. */
export const pressPayload = ({ project, items, at = new Date().toISOString(), nonce = crypto.randomBytes(16).toString("base64url") }) =>
  JSON.stringify({ v: 1, project: place(project), at, nonce, items });
/** The WebAuthn challenge over it. */
export const challengeOf = (payload) => sha256(payload).toString("base64url");
/** What the app's key signs for it (ES256, DER), at the board it was made for. A passkey signs its site's hash and then more,
 *  32 bytes that can't be made to begin like this. ios/Ringmaster/Data/PressKey.swift says the same. */
export const appMessage = (board, payload) => Buffer.from(`ringmaster.app-press.v1\n${board}\n${payload}`, "utf8");

/**
 * Checks one signed press by its signature alone: { ok: true, payload (parsed), key } or { ok: false, why }. `signed` is
 * { payload, id, authenticatorData, clientDataJSON, signature }, the last four as the browser gives them, base64url; from the
 * app, { payload, id, kind: "app", signature }.
 */
export function verifySigned(signed, keys) {
  const no = (why) => ({ ok: false, why });
  if (keys.state !== "ok") return no(keys.why ?? "no keys are registered");
  if (!signed || typeof signed.payload !== "string") return no("it isn't signed");
  const key = keys.keys.find(k => k.id === signed.id);
  if (!key) return no("it is signed by a key that isn't registered");
  if (signed.kind !== key.kind) return no("it isn't signed the way its key signs");
  if (key.kind === "app") return appSigned(signed, key);
  const auth = bytes(signed.authenticatorData), client = bytes(signed.clientDataJSON), sig = bytes(signed.signature);
  if (!auth || auth.length < 37 || !client || !sig) return no("its signature can't be read");
  let c, payload;
  try { c = JSON.parse(client.toString("utf8")); payload = JSON.parse(signed.payload); } catch { return no("its signature can't be read"); }
  if (c?.type !== "webauthn.get" || c.crossOrigin === true) return no("its signature isn't a press's");
  if (c.challenge !== challengeOf(signed.payload)) return no("its signature is for another press");
  if (c.origin !== key.origin) return no("it was signed at another address");
  if (!auth.subarray(0, 32).equals(sha256(key.rpId))) return no("it was signed for another site");
  if (!(auth[32] & 1)) return no("nobody touched the key");
  let good = false;
  try { good = crypto.verify(key.alg === ALGS.ES256 ? "sha256" : null, Buffer.concat([auth, sha256(client)]), key.key, sig); } catch {}
  if (!good) return no("its signature is wrong");
  return payload?.v === 1 && Array.isArray(payload.items) ? { ok: true, payload, key } : no("its signature isn't a press's");
}

/** verifySigned's half for the app's key. A text that names a kind of its own (joinPayload) isn't a press: the app signs none. */
function appSigned(signed, key) {
  const no = (why) => ({ ok: false, why }), sig = bytes(signed.signature);
  let payload, good = false;
  try { payload = JSON.parse(signed.payload); } catch {}
  if (!sig || !payload) return no("its signature can't be read");
  try { good = crypto.verify("sha256", appMessage(key.board, signed.payload), key.key, sig); } catch {}
  if (!good) return no("its signature is wrong");
  // a part named twice is read one way by the phone that showed it and another way here
  if (JSON.stringify(payload) !== signed.payload) return no("its signature isn't a press's");
  return payload.v === 1 && payload.kind === undefined && Array.isArray(payload.items) ? { ok: true, payload, key } : no("its signature isn't a press's");
}

// ---- a computer to run jobs (T987) ----

/** The text to sign to let a computer in. It names no project of its own, so no reader of presses takes it for one. */
export const joinPayload = ({ nonce, item, at }) => JSON.stringify({ v: 1, kind: "computer", at, nonce, items: [item] });
/**
 * Checks a signed approval of a computer: { ok: true, item, at, nonce } or { ok: false, why }. The trial is no part of it: no
 * signature is a no, with or without a cut-over; and the app's key is a no, whatever it signed. `want`, when it is being approved: { nonce, item, now }, the request it
 * must be for and exactly what it must say, signed just now.
 */
export function signedJoin(signed, keys, want = null) {
  const no = (why) => ({ ok: false, why }), v = verifySigned(signed, keys);
  if (!v.ok) return v;
  if (v.key.kind !== undefined) return no("the app's key can't approve a computer");
  const { kind, project, at, nonce, items } = v.payload;
  if (kind !== "computer" || project !== undefined || items.length !== 1 || items[0]?.kind !== "computer" || !Array.isArray(items[0].projects)) return no("it was signed for something else");
  if (want) {
    const age = want.now - Date.parse(at);
    if (nonce !== want.nonce) return no("it was signed for another request");
    if (!(age >= -60_000 && age <= FRESH_MS)) return no("it was signed too long ago");
    if (JSON.stringify(items[0]) !== JSON.stringify(want.item)) return no("something else was signed");
  }
  return { ok: true, item: items[0], at, nonce };
}

// ---- the record of presses ----

export const PRESSES = "answer-presses.jsonl";
const { O_RDONLY, O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
/** Throws unless the open file is a plain one with this one name: a link would keep the record, or read it, somewhere else. */
function ownFile(fd, name = PRESSES) {
  const s = fs.fstatSync(fd);
  if (!s.isFile()) throw new Error(`${name} isn't a plain file`);
  if (s.nlink !== 1) throw new Error(`${name} has another name too`);
  return s;
}
/** The rows of a project's press record, oldest first; a line that isn't JSON is skipped. */
export function pressRows(data) {
  let fd, text;
  try { fd = fs.openSync(path.join(data, PRESSES), O_RDONLY | O_NOFOLLOW | O_NONBLOCK); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  try {
    ownFile(fd);
    text = fs.readFileSync(fd, "utf8");
  } finally { fs.closeSync(fd); }
  return text.split("\n").flatMap(l => { try { const r = l && JSON.parse(l); return r && typeof r === "object" ? [r] : []; } catch { return []; } });
}
/** Adds a row to it. */
export function addPress(data, row) {
  fs.mkdirSync(data, { recursive: true });
  const fd = fs.openSync(path.join(data, PRESSES), O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o644);
  try { ownFile(fd); fs.appendFileSync(fd, JSON.stringify(row) + "\n"); } finally { fs.closeSync(fd); }
}
/** Whether the record already holds a press with this one-time number. */
export const spent = (rows, nonce) => rows.some(r => { try { return JSON.parse(r.signed?.payload ?? "null")?.nonce === nonce; } catch { return false; } });

/** The newest press on item `id` the board took, by its received row; null for none. */
export function newestOn(rows, id) {
  const refused = new Set(rows.filter(r => r.status === "refused").map(r => r.press));
  return rows.findLast(r => r.status === "received" && !refused.has(r.press) && Array.isArray(r.ids) && r.ids.includes(id)) ?? null;
}

/** A question's title as decided.md keeps it (answer.mjs): what is left of a question once it is cleared. */
export const titleOf = (item) => fold(item?.title ?? item?.q ?? item?.what).replace(/ — /g, " - ");

/** A commit by its id, whole or cut short: never a branch's name, which can be moved to other work. */
const HEX = /^[0-9a-f]{7,64}$/;
export const samePick = (a, b) => ["agent", "model", "effort"].every(k => (a?.[k] ?? "") === (b?.[k] ?? ""));

/**
 * Whether the designer signed this press: { ok: true, item (its signed line), at (when) } or { ok: false, why }. `want`:
 *   id, words      the item and the answer about to be acted on; its newest press must be the signed one
 *   item           the question as it is on the queue now, when it still is
 *   title          its title in decided.md, for one cleared whose title says what the answer is about
 *   supersedes     the questions its answer is read as the answer to, as it replaced them: each must have been signed
 *   card           the card a pick is for, as it is now
 *   branch, head   the commit about to be acted on; `carries(from, to)` says whether approval of one holds for the other
 *   rule           for a rule change: the digest of the rule, its old words and its new ones (knowledge-docs.mjs)
 *   until          when a cleared question came off the board: its newest press by then is the one
 *   task: { id, text, pick }   a new card with a pick, in place of id and words (a thread's own: text is taskFrom(its root))
 */
export function signedPress({ project, data }, want, keys) {
  const no = (why) => ({ ok: false, why });
  if (keys.state !== "ok") return no(keys.why ?? "no keys are registered");
  const rows = pressRows(data), mine = (payload) => payload.project === place(project);
  if (want.task) {
    let why = "it has no signed press";
    for (const r of rows.filter(x => x.signed).reverse()) {
      const v = verifySigned(r.signed, keys);
      if (v.ok && mine(v.payload)) { const item = v.payload.items.find(i => i.task === true && i.words === want.task.text && samePick(i.pick, want.task.pick)); if (item) return { ok: true, item }; }
      else if (!v.ok && r.kind === "task") why = v.why;
    }
    return no(why);
  }
  const row = newestOn(want.until ? rows.filter(r => r.at <= want.until) : rows, want.id);
  if (!row) return no("the board has no press for it");
  const v = verifySigned(row.signed, keys);
  if (!v.ok) return v;
  // an old signature written again on a later row would undo what the designer pressed in between
  if (spent(rows.slice(0, rows.indexOf(row)), v.payload.nonce)) return no("its one-time number was used before");
  if (!mine(v.payload)) return no("it was signed for another project");
  const item = v.payload.items.find(i => i.id === want.id);
  if (!item) return no("its signature is for another question");
  if (fold(item.words) !== fold(want.words)) return no("other words were signed");
  if (want.item && item.question !== questionHash(want.item)) return no("the question has changed since it was signed");
  if (want.title !== undefined && item.title !== titleOf(want)) return no("the question was signed under another title");
  const unsaid = (want.supersedes ?? []).find(id => !item.supersedes?.includes?.(id));
  if (unsaid) return no(`it wasn't signed as replacing ${unsaid}`);
  if (want.card && item.card !== cardHash(want.card)) return no("the card has changed since it was signed");
  if (want.rule !== undefined && item.rule !== want.rule) return no("other words for the rule were signed");
  if (want.branch !== undefined && item.branch !== want.branch) return no("another branch was signed");
  if (want.head !== undefined) {
    const same = HEX.test(item.head ?? "") && !!want.head && (want.head.startsWith(item.head) || item.head.startsWith(want.head)) && want.head.length >= 7;
    if (!same && !(HEX.test(item.head ?? "") && want.carries?.(item.head, want.head))) return no("the branch has work on it that wasn't there when it was signed");
  }
  return { ok: true, item, at: v.payload.at };
}

/** Why the confirm named by a bell line (its `press` and `text`) isn't one the designer touched, "" when it is. */
export function confirmed({ project, data }, { press, text }, keys) {
  const rows = pressRows(data), at = rows.findIndex(r => press && r.press === press && r.kind === "confirm" && r.status === "received");
  if (at < 0) return "the board has no such press";
  const v = verifySigned(rows[at].signed, keys);
  if (!v.ok) return v.why;
  if (v.payload.project !== place(project)) return "it was signed for another project";
  if (spent(rows.slice(0, at), v.payload.nonce)) return "its one-time number was used before";
  return namesOf(v.payload.items) === text ? "" : "other items were signed";
}
/** What a confirm's bell line calls the lines it signed. */
export const namesOf = (items) => items.map(i => i.id ?? "a card's worker").join(", ");

/** Whether approval of commit `from` holds for `to` on git's own word: `to` is `from` with nothing on it but merges of main,
 *  each exactly what git makes of its two sides by itself. A conflict settled by hand is new code. Git before 2.38 can't
 *  say (no merge-tree --write-tree): nothing carries. */
export function onlyMainMerged(root, from, to, main = "refs/heads/main") {
  const git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const start = git("rev-parse", "--verify", `${from}^{commit}`);
    if (!start.startsWith(from)) return false; // a branch or tag named like an id
    for (let at = git("rev-parse", "--verify", `${to}^{commit}`), n = 0; n < 200; n++) {
      if (at === start) return true;
      const [, first, second, ...more] = git("rev-list", "--parents", "-n", "1", at).split(" ");
      if (!second || more.length) return false;
      git("merge-base", "--is-ancestor", second, main); // throws when it isn't main's
      if (git("merge-tree", "--write-tree", first, second) !== git("rev-parse", `${at}^{tree}`)) return false;
      at = first;
    }
  } catch {}
  return false;
}

// ---- the readers' one call ----

/** The words an answer was pressed with, from its line in decided.md: answer.mjs adds its images' paths after them. */
export const ledgerWords = (answer) => String(answer ?? "").split(" · Images: ")[0].trim();

export const MISSES = "press-misses.jsonl";
/** The end of the misses file, at most 1 MB of it, "" when there is none: enough to see that a line is there already. */
function lastMisses(state) {
  let fd;
  try { fd = fs.openSync(stateFile(state, MISSES), O_RDONLY | O_NOFOLLOW | O_NONBLOCK); } catch (e) { if (e.code === "ENOENT") return ""; throw e; }
  try {
    const { size } = ownFile(fd, MISSES), most = Buffer.alloc(Math.min(size, 1 << 20));
    return most.toString("utf8", 0, fs.readSync(fd, most, 0, most.length, size - most.length));
  } finally { fs.closeSync(fd); }
}
/** One line for a miss, once for each reader, item and reason. Never stops the reader. */
function logMiss(state, miss) {
  try {
    const { reader, id, why } = miss;
    const had = lastMisses(state);
    const tail = JSON.stringify({ reader, id, why, refused: miss.refused }).slice(1);
    if (!had.includes(tail)) appendState(state, MISSES, `{"at":${JSON.stringify(new Date().toISOString())},${tail}\n`);
  } catch (e) { console.error(`presses: a missing signature wasn't logged: ${e.message}`); }
}

/**
 * What a reader asks before it acts on an approval: { ok, signed, why, at (when it was signed) }. ok is false only when the press isn't signed and
 * the project's cut-over has passed (or the key file can't be trusted); `why` then says it in plain words. In the trial it
 * is ok, and the miss is logged. `p` has the project's `project`, `data` and `state`; `reader` names who asks.
 */
export function checkPress(reader, p, want, { keys = pressKeys(), now = Date.now() } = {}) {
  if (keys.state === "none") return { ok: true, signed: false, why: "" };
  let r;
  try { r = signedPress(p, want, keys); } catch (e) { r = { ok: false, why: `the record of presses can't be read (${e.code ?? e.message})` }; }
  if (r.ok) return { ok: true, signed: true, why: "", at: r.at };
  const refused = enforced(keys, p.project, now), id = want.id ?? want.task?.id ?? "a new card";
  logMiss(p.state, { reader, id, why: r.why, refused });
  return { ok: !refused, signed: false, why: `the designer's touch on ${id} doesn't check out: ${r.why}` };
}
