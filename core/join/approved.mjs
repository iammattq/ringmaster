// The computers the designer approved with their key (T987), and what each may run. The file is only a place to keep the
// signatures: everything a reader acts on comes out of the signed text, checked again each time, so nothing written here
// approves what the key never signed. There is no trial here: with no key, or no signature, a computer isn't approved.
//   Remove (T989) needs no key, since it only takes access away. From then on the computer is in removing.json and not in
// approved.json, and the first wins: a signature put back doesn't count while it is being removed, and goes when the removal
// ends. One put back after that counts again. It opens nothing where the undo ran, since that deleted the logins and the
// server's key; where the server was only stopped, it opens those logins once the server runs again.
import path from "node:path";
import { challengeOf, joinPayload, place, signedJoin } from "../press-sign.mjs";
import { readJson, writeState } from "../queue-lib.mjs";
import { askedFrom, computersDir, fingerprint } from "./ask.mjs";
import { loginAt } from "./computer.mjs";

const FILE = "approved.json", LEAVING = "removing.json";
const save = (dir, name, v) => writeState(dir, name, v, { mode: 0o600, dirMode: 0o700 });
const listed = (dir) => { const l = readJson(path.join(dir, FILE), []); return Array.isArray(l) ? l.filter((c) => c && typeof c === "object") : []; };

/** Every computer in the file. `ok` is false for one whose signature doesn't check out: it has no projects then. */
export function approved(keys, dir = computersDir()) {
  const gone = leaving(dir);
  return listed(dir).map(({ signed, system }) => {
    const v = signedJoin(signed, keys), was = v.ok ? v.item : words(signed);
    return { id: String(was?.node ?? ""), name: String(was?.name ?? ""), system: String(system ?? ""), ok: v.ok, ...(v.ok ? { address: was.address, key: was.key, hostKey: was.hostKey, approval: v.nonce, at: v.at, projects: was.projects } : { why: v.why, projects: [] }) };
  }).filter((c) => c.id && c.name && !Object.hasOwn(gone, c.id));
}
/** The computers being removed, by id: { at, name, system, address, logins, projects, last? }. What core/join/removal.mjs
 *  needs to try each one, taken from its approval when Remove was pressed; `last` is what its newest try found. */
export function leaving(dir = computersDir()) {
  const l = readJson(path.join(dir, LEAVING), {});
  return l && typeof l === "object" && !Array.isArray(l) ? Object.fromEntries(Object.entries(l).filter(([id, r]) => /^[\w-]+$/.test(id) && r && typeof r === "object" && Array.isArray(r.logins) && typeof r.at === "string")) : {};
}
/** Remove was pressed: from here on no job starts there. Its record, or null for a computer that isn't in the file. One
 *  whose signature no longer checks out is let go too. Pressed again, the first time counts. */
export function letGo(id, { dir = computersDir(), now = Date.now() } = {}) {
  const all = leaving(dir), entry = listed(dir).find((c) => isOf(c, id));
  if (!Object.hasOwn(all, id)) {
    const was = entry && words(entry.signed), address = askedFrom(was?.address);
    if (!was || !/^[\w-]+$/.test(id)) return null;
    const projects = (Array.isArray(was.projects) ? was.projects : []).filter((p) => p && typeof p.name === "string" && typeof p.root === "string");
    all[id] = { at: new Date(now).toISOString(), name: String(was.name ?? ""), system: String(entry.system ?? ""), address, logins: projects.map(loginAt), projects: projects.map((p) => p.name) };
    save(dir, LEAVING, all); // first: with both files naming it, it is still refused
  }
  forget(id, dir);
  return all[id];
}
/** Takes a computer's approval out of the file, wherever it came from: also one put back while it was being removed. */
export function forget(id, dir = computersDir()) {
  const list = listed(dir), rest = list.filter((c) => !isOf(c, id));
  if (rest.length < list.length) save(dir, FILE, rest);
}
/** Changes a computer's removing record, or ends it with null. Only the removal that began `at` that time: the computer
 *  can have been approved, and removed again, while a try was under way. */
export function noteLeaving(id, at, change, dir = computersDir()) {
  const all = leaving(dir);
  if (all[id]?.at !== at) return false;
  if (change) all[id] = { ...all[id], ...change }; else delete all[id];
  save(dir, LEAVING, all);
  return true;
}
const words = (signed) => { try { return JSON.parse(signed.payload).items[0]; } catch { return null; } };
const isOf = (c, id) => words(c.signed)?.node === id;

/** Whether the project at `root` may go to the computer `id`: only one picked when it was approved. Whatever sends a
 *  project's code to a computer that was added asks this first (T988). */
export const mayRun = (id, root, keys, dir) => approved(keys, dir).some((c) => c.ok && c.id === id && c.projects.some((p) => p.root === place(root)));

/** What an approval signs: the computer, its SSH server's key, the code typed for it, and the projects. */
export const itemFor = (request, projects) => ({
  kind: "computer", node: request.who.node, name: request.who.name, address: request.who.address, key: fingerprint(request.key), hostKey: request.key, code: request.code,
  projects: projects.map(({ name, root }) => ({ name, root: place(root) })),
});

const NO_PASSKEY = "No passkey is saved yet, and approving a computer needs one";
/**
 * One go at approving `request` for `projects`, from the page at `origin`: { sign } to ask for the key, { error } or, with
 * a signature over exactly this, { ok: true } once it is saved. The request's own id is the number that counts once.
 */
export function approve({ request, projects, signed, keys, origin, dir = computersDir(), now = Date.now() }) {
  const item = itemFor(request, projects);
  if (keys.state !== "ok") return { error: keys.state === "bad" ? `The board can’t check your key: ${keys.why}` : NO_PASSKEY };
  if (signed) {
    const v = signedJoin(signed, keys, { nonce: request.id, item, now });
    if (!v.ok) return { error: `Your key’s signature doesn’t fit this request: ${v.why}. Nothing was approved` };
    const { payload, id, authenticatorData, clientDataJSON, signature } = signed;
    // approved again: its new projects and key take the old ones' place
    save(dir, FILE, [...listed(dir).filter((c) => words(c.signed)?.node !== item.node), { system: request.who.system, signed: { payload, id, authenticatorData, clientDataJSON, signature } }]);
    const was = leaving(dir)[item.node]; // the key brings back one that was being removed
    if (was) noteLeaving(item.node, was.at, null, dir);
    return { ok: true };
  }
  const mine = keys.keys.filter((k) => k.origin === origin), at = [...new Set(keys.keys.flatMap((k) => k.origin ?? []))]; // the iPhone app's key has none (T1013)
  if (!at.length) return { error: NO_PASSKEY };
  if (!mine.length) return { error: `Your key doesn’t sign at this address. Approve at ${at.join(" or ")}`, elsewhere: true };
  const payload = joinPayload({ nonce: request.id, item, at: new Date(now).toISOString() });
  return { sign: { payload, challenge: challengeOf(payload), rpId: mine[0].rpId, allow: mine.map((k) => k.id), trial: false } };
}
