// T951: T939's last two safety findings. The converter takes a block off the top of releases/index.md only when it is the
// header that index was once written with (11); a save never commits the generated top index over another one that is
// staged and not yet committed (12).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { saveConcept, saveNotes } from "../core/knowledge.mjs";
import { rootIndex } from "../core/okf.mjs";
import { projectPaths } from "../core/paths.mjs";

/** The scratch folder, one path for the whole file: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t951-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  return at;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

type Any = any;
const write = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
const GENERATED = rootIndex(["concepts", "releases", "documents"]);
let repo: string, n = 0;
const own = (rel: string) => path.join(repo, ".ringmaster/knowledge", rel);
const p = () => projectPaths(repo) as Any;
beforeEach(() => { repo = path.join(dir, `proj${++n}`); write(path.join(repo, ".ringmaster/config.json"), { name: `proj${n}`, dataDir: ".ringmaster", knowledge: "private" }); });

describe("the converter on releases/index.md (11)", () => {
  const LIST = "# Releases\n\n- [v0.1.0](v0.1.0.md) · December 1, 2026 · 1 feature\n";
  const convert = () => spawnSync("node", [path.resolve(__dirname, "../scripts/okf-convert.mjs"), "--write", repo], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo } });
  it.each([
    ["prose between two breaks", `---\nEvery release, newest first.\n---\n\n${LIST}`],
    ["prose with a colon, which reads as a key", `---\nNote: these are the public ones.\n---\n\n${LIST}`],
    ["a header with another key", `---\ntype: release\nowner: Sam\n---\n\n${LIST}`],
    ["a header with a comment", `---\n# Kept by hand\ntype: release\n---\n\n${LIST}`],
    ["bytes that aren't text", Buffer.concat([Buffer.from(`---\ntype: release\n---\n\n${LIST}- caf`), Buffer.from([0xe9, 0x0a])])],
  ])("leaves %s byte for byte, names the file, and converts the rest", (_, was) => {
    write(own("releases/index.md"), was);
    const r = convert();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/left as it is: .*releases\/index\.md: .*by hand/);
    expect(r.stdout).not.toContain("header taken off");
    expect(fs.readFileSync(own("releases/index.md")).equals(Buffer.from(was as string))).toBe(true);
    expect(fs.readFileSync(own("index.md"), "utf8")).toBe(GENERATED);
  });
  it("takes a real header off, and only that", () => {
    write(own("releases/index.md"), `---\ntype: release\n---\n\n${LIST}`);
    const r = convert();
    expect(r.status, r.stderr).toBe(0);
    const [, before, after] = /releases\/index\.md \| header taken off \| (\w+) \| (\w+) \|/.exec(r.stdout) ?? [];
    expect(before).toBeTruthy(); expect(after).toBe(before);
    expect(fs.readFileSync(own("releases/index.md"), "utf8")).toBe(LIST);
  });
});

describe("a save beside a top index that is staged and not committed (12)", () => {
  const MINE = "# My own contents\n";
  const CONCEPT = "---\ntype: mechanic\n---\n\n# The lantern\n\n## What it is\n\nA light you carry.\n\n## Why\n\nThe dark.\n\n## Still open\n\n- Its range\n\n## Changes\n\n- 2026-12-06 · Q1 · created from the Brainstorm\n";
  /** git in the data folder, its own repo in the first tests, the project's in the last. */
  const git = (...a: string[]) => execFileSync("git", ["-C", path.join(repo, ".ringmaster"), ...a], { stdio: "pipe", encoding: "utf8" });
  const start = (at: string) => { execFileSync("git", ["init", "-q", "-b", "main", at]); for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["commit.gpgsign", "false"]]) git("config", k, v); git("commit", "-q", "--allow-empty", "-m", "start"); };
  const stage = (words: string) => { write(own("index.md"), words); git("add", "knowledge/index.md"); write(own("index.md"), GENERATED); };
  const concept = (deps?: Any) => { write(path.join(repo, ".ringmaster/concepts.json"), { one: { slug: "one", text: CONCEPT, question: "Q1", at: "2026-12-24T10:00:00Z" } }); return saveConcept(p(), "one", deps); };
  const notes = (deps?: Any) => saveNotes(p(), [{ name: "v0.1.0.md", text: "# v0.1.0\n" }], { versions: ["v0.1.0"], msg: "notes" }, deps);
  const committed = () => git("ls-tree", "-r", "--name-only", "HEAD").trim().split("\n");

  it("leaves another one staged as it is and commits nothing over it: a concept, then a release's notes", () => {
    start(path.join(repo, ".ringmaster")); stage(MINE);
    concept(); notes();
    expect(committed()).toEqual(["knowledge/one.md", "knowledge/releases/v0.1.0.md"]);
    expect(git("show", ":knowledge/index.md")).toBe(MINE);
    expect(git("diff", "--cached", "--name-only").trim()).toBe("knowledge/index.md");
  });
  it.each([["nothing staged", false], ["the generated one staged", true]])("still commits the generated one an earlier save left, with %s", (_, staged) => {
    start(path.join(repo, ".ringmaster"));
    if (staged) stage(GENERATED); else write(own("index.md"), GENERATED);
    concept();
    expect(committed()).toEqual(["knowledge/index.md", "knowledge/one.md"]);
    expect(git("show", "HEAD:knowledge/index.md")).toBe(GENERATED);
  });
  it("names only its own file to ringmaster commit when the data folder is in the project's repo", () => {
    start(repo); stage(MINE);
    const calls: string[][] = [], deps = { spawn: (_: string, a: string[]) => { calls.push(a.slice(1)); return { status: 0, stdout: "abc1234 x\n", stderr: "" }; } };
    concept(deps); notes(deps);
    expect(calls).toEqual([[".ringmaster/knowledge/one.md"], [".ringmaster/knowledge/releases/v0.1.0.md"]]);
    expect(git("show", ":./knowledge/index.md")).toBe(MINE);
  });
});
