// T490: a tree that both passed and failed the whole suite names its failing test files (from the harness's saved suite
// output) and raises one To do item, once per file until it's fixed (7 days with no flaky fail); at most one scan a day.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { failedFiles, flakyTrees, itemText, logOf, plan, run, scan } from "../core/flaky.mjs";

const DAY = 24 * 3600 * 1000;
const NOW = Date.parse("2026-12-05T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const CMDS = ["pnpm test", "sh -c pnpm test", "vitest run", "pnpm exec vitest run"];
const suite = (o: Record<string, unknown>) => ({ machine: "pc", kind: "suite", label: "pr suite t1-x", cmd: "sh -c pnpm test", secs: 60, code: 0, tree: "aaaa1111", commit: "c0ffee1234", at: iso(NOW - DAY), ...o });
const OUT = (commit: string, ...files: string[]) =>
  ["on pc: asked, suite", ...files.map(f => ` \x1b[31mFAIL\x1b[39m  ${f} > a group > a test`), "", `pr suite: t1-x at ${commit.slice(0, 10)}: red`].join("\n");

describe("finding the flaky trees and their files", () => {
  it("a tree with a pass and a test failure in the window is flaky; other suites, old runs, lost links and limits aren't", () => {
    const runs = [
      suite({ code: 0 }), suite({ code: 1 }),                                     // flaky
      suite({ tree: "b", code: 0 }), suite({ tree: "b", code: 76 }),              // a lost link
      suite({ tree: "c", code: 0 }), suite({ tree: "c", code: 124 }),             // stopped at its limit
      suite({ tree: "d", code: 0 }), suite({ tree: "d", code: 1, cmd: "pnpm exec vitest run test/a.test.ts" }), // not whole
      suite({ tree: "e", code: 0, at: iso(NOW - 8 * DAY) }), suite({ tree: "e", code: 1 }), // the pass is too old
      suite({ tree: "f", code: 0, kind: "capture" }), suite({ tree: "f", code: 1 }),
      suite({ tree: "g", code: 1 }), suite({ tree: "g", code: 1 }),               // red twice: broken, not flaky
      suite({ tree: "h", code: 0 }), suite({ tree: "h", code: 1, machine: "laptop" }), // a laptop run: not the tree it records
    ];
    const t = flakyTrees(runs, CMDS, NOW - 7 * DAY);
    expect(t.map(x => x.tree)).toEqual(["aaaa1111"]);
    expect(t[0].fails).toHaveLength(1);
  });

  it("reads the failing files from vitest's output, colours and all, each once", () => {
    expect(failedFiles(OUT("c0ffee1234", "test/a.test.ts", "test/b.test.ts", "test/a.test.ts"))).toEqual(["test/a.test.ts", "test/b.test.ts"]);
    expect(failedFiles(" ✓ test/c.test.ts (3 tests)\n Test Files  1 passed")).toEqual([]);
  });

  it("finds a fail's log by its end time and its commit named red; another commit's or a far-off log isn't it", () => {
    const end = NOW - DAY;
    const texts: Record<string, string> = { near: OUT("deadbeef00", "test/x.test.ts"), right: OUT("c0ffee1234", "test/a.test.ts"), far: OUT("c0ffee1234", "test/far.test.ts") };
    const logs = [{ file: "near", mtime: end + 1000 }, { file: "right", mtime: end + 5000 }, { file: "far", mtime: end + 3600 * 1000 }];
    expect(logOf(suite({ code: 1 }), logs, (f: string) => texts[f])).toBe(texts.right);
    expect(logOf(suite({ code: 1, commit: "0123456789" }), logs, (f: string) => texts[f])).toBeNull();
    // the suite on main's own line, a full sha
    const main = "x\nringmaster suite: main suite after t1-x at c0ffee1234abcdef: red\n";
    expect(logOf(suite({ code: 1, label: "main suite after t1-x", commit: "c0ffee1234abcdef" }), [{ file: "m", mtime: end }], () => main)).toBe(main);
    // a member's own run at the same commit (changes on top) never takes the PR suite's log
    expect(logOf(suite({ code: 1, label: "t1-full", dirty: true }), logs, (f: string) => texts[f])).toBeNull();
  });
});

describe("runs under load", () => {
  it("a fail naming more than 3 files counts only the files another flaky fail names too, and is named in one line", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t490l-"));
    try {
      const at = NOW - DAY, log = (name: string, commit: string, files: string[]) => {
        fs.writeFileSync(`${dir}/${name}`, OUT(commit, ...files));
        fs.utimesSync(`${dir}/${name}`, new Date(at), new Date(at));
      };
      log("pr-suite-1.log", "aaaa000001", ["test/a.test.ts"]);
      log("pr-suite-2.log", "bbbb000002", ["test/a.test.ts", "test/x.test.ts", "test/y.test.ts", "test/z.test.ts"]);
      const runs = [suite({ code: 0, tree: "t1" }), suite({ code: 1, tree: "t1", commit: "aaaa000001", at: iso(at) }),
        suite({ code: 0, tree: "t2" }), suite({ code: 1, tree: "t2", commit: "bbbb000002", at: iso(at) })];
      const got = scan({ runs, cmds: CMDS, state: dir, now: NOW });
      expect(Object.keys(got.files)).toEqual(["test/a.test.ts"]);
      expect(got.files["test/a.test.ts"].flips).toBe(2);
      expect(got.loaded).toEqual([{ tree: "t2", label: "t1-x", files: 4 }]);
      const { text } = itemText(["test/a.test.ts"], got.files, got.trees, got.loaded);
      expect(text).toContain("By tree (×n: failed n times): t1 (t1-x): a ×2; t2 (t1-x): a ×2.");
      expect(text).toContain("Plus 1 run under load failed 4 files (t2 t1-x)");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the record: raised once, fixed after 7 days with no flaky fail", () => {
  const found = (last: string, flips = 1) => ({ flips, last, trees: ["aaaa1111"] });
  it("raises a new file, the most flips first, and keeps a raised one quiet while it flakes within 7 days", () => {
    const first = plan(null, { "test/a.test.ts": found(iso(NOW - DAY)), "test/b.test.ts": found(iso(NOW - DAY), 3) }, NOW);
    expect(first.raise).toEqual(["test/b.test.ts", "test/a.test.ts"]);
    const later = plan(first.record, { "test/a.test.ts": found(iso(NOW + 2 * DAY)) }, NOW + 3 * DAY);
    expect(later.raise).toEqual([]);
    expect(later.record.files["test/a.test.ts"]).toEqual({ raised: iso(NOW), last: iso(NOW + 2 * DAY) });
  });
  it("a file 7 days past its last flaky fail is fixed: it leaves the record, and a new flake raises it again", () => {
    const rec = { files: { "test/a.test.ts": { raised: iso(NOW - 10 * DAY), last: iso(NOW - 8 * DAY) } } };
    expect(plan(rec, {}, NOW).record.files).toEqual({});
    expect(plan(rec, { "test/a.test.ts": found(iso(NOW - DAY)) }, NOW).raise).toEqual(["test/a.test.ts"]);
  });
});

describe("the item fits the to-do's 2000 characters", () => {
  const many = (n: number, len = 40) => Array.from({ length: n }, (_, i) => `test/${"a-long-test-file-name-".repeat(len / 20)}${i}.test.ts`);
  it("19 files grouped under their trees, short names: all fit", () => {
    const files = many(19, 20), trees = [suite({ tree: "t1" }), suite({ tree: "t2" })].map(r => ({ tree: r.tree, passes: [r], fails: [{ run: { ...r, code: 1 }, files }] }));
    const found = Object.fromEntries(files.map((f, i) => [f, { flips: 1, last: iso(NOW), trees: [i % 2 ? "t1" : "t2"] }]));
    const { text, named } = itemText(files, found, trees);
    expect(named).toEqual(files);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).not.toContain("test/");
    expect(text).not.toContain(".test.ts");
  });
  it("files that don't fit are left out of the item and of the record, so they're raised later", () => {
    const files = many(60, 60), trees = [{ tree: "t1", passes: [suite({})], fails: [{ run: suite({ code: 1 }), files }] }];
    const found = Object.fromEntries(files.map((f, i) => [f, { flips: i < 2 ? 2 : 1, last: iso(NOW), trees: ["t1"] }]));
    const { text, named } = itemText(files, found, trees);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(named.length).toBeGreaterThan(0);
    expect(named.length).toBeLessThan(60);
    expect(named).toEqual(files.slice(0, named.length));
    for (const f of named) expect(text).toContain(f.slice(5, -8));
    expect(text).not.toContain(files[59].slice(5, -8) + ";");
  });
});

describe("a project's scan, end to end", () => {
  let dir: string, root: string, state: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t490-"));
    root = dir + "/proj"; state = dir + "/state";
    fs.mkdirSync(root + "/.ringmaster", { recursive: true });
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(root + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "pnpm test" }));
    fs.writeFileSync(root + "/package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
    const at = NOW - DAY;
    const runs = [suite({ code: 0, label: "t1-suite", cmd: "pnpm exec vitest run", at: iso(at - 600e3) }), suite({ code: 1, at: iso(at) }),
      suite({ tree: "b", code: 0 }), suite({ tree: "b", code: 1, label: "t2-full", commit: "abc" })]; // a member's fail: no output kept
    fs.writeFileSync(state + "/heavy-times.jsonl", runs.map(r => JSON.stringify(r)).join("\n") + "\n");
    const log = state + "/pr-suite-abc.log";
    fs.writeFileSync(log, OUT("c0ffee1234", "test/a.test.ts", "test/b.test.ts"));
    fs.utimesSync(log, new Date(at + 2000), new Date(at + 2000));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const todo = () => { try { return JSON.parse(fs.readFileSync(root + "/.ringmaster/todo.json", "utf8")); } catch { return []; } };

  it("the dry run says what it would raise and writes nothing", async () => {
    const r = await run(root, { dry: true, now: NOW, state });
    expect(r.trees).toHaveLength(2);
    expect(r.trees.find((t: { tree: string }) => t.tree === "b").fails[0].files).toBeNull();
    expect(r.raise).toEqual(["test/a.test.ts", "test/b.test.ts"]);
    expect(fs.existsSync(root + "/.ringmaster/flaky.json")).toBe(false);
    expect(todo()).toEqual([]);
  });

  it("raises one To do item naming the files, the flips and the trees; nothing queued; once a day; not again within 7 days", async () => {
    const r = await run(root, { now: NOW, state });
    expect(r.raise).toEqual(["test/a.test.ts", "test/b.test.ts"]);
    const items = todo();
    expect(items).toHaveLength(1);
    expect(items[0].text).toMatch(/^Flaky tests: these 2 test files fail at random/);
    expect(items[0].text).toContain("aaaa1111 (t1-x): a, b.");
    expect(items[0].id).toBeTruthy();
    expect(fs.existsSync(root + "/.ringmaster/next.json") ? JSON.parse(fs.readFileSync(root + "/.ringmaster/next.json", "utf8")) : []).toEqual([]);
    // the same day: no scan at all
    expect(await run(root, { now: NOW + 3600e3, state })).toEqual({ skipped: iso(NOW) });
    // the next day: scanned, the same files already raised
    const again = await run(root, { now: NOW + 1.5 * DAY, state });
    expect(again.raise).toEqual([]);
    expect(todo()).toHaveLength(1);
  });

  it("one scan at a time: a held lock skips it; a failed add puts the record back, so the next scan raises the files", async () => {
    const lock = root + "/.ringmaster/flaky.json.lock";
    fs.writeFileSync(lock, "");
    expect(await run(root, { now: NOW, state })).toEqual({ skipped: "locked" });
    expect(todo()).toEqual([]);
    // a lock left by a scan killed long ago is taken over
    fs.utimesSync(lock, new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
    await expect(run(root, { now: NOW, state, add: () => "the board said no" })).rejects.toThrow(/wasn't added/);
    expect(fs.existsSync(lock)).toBe(false);
    // no record before, none after: the failed scan left nothing behind
    expect(fs.existsSync(root + "/.ringmaster/flaky.json")).toBe(false);
    // an add that throws puts back the record that was there
    fs.writeFileSync(root + "/.ringmaster/flaky.json", JSON.stringify({ scanned: iso(NOW - 2 * DAY), files: {} }));
    await expect(run(root, { now: NOW, state, add: () => { throw new Error("disk full"); } })).rejects.toThrow(/disk full/);
    expect(JSON.parse(fs.readFileSync(root + "/.ringmaster/flaky.json", "utf8"))).toEqual({ scanned: iso(NOW - 2 * DAY), files: {} });
    // the same hour: the next scan raises the files, as one item
    const r = await run(root, { now: NOW + 3600e3, state });
    expect(r.raise).toEqual(["test/a.test.ts", "test/b.test.ts"]);
    expect(todo()).toHaveLength(1);
  });
});

it("the check-in runs the scan: a flaky tree in heavy's times puts its item on To do", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t490c-"));
  try {
    const root = dir + "/proj", state = dir + "/state", data = root + "/.ringmaster", at = Date.now() - DAY;
    fs.mkdirSync(data, { recursive: true }); fs.mkdirSync(state, { recursive: true });
    const w = (f: string, v: unknown) => fs.writeFileSync(f, JSON.stringify(v));
    w(data + "/config.json", { name: "proj", dataDir: ".ringmaster" });
    w(root + "/package.json", { scripts: { test: "vitest run" } });
    w(data + "/decisions.json", { decide: [], look: [], run: [] });
    w(data + "/decisions-answers.json", {});
    w(data + "/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    fs.writeFileSync(state + "/heavy-times.jsonl", [suite({ code: 0, at: iso(at - 600e3) }), suite({ code: 1, at: iso(at) })].map(r => JSON.stringify(r)).join("\n") + "\n");
    fs.writeFileSync(state + "/pr-suite-x.log", OUT("c0ffee1234", "test/a.test.ts"));
    fs.utimesSync(state + "/pr-suite-x.log", new Date(at), new Date(at));
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) env[k] = v;
    const r = spawnSync("node", [path.resolve(__dirname, "../core/checkin.mjs")], { cwd: root, encoding: "utf8",
      env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: state, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_GH: "false" } });
    expect(r.status).toBe(0);
    const items = JSON.parse(fs.readFileSync(data + "/todo.json", "utf8"));
    expect(items.map((x: { text: string }) => x.text)).toEqual([expect.stringContaining("aaaa1111 (t1-x): a.")]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
