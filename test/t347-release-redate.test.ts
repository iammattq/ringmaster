// T347 (D-redate): `ringmaster release redate <v> [--with-next]` sets a tagged version's `at` from its tag, banks its
// PM-cost window again and rewrites its snapshot; no other version's window or snapshot changes, and a next version
// whose window moved is named (or, with --with-next, redated and rebuilt too).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { redatePlan } from "../core/release.mjs";
// @ts-ignore
import { windows } from "../core/metrics.mjs";

describe("redatePlan", () => {
  const tags = [{ tag: "v0.1.0", at: "2026-11-20T10:00:00Z" }, { tag: "v0.2.0", at: "2026-11-21T10:00:00Z" }, { tag: "v0.3.0", at: "2026-11-22T10:00:00Z" }];
  const plan = () => [
    { version: "v0.1.0", items: [], status: "tagged", at: "2026-11-20T10:00:00.000Z" },
    { version: "v0.2.0", items: [], status: "tagged", at: "2026-11-21T15:00:00.000Z" }, // marked late
    { version: "v0.3.0", items: [], status: "tagged", at: "2026-11-22T10:00:00.000Z" },
    { version: "v0.4.0", items: ["T9"], status: "planned" },
  ];
  it("refuses a version not in the plan, not tagged, or with no tag", () => {
    expect(() => redatePlan(plan(), tags, "v9.0.0", { windows })).toThrow(/no version v9.0.0 in the plan/);
    expect(() => redatePlan(plan(), tags, "v0.4.0", { windows })).toThrow(/isn't tagged as released/);
    expect(() => redatePlan(plan(), tags.filter(t => t.tag !== "v0.2.0"), "v0.2.0", { windows })).toThrow(/there's no tag v0.2.0/);
  });
  it("sets at from the tag; the version's window is rebuilt, the next one's named as moved", () => {
    const r = redatePlan(plan(), tags, "0.2.0", { windows });
    expect(r.dated).toEqual([{ version: "v0.2.0", from: "2026-11-21T15:00:00.000Z", to: "2026-11-21T10:00:00.000Z" }]);
    expect(r.plan[1].at).toBe("2026-11-21T10:00:00.000Z");
    expect(r.targets).toEqual(["v0.2.0"]);
    expect(r.next).toBe("v0.3.0");
    expect(r.moved).toEqual([]); // the next is the caller's to name, from its bank
  });
  it("--with-next: the next is redated (or kept) and rebuilt too; nothing else moves", () => {
    const r = redatePlan(plan(), tags, "v0.2.0", { withNext: true, windows });
    expect(r.dated.map((d: { version: string }) => d.version)).toEqual(["v0.2.0"]);
    expect(r.targets).toEqual(["v0.2.0", "v0.3.0"]);
    expect(r.moved).toEqual([]);
  });
  it("already at the tag's date: nothing dated", () => {
    const r = redatePlan(plan(), tags, "v0.1.0", { windows });
    expect(r.next).toBe("v0.2.0");
    expect(r).toMatchObject({ dated: [], targets: ["v0.1.0"], moved: [] });
  });
});

describe("ringmaster release redate", () => {
  const ROOT = path.resolve(__dirname, "..");
  let dir: string, repo: string;
  const data = (f: string) => path.join(repo, ".ringmaster", f);
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const gitAt = (when: string | null, ...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], {
    encoding: "utf8", env: { ...process.env, ...(when ? { GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } : {}) },
  });
  const commit = (subject: string, when: string) => gitAt(when, "commit", "-q", "--allow-empty", "-m", subject);
  const run = (...a: string[]) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    return spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude", RINGMASTER_AGY_BRAIN: dir + "/brain" } });
  };
  // a PM reply in the project's transcript folder
  const reply = (at: string, id: string) => ({ type: "assistant", timestamp: at, message: { id, model: "claude-opus-5-5", usage: { input_tokens: 1000, output_tokens: 100 } } });
  const transcripts = (rows: unknown[]) => {
    const f = `${dir}/claude/${repo.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  };
  const LATE = "2026-11-21T15:00:00.000Z";
  const SNAPS: [string, string | null, string][] = [["v0.1.0", null, "2026-11-20T10:00:00.000Z"], ["v0.2.0", "2026-11-20T10:00:00.000Z", LATE], ["v0.3.0", LATE, "2026-11-22T12:00:00.000Z"]];
  const snap = (v: string, from: string | null, to: string) => ({ v: 1, version: v, from, to, stale: true });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t347-"));
    repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    gitAt(null, "init", "-q", "-b", "main");
    commit("start", "2026-11-20T08:00:00Z");
    commit("Merge t1: one (T1)", "2026-11-20T09:00:00Z");
    gitAt("2026-11-20T10:00:00Z", "tag", "-a", "v0.1.0", "-m", "v0.1.0");
    commit("Merge t2: two (T2)", "2026-11-21T09:00:00Z");
    gitAt("2026-11-21T10:00:00Z", "tag", "-a", "v0.2.0", "-m", "v0.2.0"); // annotated: the tagger date
    commit("Merge t3: three (T3)", "2026-11-22T10:00:00Z");
    gitAt(null, "tag", "v0.3.0"); // lightweight: the commit date
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    put(data("team-status.json"), { people: [], done: ["Three (T3)", "v0.2.0 released: 1 feature or fix", "Two (T2)", "v0.1.0 released: 1 feature or fix", "One (T1)"] });
    put(data("releases.json"), [
      { version: "v0.1.0", items: ["T1"], status: "tagged", at: "2026-11-20T10:00:00.000Z" },
      { version: "v0.2.0", items: ["T2"], status: "tagged", at: LATE },
      { version: "v0.3.0", items: ["T3"], status: "tagged", at: "2026-11-22T12:00:00.000Z" },
      { version: "v0.4.0", items: [], status: "planned" },
    ]);
    // one reply between the tag and the late date: it moves from v0.2.0's window to v0.3.0's
    transcripts([reply("2026-11-20T11:00:00Z", "a"), reply("2026-11-21T12:00:00Z", "b"), reply("2026-11-22T09:00:00Z", "c")]);
    // the bank and snapshots as written with the late date (stale markers)
    const stale = (v: string, from: string | null, to: string, replies: number) => ({ from, to, usd: 9, out: 9, fresh: 9, replies, sessions: 1, partial: false, at: "2026-11-23T00:00:00.000Z" });
    put(data("metrics/pm-cost.json"), { v: 1, pricesAt: "x", windows: {
      "v0.1.0": stale("v0.1.0", null, "2026-11-20T10:00:00.000Z", 1),
      "v0.2.0": stale("v0.2.0", "2026-11-20T10:00:00.000Z", LATE, 2),
      "v0.3.0": stale("v0.3.0", LATE, "2026-11-22T12:00:00.000Z", 1),
    } });
    for (const [v, from, to] of SNAPS) put(data(`metrics/${v}.json`), snap(v, from, to));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("refuses: not in the plan, not tagged, no git tag; nothing written", () => {
    const before = fs.readFileSync(data("releases.json"), "utf8");
    expect(run("redate", "v9.9.9").stderr).toMatch(/no version v9.9.9 in the plan/);
    expect(run("redate", "v0.4.0").stderr).toMatch(/isn't tagged as released/);
    gitAt(null, "tag", "-d", "v0.2.0");
    const r = run("redate", "v0.2.0");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/there's no tag v0.2.0/);
    expect(run("redate").stderr).toMatch(/usage: ringmaster release redate/);
    expect(fs.readFileSync(data("releases.json"), "utf8")).toBe(before);
  });

  it("an annotated tag: at to the tagger date, its window banked again and its snapshot rewritten; no other changes; the next named", () => {
    const bank0 = read(data("metrics/pm-cost.json"));
    const r = run("redate", "v0.2.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`v0.2.0: at ${LATE} → 2026-11-21T10:00:00.000Z (its tag)`);
    expect(r.stdout).toMatch(/v0.3.0's window starts at v0.2.0's date.*redate v0.2.0 --with-next/);
    expect(r.stdout).not.toMatch(/also moved/);
    const plan = read(data("releases.json"));
    expect(plan.map((v: { at?: string }) => v.at)).toEqual(["2026-11-20T10:00:00.000Z", "2026-11-21T10:00:00.000Z", "2026-11-22T12:00:00.000Z", undefined]);
    const bank = read(data("metrics/pm-cost.json"));
    expect(bank.windows["v0.2.0"]).toMatchObject({ from: "2026-11-20T10:00:00.000Z", to: "2026-11-21T10:00:00.000Z", replies: 1 });
    expect(bank.windows["v0.1.0"]).toEqual(bank0.windows["v0.1.0"]);
    expect(bank.windows["v0.3.0"]).toEqual(bank0.windows["v0.3.0"]);
    expect(read(data("metrics/v0.2.0.json"))).toMatchObject({ v: 3, version: "v0.2.0", from: "2026-11-20T10:00:00.000Z", to: "2026-11-21T10:00:00.000Z" });
    expect(read(data("metrics/v0.1.0.json"))).toEqual(snap(...SNAPS[0]));
    expect(read(data("metrics/v0.3.0.json"))).toEqual(snap(...SNAPS[2]));
  });

  it("--with-next: the next one (a lightweight tag: its commit date) redated and rebuilt too; the one before untouched", () => {
    const bank0 = read(data("metrics/pm-cost.json"));
    const r = run("redate", "v0.2.0", "--with-next");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.3.0: at 2026-11-22T12:00:00.000Z → 2026-11-22T10:00:00.000Z (its tag)");
    expect(r.stdout).not.toMatch(/stale now/);
    expect(read(data("releases.json"))[2].at).toBe("2026-11-22T10:00:00.000Z");
    const bank = read(data("metrics/pm-cost.json"));
    expect(bank.windows["v0.3.0"]).toMatchObject({ from: "2026-11-21T10:00:00.000Z", to: "2026-11-22T10:00:00.000Z", replies: 2 });
    expect(bank.windows["v0.1.0"]).toEqual(bank0.windows["v0.1.0"]);
    expect(read(data("metrics/v0.3.0.json"))).toMatchObject({ version: "v0.3.0", from: "2026-11-21T10:00:00.000Z", to: "2026-11-22T10:00:00.000Z" });
    expect(read(data("metrics/v0.1.0.json"))).toEqual(snap(...SNAPS[0]));
  });

  it("already at its tag's date: says so and changes nothing", () => {
    const files = ["releases.json", "metrics/pm-cost.json", "metrics/v0.1.0.json"].map(f => fs.readFileSync(data(f), "utf8"));
    const r = run("redate", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.1.0: already at the tag's date, window and snapshot matching; nothing changed");
    expect(["releases.json", "metrics/pm-cost.json", "metrics/v0.1.0.json"].map(f => fs.readFileSync(data(f), "utf8"))).toEqual(files);
  });

  it("a plain run, then the --with-next rerun its hint names: the rerun rebuilds the next version", () => {
    expect(run("redate", "v0.2.0").status).toBe(0);
    const r = run("redate", "v0.2.0", "--with-next");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/v0.2.0: at|v0.2.0: PM-cost/); // v0.2.0 is right now: dated and rebuilt by the first run
    expect(r.stdout).toContain("v0.3.0: at 2026-11-22T12:00:00.000Z → 2026-11-22T10:00:00.000Z (its tag)");
    expect(r.stdout).toContain("v0.3.0: PM-cost window banked again (2026-11-21T10:00:00.000Z → 2026-11-22T10:00:00.000Z)");
    expect(read(data("metrics/pm-cost.json")).windows["v0.3.0"]).toMatchObject({ from: "2026-11-21T10:00:00.000Z", to: "2026-11-22T10:00:00.000Z", replies: 2 });
    expect(read(data("metrics/v0.3.0.json"))).toMatchObject({ from: "2026-11-21T10:00:00.000Z", to: "2026-11-22T10:00:00.000Z" });
    // the next one already at its tag's date: the rerun still rebuilds its stale window
    put(data("metrics/v0.3.0.json"), snap(...SNAPS[2]));
    const again = run("redate", "v0.2.0", "--with-next");
    expect(again.stdout).toContain("v0.3.0: PM-cost window banked again");
    expect(read(data("metrics/v0.3.0.json"))).toMatchObject({ from: "2026-11-21T10:00:00.000Z" });
  });

  it("a rebuild that throws after at is written: the rerun finds the window stale and rebuilds it", () => {
    fs.rmSync(data("metrics/v0.2.0.json"));
    fs.mkdirSync(data("metrics/v0.2.0.json")); // the snapshot can't be written
    const r = run("redate", "v0.2.0");
    expect(r.status).not.toBe(0);
    expect(read(data("releases.json"))[1].at).toBe("2026-11-21T10:00:00.000Z");
    fs.rmSync(data("metrics/v0.2.0.json"), { recursive: true });
    const again = run("redate", "v0.2.0");
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).not.toMatch(/nothing changed/);
    expect(again.stdout).toContain("v0.2.0: PM-cost window banked again");
    expect(read(data("metrics/v0.2.0.json"))).toMatchObject({ version: "v0.2.0", from: "2026-11-20T10:00:00.000Z", to: "2026-11-21T10:00:00.000Z" });
  });
});
