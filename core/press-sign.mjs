// Signatures by the designer's passkey (a USB security key on the laptop, the phone's own on the phone). They do one thing:
// let a new computer join (signedJoin, core/join/approved.mjs). The browser asks the key for a touch over a text (WebAuthn,
// challengeOf), and what acts on it checks the signature here first. Nothing on the board is signed (T1085, T1086).
//
// The public keys are in KEYS_FILE, which only root can write: { keys: [{ id, name, origin, alg, publicKey }] }. Anything else
// in it is passed over, so a file saved before T1086 stays good: the date it had for each project, and a key with kind: "app"
// (T1013), one the iPhone app made for itself. Its path is fixed here on purpose, never read from the environment; the tests pass theirs in.
// With no file, or one that can't be trusted, no computer joins.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const KEYS_FILE = "/etc/ringmaster/press-keys.json";
/** The COSE names of the two signatures taken: ES256 (P-256) and EdDSA (Ed25519). */
export const ALGS = { ES256: -7, EdDSA: -8 };
/** How long after the board asked for a touch its press is still taken. */
export const FRESH_MS = 10 * 60_000;

const sha256 = (v) => crypto.createHash("sha256").update(v).digest();
const BASE64URL = /^[\w-]+$/;
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const places = new Map();
const OWN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
/** A project as every name for it says it: the main checkout of the repo git works on there, by a link in its path, from a
 *  folder inside it or from a worktree (its git folder, when that is kept elsewhere); with no repo, the folder itself. */
export function place(p) {
  if (places.has(p)) return places.get(p);
  let common = "";
  try { common = execFileSync("git", ["-C", p, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: OWN_ENV }).trim(); } catch {}
  if (!common) return real(p);
  common = real(common);
  const at = path.basename(common) === ".git" ? path.dirname(common) : common;
  places.set(p, at); // kept, as a repo stays where it is; no repo is asked about again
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

/** One key of the file as { id, name, origin, rpId, alg, key }, or why it can't be used. */
export function keyOf(k) {
  const der = bytes(k?.publicKey);
  if (!bytes(k?.id) || !der) return "a key has no id or public key";
  if (k.kind !== undefined) return `key ${k.id} is of a kind this release doesn't know`;
  let origin, key;
  try { origin = new URL(k.origin); } catch { return `key ${k.id} has no web address`; }
  if (origin.origin !== k.origin || !(origin.protocol === "https:" || k.origin.startsWith("http://localhost:"))) return `key ${k.id}'s address isn't https or this machine's own localhost`;
  try { key = crypto.createPublicKey({ key: der, format: "der", type: "spki" }); } catch { return `key ${k.id}'s public key can't be read`; }
  const fits = k.alg === ALGS.ES256 ? key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1" : k.alg === ALGS.EdDSA && key.asymmetricKeyType === "ed25519";
  return fits ? { id: k.id, name: String(k.name ?? ""), origin: k.origin, rpId: origin.hostname, alg: k.alg, key } : `key ${k.id} isn't ES256 or EdDSA`;
}

/** The registered keys: { state: "none" } with no file, { state: "bad", why } for one that can't be trusted, else
 *  { state: "ok", keys }. `file` and `owner` are the tests' own. */
export function pressKeys({ file = KEYS_FILE, owner = 0 } = {}) {
  let text;
  try {
    const why = notRoots(path.dirname(file), owner, true) || notRoots(file, owner);
    if (why) return { state: "bad", why };
    text = fs.readFileSync(file, "utf8");
  } catch (e) { return e.code === "ENOENT" ? { state: "none" } : { state: "bad", why: `${file} can't be read (${e.code ?? e.message})` }; }
  let v;
  try { v = JSON.parse(text); } catch { return { state: "bad", why: `${file} isn't JSON` }; }
  // the iPhone app's own keys (T1013) are passed over: with only those there is no key, and the file is good
  const all = Array.isArray(v?.keys) ? v.keys : [], keys = all.filter(k => k?.kind !== "app").map(keyOf), wrong = keys.find(k => typeof k === "string");
  if (wrong || !all.length) return { state: "bad", why: `${file}: ${wrong ?? "it names no keys"}` };
  return { state: "ok", keys };
}

// ---- one signature ----

/** The WebAuthn challenge over a text to sign. */
export const challengeOf = (payload) => sha256(payload).toString("base64url");
/**
 * Checks one signed text by its signature alone: { ok: true, payload (parsed), key } or { ok: false, why }. `signed` is
 * { payload, id, authenticatorData, clientDataJSON, signature }, the last four as the browser gives them, base64url.
 */
export function verifySigned(signed, keys) {
  const no = (why) => ({ ok: false, why });
  if (keys.state !== "ok") return no(keys.why ?? "no keys are registered");
  if (!signed || typeof signed.payload !== "string") return no("it isn't signed");
  const key = keys.keys.find(k => k.id === signed.id);
  if (!key) return no("it is signed by a key that isn't registered");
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

// ---- a computer to run jobs (T987) ----

/** The text to sign to let a computer in. */
export const joinPayload = ({ nonce, item, at }) => JSON.stringify({ v: 1, kind: "computer", at, nonce, items: [item] });
/**
 * Checks a signed approval of a computer: { ok: true, item, at, nonce } or { ok: false, why }. No signature is a no.
 * `want`, when it is being approved: { nonce, item, now }, the request it must be for and exactly what it must say, signed
 * just now.
 */
export function signedJoin(signed, keys, want = null) {
  const no = (why) => ({ ok: false, why }), v = verifySigned(signed, keys);
  if (!v.ok) return v;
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
