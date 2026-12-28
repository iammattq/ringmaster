// T803: the key file and the check of one signature (core/press-sign.mjs), with passkeys made here. What a signature lets
// happen, a computer joining, is in t987-join-approve.test.ts.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEYS_FILE, place, pressKeys, verifySigned } from "../core/press-sign.mjs";
import { appKey, keyFile, passkey } from "./helpers/passkey";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t803-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const registered = (key: ReturnType<typeof passkey>) => pressKeys(keyFile(dir, { keys: [key.entry] }));
const items = [{ kind: "computer", name: "workshop", projects: [] }];
const payload = () => JSON.stringify({ v: 1, kind: "computer", at: "2026-12-24T10:00:00.000Z", nonce: "r1", items });

describe("the key file", () => {
  it("is at a fixed path that no environment variable moves", () => {
    expect(KEYS_FILE).toBe("/etc/ringmaster/press-keys.json");
    expect(fs.readFileSync(path.join(__dirname, "../core/press-sign.mjs"), "utf8").match(/process\.env(\.\w+|\[.*?\])/g)).toBeNull();
  });
  it("none is none; a good one gives its keys", () => {
    expect(pressKeys({ file: path.join(dir, "nowhere/press-keys.json"), owner: process.getuid!() }).state).toBe("none");
    expect(registered(passkey())).toMatchObject({ state: "ok", keys: [{ origin: "http://localhost:4777", rpId: "localhost" }] });
  });
  it("isn't trusted when it isn't root's, others can write it, it is a link, or its folder is open", () => {
    const at = keyFile(dir, { keys: [passkey().entry] });
    if (process.getuid!() !== 0) expect(pressKeys({ file: at.file })).toMatchObject({ state: "bad", why: expect.stringContaining("isn't owned by root") });
    fs.chmodSync(at.file, 0o664);
    expect(pressKeys(at)).toMatchObject({ state: "bad", why: expect.stringContaining("written by others") });
    fs.chmodSync(at.file, 0o644);
    fs.chmodSync(path.dirname(at.file), 0o777);
    expect(pressKeys(at).state).toBe("bad");
    fs.chmodSync(path.dirname(at.file), 0o755);
    const link = path.join(path.dirname(at.file), "link.json");
    fs.symlinkSync(at.file, link);
    expect(pressKeys({ ...at, file: link }).state).toBe("bad");
  });
  it("isn't used half: no JSON, no keys, a key it can't read, another site's address", () => {
    const k = passkey().entry;
    for (const v of ["{", { keys: [] }, { keys: [k, { ...k, publicKey: "AAAA" }] }, { keys: [{ ...k, alg: -8 }] }, { keys: [{ ...k, origin: "http://evil.example" }] }])
      expect(pressKeys(keyFile(dir, v)).state).toBe("bad");
  });
  it("stays good with what it had before T1086 in it: a date for a project, right or not, and an iPhone app's own key", () => {
    const k = passkey();
    for (const cutover of [{ [dir]: "2026-01-01T00:00:00Z" }, { site: "soon" }, [], "x", null])
      expect(pressKeys(keyFile(dir, { keys: [appKey().entry, k.entry], cutover })), JSON.stringify(cutover)).toEqual({ state: "ok", keys: [expect.objectContaining({ id: k.id })] });
  });
  it("an RSA key is refused", () => {
    const { publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    expect(pressKeys(keyFile(dir, { keys: [{ ...passkey().entry, publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64url") }] })).state).toBe("bad");
  });
});

describe("one signature", () => {
  it.each(["ES256", "EdDSA"] as const)("%s signs, and nothing in it can be changed", (alg) => {
    const key = passkey(alg), keys = registered(key), text = payload(), signed = key.sign(text);
    expect(verifySigned(signed, keys)).toMatchObject({ ok: true, payload: { items } });
    expect(verifySigned({ ...signed, payload: text.replace("workshop", "elsewhere") }, keys).ok).toBe(false);
    for (const over of [{ origin: "http://localhost:9999" }, { rpId: "evil.example" }, { flags: 0 }, { type: "webauthn.create" }, { crossOrigin: true }, { challenge: "AAAA" }])
      expect(verifySigned(key.sign(text, over), keys).ok, JSON.stringify(over)).toBe(false);
    expect(verifySigned({ ...signed, signature: passkey(alg).sign(text).signature }, keys)).toMatchObject({ ok: false, why: "its signature is wrong" });
  });
  it("a key that isn't registered, or nothing at all, doesn't sign", () => {
    const keys = registered(passkey());
    expect(verifySigned(passkey().sign(payload()), keys)).toMatchObject({ ok: false, why: expect.stringContaining("isn't registered") });
    for (const bad of [undefined, null, {}, { payload: 5 }]) expect(verifySigned(bad, keys).ok).toBe(false);
  });
});

describe("a project's place", () => {
  const git = (at: string, ...a: string[]) => execFileSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "ignore" });
  let site: string;
  beforeEach(() => { dir = fs.realpathSync(dir); site = path.join(dir, "site"); fs.mkdirSync(site); });
  it("is the folder itself, whatever link its path goes through", () => {
    fs.symlinkSync(site, path.join(dir, "link"));
    expect([place(site), place(path.join(dir, "link"))]).toEqual([site, site]);
  });
  it("is the repo's main checkout, from a folder inside it or a worktree", () => {
    git(site, "init", "-q"); git(site, "commit", "-q", "--allow-empty", "-m", "a"); git(site, "worktree", "add", "-q", path.join(dir, "tree"));
    fs.mkdirSync(path.join(site, "a/b"), { recursive: true });
    expect([site, path.join(site, "a/b"), path.join(dir, "tree"), dir].map(p => place(p))).toEqual([site, site, site, dir]);
  });
  it("is the git folder kept elsewhere, whatever git's own variables say", () => {
    execFileSync("git", ["init", "-q", "--separate-git-dir", path.join(dir, "kept"), site]);
    const was = process.env.GIT_DIR;
    try { process.env.GIT_DIR = path.join(dir, "other/.git"); expect(place(site)).toBe(path.join(dir, "kept")); } finally { if (was === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = was; }
  });
});
