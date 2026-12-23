// T880: a rebuild asks git, and searches the same lines, only for what changed since the last one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gitFor } from "../core/board/completed.mjs";
import { finalCodes, handoffs, leadingCodes } from "../core/board/progress.mjs";
import { marked, memo } from "../core/memo.mjs";
import { taskIds } from "../core/stats.mjs";

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t880-")));
const repo = dir + "/repo";
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
const commit = (s: string) => { git("commit", "-q", "--allow-empty", "-m", s); return git("rev-parse", "HEAD"); };

beforeAll(() => { fs.mkdirSync(repo); git("init", "-q", "-b", "main"); commit("one"); });
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("git for the Completed tab, kept between rebuilds", () => {
  it("follows main, its merges and the tags as they move", () => {
    const g = gitFor(repo);
    const h = commit("two");
    expect(g.mainLog().map(l => l.subject)).toEqual(["two", "one"]);
    expect(g.tags()).toEqual([]);
    expect(g.firstTag(h)).toBeNull();
    git("tag", "v0.0.1");
    expect(g.tags().map(t => t.tag)).toEqual(["v0.0.1"]);
    expect(g.firstTag(h)).toBe("v0.0.1");
    git("checkout", "-q", "-b", "side"); commit("side work"); git("checkout", "-q", "main");
    expect(g.merges()).toEqual([]);
    git("merge", "-q", "--no-ff", "-m", "Merge side: it (T1)", "side");
    expect(g.merges()).toEqual(["Merge side: it (T1)"]);
    expect(g.mainLog()[0].subject).toBe("Merge side: it (T1)");
  });
  it("a hash that isn't a commit yet is asked again once main moves", () => {
    const g = gitFor(repo);
    const tree = git("rev-parse", "HEAD^{tree}");
    const env = { ...process.env, GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" };
    const make = (r: string) => execFileSync("git", ["-C", r, "-c", "user.name=t", "-c", "user.email=t@t", "commit-tree", tree, "-p", git("rev-parse", "HEAD"), "-m", "later"], { encoding: "utf8", env }).trim();
    execFileSync("git", ["clone", "-q", repo, dir + "/other"]);
    const h = make(dir + "/other");
    expect(g.isCommit(h)).toBe(false);
    expect(make(repo)).toBe(h);
    git("update-ref", "refs/heads/main", h);
    expect(g.isCommit(h)).toBe(true);
  });
  it("runs git once for the same question with nothing moved", () => {
    const g = gitFor(repo), was = process.env.PATH;
    const first = [g.tags(), g.merges(), g.mainLog(), g.isCommit(git("rev-parse", "HEAD")), g.isCommit("abcdef1")];
    const head = git("rev-parse", "HEAD");
    process.env.PATH = dir + "/none"; // git can't be found from here on
    try { expect([g.tags(), g.merges(), g.mainLog(), g.isCommit(head), g.isCommit("abcdef1")]).toEqual(first); }
    finally { process.env.PATH = was; }
  });
});

it("a git run that fails isn't kept as an answer", () => {
  const g = gitFor(repo), was = process.env.PATH, h = git("rev-parse", "v0.0.1");
  process.env.PATH = dir + "/none";
  try { expect([g.tags(), g.merges(), g.mainLog(), g.firstTag(h)]).toEqual([[], [], [], null]); } finally { process.env.PATH = was; }
  expect(g.tags()).toHaveLength(1);
  expect(g.merges()).toHaveLength(1);
  expect(g.mainLog().length).toBeGreaterThan(2);
  expect(g.firstTag(h)).toBe("v0.0.1");
});

describe("codes found once per line", () => {
  it("a caller adding to its list doesn't change the next answer", () => {
    for (const f of [taskIds, leadingCodes, (t: string) => finalCodes(`x (${t})`)]) {
      f("T1 · T2").push("T9");
      expect(f("T1 · T2")).toEqual(["T1", "T2"]);
    }
    handoffs([{ kind: "done", text: "T1: built" }], ["T1", "T2"]);
    expect(leadingCodes("T1: built")).toEqual(["T1"]);
  });
  it("reads a missing line as none", () => {
    for (const f of [taskIds, leadingCodes, finalCodes]) for (const v of [undefined, null, ""]) expect(f(v as never)).toEqual([]);
  });
  it("a kept answer goes once its mark moves; no mark is asked each time", () => {
    const keep = marked();
    let n = 0;
    const ask = (mark: string | null) => keep("k", mark, () => ++n);
    expect([ask("a"), ask("a"), ask("b"), ask(null), ask(null), ask("b")]).toEqual([1, 1, 2, 3, 4, 2]);
    expect([keep("u", "a", () => undefined), keep("u", "a", () => 7), keep("u", "a", () => 8)]).toEqual([undefined, 7, 7]);
    const brief = marked(0);
    expect([brief("k", "a", () => 1), brief("k", "a", () => 2)]).toEqual([1, 2]);
    let ran = 0;
    const f = memo((t: string) => { ran++; return t.length; });
    expect([f("ab"), f("ab"), f("c")]).toEqual([2, 2, 1]);
    expect(ran).toBe(2);
  });
});
