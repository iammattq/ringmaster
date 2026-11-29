// A release marked late (T344, D-lateTag): `ringmaster release tagged <v>` works from the tag, not the clock. `at` is
// the tag's own date; the release line sits just above the newest done line whose work is in the tag (never at the top
// by default), and its count is the lines it places, not the plan's items.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { inTagOf, releaseLineText, releaseSpot, tagAt } from "../core/release.mjs";

describe("releaseSpot: by the tag", () => {
  const inTag = (codes: string[]) => (t: string) => codes.some(c => t.includes(`(${c}`));
  it("goes just above the newest line in the tag; newer lines stay above; the count is the lines it places", () => {
    const done = ["Four (T4)", "Three (T3)", "Fix: two (T2)", "The v0.1.0 version bump", "One (T1)"];
    expect(releaseSpot(done, inTag(["T1", "T2"]))).toEqual({ at: 2, count: 2 });
  });
  it("searches only above the last release line: an older release's lines never place it", () => {
    const done = ["Three (T3)", "v0.1.0 released: 2 features and fixes", "Fix: two (T2)", "One (T1)"];
    expect(releaseSpot(done, inTag(["T1", "T2"]))).toBeNull();
    expect(releaseSpot(["Four (T4)", ...done], inTag(["T1", "T2", "T3"]))).toEqual({ at: 1, count: 1 });
  });
  it("a hand-edited { text } entry and a harness window-closed line: read, the latter never counted", () => {
    const done = [{ text: "Two (T2)" }, "eng1's window closed by the harness", "One (T1)"];
    expect(releaseSpot(done, inTag(["T2"]))).toEqual({ at: 0, count: 2 });
  });
  it("the line reads its count", () => {
    expect(releaseLineText("v0.2.0", 1)).toBe("v0.2.0 released: 1 feature or fix");
    expect(releaseLineText("v0.2.0", 0)).toBe("v0.2.0 released: 0 features and fixes");
  });
});

describe("inTagOf: a done line's work in the tag", () => {
  const log = [{ hash: "c3", subject: "Merge t3: three (T3)" }, { hash: "c1", subject: "Merge t1: one (T1, D-T1m)" }, { hash: "c9", subject: "after T5 (D-T5x)" }];
  const anc = (inside: string[]) => (h: string) => inside.includes(h);
  it("by its card's newest merge on main, its commit hash, or its own code among the items", () => {
    const f = inTagOf({ version: "v0.1.0", items: ["T2", "F12"] }, { "Card twelve": "F12" }, log, anc(["c1", "abc1234"]));
    expect(f("One (T1, eng1)")).toBe(true);
    expect(f("Three (T3)")).toBe(false);
    expect(f("Two (T2)")).toBe(true);
    expect(f("Card twelve")).toBe(true);
    expect(f("Hand fix abc1234")).toBe(true);
    // a code only mentioned, or dash-joined (a decision), is no line's own
    expect(f("Follow-up to T2 (T6)")).toBe(false);
    expect(f("Rule (D-T5x)")).toBe(false);
  });
  it("tagAt: the tag's own date as ISO; null when unknown", () => {
    expect(tagAt([{ tag: "v0.1.0", at: "2026-11-28T19:39:16-05:00" }], "v0.1.0")).toBe("2026-11-29T00:39:16.000Z");
    expect(tagAt([{ tag: "v0.1.0" }], "v0.1.0")).toBeNull();
    expect(tagAt([], "v0.1.0")).toBeNull();
  });
});

describe("ringmaster release tagged, marked late", () => {
  const ROOT = path.resolve(__dirname, "..");
  let dir: string, repo: string;
  const data = (f: string) => path.join(repo, ".ringmaster", f);
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const gitAt = (when: string | null, ...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], {
    encoding: "utf8", env: { ...process.env, ...(when ? { GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } : {}) },
  });
  const commit = (subject: string, when: string | null = null) => gitAt(when, "commit", "-q", "--allow-empty", "-m", subject);
  const run = (...a: string[]) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    return spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude" } });
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t344-"));
    repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    gitAt(null, "init", "-q", "-b", "main");
    commit("start", "2026-11-20T08:00:00Z");
    put(data("decisions.json"), { decide: [], look: [], run: [] });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("a tag older than newer done lines, items emptied: at is the tag's date, the line sits at the tag and counts what it places", () => {
    commit("Merge t1: one (T1)", "2026-11-20T09:00:00Z");
    commit("Merge t2: Fix: two (T2, D-T2m)", "2026-11-20T09:30:00Z");
    gitAt("2026-11-20T10:00:00Z", "tag", "-a", "v0.1.0", "-m", "v0.1.0");
    commit("Merge t3: three (T3)", "2026-11-21T09:00:00Z");
    commit("Merge t4: four (T4)", "2026-11-21T10:00:00Z");
    put(data("team-status.json"), { people: [], done: ["Four (T4, eng1)", "Three (T3, eng2)", "Fix: two (T2, eng1)", "One (T1, eng2)"] });
    put(data("releases.json"), [{ version: "v0.1.0", items: [], status: "ready" }, { version: "v0.2.0", items: ["T3", "T4"], status: "planned" }]);
    const r = run("tagged", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    const v = read(data("releases.json"))[0];
    expect(v).toMatchObject({ status: "tagged", at: "2026-11-20T10:00:00.000Z" });
    expect(read(data("team-status.json")).done).toEqual(["Four (T4, eng1)", "Three (T3, eng2)", "v0.1.0 released: 2 features and fixes", "Fix: two (T2, eng1)", "One (T1, eng2)"]);
    // its metrics window ends at the tag
    expect(read(data("metrics/v0.1.0.json"))).toMatchObject({ version: "v0.1.0", to: "2026-11-20T10:00:00.000Z" });
  });

  it("the next one marked late too: placed above the older release line's lines, never at the top; a lightweight tag dates by its commit", () => {
    commit("Merge t1: one (T1)", "2026-11-20T09:00:00Z");
    gitAt(null, "tag", "v0.1.0");
    commit("Merge t2: two (T2)", "2026-11-21T09:00:00Z");
    commit("Merge t3: three (T3)", "2026-11-21T09:30:00Z");
    gitAt(null, "tag", "v0.2.0");
    commit("Merge t4: four (T4)", "2026-11-22T09:00:00Z");
    put(data("team-status.json"), { people: [], done: ["Four (T4)", "Three (T3)", "Two (T2)", "v0.1.0 released: 1 feature or fix", "One (T1)"] });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", at: "2026-11-20T09:00:00.000Z" }, { version: "v0.2.0", items: [], status: "ready" }]);
    const r = run("tagged", "v0.2.0");
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("releases.json"))[1].at).toBe("2026-11-21T09:30:00.000Z");
    expect(read(data("team-status.json")).done).toEqual(["Four (T4)", "v0.2.0 released: 2 features and fixes", "Three (T3)", "Two (T2)", "v0.1.0 released: 1 feature or fix", "One (T1)"]);
  });

  it("nothing above the last release line is in the tag: it says so and writes no line, the version tagged all the same", () => {
    commit("Merge t1: one (T1)", "2026-11-20T09:00:00Z");
    gitAt(null, "tag", "v0.1.0");
    gitAt(null, "tag", "v0.2.0");
    commit("Merge t2: two (T2)", "2026-11-21T09:00:00Z");
    const done = ["Two (T2)", "v0.1.0 released: 1 feature or fix", "One (T1)"];
    put(data("team-status.json"), { people: [], done });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", at: "2026-11-20T09:00:00.000Z" }, { version: "v0.2.0", items: [], status: "ready" }]);
    const r = run("tagged", "v0.2.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toMatch(/v0\.2\.0: no done line above the last release line is in the tag/);
    expect(read(data("team-status.json")).done).toEqual(done);
    expect(read(data("releases.json"))[1].status).toBe("tagged");
  });

  it("tagged and marked in the same minute: unchanged in effect (at is the tag's moment, the line above its items' lines)", () => {
    put(data("team-status.json"), { people: [], done: ["Newest (T3)", "Fix: middle (T2)", "Oldest (T1)"] });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1", "T2"], status: "ready" }]);
    const before = Date.now();
    gitAt(null, "tag", "-a", "v0.1.0", "-m", "v0.1.0");
    const r = run("tagged", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    const at = Date.parse(read(data("releases.json"))[0].at);
    expect(Math.abs(at - before)).toBeLessThan(60_000);
    expect(read(data("team-status.json")).done).toEqual(["Newest (T3)", "v0.1.0 released: 2 features and fixes", "Fix: middle (T2)", "Oldest (T1)"]);
  });
});
