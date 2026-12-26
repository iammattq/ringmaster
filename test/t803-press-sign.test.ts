// T803: the check on a signed press (core/press-sign.mjs), with passkeys made here.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEYS_FILE, MISSES, PRESSES, addPress, cardHash, checkPress, enforced, onlyMainMerged, pressKeys, pressPayload, questionHash, signedPress, spent, pressRows, titleOf, verifySigned } from "../core/press-sign.mjs";
import { keyFile, passkey } from "./helpers/passkey";

let dir: string, p: { project: string; data: string; state: string };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t803-"));
  p = { project: path.join(dir, "site"), data: path.join(dir, "data"), state: path.join(dir, "state") };
  for (const d of Object.values(p)) fs.mkdirSync(d);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const question = { id: "D-T9m", title: "Merge T9?", q: "It is ready.", options: ["Merge", "Hold"], branch: "feature/t9-x", asked: "2026-12-24T10:00:00.000Z" };
const line = { id: "D-T9m", words: "Merge", question: questionHash(question), branch: "feature/t9-x", head: HEAD };
const want = { id: "D-T9m", words: "Merge", item: question, branch: "feature/t9-x", head: HEAD.slice(0, 10) };
const registered = (key: ReturnType<typeof passkey>, cutover = {}) => pressKeys(keyFile(dir, { keys: [key.entry], cutover }));
/** A press as the board records it. */
const record = (signed: object | undefined, { ids = ["D-T9m"], status = "accepted", press = crypto.randomUUID(), kind = "answer" } = {}) =>
  fs.appendFileSync(path.join(p.data, PRESSES), [{ press, kind, ids, status: "received", ...(signed ? { signed } : {}) }, { press, kind, ids, status }].map(r => JSON.stringify(r) + "\n").join(""));
const payload = (items: object[] = [line], project = p.project) => pressPayload({ project, items });

describe("the key file", () => {
  it("is at a fixed path that no environment variable moves", () => {
    expect(KEYS_FILE).toBe("/etc/ringmaster/press-keys.json");
    // the only variables it reads by name are git's own, for the repo a command works on
    expect(fs.readFileSync(path.join(__dirname, "../core/press-sign.mjs"), "utf8").match(/process\.env(\.\w+|\[.*?\])/g)).toEqual(["process.env.GIT_DIR", "process.env.GIT_COMMON_DIR"]);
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
  it("isn't used half: no JSON, no keys, a key it can't read, another site's address, a bad cut-over", () => {
    const k = passkey().entry;
    for (const v of ["{", { keys: [] }, { keys: [k, { ...k, publicKey: "AAAA" }] }, { keys: [{ ...k, alg: -8 }] }, { keys: [{ ...k, origin: "http://evil.example" }] }, { keys: [k], cutover: { site: "soon" } }])
      expect(pressKeys(keyFile(dir, v)).state).toBe("bad");
  });
  it("an RSA key is refused", () => {
    const { publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    expect(pressKeys(keyFile(dir, { keys: [{ ...passkey().entry, publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64url") }] })).state).toBe("bad");
  });
});

describe("one signature", () => {
  it.each(["ES256", "EdDSA"] as const)("%s signs, and nothing in it can be changed", (alg) => {
    const key = passkey(alg), keys = registered(key), text = payload(), signed = key.sign(text);
    expect(verifySigned(signed, keys)).toMatchObject({ ok: true, payload: { items: [line] } });
    expect(verifySigned({ ...signed, payload: text.replace("Merge", "Merge!") }, keys).ok).toBe(false);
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

describe("a press on the record", () => {
  it("stands for its own question, words, branch and commit, and no other", () => {
    const key = passkey(), keys = registered(key);
    record(key.sign(payload()));
    expect(signedPress(p, want, keys).ok).toBe(true);
    for (const other of [{ id: "D-T8m" }, { words: "Hold" }, { item: { ...question, q: "Something else." } }, { item: { ...question, asked: "2026-12-25T10:00:00.000Z" } }, { branch: "feature/t8-y" }, { head: "f".repeat(40) }])
      expect(signedPress(p, { ...want, ...other }, keys).ok, JSON.stringify(other)).toBe(false);
    expect(signedPress({ ...p, project: path.join(dir, "other") }, want, keys)).toMatchObject({ ok: false, why: expect.stringContaining("another project") });
  });
  it("a run item's commands are part of its question, and a rule's words of what was signed for one", () => {
    expect(questionHash({ id: "P-1", commands: ["rm a"] })).not.toBe(questionHash({ id: "P-1", commands: ["rm b"] }));
    expect(questionHash({ id: "P-1", member: "eng1" })).not.toBe(questionHash({ id: "P-1", member: "eng2" }));
    const key = passkey(), keys = registered(key);
    record(key.sign(payload([{ ...line, rule: "a" }])));
    expect(signedPress(p, { ...want, rule: "a" }, keys).ok).toBe(true);
    expect(signedPress(p, { ...want, rule: "b" }, keys)).toEqual({ ok: false, why: "other words for the rule were signed" });
  });
  it("the project is the folder itself, whatever link its path goes through", () => {
    const key = passkey(), link = path.join(dir, "link");
    fs.symlinkSync(p.project, link);
    const keys = registered(key, { [link]: "2026-01-01T00:00:00Z" });
    expect(enforced(keys, p.project)).toBe(true);
    expect(enforced(registered(key, { [p.project]: "2026-01-01T00:00:00Z" }), link)).toBe(true);
    record(key.sign(payload([line], link)));
    expect(signedPress(p, want, keys).ok).toBe(true);
  });
  it("and the repo's main checkout, from a folder inside it or a worktree", () => {
    const git = (...a: string[]) => execFileSync("git", ["-C", p.project, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "ignore" });
    git("init", "-q"); git("commit", "-q", "--allow-empty", "-m", "a"); git("worktree", "add", "-q", path.join(dir, "tree"));
    const inside = path.join(p.project, "a/b"), keys = registered(passkey(), { [p.project]: "2026-01-01T00:00:00Z" });
    fs.mkdirSync(inside, { recursive: true });
    for (const at of [p.project, inside, path.join(dir, "tree")]) expect(enforced(keys, at), at).toBe(true);
    expect(enforced(keys, p.data)).toBe(false);
    // two names for it, each with a time: the earliest holds, whichever comes first
    for (const [first, second] of [["2099-01-01T00:00:00Z", "2026-01-01T00:00:00Z"], ["2026-01-01T00:00:00Z", "2099-01-01T00:00:00Z"]])
      expect(enforced(registered(passkey(), { [inside]: first, [p.project]: second }), p.project)).toBe(true);
  });
  it("and a repo whose git folder is kept elsewhere, whatever git's own variables say", () => {
    execFileSync("git", ["init", "-q", "--separate-git-dir", path.join(dir, "kept"), p.project]);
    execFileSync("git", ["init", "-q", p.data]);
    const inside = path.join(p.project, "a/b"), keys = registered(passkey(), { [p.project]: "2026-01-01T00:00:00Z" });
    fs.mkdirSync(inside, { recursive: true });
    for (const at of [p.project, inside]) expect(enforced(keys, at), at).toBe(true);
    expect(enforced(keys, p.data)).toBe(false);
    const was = process.env.GIT_DIR;
    try {
      // another repo named doesn't lift it, and naming this one from elsewhere doesn't either
      process.env.GIT_DIR = path.join(p.data, ".git"); expect(enforced(keys, p.project)).toBe(true);
      process.env.GIT_DIR = path.join(dir, "kept"); expect(enforced(keys, p.data)).toBe(true);
    } finally { if (was === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = was; }
  });
  it("a cleared question's title is the one that was signed, as decided.md keeps it, and says when", () => {
    const key = passkey(), keys = registered(key), at = "2026-12-24T10:00:00.000Z";
    record(key.sign(pressPayload({ project: p.project, items: [{ ...line, title: titleOf({ title: "Go  past — the floor?" }) }], at })));
    const cleared = { id: "D-T9m", words: "Merge" };
    expect(signedPress(p, { ...cleared, title: "Go past - the floor?" }, keys)).toMatchObject({ ok: true, at });
    expect(signedPress(p, { ...cleared, title: "Go past the wall?" }, keys)).toEqual({ ok: false, why: "the question was signed under another title" });
  });
  it("the record is read and written only as a plain file of its own", () => {
    const at = path.join(p.data, PRESSES), other = path.join(dir, "elsewhere");
    addPress(p.data, { press: "1" }); expect(pressRows(p.data)).toEqual([{ press: "1" }]);
    fs.renameSync(at, other); fs.symlinkSync(other, at);
    expect(() => pressRows(p.data)).toThrow(/ELOOP/);
    expect(() => addPress(p.data, { press: "2" })).toThrow(/ELOOP/);
    expect(fs.readFileSync(other, "utf8")).toBe('{"press":"1"}\n');
    fs.rmSync(at); fs.linkSync(other, at);
    expect(() => pressRows(p.data)).toThrow("has another name too");
    expect(() => addPress(p.data, { press: "2" })).toThrow("has another name too");
    expect(fs.readFileSync(other, "utf8")).toBe('{"press":"1"}\n');
    fs.rmSync(at); execFileSync("mkfifo", [at]);
    expect(() => pressRows(p.data)).toThrow("isn't a plain file");
    expect(() => addPress(p.data, { press: "2" })).toThrow(/ENXIO/);
  });
  it("a later press on the same item takes its place, signed or not; a refused one doesn't", () => {
    const key = passkey(), keys = registered(key);
    record(key.sign(payload()));
    record(undefined, { status: "refused" });
    expect(signedPress(p, want, keys).ok).toBe(true);
    record(undefined);
    expect(signedPress(p, want, keys)).toMatchObject({ ok: false, why: "it isn't signed" });
  });
  it("an old signature copied onto a later row doesn't undo a Hold", () => {
    const key = passkey(), keys = registered(key), signed = key.sign(payload());
    record(signed); record(undefined); record(signed);
    expect(signedPress(p, want, keys)).toEqual({ ok: false, why: "its one-time number was used before" });
  });
  it("a cleared question's press is the newest one by then", () => {
    const key = passkey(), keys = registered(key);
    const row = (at: string, signed?: object) => fs.appendFileSync(path.join(p.data, PRESSES), JSON.stringify({ at, press: crypto.randomUUID(), kind: "answer", ids: ["D-T9m"], status: "received", ...(signed ? { signed } : {}) }) + "\n");
    row("2026-12-24T10:01:00.000Z", key.sign(payload())); row("2026-12-24T12:00:00.000Z");
    expect(signedPress(p, { ...want, until: "2026-12-24T11:00:00.000Z" }, keys).ok).toBe(true);
    expect(signedPress(p, { ...want, until: "2026-12-24T13:00:00.000Z" }, keys).ok).toBe(false);
    expect(signedPress(p, { ...want, until: "2026-12-24T09:00:00.000Z" }, keys).ok).toBe(false);
  });
  it("a commit past the signed one counts only when it carries", () => {
    const key = passkey(), keys = registered(key), later = "f".repeat(40);
    record(key.sign(payload()));
    expect(signedPress(p, { ...want, head: later, carries: () => true }, keys).ok).toBe(true);
    expect(signedPress(p, { ...want, head: later, carries: () => false }, keys).ok).toBe(false);
    // a name in place of the commit can be moved, so nothing carries from it
    record(key.sign(payload([{ ...line, head: "feature/t9-x" }])));
    expect(signedPress(p, { ...want, head: later, carries: () => true }, keys).ok).toBe(false);
  });
  it("what the question replaces is signed, and is the one it is read as the answer to", () => {
    const key = passkey(), keys = registered(key), newer = { ...question, supersedes: "D-T8m" };
    record(key.sign(payload([{ ...line, question: questionHash(newer), supersedes: ["D-T7m", "D-T8m"] }])));
    expect(signedPress(p, { ...want, item: newer }, keys).ok).toBe(true);
    expect(signedPress(p, { ...want, item: { ...newer, supersedes: "D-T6m" } }, keys).ok).toBe(false);
    for (const supersedes of [["D-T8m"], ["D-T7m", "D-T8m"], []]) expect(signedPress(p, { ...want, item: undefined, supersedes }, keys).ok).toBe(true);
    // every step on the way is signed, not only the last one
    for (const item of [undefined, newer]) expect(signedPress(p, { ...want, item, supersedes: ["D-T6m", "D-T8m"] }, keys)).toEqual({ ok: false, why: "it wasn't signed as replacing D-T6m" });
    record(key.sign(payload()));
    expect(signedPress(p, { ...want, supersedes: ["D-T8m"] }, keys).ok).toBe(false);
  });
  it("a pick is for the card as it read, and a new card's for its words and worker", () => {
    const key = passkey(), keys = registered(key), card = { id: "T9", text: "Fix the rim" };
    record(key.sign(payload([{ ...line, card: cardHash(card) }])));
    expect(signedPress(p, { ...want, card }, keys).ok).toBe(true);
    expect(signedPress(p, { ...want, card: { ...card, text: "Fix it all" } }, keys).ok).toBe(false);
    record(key.sign(payload([{ task: true, words: "New thing", pick: { agent: "codex" } }])), { ids: [], kind: "task" });
    expect(signedPress(p, { task: { text: "New thing", pick: { agent: "codex" } } }, keys).ok).toBe(true);
    expect(signedPress(p, { task: { text: "New thing", pick: { agent: "claude", model: "fable" } } }, keys).ok).toBe(false);
  });
  it("a one-time number is spent once it is on the record", () => {
    const key = passkey(), signed = key.sign(payload());
    const { nonce } = JSON.parse(signed.payload);
    expect(spent(pressRows(p.data), nonce)).toBe(false);
    record(signed);
    expect(spent(pressRows(p.data), nonce)).toBe(true);
  });
});

describe("what a reader is told", () => {
  const misses = () => { try { return fs.readFileSync(path.join(p.state, MISSES), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  const day = 24 * 3600_000, now = Date.parse("2027-01-10T12:00:00Z");
  it("no key file: nothing is asked for and nothing is logged", () => {
    expect(checkPress("merge", p, want, { keys: { state: "none" } })).toEqual({ ok: true, signed: false, why: "" });
    expect(misses()).toEqual([]);
  });
  it("the trial lets a miss through and logs it once, naming the reader and the item", () => {
    const keys = registered(passkey());
    for (let i = 0; i < 3; i++) expect(checkPress("merge", p, want, { keys, now })).toMatchObject({ ok: true, signed: false });
    expect(misses()).toMatchObject([{ reader: "merge", id: "D-T9m", refused: false, why: "the board has no press for it" }]);
  });
  it("a misses file that is a link, or not a file, is neither read nor added to, and nothing waits on it", () => {
    const keys = registered(passkey()), file = path.join(p.state, MISSES), other = path.join(dir, "other.txt");
    fs.mkdirSync(p.state, { recursive: true }); fs.writeFileSync(other, "");
    for (const make of [() => fs.symlinkSync(other, file), () => execFileSync("mkfifo", [file]), () => fs.linkSync(other, file)]) {
      make();
      expect(checkPress("merge", p, want, { keys, now })).toMatchObject({ ok: true, signed: false });
      expect(fs.readFileSync(other, "utf8")).toBe("");
      fs.rmSync(file);
    }
  });
  it("past the project's cut-over a miss is refused, by the clock and not the press's own date", () => {
    const key = passkey(), at = new Date(now).toISOString(), keys = registered(key, { [p.project]: at });
    expect(enforced(keys, p.project, now - 1)).toBe(false);
    expect(enforced(keys, path.join(dir, "other"), now + day)).toBe(false);
    record(undefined);
    expect(checkPress("merge", p, want, { keys, now: now - 1 }).ok).toBe(true);
    expect(checkPress("merge", p, want, { keys, now })).toMatchObject({ ok: false, why: expect.stringContaining("D-T9m") });
    record(key.sign(pressPayload({ project: p.project, items: [line], at: "2020-01-01T00:00:00Z" })));
    expect(checkPress("merge", p, want, { keys, now })).toEqual({ ok: true, signed: true, why: "", at: "2020-01-01T00:00:00Z" });
  });
  it("a key file that can't be trusted refuses, and says why", () => {
    const keys = pressKeys(keyFile(dir, { keys: [passkey().entry] }, 0o666));
    expect(checkPress("merge", p, want, { keys })).toMatchObject({ ok: false, why: expect.stringContaining("written by others") });
  });
});

describe("what an approval carries over", () => {
  it("merges of main git makes by itself; no other commit, no conflict settled by hand, no other branch", () => {
    const root = p.project, git = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const commit = (f: string, text: string) => { fs.writeFileSync(path.join(root, f), text); git("add", "."); git("commit", "-qm", f + text); return git("rev-parse", "HEAD"); };
    git("init", "-qb", "main"); commit("a", "1\n");
    git("checkout", "-qb", "work"); const signed = commit("b", "1\n");
    git("checkout", "-q", "main"); commit("c", "1\n");
    git("checkout", "-q", "work"); git("merge", "-q", "--no-edit", "main");
    const merged = git("rev-parse", "HEAD");
    expect(onlyMainMerged(root, signed, signed)).toBe(true);
    // git before 2.38 (the PC's) can't say what a merge should be, so nothing carries there.
    const [major, minor] = git("--version").match(/\d+/g)!.map(Number), able = major > 2 || minor >= 38;
    expect(onlyMainMerged(root, signed, merged)).toBe(able);
    // slipped into the merge itself
    fs.writeFileSync(path.join(root, "b"), "2\n"); git("add", "."); git("commit", "-q", "--amend", "--no-edit");
    expect(onlyMainMerged(root, signed, git("rev-parse", "HEAD"))).toBe(false);
    git("reset", "-q", "--hard", merged);
    expect(onlyMainMerged(root, signed, commit("d", "1\n"))).toBe(false);
    git("reset", "-q", "--hard", merged);
    git("checkout", "-qb", "side", "main"); commit("e", "1\n");
    git("checkout", "-q", "work"); git("merge", "-q", "--no-edit", "side");
    expect(onlyMainMerged(root, signed, git("rev-parse", "HEAD"))).toBe(false);
    expect(onlyMainMerged(root, merged, signed)).toBe(false);
    // a branch named like a commit's id isn't that commit; a commit's own shortened id is
    git("branch", "abcdef1", signed);
    expect(onlyMainMerged(root, "abcdef1", signed)).toBe(false);
    expect(onlyMainMerged(root, signed.slice(0, 10), signed)).toBe(true);
  });
});
