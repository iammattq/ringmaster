// The eval's hidden test for T344 (core/eval, T461): "a release marked late reads as empty". From the merge's test
// (test/t344-release-late.test.ts), its `ringmaster release tagged` block only: the unit tests above it called the fix's
// new functions (releaseSpot, inTagOf, tagAt, releaseLineText). Through the CLI, a correct fix with other names passes.
// Left out: the stderr wording when nothing can be placed, and that case's exit code; kept: no line counts what isn't
// in the tag (no guess).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

  // T461 send-back: the fix's own test wants no line at all; a fix that writes the release's line below T2, counting
  // nothing, is as right. Kept: T2 stays on top, and no line counts it
  it("nothing above the last release line is in the tag: T2 stays on top and no line counts it (never a guess)", () => {
    commit("Merge t1: one (T1)", "2026-11-20T09:00:00Z");
    gitAt(null, "tag", "v0.1.0");
    gitAt(null, "tag", "v0.2.0");
    commit("Merge t2: two (T2)", "2026-11-21T09:00:00Z");
    const done = ["Two (T2)", "v0.1.0 released: 1 feature or fix", "One (T1)"];
    put(data("team-status.json"), { people: [], done });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged", at: "2026-11-20T09:00:00.000Z" }, { version: "v0.2.0", items: [], status: "ready" }]);
    run("tagged", "v0.2.0");
    const after: string[] = read(data("team-status.json")).done;
    expect(after[0]).toBe("Two (T2)");
    expect(after.filter(l => done.includes(l))).toEqual(done);
    // a line the fix adds counts none: "1 feature or fix" (or more) would be T2's
    expect(after.filter(l => !done.includes(l)).filter(l => /\b[1-9]\d* features?\b/.test(l))).toEqual([]);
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
