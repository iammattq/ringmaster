// T536: a release's notes in the knowledge base. `notesOf` and the index are pure (core/release-notes.mjs);
// `ringmaster release tagged <v>` writes knowledge/releases/<v>.md and the index where the project keeps its knowledge:
// private in the data folder, committed there; public on a branch of its own that merges with no suite on the
// designer's Release (D-T536pub, the concept-save route of D-T508save). `release notes --backfill` fills in the old
// versions; the board serves `releases/<version>` and `releases/index` only. A local bare repo stands in for GitHub and
// test/helpers/gh-stub.mjs for its CLI (as t508-concept-gate.test.ts).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { indexOf, notesLine, notesOf, releaseLine } from "../core/release-notes.mjs";
// @ts-ignore
import { CONCEPT_FILE, SLUG, conceptFile, conceptOnly, knowledgeFile, notedVersions, notesFile, notesOnly, releaseNotes } from "../core/knowledge.mjs";
// @ts-ignore
import { versionLines } from "../core/release.mjs";
// @ts-ignore
import { withNotes } from "../core/board/state.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
const UTC = { timeZone: "UTC" };
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const text = (f: string) => fs.readFileSync(f, "utf8");
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const when = (date: string, ...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } }).trim();
const merge = (subject: string, date: string) => when(date, "commit", "-q", "--allow-empty", "-m", subject);
const tag = (v: string, date: string) => when(date, "tag", "-a", v, "-m", v);
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude", RINGMASTER_CONCEPT_WAIT_MS: "0", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", TZ: "UTC", ...extra };
}
const run = (script: string, args: string[], extra: Record<string, string> = {}) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const head = (ref: string) => at(repo, "rev-parse", ref);
const scan = (bucket: string) => put(`${dir}/checks/1.json`, [{ name: "Private-data scan", bucket, link: "https://x/scan" }]);
const statuses = (sha: string) => { const f = `${dir}/statuses/${sha}.json`; return fs.existsSync(f) ? read(f) : []; };
const prRec = (branch: string) => read(state + "/prs.json")[branch];
const paths = () => ({ project: repo, data: data(""), config: read(data("config.json")), name: "proj" }) as any;

/** A project with one release cut and tagged (T1, a fix T2), a second one's work on main (T3), and a board to match. */
function project(config: Record<string, unknown>) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t536-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  at(repo, "add", ".gitignore");
  merge("start", "2026-11-20T08:00:00Z");
  merge("Merge t1: one (T1)", "2026-11-20T09:00:00Z");
  merge("Merge t2: Fix: two (T2)", "2026-11-20T09:30:00Z");
  tag("v0.1.0", "2026-11-20T10:00:00Z");
  merge("Merge t3: three (T3)", "2026-11-21T09:00:00Z");
  if (config.devRemote) {
    at(repo, "remote", "add", "dev", DEV);
    at(repo, "config", `url.${bare}.insteadOf`, DEV);
    at(repo, "push", "-q", "dev", "main");
  }
  put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", suiteAfter: "every", ...config });
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: ["Three (T3, eng2)", "Fix: two (T2, eng1)", "One (T1, eng2)"] });
  put(data("releases.json"), [{ version: "v0.1.0", items: [], status: "ready" }, { version: "v0.2.0", items: ["T3"], status: "planned" }]);
  put(dir + "/machine.json", { projects: [repo] });
}
/** The data folder as a repo of its own (as Ringmaster's private/ is). */
const dataRepo = () => { execFileSync("git", ["init", "-q", "-b", "main", data("")]); at(data(""), "add", "-A"); at(data(""), "commit", "-qm", "start"); };
afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

describe("notesOf: a version's notes in plain words", () => {
  it("features and fixes: the frontmatter, the title, the summary line, each line plain with its card numbers at its end, oldest first", () => {
    const n = notesOf("v0.2.0", ["T7: the board opens a concept (eng1)", "Fix: the lamp flickers (T9, eng1)", "PR #27 merged: a second feature (T8)"], { since: "v0.1.0", at: "2026-12-06T15:00:00Z", ...UTC });
    expect(n).toBe([
      "---", "type: release", "title: \"v0.2.0\"", "description: \"December 6, 2026 · minor release · 2 features, 1 fix since v0.1.0\"", "---", "",
      "# v0.2.0", "",
      "December 6, 2026 · minor release · 2 features, 1 fix since v0.1.0", "",
      "## Features", "",
      "- The board opens a concept (T7)",
      "- A second feature (T8)", "",
      "## Fixes", "",
      "- The lamp flickers (T9)", "",
    ].join("\n"));
    // no task code leads a line
    expect(n.split("\n").filter((l: string) => l.startsWith("- ")).every((l: string) => !/^- [A-Z]{1,4}\d+\b/.test(l))).toBe(true);
  });
  it("a breaking one: its own section first, and a major release by the numbers", () => {
    const n = notesOf("v1.0.0", ["Breaking: the config's name changes (T3)", "A feature (T4)"], { since: "v0.9.2", at: "2026-12-06T15:00:00Z", ...UTC });
    expect(n).toContain("December 6, 2026 · major release · 1 breaking change, 1 feature since v0.9.2");
    expect(n.indexOf("## Breaking\n\n- The config's name changes (T3)")).toBeGreaterThan(0);
    expect(n.indexOf("## Breaking")).toBeLessThan(n.indexOf("## Features"));
    expect(n).not.toContain("## Fixes");
  });
  it("a fixes-only patch: no Features section, no Breaking", () => {
    const n = notesOf("v0.2.1", ["Fix: one thing (T5)", "Fix: another (T6)"], { since: "v0.2.0", at: "2026-12-06T15:00:00Z", ...UTC });
    expect(n).toContain("patch release · 2 fixes since v0.2.0");
    expect(n).not.toContain("## Features");
    expect(n).not.toContain("## Breaking");
    expect(n).toContain("## Fixes\n\n- One thing (T5)\n- Another (T6)\n");
  });
  it("a line with two card numbers keeps both; a line with only a PR number keeps that", () => {
    const n = notesOf("v0.3.0", ["Two cards at once (PR #28, T22+T23)", "PR #46 merged: a hand fix"], { since: "v0.2.1", ...UTC });
    expect(n).toContain("- Two cards at once (T22, T23)");
    expect(n).toContain("- A hand fix (PR #46)");
  });
  it("the board's closing bracket goes whole: the decision and the member aren't kept, a decision's tail is no card, nor a version's start", () => {
    const n = notesOf("v0.4.0", ["Full tests once per card (T513, D-T513m, eng1)", "A chat on the card (T506, L-T506, eng4)", "Fix: the test T522 broke (T523, T522, D-T523m, eng1)", "Fix: v0.6.0 review fixes (T132, D-T132m, eng3)", "Fix: a hand fix by the PM (PM)", "An old line (T22, merged)", "Fix: a levain one (LV6, lev; PR #15)"], { since: "v0.3.0", ...UTC });
    expect(n).toContain("- Full tests once per card (T513)\n");
    expect(n).toContain("- A chat on the card (T506)\n");
    expect(n).toContain("- The test T522 broke (T522, T523)\n");
    expect(n).toContain("- V0.6.0 review fixes (T132)\n");
    expect(n).toContain("- A hand fix by the PM\n");
    expect(n).toContain("- An old line (T22)\n");
    expect(n).toContain("- A levain one (LV6)\n");
    expect(n).not.toMatch(/D-T|L-T|eng\d/);
    // a bracket of words is the line's own, and stays
    expect(notesLine("The board opens (on the phone too)")).toEqual({ text: "The board opens (on the phone too)", codes: [] });
  });
  it("the first version has no 'since'; a version with no lines says so, never a list", () => {
    expect(notesOf("v0.1.0", ["One (T1)"], { at: "2026-11-20T10:00:00Z", ...UTC })).toContain("November 20, 2026 · minor release · 1 feature\n");
    const n = notesOf("v0.4.0", [], { since: "v0.3.0", at: "2026-12-06T15:00:00Z", ...UTC });
    expect(n).toContain("December 6, 2026 · minor release\n");
    expect(n).toContain("No features or fixes are on record for this release.");
    expect(n).not.toContain("## ");
  });
  it("releaseLine is the dialog's (T87), from core now", () => {
    expect(releaseLine("Fix: the lamp flickers (T9)")).toEqual({ text: "The lamp flickers", codes: ["T9"] });
  });
});

describe("the index", () => {
  it("every version newest first by its numbers, each a link with its date and counts", () => {
    const i = indexOf([
      { version: "v0.2.0", at: "2026-11-21T10:00:00Z", lines: ["A (T3)", "Fix: b (T4)"] },
      { version: "v0.10.0", at: "2026-12-06T10:00:00Z", lines: ["Breaking: c (T9)"] },
      { version: "v0.1.0", at: "2026-11-20T10:00:00Z", lines: [] },
    ], UTC);
    expect(i).toBe([
      "# Releases", "",
      "- [v0.10.0](v0.10.0.md) · December 6, 2026 · 1 breaking change",
      "- [v0.2.0](v0.2.0.md) · November 21, 2026 · 1 feature, 1 fix",
      "- [v0.1.0](v0.1.0.md) · November 20, 2026 · no lines on record", "",
    ].join("\n"));
  });
});

describe("versionLines: a tagged version's lines", () => {
  it("the lines Completed places in it, oldest first, release lines and bumps left out; with none placed, its items' own", () => {
    const lines = [
      { text: "Three (T3)", release: null }, { text: "v0.1.0 released: 2 features and fixes", release: "v0.1.0" },
      { text: "The v0.1.0 version bump", release: "v0.1.0" }, { text: "Fix: two (T2)", release: "v0.1.0" }, { text: "One (T1)", release: "v0.1.0" },
    ];
    expect(versionLines({ version: "v0.1.0", items: [] }, lines)).toEqual(["One (T1)", "Fix: two (T2)"]);
    expect(versionLines({ version: "v0.2.0", items: ["T3"] }, lines)).toEqual(["Three (T3)"]);
    expect(versionLines({ version: "v0.3.0", items: [] }, lines)).toEqual([]);
  });
});

describe("the notes gate's file rule (D-T536pub)", () => {
  const raw = (status: string, file: string, mode = "100644") => `:${status === "A" ? "000000" : "100644"} ${status === "D" ? "000000" : mode} 1111111 2222222 ${status}\t${file}`;
  it("notesOnly: version files and the index, added or changed as plain files, and nothing else", () => {
    expect(notesOnly(raw("A", "knowledge/releases/v0.1.0.md") + "\n" + raw("M", "knowledge/releases/index.md"))).toEqual(["knowledge/releases/v0.1.0.md", "knowledge/releases/index.md"]);
    expect(notesOnly(raw("A", "knowledge/releases/v0.1.0.md") + "\n" + raw("M", "app.txt"))).toEqual([]);
    expect(notesOnly(raw("D", "knowledge/releases/v0.1.0.md"))).toEqual([]);
    expect(notesOnly(raw("A", "knowledge/releases/notes.md"))).toEqual([]);
    expect(notesOnly(raw("A", "knowledge/releases/sub/v0.1.0.md"))).toEqual([]);
    expect(notesOnly(raw("A", "knowledge/the-lantern.md"))).toEqual([]);
    expect(notesOnly(raw("A", "knowledge/releases/v0.1.0.md", "120000"))).toEqual([]);
    expect(notesOnly(raw("A", "knowledge/releases/v0.1.0.md", "100755"))).toEqual([]);
    expect(notesOnly("")).toEqual([]);
  });
  it("a concept save can't write into releases/: no slug holds a path, and a file under the folder is no concept's", () => {
    for (const s of ["releases/v0.1.0", "releases/index", "releases/x", "releases%2Fx"]) expect(SLUG.test(s)).toBe(false);
    expect(CONCEPT_FILE.test("knowledge/releases/v0.1.0.md")).toBe(false);
    expect(CONCEPT_FILE.test("knowledge/releases/x.md")).toBe(false);
    expect(conceptOnly(raw("A", "knowledge/releases/x.md"))).toBe("");
    expect(conceptOnly(raw("A", "knowledge/releases/v0.1.0.md"))).toBe("");
  });
});

describe("ringmaster release tagged: a private knowledge base", () => {
  beforeEach(() => { project({ knowledge: "private" }); dataRepo(); });
  it("writes the version's notes and the index in the data folder, committed there; a second run rewrites the same file", () => {
    const r = run("release", ["tagged", "v0.1.0"]);
    expect(r.code, r.err).toBe(0);
    const f = data("knowledge/releases/v0.1.0.md");
    expect(text(f)).toBe("---\ntype: release\ntitle: \"v0.1.0\"\ndescription: \"November 20, 2026 · minor release · 1 feature, 1 fix\"\n---\n\n# v0.1.0\n\nNovember 20, 2026 · minor release · 1 feature, 1 fix\n\n## Features\n\n- One (T1)\n\n## Fixes\n\n- Two (T2)\n");
    expect(text(data("knowledge/releases/index.md"))).toContain("- [v0.1.0](v0.1.0.md) · November 20, 2026 · 1 feature, 1 fix");
    expect(r.out).toMatch(/notes: .*knowledge\/releases, commit [0-9a-f]{7}/);
    expect(at(data(""), "log", "-1", "--format=%s")).toBe("Release notes: v0.1.0");
    expect(at(data(""), "show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual(["knowledge/index.md", "knowledge/releases/index.md", "knowledge/releases/v0.1.0.md"]);
    // nothing in the project's repo
    expect(fs.existsSync(repo + "/knowledge")).toBe(false);
    expect(at(repo, "branch", "--list", "release-notes/*")).toBe("");
    // a second run: the same file, rewritten from the lines as they are now; never a second one
    const done = read(data("team-status.json"));
    put(data("team-status.json"), { ...done, done: done.done.map((t: string) => (t === "One (T1, eng2)" ? "One, reworded (T1, eng2)" : t)) });
    const again = run("release", ["notes", "v0.1.0"]);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain("v0.1.0: 2 lines");
    expect(text(f)).toContain("- One, reworded (T1)");
    expect(fs.readdirSync(data("knowledge/releases")).sort()).toEqual(["index.md", "v0.1.0.md"]);
    // and unchanged text makes no commit
    const before = at(data(""), "rev-parse", "HEAD");
    expect(run("release", ["notes", "v0.1.0"]).out).toContain("nothing new to commit");
    expect(at(data(""), "rev-parse", "HEAD")).toBe(before);
  });
  it("notes for a version that isn't tagged are refused", () => {
    const r = run("release", ["notes", "v0.2.0"]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("v0.2.0 isn't a tagged version in the plan");
    expect(fs.existsSync(data("knowledge/releases"))).toBe(false);
  });
  it("a linked releases folder is never written through", () => {
    const elsewhere = fs.mkdtempSync(path.join(dir, "elsewhere-"));
    fs.mkdirSync(data("knowledge"), { recursive: true });
    fs.symlinkSync(elsewhere, data("knowledge/releases"));
    const r = run("release", ["tagged", "v0.1.0"]);
    // the tag stands; the notes say why they weren't written
    expect(r.code, r.err).toBe(0);
    expect(r.err).toContain("v0.1.0's notes weren't written");
    expect(r.err).toContain("isn't a plain folder");
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    expect(read(data("releases.json"))[0].status).toBe("tagged");
  });
});

describe("ringmaster release notes --backfill", () => {
  it("a three-version plan, one version lacking lines: a file for each that has none, the index newest first, and what it couldn't said", () => {
    project({ knowledge: "private" });
    // v0.1.0 (T1, T2) is tagged above; v0.1.1 is a tag with nothing on record; v0.2.0 holds T3
    tag("v0.1.1", "2026-11-20T11:00:00Z");
    tag("v0.2.0", "2026-11-21T10:00:00Z");
    put(data("team-status.json"), { people: [], done: ["v0.2.0 released: 1 feature or fix", "Three (T3, eng2)", "v0.1.0 released: 2 features and fixes", "Fix: two (T2, eng1)", "One (T1, eng2)"] });
    put(data("releases.json"), [
      { version: "v0.1.0", items: [], status: "tagged", at: "2026-11-20T10:00:00.000Z" },
      { version: "v0.1.1", items: [], status: "tagged", at: "2026-11-20T11:00:00.000Z" },
      { version: "v0.2.0", items: [], status: "tagged", at: "2026-11-21T10:00:00.000Z" },
      { version: "v0.3.0", items: [], status: "planned" },
    ]);
    dataRepo();
    const r = run("release", ["notes", "--backfill"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("v0.1.0: 2 lines");
    expect(r.out).toContain("v0.1.1: no lines on record (its file says so)");
    expect(r.out).toContain("v0.2.0: 1 line");
    expect(r.out).toContain("wrote 3 notes files and the index; no lines on record for v0.1.1");
    expect(fs.readdirSync(data("knowledge/releases")).sort()).toEqual(["index.md", "v0.1.0.md", "v0.1.1.md", "v0.2.0.md"]);
    expect(text(data("knowledge/releases/v0.1.1.md"))).toBe("---\ntype: release\ntitle: \"v0.1.1\"\ndescription: \"November 20, 2026 · patch release\"\n---\n\n# v0.1.1\n\nNovember 20, 2026 · patch release\n\nNo features or fixes are on record for this release.\n");
    expect(text(data("knowledge/releases/v0.2.0.md"))).toContain("November 21, 2026 · minor release · 1 feature since v0.1.1\n\n## Features\n\n- Three (T3)\n");
    expect(text(data("knowledge/releases/index.md")).split("\n").filter(l => l.startsWith("- "))).toEqual([
      "- [v0.2.0](v0.2.0.md) · November 21, 2026 · 1 feature",
      "- [v0.1.1](v0.1.1.md) · November 20, 2026 · no lines on record",
      "- [v0.1.0](v0.1.0.md) · November 20, 2026 · 1 feature, 1 fix",
    ]);
    expect(at(data(""), "log", "-1", "--format=%s")).toBe("Release notes: 3 versions");
    expect(notedVersions(paths()).sort()).toEqual(["v0.1.0", "v0.1.1", "v0.2.0"]);
    // a second backfill has nothing to do, and a file written by hand since is left as it is
    put(data("knowledge/releases/v0.1.1.md"), "by hand\n");
    const again = run("release", ["notes", "--backfill"]);
    expect(again.out).toContain("every tagged version has its notes already (3); nothing written");
    expect(text(data("knowledge/releases/v0.1.1.md"))).toBe("by hand\n");
    // only the missing one is written, and the index keeps them all
    fs.rmSync(data("knowledge/releases/v0.2.0.md"));
    const third = run("release", ["notes", "--backfill"]);
    expect(third.out).toContain("wrote 1 notes file and the index");
    expect(text(data("knowledge/releases/v0.1.1.md"))).toBe("by hand\n");
    expect(text(data("knowledge/releases/index.md")).split("\n").filter(l => l.startsWith("- ")).length).toBe(3);
  });
  it("neither a version nor --backfill, or both: the usage", () => {
    project({ knowledge: "private" });
    expect(run("release", ["notes"]).err).toContain("usage: ringmaster release notes <v> [<project>] | notes --backfill [<project>]");
    expect(run("release", ["notes", "v0.1.0", "--backfill"]).err).toContain("usage: ringmaster release notes");
  });
});

describe("ringmaster release tagged: a public knowledge base with a dev repo (D-T536pub)", () => {
  beforeEach(() => project({ devRemote: DEV }));
  const B = "release-notes/v0.1.0";
  it("the notes go on a branch of their own: a PR with the suite skipped and the scan still required, then merged with no suite after", () => {
    scan("pending");
    const main = head("main");
    let r = run("release", ["tagged", "v0.1.0"]);
    expect(r.code, r.err).toBe(0);
    const sha = head(B);
    expect(at(repo, "diff", "--name-only", `main...${sha}`).split("\n").sort()).toEqual(["knowledge/releases/index.md", "knowledge/releases/v0.1.0.md"]);
    expect(at(repo, "show", `${sha}:knowledge/releases/v0.1.0.md`)).toContain("## Features\n\n- One (T1)");
    expect(r.out).toContain(`branch: ${B} at ${sha.slice(0, 10)}: 2 notes files`);
    expect(r.out).toContain("pr: #1 opened");
    expect(r.out).toMatch(/suite: not run: .*\(D-T536pub\); "Test suite" posted passed/);
    expect(r.out).toMatch(/merge: .*checks still to pass: Private-data scan.*; run ringmaster merge release-notes\/v0\.1\.0 once they pass/);
    expect(statuses(sha)).toEqual([expect.objectContaining({ context: "Test suite", state: "success" })]);
    expect(statuses(sha)[0].description).toContain("D-T536pub");
    expect(prRec(B).suite).toMatchObject({ head: sha, state: "green", skipped: "notes" });
    // no checkout touched, nothing on main yet, the go recorded at the branch's head
    expect(head("main")).toBe(main);
    expect(at(repo, "status", "--porcelain")).toBe("");
    expect(fs.existsSync(repo + "/knowledge")).toBe(false);
    expect(read(data("release-notes.json"))[B]).toMatchObject({ commit: sha, versions: ["v0.1.0"] });
    expect(read(data("release-notes.json"))[B].saved).toBeUndefined();
    // a failed scan refuses the merge, as on any PR
    scan("fail");
    r = run("merge", [B]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("failed Private-data scan");
    // the scan passes: the merge, with no suite after and no done line
    scan("pass");
    const done = read(data("team-status.json")).done;
    r = run("merge", [B]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`merge: ${B} merged into main at`);
    expect(r.out).toContain("suite: not run: the merge changed release notes only (D-T536pub)");
    expect(r.out).toContain("done: none for release notes");
    expect(read(data("pm-log.json")).map((l: { text: string }) => l.text)).toEqual(["Released v0.1.0"]);
    expect(r.out).toContain("pr: main pushed to dev: #1 merged");
    expect(at(repo, "log", "-1", "--format=%s", "main")).toBe(`Merge ${B}: v0.1.0's release notes (D-T536pub)`);
    expect(text(repo + "/knowledge/releases/v0.1.0.md")).toContain("# v0.1.0");
    expect(text(repo + "/knowledge/releases/index.md")).toContain("- [v0.1.0](v0.1.0.md)");
    expect(read(data("release-notes.json"))[B].saved).toMatchObject({ commit: expect.any(String) });
    expect(read(data("team-status.json")).done).toEqual(done);
    expect(fs.existsSync(state + "/main-suite.json")).toBe(false);
    expect(fs.readdirSync(state).filter(f => f.startsWith("pr-suite-"))).toEqual([]);
    // served from the repo's knowledge folder now, and the version has its notes
    expect(notesFile(paths(), "releases/v0.1.0")).toBe(repo + "/knowledge/releases/v0.1.0.md");
    expect(notedVersions(paths())).toEqual(["v0.1.0"]);
    // the same notes again: already this text on main, no second branch commit
    r = run("release", ["notes", "v0.1.0"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("notes: already this text on main");
  });
  it("a notes branch with any other file beside the notes is refused, and its PR runs the suite", () => {
    scan("pending");
    expect(run("release", ["tagged", "v0.1.0"]).code).toBe(0);
    // something else lands on the branch, and the record is moved to that head (the worst case: a record that agrees)
    at(repo, "checkout", "-q", B);
    put(repo + "/app.txt", "changed\n"); at(repo, "add", "app.txt"); at(repo, "commit", "-qm", "more than notes");
    at(repo, "checkout", "-q", "main");
    const rec = read(data("release-notes.json"));
    put(data("release-notes.json"), { [B]: { ...rec[B], commit: head(B) } });
    scan("pass");
    const main = head("main");
    const m = run("merge", [B]);
    expect(m.code).not.toBe(0);
    expect(m.err).toContain("changes more than the notes of v0.1.0 under knowledge/releases/");
    expect(head("main")).toBe(main);
  });
  it("a notes file of a version the record doesn't name is refused too", () => {
    scan("pending");
    expect(run("release", ["tagged", "v0.1.0"]).code).toBe(0);
    at(repo, "checkout", "-q", B);
    put(repo + "/knowledge/releases/v9.9.9.md", "---\ntype: release\n---\n\n# v9.9.9\n"); at(repo, "add", "knowledge/releases/v9.9.9.md"); at(repo, "commit", "-qm", "another version");
    at(repo, "checkout", "-q", "main");
    const rec = read(data("release-notes.json"));
    put(data("release-notes.json"), { [B]: { ...rec[B], commit: head(B) } });
    scan("pass");
    const main = head("main");
    expect(run("merge", [B]).code).not.toBe(0);
    expect(head("main")).toBe(main);
  });
  it("a notes branch with no record at its head doesn't merge: only Release is its go", () => {
    at(repo, "checkout", "-qb", B);
    put(repo + "/knowledge/releases/v0.1.0.md", "---\ntype: release\n---\n\n# v0.1.0\n"); at(repo, "add", "knowledge/releases/v0.1.0.md"); at(repo, "commit", "-qm", "by hand");
    at(repo, "checkout", "-q", "main");
    const main = head("main");
    let m = run("merge", [B]);
    expect(m.code).not.toBe(0);
    expect(head("main")).toBe(main);
    // nor on a record at another head
    put(data("release-notes.json"), { [B]: { commit: "0123456789abcdef0123456789abcdef01234567", versions: ["v0.1.0"], at: "x" } });
    m = run("merge", [B]);
    expect(m.code).not.toBe(0);
    expect(head("main")).toBe(main);
  });
});

describe("ringmaster release tagged: a public knowledge base with no dev repo", () => {
  it("merges straight away, with no suite after and no GitHub call", () => {
    project({});
    const r = run("release", ["tagged", "v0.1.0"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("merge: release-notes/v0.1.0 merged into main at");
    expect(r.out).toContain("suite: not run: the merge changed release notes only (D-T536pub)");
    expect(text(repo + "/knowledge/releases/v0.1.0.md")).toContain("- Two (T2)");
    // the notes merge is part of the tag: "Released v0.1.0" stays the PM's one line, no "Merged release-notes/…" over it
    expect(read(data("pm-log.json"))).toMatchObject([{ text: "Released v0.1.0", kind: "released" }]);
    expect(read(data("pm-log.json"))).toHaveLength(1);
    expect(read(data("release-notes.json"))["release-notes/v0.1.0"].saved).toMatchObject({ commit: expect.any(String) });
    expect(fs.existsSync(`${dir}/gh.log`)).toBe(false);
    expect(fs.existsSync(state + "/main-suite.json")).toBe(false);
  });
});

describe("the board serves a release's notes", () => {
  beforeEach(() => {
    project({ knowledge: "private" });
    put(data("knowledge/releases/v0.1.0.md"), "---\ntype: release\n---\n\n# v0.1.0\n");
    put(data("knowledge/releases/index.md"), "# Releases\n");
    put(data("knowledge/releases/draft.md"), "not a version's notes\n");
    put(data("knowledge/releases/sub/v0.1.0.md"), "a folder under it\n");
    put(data("knowledge/other/v0.1.0.md"), "another folder\n");
    put(data("knowledge/the-lantern.md"), "---\ntype: mechanic\n---\n\n# The lantern\n");
    put(data("secret.txt"), "not knowledge\n");
  });
  it("releases/<version> and releases/index, and a concept by its slug as before", () => {
    expect(knowledgeFile(paths(), "releases/v0.1.0")).toBe(data("knowledge/releases/v0.1.0.md"));
    expect(knowledgeFile(paths(), "releases/index")).toBe(data("knowledge/releases/index.md"));
    expect(knowledgeFile(paths(), "the-lantern")).toBe(data("knowledge/the-lantern.md"));
    expect(knowledgeFile(paths(), "releases/v0.2.0")).toBe(""); // no such file
  });
  it("refuses every other path: `..`, another folder, a folder under releases/, any other name, an encoded slash", () => {
    for (const s of ["releases/../secret", "releases/../../secret.txt", "../secret", "releases/..", "other/v0.1.0", "releases/sub/v0.1.0", "releases/draft", "releases/v0.1.0.md", "releases/v0.1.0/", "/releases/v0.1.0", "releases//v0.1.0", "releases%2Fv0.1.0", "releases/v0.1.0\n", "releases/V0.1.0", "releases", ""])
      expect(knowledgeFile(paths(), s), JSON.stringify(s)).toBe("");
    // the concept route never serves from the folder either
    expect(conceptFile(paths(), "releases/v0.1.0")).toBe("");
  });
  it("never serves through a link: a linked notes file, or a linked releases folder", () => {
    fs.symlinkSync(data("secret.txt"), data("knowledge/releases/v0.3.0.md"));
    expect(knowledgeFile(paths(), "releases/v0.3.0")).toBe("");
    const elsewhere = fs.mkdtempSync(path.join(dir, "elsewhere-"));
    put(path.join(elsewhere, "v0.1.0.md"), "elsewhere\n");
    fs.rmSync(data("knowledge/releases"), { recursive: true });
    fs.symlinkSync(elsewhere, data("knowledge/releases"));
    expect(knowledgeFile(paths(), "releases/v0.1.0")).toBe("");
    expect(releaseNotes(paths(), "v0.1.0")).toBe("");
  });
  it("says which versions have notes: releaseNotes, and withNotes on the Done groups (doneGroups[].notes, T535's field)", () => {
    expect(releaseNotes(paths(), "v0.1.0")).toBe("releases/v0.1.0");
    expect(releaseNotes(paths(), "v0.2.0")).toBe("");
    const groups = [{ version: "v0.2.0", lines: ["Three"] }, { version: "v0.1.0", lines: ["One"] }, { lines: ["unreleased"] }];
    expect(withNotes(paths(), groups)).toEqual([{ version: "v0.2.0", lines: ["Three"] }, { version: "v0.1.0", lines: ["One"], notes: "releases/v0.1.0" }, { lines: ["unreleased"] }]);
    expect(withNotes(paths(), undefined)).toEqual([]);
  });
});
