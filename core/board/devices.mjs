// The phones that may reach the board (T957). On its tailnet name the board lets in approved devices only; on localhost
// it asks nothing. `ringmaster phone` makes a pairing code (newCode) and puts it in the address it shows; the board
// takes that code once (redeem), and keeps the device it approved. The device's token is in its cookie alone: here
// there is only its hash, so this file lets nobody in.
//
// In the machine's state (<state root>/.devices/, never a repo), the user's alone:
//   devices.json   [{ id, hash, name, app?, node?, added, seen }], written by the board server only. `app`: the iPhone app
//                  (T1000), whose token comes in a header of its own; neither kind's token works as the other's. `node`: the
//                  computer a browser was last on, by Tailscale's id (T989), so removing that computer can offer to end it
//   pairing.json   { hash, until }: the one code that works now, written by `ringmaster phone`, gone once it's taken
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { readJson, writeState } from "../queue-lib.mjs";

/** The machine's devices folder: one for the whole board, as the push folder is (push.mjs). */
export const devicesDir = () => `${process.env.RINGMASTER_STATE_ROOT || os.homedir() + "/.local/state/ringmaster"}/.devices`;

/** How long a pairing code works. */
export const CODE_MS = 10 * 60_000;
/** How old a device's `seen` gets before a request writes it again. */
export const SEEN_MS = 5 * 60_000;

// no 0 and O, 1, I and L: a code can be typed too (a Home Screen app can't open a scanned address)
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ", CODE_LENGTH = 8;

const save = (dir, name, v) => writeState(dir, name, v, { mode: 0o600, dirMode: 0o700 });
const hashOf = (s) => crypto.createHash("sha256").update(s).digest("hex");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** A code as it was made, whatever its case, spaces and dashes when typed. */
const plain = (code) => String(code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Makes the pairing code that works from now on, for CODE_MS; the one before it stops working. */
export function newCode(dir, now = Date.now()) {
  const code = Array.from({ length: CODE_LENGTH }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("");
  save(dir, "pairing.json", { hash: hashOf(code), until: now + CODE_MS });
  return code;
}
/** A code as it's shown to be typed: ABCD-EFGH. */
export const spaced = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** The approved devices, in the order they were added. */
export function devices(dir) {
  const l = readJson(`${dir}/devices.json`, []);
  return Array.isArray(l) ? l.filter(d => typeof d?.id === "string" && /^[0-9a-f]{64}$/.test(d.hash)) : [];
}

/**
 * Takes a pairing code: the device named `name` is approved, and `token` is what its cookie holds from now on. Null for a
 * code that is wrong, too old or already taken. `was`: the token the browser had, whose device this one replaces. `app`: it
 * is the iPhone app, which keeps the token itself.
 */
export function redeem(dir, code, { name, was = "", app = false, now = Date.now() }) {
  const p = readJson(`${dir}/pairing.json`, null);
  if (typeof p?.hash !== "string" || !(now < p.until) || !same(p.hash, hashOf(plain(code)))) return null;
  // taking the file away is what uses the code up: of two that ask at once, only one can
  try { fs.unlinkSync(`${dir}/pairing.json`); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
  const token = crypto.randomBytes(32).toString("base64url"), at = new Date(now).toISOString();
  const device = { id: crypto.randomBytes(8).toString("hex"), hash: hashOf(token), name, ...(app ? { app: true } : {}), added: at, seen: at };
  const before = deviceOf(dir, was, app);
  save(dir, "devices.json", [...devices(dir).filter(d => d.id !== before?.id), device]);
  return { token, device, replaced: before?.id ?? null };
}

/** The approved device that holds `token`, or null: the app's own way in has app ones alone, a cookie the others. */
export function deviceOf(dir, token, app = false) {
  if (!token) return null;
  const hash = hashOf(token);
  return devices(dir).find(d => same(d.hash, hash) && (d.app === true) === app) ?? null;
}

/** Notes that `device` was here, at most once per SEEN_MS. True when it wrote. */
export function sawDevice(dir, device, now = Date.now()) {
  if (now - Date.parse(device.seen) < SEEN_MS) return false;
  save(dir, "devices.json", devices(dir).map(d => (d.id === device.id ? { ...d, seen: new Date(now).toISOString() } : d)));
  return true;
}

/** Keeps which computer a browser is on, by its Tailscale id (T989). */
export function deviceOn(dir, id, node) {
  const l = devices(dir);
  if (l.some(d => d.id === id && !d.app && d.node !== node)) save(dir, "devices.json", l.map(d => (d.id === id ? { ...d, node } : d)));
}

/** Removes a device: its cookie lets nobody in from now on. False when there is none with that id. */
export function removeDevice(dir, id) {
  const l = devices(dir);
  if (!l.some(d => d.id === id)) return false;
  save(dir, "devices.json", l.filter(d => d.id !== id));
  return true;
}

/** What the iPhone app is called (T1000). */
export const APP_NAME = "iPhone, Ringmaster app";

/** What a device is called, from its browser's user agent: "iPhone, Safari". Its own words are never kept. An iPad says it's
 *  a Mac; `touch`, that its screen takes several fingers, tells them apart. */
export function deviceName(ua, touch = false) {
  const s = String(ua ?? "");
  const what = /iPhone/.test(s) ? "iPhone" : /iPad/.test(s) ? "iPad" : /Android/.test(s) ? (/Mobile/.test(s) ? "Android phone" : "Android tablet")
    : /Macintosh/.test(s) ? (touch ? "iPad" : "Mac") : /Windows/.test(s) ? "Windows computer" : /CrOS/.test(s) ? "Chromebook" : /Linux/.test(s) ? "Linux computer" : "Unknown device";
  // Chrome's user agent says Safari too, and Edge's says both. iOS's Home Screen apps name no browser at all
  const browser = /Edg(e|A|iOS)?\//.test(s) ? "Edge" : /Firefox\/|FxiOS\//.test(s) ? "Firefox" : /Chrome\/|CriOS\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari" : "";
  return browser ? `${what}, ${browser}` : what;
}
