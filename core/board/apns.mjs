// The iPhone app's notifications (T1006): the board server sends each one straight to Apple's push service (APNs), with
// the designer's own Apple key and no package. Beside the web's in <state root>/.push/ (push.mjs), the user's alone:
//   apns.json + AuthKey_<key id>.p8   { keyId, teamId, bundleId, file }: put there by `node apns.mjs install <.p8> <team id>`
//   apps.json                         [{ device, token, sandbox, replaces, at }]: an approved app's (devices.mjs) address at
//                                     Apple, "" while it wants none, and `replaces`, the browsers on the same phone, as the
//                                     designer said in the app
// Without a key nothing goes to Apple and the web's notifications are as they were. With one, a browser in `replaces` is
// left out of the web's push only when Apple took the app's notification: a failure never leaves the phone with neither.
import crypto from "node:crypto";
import fs from "node:fs";
import http2 from "node:http2";
import path from "node:path";
import { projectPaths } from "../paths.mjs";
import { readJson, isMain, writeState, writeStateText } from "../queue-lib.mjs";
import { shownRevs, touchOf } from "./actions.mjs";
import { devices, devicesDir } from "./devices.mjs";
import { isHeld } from "./feedback.mjs";
import { pushDir } from "./push.mjs";
import { recOption } from "./rec.mjs";

export const BUNDLE_ID = "dev.ringmasterai.app";
/** Apple's two services: an app from TestFlight or the store has its address at the first, one Xcode put there at the second. */
const APPLE = { production: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" };
/** What Apple takes at most, in bytes. */
export const MOST = 4096;
/** A token for Apple is used this long: it takes one for an hour, and wants no new one within 20 minutes. */
const TOKEN_MS = 50 * 60_000, TOKEN_LEAST_MS = 20 * 60_000;
const WAIT_MS = 10_000, TTL_S = 24 * 60 * 60;
const SECRET = { mode: 0o600, dirMode: 0o700 };

const list = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === "string" ? v : "");

/* ---------------- the key ---------------- */

/** The Apple key kept in `dir`: { keyId, teamId, bundleId, pem }, null when there is none. Throws why one there can't be used. */
export function appleKey(dir) {
  const k = readJson(`${dir}/apns.json`, null);
  if (!k) return null;
  if (!/^[A-Z0-9]{10}$/.test(k.keyId) || !/^[A-Z0-9]{10}$/.test(k.teamId) || !text(k.bundleId) || text(k.file) !== path.basename(text(k.file)) || !k.file) throw new Error("apns.json isn’t what the install command writes");
  const file = path.join(dir, k.file);
  if (fs.statSync(file).mode & 0o077) throw new Error(`other users can read ${k.file}: chmod 600 it`);
  return { keyId: k.keyId, teamId: k.teamId, bundleId: k.bundleId, pem: fs.readFileSync(file, "utf8") };
}
/** Whether there is a key to send with. */
export const hasAppleKey = (dir) => { try { return !!appleKey(dir); } catch { return false; } };

/** The token that says to Apple who sends (a JWT, ES256). */
export function appleToken({ keyId, teamId, pem }, now = Date.now()) {
  const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const said = `${part({ alg: "ES256", kid: keyId })}.${part({ iss: teamId, iat: Math.floor(now / 1000) })}`;
  return `${said}.${crypto.sign("sha256", Buffer.from(said), { key: pem, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/* ---------------- the apps ---------------- */

const appsFile = "apps.json";
const rows = (dir) => list(readJson(`${dir}/${appsFile}`, [])).filter(a => text(a?.device)).map(a => ({ ...a, sandbox: a.sandbox === true, replaces: list(a.replaces).filter(text) }));
/** The apps that get notifications. */
export const apps = (dir) => rows(dir).filter(a => isAddress(a.token));
const isAddress = (t) => typeof t === "string" && /^[0-9a-f]{64,200}$/.test(t);
const keep = (dir, l) => writeState(dir, appsFile, l, SECRET);

/** The app `device` gets notifications at `token` from now on, in place of the browsers `replaces` (left out: those it said
 *  before). Returns "" or why not. */
export function registerApp(dir, { device, token, sandbox, replaces }) {
  const at = String(token ?? "").toLowerCase();
  if (!isAddress(at)) return "not an address for notifications";
  // one phone has one address: a row of an earlier approval of it goes
  const l = rows(dir), had = l.find(a => a.device === device)?.replaces;
  keep(dir, [...l.filter(a => a.device !== device && a.token !== at), { device, token: at, sandbox: sandbox === true, replaces: [...new Set(list(replaces ?? had).filter(text))].slice(0, 20), at: new Date().toISOString() }]);
  return "";
}
/** The app `device` wants none for now: its browsers get theirs again, and are remembered for when it does. */
export function pauseApp(dir, device) {
  const l = rows(dir);
  if (l.some(a => a.device === device && a.token)) keep(dir, l.map(a => (a.device === device ? { ...a, token: "" } : a)));
}
/** These two follow a change of the approved devices that is already made, so a failure is told to the log alone: without its
 *  device a row gets nothing (appChannel). */
const follow = (dir, l) => { try { keep(dir, l); } catch (e) { console.error(`board: the iPhone app's notifications weren't changed: ${e.message}`); } };
/** `device` is gone: neither its own row nor its place in another's `replaces` is left. */
export function dropApp(dir, device) {
  const l = rows(dir);
  if (l.some(a => a.device === device || a.replaces.includes(device))) follow(dir, l.filter(a => a.device !== device).map(a => ({ ...a, replaces: a.replaces.filter(r => r !== device) })));
}
/** A phone was approved again, as `device`: what `was` had is its own from now on. */
export function giveApp(dir, device, was) {
  const l = rows(dir), now = (id) => (id === was ? device : id);
  if (l.some(a => a.device === was || a.replaces.includes(was))) follow(dir, l.map(a => ({ ...a, device: now(a.device), replaces: a.replaces.map(now) })));
}

/* ---------------- what one says ---------------- */

/** The titles of iOS's buttons are fixed in the app (Notify/Buttons.swift), so an item's own options are numbered in the
 *  text and the category names which numbers have a button: "choice.1.3". */
const MOST_BUTTONS = 4;

/** Whether a permission prompt's title has its whole command (core/permission.mjs cuts a long one): nobody allows from the
 *  Lock Screen what they can't read there. */
const whole = (item) => item.auto !== "permission" || (list(item.commands).length > 0 && list(item.commands).every(c => text(item.title).endsWith(` asks: ${c}`)));

/**
 * The buttons the notification `n` can have: only answers that need no key. { category, say?, rev?, lines? } or null for
 * none: `say` what each button sends, `rev` the wording it answers, `lines` what goes under the title.
 */
export function buttons(root, n, keys) {
  if (n.key) return { category: "repeat" };
  const kind = { Decide: "decide", Look: "look", "Look + decide": "look", Run: "run" }[n.kind];
  if (!kind) return null;
  const p = projectPaths(root), q = readJson(p.queue, {}), item = list(q[kind]).find(x => x?.id === n.id);
  if (!item || isHeld(root, q, n.id)) return null;
  const cards = Object.fromEntries(["next", "taken", "todo"].map(k => [k, list(readJson(p[k], []))])), rev = shownRevs(q, cards, p.ledger)[n.id];
  const free = (words) => keys.state === "none" || !touchOf(root, { kind: "answer", id: n.id, text: words, rev }, keys).lines.length;
  const out = (category, say, more) => (Object.keys(say).length ? { category, say, ...(rev ? { rev } : {}), ...more } : null);
  const own = list(item.options).filter(text);
  if (kind === "look") {
    if (own.length || item.study === true) return null; // a study's is a verdict, on its idea's own card
    // a decide shown with it is answered after Good, so Good alone isn't the answer
    const asks = item.for && list(q.decide).some(d => d?.id === item.for) && !(item.for in (readJson(p.answers, {}) ?? {}));
    const say = { ...(!asks && free("Good") ? { good: "Good" } : {}), ...(free("Needs work: this") ? { work: "Needs work" } : {}) };
    return out(["look", ...Object.keys(say)].join("."), say);
  }
  if (kind === "run" && !own.length) return free("Done") ? out("run.done", { done: "Done" }) : null;
  const all = own.length ? own : ["Yes", "No"], seen = whole(item), may = all.map((o, i) => i < MOST_BUTTONS && (seen || !/^allow/i.test(o)) && free(o)), rec = recOption(item.rec, all);
  const say = Object.fromEntries(all.flatMap((o, i) => (may[i] ? [[String(i + 1), o]] : [])));
  return out([own.length ? "choice" : "yesno", ...Object.keys(say)].join("."), say, own.length ? {
    lines: all.map((o, i) => { const more = [o === rec && "recommended", !may[i] && "open it to choose this"].filter(Boolean).join(", "); return `${i + 1}. ${o}${more && ` (${more})`}`; }),
  } : {});
}

const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
/** What Apple is sent for `n`: the web's own words (push.mjs payload), what a tap opens, and its buttons. Buttons whose
 *  words don't all fit are left out, as a number with no line to read is no answer. */
export function appPayload(n, offer = null) {
  const made = (body, b) => ({
    aps: { alert: { title: n.title, body: [body, ...(b?.lines ?? [])].join("\n") }, sound: "default", "thread-id": n.project, ...(b ? { category: b.category } : {}) },
    project: n.project, id: n.id, ...(n.key ? { key: n.key } : {}), ...(b?.say ? { say: b.say } : {}), ...(b?.rev ? { rev: b.rev } : {}),
  });
  if (offer && bytes(made(n.body, offer)) <= MOST) return made(n.body, offer);
  let words = [...n.body], whole = made(n.body, n.key ? offer : null);
  while (words.length && bytes(whole) > MOST) { words = words.slice(0, Math.floor(words.length * 0.8)); whole = made(words.join("") + "…", n.key ? offer : null); }
  return whole;
}

/** Of the notifications with one of these only the last is kept on the phone, as the web's tag does. It goes in a header, so
 *  only plain letters go as they are. */
const collapse = (n) => { const t = `${n.project}:${n.id}`; return /^[!-~]{1,64}$/.test(t) ? t : crypto.createHash("sha256").update(t).digest("hex"); };

/* ---------------- sending ---------------- */

/** One notification to one address: { status, reason }. Never waits longer than WAIT_MS. */
function post(link, token, head, body) {
  return new Promise((done, failed) => {
    const r = link.request({ ":method": "POST", ":path": `/3/device/${token}`, "content-type": "application/json", ...head });
    let status = 0, said = "";
    r.setTimeout(WAIT_MS, () => { r.close(http2.constants.NGHTTP2_CANCEL); failed(new Error("no answer")); });
    r.on("response", h => { status = Number(h[":status"]); });
    r.on("data", d => { said += d; });
    r.on("error", failed);
    r.on("close", () => { let reason = ""; try { reason = text(JSON.parse(said).reason); } catch {} if (status) done({ status, reason }); else failed(new Error("no answer")); });
    r.end(body);
  });
}
const headers = (jwt, bundleId, now) => ({ authorization: `bearer ${jwt}`, "apns-topic": bundleId, "apns-push-type": "alert", "apns-priority": "10", "apns-expiration": String(Math.floor(now / 1000) + TTL_S) });
/** Runs `use` on a connection to `host`, closed after it: a laptop sleeps, and one kept open would be dead by then. */
async function connected(host, use) {
  const link = http2.connect(host);
  let wait;
  try {
    await new Promise((ok, no) => { wait = setTimeout(() => no(new Error("no connection")), WAIT_MS); link.once("connect", ok); link.once("error", no); link.once("close", () => no(new Error("no connection"))); });
    link.on("error", () => {}); // each request says it for itself
    return await use(link);
  } finally { clearTimeout(wait); link.on("error", () => {}); link.destroy(); }
}

const GONE = ["BadDeviceToken", "Unregistered", "ExpiredToken"];

/**
 * The app's channel. send(n, offer) sends `n`, with the buttons that `offer()` gives, to every app that is still approved, and
 * resolves, once Apple has answered for all, with the ids of the devices that need no web push of it: the browsers on the
 * phones Apple took it for. replaced() has all that it could name. Neither throws.
 * @param {{ dir?: string, approved?: () => { id: string, app?: boolean }[], hosts?: { production: string, sandbox: string }, now?: () => number }} [o]
 */
export function appChannel({ dir = pushDir(), approved = () => devices(devicesDir()), hosts = APPLE, now = Date.now } = {}) {
  let jwt = null, said = "";
  const once = (why) => { if (said !== why) console.error(`board: the iPhone app gets no notifications: ${why}`); said = why; };
  const signed = (key) => {
    const of = `${key.keyId} ${key.teamId} ${key.pem}`;
    if (jwt?.of !== of || now() - jwt.at >= TOKEN_MS || now() < jwt.at) jwt = { of, at: now(), token: appleToken(key, now()) };
    return jwt.token;
  };
  const sentTo = () => { const known = new Set(approved().filter(d => d.app).map(d => d.id)); return apps(dir).filter(a => known.has(a.device)); };
  const replaced = () => { try { return new Set(hasAppleKey(dir) ? sentTo().flatMap(a => a.replaces) : []); } catch { return new Set(); } };
  async function send(n, offer = () => null) {
    const skip = new Set();
    try {
      const to = sentTo();
      if (!to.length) return skip;
      let key;
      try { key = appleKey(dir); } catch (e) { once(e.message); return skip; }
      if (!key) { once("no Apple key is installed (docs/remote.md)"); return skip; }
      said = "";
      let has = null;
      try { has = offer(); } catch (e) { console.error(`board: a notification for the iPhone app has no buttons: ${e.message}`); }
      const body = JSON.stringify(appPayload(n, has));
      for (const kind of ["production", "sandbox"]) {
        const mine = to.filter(a => a.sandbox === (kind === "sandbox"));
        if (!mine.length) continue;
        const each = (link) => Promise.all(mine.map(async (a) => {
          const ask = () => post(link, a.token, { ...headers(signed(key), key.bundleId, now()), "apns-collapse-id": collapse(n) }, body);
          let r = await ask();
          // the laptop's clock moved, say: a new token, but never so often that Apple refuses those too
          if (r.reason === "ExpiredProviderToken" && now() - jwt.at >= TOKEN_LEAST_MS) { jwt = null; r = await ask(); }
          if (r.status === 200) { for (const d of a.replaces) skip.add(d); return; }
          console.error(`board: Apple didn’t take a notification for the iPhone app: ${r.status} ${r.reason}`);
          // only the row it was sent to: the app may have given a new address meanwhile
          if (r.status === 410 || GONE.includes(r.reason)) keep(dir, rows(dir).map(x => (x.token === a.token ? { ...x, token: "" } : x)));
        }).map(p => p.catch(e => console.error(`board: a notification for the iPhone app wasn’t sent: ${e.message}`))));
        try { await connected(hosts[kind], each); } catch (e) { console.error(`board: Apple’s push service wasn’t reached: ${e.code ?? e.message}`); }
      }
    } catch (e) { console.error(`board: the iPhone app’s notifications failed: ${e.message}`); }
    return skip;
  }
  return { send, replaced };
}

/* ---------------- node core/board/apns.mjs install <AuthKey_….p8> <team id> ---------------- */

/** Puts Apple's key in `dir` for the board, once Apple has said it knows it: { ok, words }. Nothing is written when it's refused. */
export async function install(dir, from, teamId, { hosts = APPLE, now = Date.now } = {}) {
  const no = (words) => ({ ok: false, words });
  const keyId = /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(path.basename(text(from)))?.[1];
  if (!keyId) return no("Give the file as Apple named it, AuthKey_<key ID>.p8: its name has the key’s ID.");
  if (!/^[A-Z0-9]{10}$/.test(text(teamId))) return no("Give your Team ID after the file: 10 letters and digits, on developer.apple.com under Membership details.");
  let pem;
  try { pem = fs.readFileSync(from, "utf8"); } catch (e) { return no(`The file can’t be read: ${e.code ?? e.message}`); }
  const key = { keyId, teamId, bundleId: BUNDLE_ID, pem };
  let token;
  try { if (crypto.createPrivateKey(pem).asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error(); token = appleToken(key, now()); } catch { return no("That file isn’t a key from Apple."); }
  // an address nobody has: Apple checks the key first, so it refuses either the key or the address
  let r = null;
  try { r = await connected(hosts.production, link => post(link, "0".repeat(64), headers(token, BUNDLE_ID, now()), JSON.stringify({ aps: {} }))); } catch {}
  if (r && r.reason !== "BadDeviceToken" && r.status !== 200) {
    if (r.status === 403) return no(`Apple refused the key (${r.reason}). Check the Team ID, and that the key has Apple Push Notifications service for Sandbox & Production. Nothing was installed.`);
    if (r.reason === "TopicDisallowed" || r.reason === "BadTopic") return no(`Apple says the key can’t send to ${BUNDLE_ID} (${r.reason}). Make one for all topics. Nothing was installed.`);
    r = null; // its own trouble says nothing about the key
  }
  const file = path.basename(from), old = readJson(`${dir}/apns.json`, null)?.file;
  writeStateText(dir, file, pem, SECRET);
  writeState(dir, "apns.json", { keyId, teamId, bundleId: BUNDLE_ID, file }, SECRET);
  if (text(old) && old !== file && old === path.basename(old)) fs.rmSync(path.join(dir, old), { force: true });
  return { ok: true, words: r ? "Installed, and Apple knows the key. The board uses it from the next notification: no restart." : "Installed, but Apple couldn’t be asked whether it knows the key. The board uses it from the next notification: no restart." };
}

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const r = cmd === "install" && rest.length <= 2 ? await install(pushDir(), ...rest) : { ok: false, words: "Use: node apns.mjs install <AuthKey_….p8> <team id>" };
  (r.ok ? console.log : console.error)(r.words);
  process.exitCode = r.ok ? 0 : 1;
}
