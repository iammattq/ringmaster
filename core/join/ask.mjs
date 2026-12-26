// A computer that asks to join this one (T987): what is known about it, its code, and how its request ends. The two
// addresses it reaches are core/board/server.mjs's; nothing here makes it a device the board knows.
//   The computer sends its SSH server's key and nothing else. Who it is comes from Tailscale, by the address the request
// came from. Its code is made after it asks, goes back in that one reply, and is typed on the board, which never shows it:
// a request nobody started has no code to type.
//   Requests live in memory: a restarted board has none, and each computer is told to paste its line again.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { tailscaleArgs } from "../phone.mjs";
import { readJson, writeState } from "../queue-lib.mjs";

export const ASK_MS = 10 * 60_000;
export const TRIES = 5;
/** Waiting at once, one per computer. */
export const MOST = 3;
export const REFUSED_MS = 24 * 60 * 60_000;
/** Goes up when an older line can no longer join: what the new computer looks for at /join before it changes anything. */
export const JOINS = "2";
/** What the new computer sends, all of it. */
export const MOST_BYTES = 512;

// no 0/O, 1/I/L: read off one screen and typed on another
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ", LENGTH = 6;
const HOST_KEY = /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/;

export const computersDir = () => `${process.env.RINGMASTER_STATE_ROOT || os.homedir() + "/.local/state/ringmaster"}/.computers`;
const save = (dir, name, v) => writeState(dir, name, v, { mode: 0o600, dirMode: 0o700 });

const newCode = () => Array.from({ length: LENGTH }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("");
/** A code as it's shown: K7Q-4MX. */
export const spaced = (code) => `${code.slice(0, 3)}-${code.slice(3)}`;
/** A typed code, without the dash, spaces or small letters. */
const plain = (code) => String(code ?? "").slice(0, 40).toUpperCase().replace(/[^0-9A-Z]/g, "");
const same = (a, b) => { const [x, y] = [a, b].map(s => crypto.createHash("sha256").update(s).digest()); return crypto.timingSafeEqual(x, y); };

/** An SSH key as ssh-keygen -l names it. */
export const fingerprint = (key) => "SHA256:" + crypto.createHash("sha256").update(Buffer.from(key.split(" ")[1], "base64")).digest("base64").replace(/=+$/, "");

/** The key in a join request's body, or null: exactly { v: 1, key }, so there is nowhere to say a name or an address. */
export function keyIn(text) {
  let b; try { b = JSON.parse(text); } catch { return null; }
  if (!b || typeof b !== "object" || Array.isArray(b) || Object.keys(b).sort().join() !== "key,v") return null;
  return b.v === 1 && typeof b.key === "string" && HOST_KEY.test(b.key) ? b.key : null;
}

/** The Tailscale address a request came from, or null. `tailscale serve` writes this header itself. */
export function askedFrom(header) {
  const ip = String(header ?? "").trim().toLowerCase();
  const v4 = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)?.slice(1).map(Number);
  if (v4) return v4[0] >= 64 && v4[0] <= 127 && v4[1] <= 255 && v4[2] <= 255 ? ip : null;
  return /^fd7a:115c:a1e0:[0-9a-f:]{1,32}$/.test(ip) ? ip : null;
}

const SYSTEMS = { linux: "Linux", macOS: "macOS" };
const words = (s, most = 80) => String(s ?? "").replace(/[^\x20-\x7e]/g, "").trim().slice(0, most);

/** Who Tailscale says is at an address, or null. `host`: its whole Tailscale name, which no two of the network's have. */
export function whois(ip, { cfg, run = execFile } = {}) {
  const { cmd, args } = tailscaleArgs(cfg, "whois", "--json", ip);
  return new Promise((done) => {
    run(cmd, args, { encoding: "utf8", timeout: 5000, maxBuffer: 1 << 20 }, (e, out) => {
      if (e) return done(null);
      let w; try { w = JSON.parse(out); } catch { return done(null); }
      const n = w?.Node, address = n?.Addresses?.map(a => String(a).split("/")[0]).find(a => askedFrom(a) && !a.includes(":"));
      const host = words(n?.Name, 255).toLowerCase().replace(/\.$/, ""), name = host.split(".")[0];
      if (typeof n?.StableID !== "string" || !n.StableID || !address || !/^[a-z0-9-]{1,63}$/.test(name)) return done(null);
      const os = words(n.Hostinfo?.OS, 20);
      done({ node: n.StableID, host, name, address, system: SYSTEMS[os] ?? os, account: words(n.Tags?.length ? n.Tags.join(", ") : w.UserProfile?.LoginName) });
    });
  });
}

/** The requests that wait on this board. `now` and `code` are a test's. */
export function asking({ dir = computersDir(), now = Date.now, code = newCode } = {}) {
  const waiting = new Map(), ended = new Map();
  const refused = () => Object.fromEntries(Object.entries(readJson(path.join(dir, "refused.json"), {}) ?? {}).filter(([, until]) => until > now()));

  /** Ends a request: its computer is told `reason`, and so is a page that still shows it. */
  const end = (id, reason, extra = {}) => {
    const r = waiting.get(id);
    if (!r) return false;
    waiting.delete(id);
    clearTimeout(r.timer);
    ended.set(id, { id, node: r.who.node, name: r.who.name, address: r.who.address, reason, at: now() });
    r.tell(reason, extra);
    return true;
  };
  const fresh = () => {
    for (const r of [...waiting.values()]) if (r.ends <= now()) end(r.id, "timeout");
    for (const e of [...ended.values()]) if (e.at + ASK_MS <= now()) ended.delete(e.id);
  };

  return {
    end,
    /** Takes a request, or says why not: { no: "day" | "full" }. `tell(reason)` is called once, when it ends. */
    ask(who, key, tell) {
      fresh();
      if (refused()[who.node]) return { no: "day" };
      const before = [...waiting.values()].find(r => r.who.node === who.node);
      if (before) end(before.id, "again");
      if (waiting.size >= MOST) return { no: "full" };
      const r = { id: crypto.randomBytes(16).toString("base64url"), who, key, code: code(), left: TRIES, at: now(), ends: now() + ASK_MS, tell };
      r.timer = setTimeout(() => end(r.id, "timeout"), ASK_MS);
      r.timer.unref?.();
      waiting.set(r.id, r);
      return { id: r.id, code: r.code };
    },
    /** For the board's page: never the code. `node` is the server's own, to look up what the computer was approved for. */
    list() {
      fresh();
      return { asking: [...waiting.values()].map(({ id, who: { node, name, address, system, account }, key, at, ends, left }) => ({ id, node, name, address, system, account, key: fingerprint(key), at, ends, left })), ended: [...ended.values()] };
    },
    /** A code typed on the board: { request } when it's right, { left } when it isn't, { gone } when the request is over. */
    typed(id, text) {
      fresh();
      const r = waiting.get(id);
      if (!r) return { gone: ended.get(id)?.reason ?? "board" };
      if (same(plain(text), r.code)) return { request: r };
      if (--r.left > 0) return { left: r.left };
      end(id, "tries");
      return { gone: "tries" };
    },
    /** "Not mine": ends it, and that computer can't ask again for a day: { ok }. Also for one that ended without an answer
     *  while the page still showed it, with the computer's newer request. { gone } when it was answered already, or the
     *  board doesn't know it: nothing is saved. { gone: "unsaved", error }: it's over, but the day couldn't be saved. */
    refuse(id) {
      fresh();
      const was = ended.get(id), node = waiting.get(id)?.who.node ?? was?.node;
      if (!node) return { gone: "board" };
      if (was && ["approved", "refused"].includes(was.reason)) return { gone: was.reason };
      if (was && [...ended.values()].some(e => e.node === node && e.reason === "approved" && e.at >= was.at)) return { gone: "approved" };
      let reason = "refused", error;
      try { save(dir, "refused.json", { ...refused(), [node]: now() + REFUSED_MS }); } catch (e) { reason = "unsaved"; error = e; }
      for (const r of [...waiting.values()]) if (r.who.node === node) end(r.id, reason);
      if (was) was.reason = reason;
      return error ? { gone: reason, error } : { ok: true };
    },
    close() { for (const id of [...waiting.keys()]) end(id, "board"); },
  };
}
