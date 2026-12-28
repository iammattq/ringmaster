// T1085: a saved key file may still have the key an iPhone app made for itself (T1013). It counts for nothing now: the file
// stays good, its passkeys work, computers approved before are still approved, and that key lets none in.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { keysShown, saveCommand } from "../core/board/press-touch.mjs";
import { approve, approved, itemFor, mayRun } from "../core/join/approved.mjs";
import { joinPayload, pressKeys, signedJoin } from "../core/press-sign.mjs";
import { appKey, BOARD, keyFile, passkey } from "./helpers/passkey";

let dir: string;
beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1013-"))); fs.mkdirSync(`${dir}/shop`); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const saved = (...keys: object[]) => pressKeys(keyFile(dir, { keys })), app = appKey(), web = passkey("ES256", BOARD);
const WHO = { node: "n1", host: "workshop.example-tail.ts.net", name: "workshop", address: "100.64.0.9", system: "Linux", account: "sam@example.test" };
const request = { id: "r1", who: WHO, key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${"A".repeat(43)}`, code: "K7Q4MX" } as any, now = Date.now();
const go = (keys: object, signed?: object) => approve({ request, projects: [{ name: "shop", root: `${dir}/shop` }], signed, keys, origin: BOARD, dir: `${dir}/c`, now } as any) as any;

it("is passed over: the others stay good, with only it there is no key, and another unknown kind still makes the file bad", () => {
  expect(saved(app.entry, web.entry)).toMatchObject({ state: "ok", keys: [{ id: web.id, origin: BOARD }] });
  expect(saved(app.entry, web.entry).keys).toHaveLength(1);
  expect(saved(app.entry)).toEqual({ state: "ok", keys: [] });
  expect(saved().state).toBe("bad");
  for (const bad of [{ ...app.entry, kind: "watch" }, { ...web.entry, kind: "watch" }, { ...app.entry, kind: undefined }]) expect([bad.kind, saved(web.entry, bad).state]).toEqual([bad.kind, "bad"]);
});
it("isn't on /keys, nor in the command the next key is saved with", () => {
  const keys = saved(app.entry, web.entry), shown = keysShown(keys);
  expect(shown.keys).toMatchObject([{ id: web.id, origin: BOARD }]);
  expect(JSON.stringify(shown) + saveCommand(shown.keys as any)).not.toContain(app.id);
});
it("lets no computer in: not asked for, refused when it signs, where a passkey is taken", () => {
  expect(go(saved(app.entry))).toEqual({ error: "No passkey is saved yet, and approving a computer needs one" });
  const keys = saved(app.entry, web.entry), { sign } = go(keys);
  expect([sign.allow, sign.trial]).toEqual([[web.id], false]);
  expect(go(keys, app.sign(sign.payload)).error).toContain("by a key that isn't registered");
  expect(go(keys, { ...app.sign(sign.payload), id: web.id }).ok).toBeUndefined();
  expect(fs.existsSync(`${dir}/c/approved.json`)).toBe(false);
  expect(go(keys, web.sign(sign.payload))).toEqual({ ok: true });
});
it("a computer approved before is approved still, by a passkey beside it", () => {
  // as an earlier release wrote it: the signature alone, no trace of what else the file had
  const signed = web.sign(joinPayload({ nonce: "r1", item: itemFor(request, [{ name: "shop", root: `${dir}/shop` }]), at: "2026-12-20T10:00:00.000Z" }));
  fs.mkdirSync(`${dir}/c`); fs.writeFileSync(`${dir}/c/approved.json`, JSON.stringify([{ system: "Linux", signed }]));
  for (const keys of [saved(web.entry), saved(app.entry, web.entry)]) {
    expect(approved(keys, `${dir}/c`)).toMatchObject([{ id: "n1", name: "workshop", ok: true, projects: [{ name: "shop" }] }]);
    expect(mayRun("n1", `${dir}/shop`, keys, `${dir}/c`)).toBe(true);
  }
  expect(signedJoin(signed, saved(app.entry)).ok).toBe(false);
});
