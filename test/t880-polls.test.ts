// T880: what the board asks git every few seconds. The member check never stops the server's one thread, and the look
// gate is asked again only when something it reads has changed.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t880-")));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
const { fileMark, refStamp } = await import("../core/ref-stamp.mjs");
const { gateFor, gateFailures } = await import("../core/looks.mjs");
const { check, checkRepeats } = await import("../core/board/notify.mjs");
const { pulse } = await import("../core/board/pulse.mjs");
const { projectPaths, stateFor } = await import("../core/paths.mjs");
const { pushWait } = await import("../core/board/server.mjs");

const repo = dir + "/repo";
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const commit = (file: string, text: string) => { put(`${repo}/${file}`, text); git("add", file); git("commit", "-qm", `${file}: ${text}`); return git("rev-parse", "HEAD"); };

beforeAll(() => {
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  put(repo + "/.ringmaster/config.json", { name: "t880proj" });
  put(repo + "/.gitignore", ".ringmaster/\n*.png\n");
  commit("a.txt", "one");
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a repo's ref mark", () => {
  it("moves with a commit, a new tag, a moved tag and a branch packed or gone; holds otherwise", () => {
    git("branch", "feature/x");
    const seen = [refStamp(repo, ["feature/x"])];
    const moved = () => { const s = refStamp(repo, ["feature/x"]); const was = seen.at(-1); seen.push(s); return s !== was; };
    expect(seen[0]).toEqual(expect.any(String));
    expect(moved()).toBe(false);
    git("tag", "v0.0.1"); expect(moved()).toBe(true);
    commit("b.txt", "two"); expect(moved()).toBe(true);
    git("tag", "-f", "v0.0.1"); expect(moved()).toBe(true);
    git("branch", "-f", "feature/x", "main"); expect(moved()).toBe(true);
    git("pack-refs", "--all"); expect(moved()).toBe(true);
    expect(seen.at(-1)).not.toBeNull();
    git("branch", "-D", "feature/x"); expect(refStamp(repo, ["feature/x"])).toBeNull();
  });
  it("is null where refs aren't files here: a linked worktree, a commit's hash", () => {
    git("worktree", "add", "-q", dir + "/tree", "-b", "feature/tree");
    expect(refStamp(dir + "/tree")).toBeNull();
    expect(refStamp(repo, [git("rev-parse", "HEAD")])).toBeNull();
    git("worktree", "remove", "--force", dir + "/tree");
  });
  it("is null for a branch pointing at another, a name leaving the folder, and a repo with no main or master", () => {
    git("symbolic-ref", "refs/heads/alias", "refs/heads/main");
    expect(refStamp(repo, ["alias"])).toBeNull();
    git("symbolic-ref", "-d", "refs/heads/alias");
    expect(refStamp(repo, ["../../config"])).toBeNull();
    const other = dir + "/trunk";
    execFileSync("git", ["init", "-q", "-b", "trunk", other]);
    expect(refStamp(other)).toBeNull();
  });
  it("a file written over with its old size and time still reads as changed", () => {
    const f = dir + "/mark.png", at = new Date("2026-01-01T00:00:00Z");
    fs.writeFileSync(f, "one"); fs.utimesSync(f, at, at);
    const was = fileMark(f);
    fs.writeFileSync(f, "two"); fs.utimesSync(f, at, at);
    expect(fileMark(f)).not.toBe(was);
  });
});

describe("the look gate as the board asks it", () => {
  it("says what the gate says after each change it reads: the branch, the picture, the target, the queue", () => {
    const p = projectPaths(repo);
    git("checkout", "-q", "-b", "feature/look");
    const head = commit("c.txt", "look");
    git("checkout", "-q", "main");
    const shot = repo + "/shot.png", target = repo + "/before.png";
    const later = (f: string, s: number) => { const t = Date.now() / 1000 + s; fs.utimesSync(f, t, t); };
    put(shot, "p1"); later(shot, 60); put(target, "p0");
    const look = { id: "L-T1", branch: "feature/look", verifiedAt: head.slice(0, 10), screenshot: "shot.png", target: "before.png" };
    let queue: { look: object[] } = { look: [look] };
    const at = { root: repo, seen: stateFor(p.name) + "/look-screenshots.json", state: stateFor(p.name) };
    const same = () => { const v = gateFor(p, queue); expect(v).toEqual(gateFailures(queue, at)); expect(gateFor(p, queue)).toEqual(v); return v["L-T1"] ?? ""; };
    expect(same()).toBe("");
    fs.unlinkSync(target); expect(same()).toContain("target before.png not found");
    put(target, "p0"); expect(same()).toBe("");
    later(shot, -86_400); expect(same()).toContain("older than");
    later(shot, 60); expect(same()).toBe("");
    put(at.seen, { [execFileSync("sha256sum", [shot], { encoding: "utf8" }).split(" ")[0]]: "L-T9" }); expect(same()).toContain("already used by L-T9");
    fs.unlinkSync(at.seen); expect(same()).toBe("");
    git("checkout", "-q", "feature/look"); commit("c.txt", "moved on"); git("checkout", "-q", "main");
    expect(same()).toContain("stale: feature/look is at");
    queue = { look: [{ ...look, branch: "gone" }] }; expect(same()).toContain("branch gone not found");
    queue = { look: [] }; expect(same()).toBe("");
  });
  it("a look hidden because git couldn't run is shown again at the next ask", () => {
    const p = projectPaths(repo), queue = { look: [{ id: "L-T3", branch: "feature/look", verifiedAt: "0000000", screenshot: "shot.png", target: "before.png" }] };
    const was = process.env.PATH;
    process.env.PATH = dir + "/none";
    try { expect(gateFor(p, queue)["L-T3"]).toContain("not found"); } finally { process.env.PATH = was; }
    expect(gateFor(p, queue)["L-T3"]).toContain("stale: feature/look is at");
  });
  it("a caller changing what it was given doesn't change the next answer", () => {
    const p = projectPaths(repo), queue = { look: [{ id: "L-T2", branch: "feature/look" }] };
    delete gateFor(p, queue)["L-T2"];
    expect(gateFor(p, queue)["L-T2"]).toBe("no verifiedAt; no screenshot; no target");
  });
});

it("the notifier's two checks share one read of a project's items", () => {
  const p = projectPaths(repo), list = [{ name: p.name, root: repo, p }];
  let reads = 0;
  const said: string[] = [];
  let items = [{ key: "Decide:D1", kind: "Decide", id: "D1", title: "one" }];
  const read = () => { reads++; return items; };
  check(list, n => said.push(n.id), read);
  checkRepeats(list, n => said.push(n.id), Date.now(), read);
  items = [...items, { key: "Alarm:A1", kind: "Alarm", id: "A1", title: "new" }];
  check(list, n => said.push(n.id), read);
  expect(said).toEqual(["A1"]);
  expect(reads).toBe(3);
});

describe("the member check", () => {
  const board = (people: object[]) => { put(projectPaths(repo).board, { people }); };
  it("reads branch, commit, changed files and the newest edit, renames and spaces in names too", async () => {
    git("worktree", "add", "-q", dir + "/eng1", "-b", "feature/e", "main");
    const tree = dir + "/eng1", g = (...a: string[]) => execFileSync("git", ["-C", tree, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    board([{ who: "eng1", tree }]);
    const read = async () => (await pulse(projectPaths(repo))).trees[tree];
    expect(await read()).toMatchObject({ branch: "feature/e", subject: "b.txt: two", dirty: 0, editedAt: 0 });
    fs.writeFileSync(tree + "/new file.txt", "x"); fs.utimesSync(tree + "/new file.txt", 2_000_000_000, 2_000_000_000);
    expect(await read()).toMatchObject({ dirty: 1, editedAt: 2_000_000_000 });
    g("mv", "a.txt", "a moved.txt"); fs.utimesSync(tree + "/a moved.txt", 2_000_000_100, 2_000_000_100);
    expect(await read()).toMatchObject({ dirty: 2, editedAt: 2_000_000_100 });
    fs.writeFileSync(tree + "/b.txt", "changed"); fs.utimesSync(tree + "/b.txt", 2_000_000_200, 2_000_000_200);
    expect(await read()).toMatchObject({ dirty: 3, editedAt: 2_000_000_200 });
    g("add", "."); g("commit", "-qm", "T1: a\ttab");
    expect(await read()).toMatchObject({ subject: "T1: a\ttab", dirty: 0, editedAt: 0 });
    g("checkout", "-q", "--detach");
    expect((await read()).branch).toBe("HEAD");
  });
  it("lets other work through while git runs", async () => {
    const bin = dir + "/slow", real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    put(bin + "/git", `#!/bin/sh\nsleep 0.4\nexec ${real} "$@"\n`); fs.chmodSync(bin + "/git", 0o755);
    const was = process.env.PATH;
    process.env.PATH = `${bin}:${was}`;
    try {
      let ticks = 0;
      const t = setInterval(() => ticks++, 20);
      await pulse(projectPaths(repo));
      clearInterval(t);
      expect(ticks).toBeGreaterThan(5);
    } finally { process.env.PATH = was; }
  });
});

it("a burst of changes leaves the server free most of the time", () => {
  expect(pushWait(1e6, 0)).toBe(100);
  expect(pushWait(0, 20)).toBe(100);
  expect(pushWait(0, 300)).toBe(900);
  expect(pushWait(500, 300)).toBe(400);
  expect(pushWait(0, 5000)).toBe(2000);
});
