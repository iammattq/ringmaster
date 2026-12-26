// The computers the designer approved with their key (T987), and what each may run. The file is only a place to keep the
// signatures: everything a reader acts on comes out of the signed text, checked again each time, so nothing written here
// approves what the key never signed. An older signature put back counts again: nothing here ends one. There is no trial
// here: with no key, or no signature, a computer isn't approved.
import path from "node:path";
import { challengeOf, joinPayload, place, signedJoin } from "../press-sign.mjs";
import { readJson, writeState } from "../queue-lib.mjs";
import { computersDir, fingerprint } from "./ask.mjs";

const FILE = "approved.json";
const listed = (dir) => { const l = readJson(path.join(dir, FILE), []); return Array.isArray(l) ? l.filter((c) => c && typeof c === "object") : []; };

/** Every computer in the file. `ok` is false for one whose signature doesn't check out: it has no projects then. */
export function approved(keys, dir = computersDir()) {
  return listed(dir).map(({ signed, system }) => {
    const v = signedJoin(signed, keys), was = v.ok ? v.item : words(signed);
    return { id: String(was?.node ?? ""), name: String(was?.name ?? ""), system: String(system ?? ""), ok: v.ok, ...(v.ok ? { address: was.address, key: was.key, hostKey: was.hostKey, approval: v.nonce, at: v.at, projects: was.projects } : { why: v.why, projects: [] }) };
  }).filter((c) => c.id && c.name);
}
const words = (signed) => { try { return JSON.parse(signed.payload).items[0]; } catch { return null; } };

/** Whether the project at `root` may go to the computer `id`: only one picked when it was approved. Whatever sends a
 *  project's code to a computer that was added asks this first (T988). */
export const mayRun = (id, root, keys, dir) => approved(keys, dir).some((c) => c.ok && c.id === id && c.projects.some((p) => p.root === place(root)));

/** What an approval signs: the computer, its SSH server's key, the code typed for it, and the projects. */
export const itemFor = (request, projects) => ({
  kind: "computer", node: request.who.node, name: request.who.name, address: request.who.address, key: fingerprint(request.key), hostKey: request.key, code: request.code,
  projects: projects.map(({ name, root }) => ({ name, root: place(root) })),
});

/**
 * One go at approving `request` for `projects`, from the page at `origin`: { sign } to ask for the key, { error } or, with
 * a signature over exactly this, { ok: true } once it is saved. The request's own id is the number that counts once.
 */
export function approve({ request, projects, signed, keys, origin, dir = computersDir(), now = Date.now() }) {
  const item = itemFor(request, projects);
  if (keys.state !== "ok") return { error: keys.state === "bad" ? `The board can’t check your key: ${keys.why}` : "No passkey is saved yet, and approving a computer needs one" };
  if (signed) {
    const v = signedJoin(signed, keys, { nonce: request.id, item, now });
    if (!v.ok) return { error: `Your key’s signature doesn’t fit this request: ${v.why}. Nothing was approved` };
    const { payload, id, authenticatorData, clientDataJSON, signature } = signed;
    // approved again: its new projects and key take the old ones' place
    writeState(dir, FILE, [...listed(dir).filter((c) => words(c.signed)?.node !== item.node), { system: request.who.system, signed: { payload, id, authenticatorData, clientDataJSON, signature } }], { mode: 0o600, dirMode: 0o700 });
    return { ok: true };
  }
  const mine = keys.keys.filter((k) => k.origin === origin);
  if (!mine.length) return { error: `Your key doesn’t sign at this address. Approve at ${[...new Set(keys.keys.map((k) => k.origin))].join(" or ")}`, elsewhere: true };
  const payload = joinPayload({ nonce: request.id, item, at: new Date(now).toISOString() });
  return { sign: { payload, challenge: challengeOf(payload), rpId: mine[0].rpId, allow: mine.map((k) => k.id), trial: false } };
}
