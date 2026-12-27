// T1069: after a folder is added, Save my files lists what isn't in Git yet and saves exactly that. The page's half is
// test/t1069-save-page.test.ts. Everything runs with a home, a Git and a board of its own.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveFiles, secretIn, secretName } from "../core/setup/save.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: string | Buffer | object) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 2)); };
/** A key's shape, put together here so that no file of this repo holds one. */
const TOKEN = "gh" + "p_" + "a1B2".repeat(10);

let dir: string, at: string, log: string[];
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: dir + "/home", GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).trim();
const start = (to: string) => { fs.mkdirSync(to, { recursive: true }); git(to, "init", "-q", "-b", "main"); git(to, "commit", "-q", "--allow-empty", "-m", "Start the project"); return to; };
const file = (f: string, v: string | Buffer = f) => put(`${at}/${f}`, v);
const big = (f: string, size: number) => { file(f, ""); fs.truncateSync(`${at}/${f}`, size); };
/** Any reply, loosely: each test looks at what it is about. */
const save = (press?: object): Promise<any> => saveFiles(at, press as any, { env: env(), log: (l: string) => log.push(l) });
const inHead = () => execFileSync("git", ["-C", at, "ls-tree", "-r", "-z", "--name-only", "HEAD"], { env: env(), encoding: "utf8" }).split("\0").filter(Boolean).sort();
const commits = () => Number(git(at, "rev-list", "--count", "HEAD"));
/** All that a list could have changed: the files, and Git's own but for nothing. */
const all = () => fs.readdirSync(at, { recursive: true }).map(String).sort().map((f) => { const s = fs.lstatSync(`${at}/${f}`); return `${f} ${s.size} ${s.mtimeMs}`; });

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t1069-")));
  for (const d of ["home", "sessions", "template", "tmp"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  put(dir + "/gitconfig", "[user]\n\tname = Sam\n\temail = sam@example.com\n");
  log = [];
  at = start(dir + "/home/Projects/notes");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("the list", () => {
  it("has each folder's files and size, and changes nothing", async () => {
    file("a.txt", "12345"); file("docs/one.md", "123"); file("docs/deep/two.md", "1234"); file("skip/x.log", "x"); file(".gitignore", "skip/\n");
    file("staged.txt", "s"); git(at, "add", "staged.txt");
    const before = all();
    const r = await save();
    expect(r).toMatchObject({ ok: true, files: 5, size: 19, gone: 0, points: [], not: [] });
    expect(r.folders).toEqual([{ folder: "", files: 3, size: 12 }, { folder: "docs", files: 2, size: 7 }]);
    expect(all()).toEqual(before);
    expect(git(at, "status", "--porcelain", "staged.txt")).toBe("A  staged.txt");
  });

  it("is what the commit holds, whatever a file is called", async () => {
    const odd = ["with space.txt", "it's \"quoted\".txt", "-rf", "--all", ":(top)x", "star*.txt", "[a].txt", "back\\slash", "line\nbreak", "café.txt", " lead", "trail ", "#hash", "!bang", "$(touch no)", "`x`"];
    for (const f of odd) file(f, "x");
    fs.writeFileSync(Buffer.concat([Buffer.from(at + "/"), Buffer.from([0x66, 0xff, 0x2e])]), "x"); // not UTF-8
    const r = await save();
    expect(r.files).toBe(odd.length + 1);
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: odd.length + 1, gone: 0 }, out: [], ignored: false });
    expect(git(at, "log", "-1", "--format=%an <%ae> %s")).toBe("Sam <sam@example.com> Add my files");
    expect(inHead().filter((f) => !f.includes("\u{fffd}"))).toEqual([...odd].sort());
    expect(git(at, "status", "--porcelain")).toBe("");
    expect(commits()).toBe(2);
    // nothing left, so nothing to save: never an empty commit
    const none = await save();
    expect(none).toMatchObject({ files: 0, gone: 0 });
    expect(await save({ seen: none.seen })).toMatchObject({ ok: true, saved: { files: 0 } });
    expect(commits()).toBe(2);
  });

  it("takes changes and deletions of files saved before", async () => {
    file("a.txt", "1"); file("b.txt", "1"); file("c", "1"); git(at, "add", "."); git(at, "commit", "-qm", "x");
    file("a.txt", "two"); fs.rmSync(at + "/b.txt"); fs.rmSync(at + "/c"); file("c/in.txt", "x"); file("c/.env", "x");
    const r = await save();
    expect(r).toMatchObject({ files: 3, gone: 2 });
    expect(await save({ seen: r.seen })).toMatchObject({ saved: { files: 2, gone: 2 }, out: ["c/.env"] });
    expect(inHead()).toEqual([".gitignore", "a.txt", "c/in.txt"]);
    expect(git(at, "status", "--porcelain")).toBe("");
  });

  it("names a repo inside, a link out and what can't be read, and saves none of them", async () => {
    start(at + "/lib"); put(at + "/lib/x.js", "x");
    git(at, "init", "-q", "--bare", "store/kept.git");
    put(dir + "/outside.txt", "secret words");
    fs.symlinkSync(dir + "/outside.txt", at + "/way"); fs.symlinkSync(dir + "/home", at + "/homeway"); fs.symlinkSync("../../../none", at + "/broken");
    file("a.txt"); fs.symlinkSync("a.txt", at + "/same"); file("shut.txt"); fs.chmodSync(at + "/shut.txt", 0); file("closed/x"); fs.chmodSync(at + "/closed", 0);
    const r = await save();
    fs.chmodSync(at + "/closed", 0o755);
    const link = "it’s a link to something outside this folder", own = "it’s a Git repo of its own", cant = "it can’t be read";
    expect([...r.not].sort((a: any, b: any) => (a.name < b.name ? -1 : 1))).toEqual([{ name: "broken", why: link }, { name: "closed", why: cant }, { name: "homeway", why: link }, { name: "lib", why: own }, { name: "shut.txt", why: cant }, { name: "store/kept.git", why: own }, { name: "way", why: link }]);
    fs.chmodSync(at + "/closed", 0);
    await save({ seen: (await save()).seen });
    fs.chmodSync(at + "/closed", 0o755);
    expect(inHead()).toEqual(["a.txt", "same"]);
  });
});

describe("a likely secret", () => {
  it("is known by its name", () => {
    for (const f of [".env", ".env.local", "api/.ENV", "prod.env", ".envrc", "id_rsa", "id_ed25519", "x.pem", "a.p12", "server.key", "credentials", "credentials.json", "google-credentials.json", "client_secret_12.json", "service-account.json", "secrets.yml", ".netrc", ".git-credentials", ".docker/config.json", "prod.tfvars"]) expect(secretName(f), f).not.toBe("");
    for (const f of [".env.example", ".env.sample", ".env.template", "id_rsa.pub", "environment.ts", "keyboard.js", "config.json", "secretary.md", "README.md", "credentials.ts"]) expect(secretName(f), f).toBe("");
  });

  it("is known by what is in it, deep in a long line too", () => {
    expect(secretIn(`a\nb = "${TOKEN}"\nc`)).toBe("GitHub token");
    expect(secretIn("x".repeat(30_000) + " " + TOKEN + " " + "y".repeat(30_000))).toBe("GitHub token");
    for (let n = 2900; n < 4200; n += 37) expect(secretIn(" ".repeat(n) + TOKEN + " z".repeat(9000)), String(n)).toBe("GitHub token");
    expect(secretIn("a line of words\n".repeat(20_000) + "key: " + TOKEN)).toBe("GitHub token");
    expect(secretIn("const password = 'changeme'\n".repeat(9000))).toBe("");
  });

  it("is looked for in a time that grows with a line's length and no faster, however slow the computer", () => {
    // processor time, the best of five: a line four times as long takes about 4 times the work, and 17 if it were searched whole
    const work = (n: number) => { const t = process.cpuUsage(); secretIn("a.b+c-".repeat(n)); secretIn("abc123".repeat(n)); const { user, system } = process.cpuUsage(t); return user + system; };
    const one: number[] = [], four: number[] = [];
    for (let i = 0; i < 5; i++) { one.push(work(5000)); four.push(work(20_000)); }
    expect(Math.min(...four) / Math.min(...one)).toBeLessThan(8);
  });

  it("is left out unless it's turned back on, and what's in it is said nowhere", async () => {
    file(".env", `API_TOKEN=${TOKEN}\n`); file("src/config.js", `const t = "${TOKEN}";`); file("wide.txt", Buffer.from("\ufeff" + `t = "${TOKEN}"`, "utf16le")); file("a.txt"); file(".gitignore", "dist"); // no last line break
    file("slides.key", Buffer.from("PK\u0003\u0004\0\0"));
    const r = await save();
    expect(r.points.map((p: any) => [p.name, p.secret, p.why])).toEqual([[".env", true, "it has what looks like a GitHub token"], ["src/config.js", true, "it has what looks like a GitHub token"], ["wide.txt", true, "it has what looks like a GitHub token"]]);
    const done = await save({ seen: r.seen, take: [r.points[1].i] });
    expect(done).toMatchObject({ ok: true, saved: { files: 4 }, out: [".env", "wide.txt"], ignored: true });
    expect(inHead()).toEqual([".gitignore", "a.txt", "slides.key", "src/config.js"]);
    expect(fs.readFileSync(at + "/.gitignore", "utf8")).toBe("dist\n# Left out when Ringmaster saved your files\n/.env\n/wide.txt\n");
    expect(git(at, "status", "--porcelain")).toBe("");
    expect(JSON.stringify([r, done, log])).not.toContain(TOKEN.slice(4, 20));
    expect((await save()).points).toEqual([]);
  });

  it("is left out under any name, and only that file", async () => {
    const odd = ["a b.env", "[x]*.env", "what?.env", "back\\slash.env", "#x.env", "!x.env", "new\nline.env", "end .env"];
    for (const f of odd) file(f, "x");
    file("other/a b.env.txt", "x"); file("x.env.txt", "x");
    const r = await save();
    expect((await save({ seen: r.seen })).still).toBeUndefined();
    expect(inHead()).toEqual([".gitignore", "other/a b.env.txt", "x.env.txt"]);
    expect(await save()).toMatchObject({ files: 0, points: [] });
  });

  it("says when another .gitignore brings it back, and that one saved before is still followed", async () => {
    file("in/.gitignore", "!.env\n"); file("in/.env", "x"); file("old.env", "1"); git(at, "add", "old.env"); git(at, "commit", "-qm", "x"); file("old.env", "22");
    const r = await save();
    expect(r.points).toMatchObject([{ name: "in/.env" }, { name: "old.env", tracked: true }]);
    expect(await save({ seen: r.seen })).toMatchObject({ out: ["in/.env", "old.env"], before: ["old.env"], still: ["in/.env"] });
    expect(git(at, "show", "HEAD:old.env")).toBe("1");
    expect(fs.readFileSync(at + "/.gitignore", "utf8")).not.toContain("old.env");
  });

  it("goes in a .gitignore that leaves itself out, without saving that one", async () => {
    file(".gitignore", ".gitignore\n"); file(".env", "x"); file("a.txt");
    const r = await save();
    expect(r.files).toBe(2);
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 1 }, out: [".env"] });
    expect(inHead().filter((f) => !f.startsWith(".ringmaster/"))).toEqual(["a.txt"]);
    expect(git(at, "status", "--porcelain")).toBe("");
  });

  it("is left out and counted past the most that are shown", async () => {
    for (let i = 0; i < 203; i++) file(`k/${i}.pem`, "12345");
    file("a.txt", "1");
    const r = await save();
    expect(r).toMatchObject({ files: 204, morePoints: 3, moreSize: 15 });
    expect(r.points).toHaveLength(200);
    expect(await save({ seen: r.seen })).toMatchObject({ saved: { files: 1 } });
  });

  it("never has a .gitignore that is a link written through", async () => {
    put(dir + "/theirs", "x\n"); file(".env", "x"); file("a.txt"); fs.linkSync(dir + "/theirs", at + "/.gitignore");
    const r = await save();
    expect(await save({ seen: r.seen })).toMatchObject({ ok: false, error: expect.stringContaining(".gitignore is a link") });
    expect(fs.readFileSync(dir + "/theirs", "utf8")).toBe("x\n");
    expect(commits()).toBe(1);
  });
});

it("points out very big files, saved unless they're left out; one over what GitHub takes only when it's put back in", async () => {
  big("cut.mov", 55e6); big("film.mov", 60e6); big("raw.bin", 101 * 2 ** 20); big("scan.tif", 102 * 2 ** 20); file("a.txt");
  const r = await save(), why = "it’s over 100 MB, the most GitHub takes. Saved, it would stop this project going on GitHub, even if deleted later";
  expect(r.points).toMatchObject([{ name: "cut.mov", large: true, why: "it’s very big" }, { name: "film.mov", size: 60e6, large: true }, { name: "raw.bin", large: true, tooLarge: true, why }, { name: "scan.tif", tooLarge: true, why }]);
  const [cut, , raw, scan] = r.points.map((p: any) => p.i);
  // each list says only what isn't as it starts: the other way round changes nothing
  expect(await save({ seen: r.seen, take: [scan, cut], leave: [cut, raw, scan, 0, 99, "x"] })).toMatchObject({ out: ["cut.mov", "raw.bin"], saved: { files: 3 } });
  expect(inHead()).toEqual([".gitignore", "a.txt", "film.mov", "scan.tif"]);
}, 60_000);

it("leaves out a file over what GitHub takes past the most that are shown, and says how many", async () => {
  for (let i = 0; i < 201; i++) big(`raw/${i}.bin`, 101 * 2 ** 20);
  file("a.txt");
  const r = await save();
  expect(r).toMatchObject({ files: 202, morePoints: 1, moreSize: 101 * 2 ** 20 });
  expect(await save({ seen: r.seen })).toMatchObject({ saved: { files: 1 } });
}, 60_000);

it("goes by what Git keeps of a file in Git LFS, not by its size here", async () => {
  put(dir + "/clean", `#!/bin/sh\ncat > /dev/null\nprintf 'version https://git-lfs.github.com/spec/v1\\noid sha256:${"a".repeat(64)}\\nsize 9\\n'\n`); fs.chmodSync(dir + "/clean", 0o755);
  file(".gitattributes", "*.mov filter=lfs\n"); big("film.mov", 101 * 2 ** 20);
  expect((await save()).points).toMatchObject([{ name: "film.mov", tooLarge: true }]); // with no LFS here Git keeps all of it
  git(at, "config", "--global", "filter.lfs.clean", dir + "/clean");
  const r = await save();
  expect(r).toMatchObject({ files: 2, points: [], not: [] });
  expect(await save({ seen: r.seen })).toMatchObject({ saved: { files: 2 }, out: [] });
  expect(git(at, "show", "HEAD:film.mov")).toContain("git-lfs.github.com");
}, 60_000);

describe("a save", () => {
  it("lists again when anything changed since", async () => {
    file("a.txt", "1"); file("b.txt", "1");
    const changes: [string, () => void][] = [
      ["new", () => file("new.txt")], ["edited", () => file("a.txt", "2")], ["gone", () => fs.rmSync(at + "/b.txt")], ["mode", () => fs.chmodSync(at + "/a.txt", 0o755)],
      ["swapped", () => { fs.rmSync(at + "/a.txt"); fs.symlinkSync("new.txt", at + "/a.txt"); }], ["commit", () => { git(at, "commit", "-q", "--allow-empty", "-m", "theirs"); }],
    ];
    for (const [what, change] of changes) {
      const was = await save(), n = commits();
      change();
      const now = commits(), r = await save({ seen: was.seen });
      expect(r, what).toMatchObject({ ok: true, changed: true, files: expect.any(Number) });
      expect(r.seen, what).not.toBe(was.seen);
      expect(commits(), what).toBe(now);
      expect(now - n, what).toBe(what === "commit" ? 1 : 0);
    }
    for (const seen of [null, "", 3, {}]) expect(await save({ seen }), String(seen)).toMatchObject({ changed: true });
  });

  it("says what to do when Git doesn't know the person, and leaves everything as it was", async () => {
    put(dir + "/gitconfig", ""); file(".env", "x"); file("a.txt");
    const before = all(), r = await save();
    expect(await save({ seen: r.seen })).toEqual({ ok: false, error: expect.stringContaining("Git doesn’t know your name and email"), command: expect.stringContaining("git config --global user.name") });
    expect(all().filter((f) => !f.startsWith(".git"))).toEqual(before.filter((f) => !f.startsWith(".git")));
    // known in this repo alone will do
    git(at, "config", "user.name", "Ada"); git(at, "config", "user.email", "ada@example.com");
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 1 } });
    expect(git(at, "log", "-1", "--format=%an")).toBe("Ada");
  });

  it("says when .gitignore was all there was to save", async () => {
    file(".env", "x");
    const r = await save();
    expect(await save({ seen: r.seen })).toMatchObject({ saved: { files: 0, gone: 0, ignore: true }, out: [".env"], ignored: true });
    expect(inHead()).toEqual([".gitignore"]);
    // one that leaves itself out isn't saved, so there's no commit, nor an empty first one
    at = dir + "/home/Projects/fresh"; fs.mkdirSync(at); git(at, "init", "-q", "-b", "main"); file(".gitignore", ".gitignore\n"); file(".env", "x");
    const none = await save({ seen: (await save()).seen });
    expect(none).toMatchObject({ ok: true, saved: { files: 0 }, out: [".env"] });
    expect(none.saved).not.toHaveProperty("ignore");
    expect(git(at, "for-each-ref")).toBe("");
  });

  it("names what is only staged, and leaves it staged", async () => {
    const sub = start(dir + "/home/src");
    at = dir + "/home/Projects/fresh"; fs.mkdirSync(at); git(at, "init", "-q", "-b", "main");
    file("only.txt", "the one copy"); file("deep/way in.txt", "another"); file("private/key.txt", "abc"); file("a.txt", "1"); file("both.txt", "staged");
    git(at, "add", "."); git(at, "clone", "-q", sub, "lib"); git(at, "-c", "advice.addEmbeddedRepo=false", "add", "lib");
    fs.rmSync(at + "/only.txt"); fs.rmSync(at + "/deep", { recursive: true }); file("both.txt", "here");
    git(at, "config", "filter.crypt.clean", "rev"); file(".gitattributes", "private/** filter=crypt\n");
    const before = git(at, "ls-files", "-s"), staged = (f: string) => before.split("\n").find((l) => l.endsWith(`\t${f}`)), gone = "it’s staged in Git, but it isn’t in the folder any more. It stays staged";
    const r = await save();
    expect(r.files).toBe(3);
    expect([...r.not].sort((a: any, b: any) => (a.name < b.name ? -1 : 1))).toEqual([{ name: "deep/way in.txt", why: gone }, { name: "lib", why: "it’s a Git repo of its own" }, { name: "only.txt", why: gone }, { name: "private/key.txt", why: expect.stringContaining("doesn’t run that") }]);
    const done = await save({ seen: r.seen });
    expect(done).toMatchObject({ ok: true, saved: { files: 3 }, not: r.not });
    expect(inHead()).toEqual([".gitattributes", "a.txt", "both.txt"]);
    expect(git(at, "show", "HEAD:both.txt")).toBe("here");
    for (const f of ["only.txt", "deep/way in.txt", "private/key.txt", "lib"]) expect(git(at, "ls-files", "-s").split("\n"), f).toContain(staged(f));
    expect(git(at, "show", ":only.txt")).toBe("the one copy");
    // the same for a file saved before: neither its new version nor its deletion is lost or saved for them
    file("a.txt", "22"); git(at, "add", "a.txt"); file("a.txt", "1"); file("both.txt", "newer"); git(at, "add", "both.txt"); fs.rmSync(at + "/both.txt"); file("b.txt");
    const next = await save();
    expect(next).toMatchObject({ files: 1, gone: 0 });
    expect(next.not).toContainEqual({ name: "a.txt", why: "Git has another version of it staged. That stays staged" });
    expect(next.not).toContainEqual({ name: "both.txt", why: gone });
    expect(await save({ seen: next.seen })).toMatchObject({ saved: { files: 1, gone: 0 } });
    expect([git(at, "show", ":a.txt"), git(at, "show", ":both.txt"), git(at, "show", "HEAD:both.txt")]).toEqual(["22", "newer", "here"]);
    // two that can't both be in Git: nothing is saved, and nothing lost
    file("only.txt/in.txt", "x");
    const was = git(at, "rev-parse", "HEAD"), index = git(at, "ls-files", "-s");
    expect(await save({ seen: (await save()).seen })).toMatchObject({ ok: false, error: expect.stringContaining("Commit it or unstage it") });
    expect([git(at, "rev-parse", "HEAD"), git(at, "ls-files", "-s")]).toEqual([was, index]);
  });

  it("takes a folder that is a file or a link now as gone, and follows no link for it", async () => {
    file("one/a.txt"); file("two/a.txt"); file("three/a.txt"); git(at, "add", "."); git(at, "commit", "-qm", "x");
    put(dir + "/home/other/a.txt", TOKEN);
    for (const d of ["one", "two", "three"]) fs.rmSync(`${at}/${d}`, { recursive: true });
    file("one", "a file"); fs.symlinkSync(dir + "/home/other", at + "/two"); fs.symlinkSync("one", at + "/three");
    const r = await save();
    expect(r).toMatchObject({ ok: true, files: 2, gone: 3, points: [], not: [{ name: "two", why: "it’s a link to something outside this folder" }] });
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 2, gone: 3 } });
    expect(inHead()).toEqual(["one", "three"]);
    // only staged, it's the one copy: kept beside a link that isn't saved, and nothing is saved where Git can't have both
    file("four/a.txt", "the one copy"); git(at, "add", "four"); fs.rmSync(at + "/four", { recursive: true }); fs.symlinkSync(dir + "/home/other", at + "/four"); file("b.txt");
    const next = await save();
    expect(next).toMatchObject({ files: 1, points: [] });
    expect(next.not).toContainEqual({ name: "four/a.txt", why: expect.stringContaining("isn’t in the folder any more") });
    expect(await save({ seen: next.seen })).toMatchObject({ ok: true, saved: { files: 1 } });
    expect(git(at, "show", ":four/a.txt")).toBe("the one copy");
    fs.rmSync(at + "/four"); file("four", "a file");
    const was = git(at, "rev-parse", "HEAD"), index = git(at, "ls-files", "-s");
    expect(await save({ seen: (await save()).seen })).toMatchObject({ ok: false, error: expect.stringContaining("is a file or a link now") });
    expect([git(at, "rev-parse", "HEAD"), git(at, "ls-files", "-s")]).toEqual([was, index]);
    expect(log).toEqual([]);
  });

  it("leaves out of Git what was staged to come out of it", async () => {
    file(".env", "x"); file("was.txt"); file("gone.txt"); git(at, "add", "."); git(at, "commit", "-qm", "x");
    git(at, "rm", "-q", "--cached", ".env", "was.txt"); git(at, "rm", "-q", "gone.txt"); file("was.txt", "changed"); file(".gitignore", ".env\n");
    const r = await save(), why = "it’s staged to come out of Git, and stays in the folder. It stays staged";
    expect(r).toMatchObject({ files: 1, gone: 1, points: [], not: [{ name: ".env", why }, { name: "was.txt", why }] });
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 1, gone: 1 } });
    expect(git(at, "ls-files")).toBe(".gitignore");
    expect(inHead()).toEqual([".env", ".gitignore", "was.txt"]);
    // a repo whose index is missing has nothing staged
    fs.rmSync(at + "/.git/index"); file("new.txt");
    expect(await save()).toMatchObject({ files: 2, not: [] });
  });

  it("loses no staged version of a file that is left out", async () => {
    file(".env", "A=1"); git(at, "add", ".env"); file("a.txt");
    const same = await save({ seen: (await save()).seen });
    expect(same).toMatchObject({ ok: true, out: [".env"], saved: { files: 1 } });
    expect(git(at, "ls-files")).toBe(".gitignore\na.txt");
    fs.rmSync(at + "/.gitignore"); git(at, "add", "-f", ".env"); file(".env", "A=2"); file("b.txt");
    const was = git(at, "rev-parse", "HEAD"), index = git(at, "ls-files", "-s");
    expect(await save({ seen: (await save()).seen })).toMatchObject({ ok: false, error: "Git has another version of .env staged, and leaving the file out would lose that one. Commit it or unstage it, then save again" });
    expect([git(at, "rev-parse", "HEAD"), git(at, "ls-files", "-s"), fs.existsSync(at + "/.gitignore")]).toEqual([was, index, false]);
  });

  it("says rightly why a staged link stays staged", async () => {
    file("a.txt"); fs.symlinkSync("a.txt", at + "/to"); git(at, "add", "."); git(at, "commit", "-qm", "x");
    fs.rmSync(at + "/to"); fs.symlinkSync("b.txt", at + "/to"); git(at, "add", "to"); fs.rmSync(at + "/to"); fs.symlinkSync("a.txt", at + "/to"); file("b.txt");
    expect((await save()).not).toEqual([{ name: "to", why: "Git has another version of it staged. That stays staged" }]);
  });

  it("waits for a Git that is busy, or halfway through something, and undoes its .gitignore", async () => {
    file(".env", "x"); file("a.txt");
    const r = await save();
    put(at + "/.git/index.lock", "");
    expect(await save({ seen: r.seen })).toMatchObject({ ok: false, error: expect.stringContaining("Git is busy") });
    expect(fs.existsSync(at + "/.gitignore")).toBe(false);
    expect(fs.existsSync(at + "/.git/index.lock")).toBe(true); // not ours to take away
    fs.rmSync(at + "/.git/index.lock");
    put(at + "/.git/MERGE_HEAD", "x");
    expect(await save()).toMatchObject({ ok: false, error: expect.stringContaining("halfway through a merge") });
    fs.rmSync(at + "/.git/MERGE_HEAD");
    git(at, "checkout", "-q", "--detach");
    expect(await save()).toMatchObject({ ok: false, error: expect.stringContaining("isn’t on a branch") });
  });

  it("runs none of the repo's own commands, and works where it says", async () => {
    const ran = dir + "/ran", cmd = `touch ${ran}`, other = start(dir + "/home/other");
    for (const h of ["pre-commit", "post-commit", "post-index-change", "reference-transaction", "commit-msg", "prepare-commit-msg"]) {
      put(`${at}/.git/hooks/${h}`, `#!/bin/sh\n${cmd}\n`); fs.chmodSync(`${at}/.git/hooks/${h}`, 0o755);
      git(at, "config", `hook.mine-${h}.event`, h); git(at, "config", `hook.mine-${h}.command`, cmd);
    }
    git(at, "config", "core.fsmonitor", cmd); git(at, "config", "filter.x.clean", `${cmd}; cat`); git(at, "config", "filter.x.required", "true"); git(at, "config", "filter.y.process", cmd);
    fs.rmSync(ran, { force: true }); // git's own runs above may have
    git(dir, "config", "--file", at + "/.git/config", "core.worktree", other);
    file(".gitattributes", "*.txt filter=x\n*.md filter=y\n"); file("a.txt", "as it is"); file("b.md", "as it is");
    fs.rmSync(ran, { force: true });
    const r = await save();
    // as they are here isn't how the repo keeps them, so they're named and not saved
    const why = "this repo has a command that changes it first, such as encrypting it, and Ringmaster doesn’t run that";
    expect(r).toMatchObject({ ok: true, files: 1, not: [{ name: "a.txt", why }, { name: "b.md", why }] });
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 1 } });
    expect(inHead()).toEqual([".gitattributes"]);
    expect(fs.existsSync(ran)).toBe(false);
    expect(fs.readFileSync(at + "/a.txt", "utf8")).toBe("as it is");
  });

  it("runs no filter with an empty name, and refuses one whose name it can't pass on", async () => {
    const ran = dir + "/ran", filter = (name: string) => fs.appendFileSync(at + "/.git/config", Buffer.from(`[filter "${name}"]\n\tclean = touch ${ran}; cat\n`, "latin1"));
    const attributes = (name: string) => fs.writeFileSync(at + "/.gitattributes", Buffer.from(`* filter=${name}\n`, "latin1"));
    for (const name of ["", "x\xff"]) { // Git itself runs each, or this shows nothing
      filter(name); attributes(name); file("a.txt", name); git(at, "add", "a.txt");
      expect(fs.existsSync(ran), JSON.stringify(name)).toBe(true);
      fs.rmSync(ran); git(at, "reset", "-q"); fs.rmSync(ran, { force: true });
      const r = await save();
      if (name) expect(r).toEqual({ ok: false, error: expect.stringContaining("in a way Ringmaster can’t switch off") });
      else {
        expect(r).toMatchObject({ files: 0, not: [{ name: ".gitattributes" }, { name: "a.txt", why: expect.stringContaining("encrypting it") }] });
        expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 0 } });
      }
      expect(fs.existsSync(ran), JSON.stringify(name)).toBe(false);
    }
  });

  it("never saves as it is a file that the repo encrypts, one saved before too", async () => {
    git(at, "config", "filter.crypt.clean", "tr a-z b-za"); git(at, "config", "filter.crypt.smudge", "tr b-za a-z"); git(at, "config", "filter.crypt.required", "true");
    file(".gitattributes", "private/** filter=crypt\n"); file("private/old.txt", "abc"); git(at, "add", "."); git(at, "commit", "-qm", "x");
    expect(git(at, "show", "HEAD:private/old.txt")).toBe("bcd");
    fs.utimesSync(at + "/private/old.txt", 1, 1); // as in a folder that was copied: only its time isn't as saved
    file("private/new.txt", "def"); file("a.txt");
    const r = await save();
    expect(r).toMatchObject({ files: 1, not: [{ name: "private/new.txt" }, { name: "private/old.txt" }] });
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 1 } });
    expect(inHead()).toEqual([".gitattributes", "a.txt", "private/old.txt"]);
    expect(git(at, "show", "HEAD:private/old.txt")).toBe("bcd");
    for (let i = 0; i < 5; i++) file(`private/${i}.txt`);
    expect((await save()).not).toEqual([{ name: "7 files", why: expect.stringContaining("changes them first") }]);
    // the person's own, from their global settings, runs as ever
    for (const k of ["clean", "smudge", "required"]) git(at, "config", "--unset", `filter.crypt.${k}`);
    git(at, "config", "--global", "filter.crypt.clean", "tr a-z b-za");
    const own = await save();
    expect(own.not).toEqual([]);
    expect(await save({ seen: own.seen })).toMatchObject({ ok: true });
    expect(git(at, "show", "HEAD:private/new.txt")).toBe("efg");
  });

  it("starts no Git in a repo inside it, whatever the settings say", async () => {
    const src = start(dir + "/home/src"), sub = at + "/sub";
    put(src + "/f.txt", "1"); git(src, "add", "."); git(src, "commit", "-qm", "1"); put(src + "/f.txt", "22"); git(src, "commit", "-qam", "2");
    git(at, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", src, "sub"); git(at, "commit", "-qm", "sub");
    git(at, "config", "submodule.recurse", "true");
    git(sub, "checkout", "-q", "HEAD~1"); git(at, "add", "sub"); put(sub + "/f.txt", "333"); file("a.txt");
    // Git itself starts one there, or this shows nothing
    const trace = dir + "/trace", starts = () => (fs.readFileSync(trace, "utf8").match(/run_command:.*\bsub\b.*/g) ?? []).length;
    fs.copyFileSync(at + "/.git/index", dir + "/index");
    execFileSync("git", ["-C", at, "read-tree", "--reset", "HEAD"], { env: { ...env(), GIT_INDEX_FILE: dir + "/index", GIT_TRACE: trace }, stdio: "pipe" });
    expect(starts()).toBeGreaterThan(0);
    fs.rmSync(trace);
    const traced = (press?: object): Promise<any> => saveFiles(at, press as any, { env: { ...env(), GIT_TRACE: trace }, log: (l: string) => log.push(l) });
    const r = await traced();
    expect(r).toMatchObject({ ok: true, files: 1, not: [{ name: "sub", why: "it’s a Git repo of its own" }] });
    expect(await traced({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 1 } });
    expect(fs.readFileSync(trace, "utf8")).toContain("read-tree");
    expect(starts()).toBe(0);
    expect(fs.readFileSync(sub + "/f.txt", "utf8")).toBe("333");
  });

  it("refuses a repo that names a command for Git LFS, and not a person who does", async () => {
    file("a.txt");
    git(at, "config", "--global", "lfs.extension.mine.clean", "cat");
    expect(await save()).toMatchObject({ ok: true, files: 1 });
    for (const section of ["lfs", "LFS"]) for (const name of ["extension.x", "Extension.x"]) {
      const was = fs.readFileSync(at + "/.git/config");
      fs.appendFileSync(at + "/.git/config", `[${section} "${name}"]\n\tclean = touch ${dir}/ran\n`);
      expect(await save(), `${section} ${name}`).toEqual({ ok: false, error: expect.stringContaining("a command for Git LFS to run") });
      fs.writeFileSync(at + "/.git/config", was);
    }
  });

  it("writes nothing outside the folder through a link in the repo's own files", async () => {
    file("a.txt");
    const out = dir + "/home/.profile", dot = at + "/.git/", no = { ok: false, error: "Its Git files aren’t in the usual place, so Ringmaster can’t save in it" };
    for (const [f, how] of [["logs/HEAD", "symlink"], ["logs/HEAD", "link"], ["logs/refs/heads/main", "symlink"], ["logs", "symlink"], ["refs/heads", "symlink"], ["config", "symlink"], ["HEAD", "symlink"]] as const) {
      fs.rmSync(out, { recursive: true, force: true });
      fs.cpSync(dot + f, out, { recursive: true });
      const before = fs.statSync(out).isFile() ? fs.readFileSync(out, "utf8") : fs.readdirSync(out, { recursive: true });
      fs.renameSync(dot + f, dir + "/kept");
      if (how === "link") fs.linkSync(out, dot + f); else fs.symlinkSync(out, dot + f);
      expect(await save(), `${how} ${f}`).toEqual(no);
      expect(fs.statSync(out).isFile() ? fs.readFileSync(out, "utf8") : fs.readdirSync(out, { recursive: true })).toEqual(before);
      fs.rmSync(dot + f); fs.renameSync(dir + "/kept", dot + f);
    }
    // a setting that moves them (Git 2.54 on), as a link in the place they move to would be
    const was = fs.readFileSync(dot + "config");
    git(at, "config", "core.repositoryformatversion", "1");
    fs.appendFileSync(dot + "config", `[extensions]\n\trefStorage = files://${dir}/else\n`);
    expect([no, { ok: false, error: "Your files couldn’t be saved: the board’s log says why" }]).toContainEqual(await save()); // the second: an older Git won't run there at all
    fs.writeFileSync(dot + "config", was);
    // Git itself writes there, or this shows nothing
    fs.writeFileSync(out, "mine\n"); fs.rmSync(dot + "logs/HEAD"); fs.symlinkSync(out, dot + "logs/HEAD");
    git(at, "commit", "-q", "--allow-empty", "-m", "x");
    expect(fs.readFileSync(out, "utf8")).toMatch(/^mine\n.+Sam/);
    fs.rmSync(dot + "logs/HEAD");
    const r = await save();
    expect(await save({ seen: r.seen })).toMatchObject({ ok: true, saved: { files: 1 } });
  });

  it("refuses a repo whose files are elsewhere", async () => {
    git(at, "worktree", "add", "-q", dir + "/home/copy");
    at = dir + "/home/copy";
    expect(await save()).toEqual({ ok: false, error: "Its Git files aren’t in the usual place, so Ringmaster can’t save in it" });
  });
});

describe("on the board server", () => {
  let child: ChildProcess | null = null, port = 0, key = "", said = "", end = () => {};
  const serve = (...args: string[]) => new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs", ...args], { cwd: dir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    said = "";
    for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => { said += d; const m = /localhost:(\d+)/.exec(said); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", (code) => reject(new Error("board exited " + code + ": " + said)));
  });
  afterEach(async () => { end(); end = () => {}; const c = child; child = null; if (c && c.exitCode === null) { c.removeAllListeners("exit"); await new Promise<void>((r) => { c.once("exit", () => r()); c.kill(); }); } });
  /** An open page's key, from its own socket on this test's server. */
  const page = () => new Promise<void>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: "/api/live?project=notes", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, socket, head) => {
      let text = head.toString("latin1");
      const look = () => { const m = /"type":"key","key":"([^"]+)"/.exec(text); if (m) { key = m[1]!; end = () => socket.destroy(); resolve(); } };
      socket.on("data", (d) => { if (!key) { text += d.toString("latin1"); look(); } }); socket.on("error", () => {}); look();
    });
    r.on("response", (res) => reject(new Error(`no socket: ${res.statusCode}`))); r.on("error", reject); r.end();
  });
  const send = (method: string, to: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: to, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...(key && { "x-board-key": key }), ...headers } }, (res) => {
      let t = ""; res.on("data", (d) => { t += d; }); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const press = (body: object, headers = {}) => send("POST", "/api/save-files", body, headers);
  beforeEach(() => { key = ""; put(dir + "/machine.json", { designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [at] });
    put(at + "/.ringmaster/config.json", { name: "notes" }); put(at + "/.ringmaster/decisions.json", { decide: [], look: [], run: [] }); git(at, "add", "."); git(at, "commit", "-qm", "Set up Ringmaster"); });

  it("lists and saves for its own page only, by the project's name", async () => {
    file("a.txt"); file(".env", `T=${TOKEN}`);
    const other = start(dir + "/home/other"); put(other + "/private.txt", "x");
    await serve();
    expect((await press({ project: "notes" })).status).toBe(403); // no page's key
    await page();
    expect((await press({ project: "notes" }, { origin: "http://elsewhere.example" })).status).toBe(403);
    expect((await press({ project: "notes" }, { "content-type": "text/plain" })).status).toBe(415);
    for (const project of [other, "other", "../other", "", undefined, 3, at]) expect(await press({ project, root: other, folder: other }), String(project)).toEqual({ status: 404, json: { ok: false, error: "no such project" } });
    const r = await press({ project: "notes", root: other });
    expect(r).toMatchObject({ status: 200, json: { ok: true, files: 2, points: [{ name: ".env" }] } });
    const [one, two] = await Promise.all([press({ project: "notes", seen: r.json.seen }), press({ project: "notes", seen: r.json.seen })]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    expect([one, two].find((x) => x.status === 409)!.json.error).toBe("Files are being saved. Try again in a moment");
    expect(inHead().filter((f) => !f.startsWith(".ringmaster/"))).toEqual([".gitignore", "a.txt"]);
    expect(said + JSON.stringify([r, one, two])).not.toContain(TOKEN.slice(4, 20));
  });

  it("saves nothing on a read-only board", async () => {
    file("a.txt");
    await serve("--read-only");
    expect(await press({ project: "notes" })).toEqual({ status: 403, json: { ok: false, error: "the board is read-only" } });
  });

  it("answers other pages while it lists 20,000 files", async () => {
    const make = (n: number, to: string) => { for (let i = 0; i < n; i++) { if (i % 200 === 0) fs.mkdirSync(`${at}/${to}/${i / 200}`, { recursive: true }); fs.writeFileSync(`${at}/${to}/${Math.floor(i / 200)}/${i}.js`, `export const n${i} = ${i};\n`.repeat(100)); } };
    await serve(); await page();
    const times: string[] = [];
    for (const [n, to] of [[1000, "few"], [19_000, "many"]] as const) {
      make(n, to);
      let slowest = 0, done = false;
      const t = performance.now(), list = press({ project: "notes" }).then((r) => { done = true; return r; });
      while (!done) { const s = performance.now(); await send("GET", "/api/hello"); slowest = Math.max(slowest, performance.now() - s); await new Promise((r) => setTimeout(r, 20)); }
      const r = await list, took = performance.now() - t;
      times.push(`${r.json.files} files: ${Math.round(took)} ms, the slowest other answer ${Math.round(slowest)} ms`);
      expect(slowest).toBeLessThan(1500);
    }
    console.log(times.join("\n"));
    const last = await press({ project: "notes" }), t = performance.now();
    expect(await press({ project: "notes", seen: last.json.seen })).toMatchObject({ json: { ok: true, saved: { files: 20_000 } } });
    console.log(`saved in ${Math.round(performance.now() - t)} ms`);
  }, 180_000);
});
