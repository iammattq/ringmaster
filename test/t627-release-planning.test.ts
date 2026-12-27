// T627: release planning several versions ahead. A done line belongs to its own card, not every card its text mentions
// (one project's T384 line, "as Ringmaster did in T515"); `release unplan` takes an item out of a planned version; a card
// planned ahead keeps its version through its merge; the Release details list every planned version oldest first by semver.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { autoPlan, cutCommit, cutPlan, names, placeByMerge, planInto, refOf, releaseState, unplanFrom } from "../core/release.mjs";
// @ts-ignore
import { ideasOf } from "../core/board/ideas.mjs";

const L = (text: string, extra: object = {}) => ({ text, release: null as string | null, by: "none", ...extra });
const tags = [{ tag: "v0.50.0" }];
const T384 = "Fix: Turn off CodeRabbit per-PR auto review: auto_review.enabled false, as Ringmaster did in T515 (T384, eng2)";

describe("a done line is placed by its own card, not one it mentions (fault 1)", () => {
  it("names and refOf read the line's own codes: its final parenthetical, else its first code", () => {
    expect(names("T384", L(T384))).toBe(true);
    expect(names("T515", L(T384))).toBe(false);
    expect(refOf(L(T384))).toBe("T384");
    // no final parenthetical: the first code is the line's
    expect(names("T9", L("T9 the rim, after T8"))).toBe(true);
    expect(names("T8", L("T9 the rim, after T8"))).toBe(false);
    // a merge that finished two cards owns both
    expect(names("T378", L("Clean-up after T378: merge (T382, T378, D-T382-merge)"))).toBe(true);
  });
  it("T384's case: planned into v0.52, its line mentioning T515: v0.51 holds neither T384 nor a stray T515", () => {
    const lines = [L(T384), L("Both hands retired (T353, eng1)")];
    // the line landed before any plan: autoPlan plans it by its own card, never by the T515 it mentions
    const auto = autoPlan(lines, tags, [{ version: "v0.51.0", items: ["T353"], status: "planned" }]);
    expect(auto.flatMap((v: { items: string[] }) => v.items)).toEqual(["T353", "T384"]);
    expect(auto.flatMap((v: { items: string[] }) => v.items)).not.toContain("T515");
    // planned into v0.52: it shows there, and v0.51 has only its own line
    const plan = [{ version: "v0.51.0", items: ["T353"], status: "planned" }, { version: "v0.52.0", items: ["T384"], status: "planned" }];
    const s = releaseState(lines, tags, plan);
    expect(s.versions.map((v: { version: string; lines: { text: string }[] }) => [v.version, v.lines.map(l => l.text)])).toEqual([
      ["v0.51.0", ["Both hands retired (T353, eng1)"]],
      ["v0.52.0", [T384]],
    ]);
    // the old workaround (T515 planned into v0.52 to move the line) is now an item no line names: work still to land
    const old = releaseState(lines, tags, [{ version: "v0.51.0", items: ["T353", "T515"], status: "planned" }, { version: "v0.52.0", items: ["T384"], status: "planned" }]);
    expect(old.versions[0]).toMatchObject({ version: "v0.51.0", pending: ["T515"] });
    expect(old.versions[1].lines.map((l: { text: string }) => l.text)).toEqual([T384]);
  });
  it("a line mentioning a released card isn't placed in that card's tag by its merge", () => {
    const log = [{ hash: "aaa1111", subject: "Merge t300: the rim (T300)" }];
    const [l] = placeByMerge([L("Fix: regression from T300 (T365)")], log, () => "v0.40.0");
    expect(l.release).toBeNull();
  });
  it("the cut's commit is its own cards' merge, not a later merge of a card its lines mention", () => {
    const log = [{ hash: "bbb2222", subject: "Merge t515: later work (T515)" }, { hash: "aaa1111", subject: "Merge t384: CodeRabbit off (T384)" }];
    expect(cutCommit({ version: "v0.51.0", items: ["F1"], status: "planned" }, [L(T384, { id: "F1" })], log)).toBe("aaa1111");
  });
  it("a later merge whose subject only mentions the version's card isn't its cut commit", () => {
    const log = [{ hash: "ccc3333", subject: "Merge t609-cards-check-gaps: the cards check closes T596's gaps (T609, D-T609m)" }, { hash: "ddd4444", subject: "Merge t596-cards-check: the cards check (T596, D-T596m)" }];
    expect(cutCommit({ version: "v0.51.0", items: ["T596"], status: "planned" }, [], log)).toBe("ddd4444");
    expect(cutCommit({ version: "v0.52.0", items: ["T609"], status: "planned" }, [], log)).toBe("ccc3333");
  });
});

describe("release unplan (fault 2)", () => {
  const lines = [L("Second (T2)"), L("First (T1)")];
  const plan = [{ version: "v0.51.0", items: ["T1", "T515"], status: "planned" }, { version: "v0.52.0", items: ["T2", "T3"], status: "planned" }];
  it("takes items out of a planned version; a landed one is unplanned until the next plan, one still to land is off the plan", () => {
    const p = unplanFrom(lines, tags, plan, "v0.51.0", ["T515"]);
    expect(p.map((v: { version: string; items: string[] }) => [v.version, v.items])).toEqual([["v0.51.0", ["T1"]], ["v0.52.0", ["T2", "T3"]]]);
    const q = unplanFrom(lines, tags, plan, "v0.52.0", ["T2"]);
    expect(releaseState(lines, tags, q).lines.find((l: { text: string }) => l.text === "Second (T2)").version).toBeNull();
    // the next plan (a merge runs it) puts the line in the next planned version, as any new line
    expect(autoPlan(lines, tags, q).map((v: { items: string[] }) => v.items)).toEqual([["T1", "T515", "T2"], ["T3"]]);
  });
  it("a version left empty goes; the rest are renumbered", () => {
    const p = unplanFrom(lines, tags, plan, "v0.51.0", ["T1", "T515"]);
    expect(p.map((v: { version: string; items: string[] }) => [v.version, v.items])).toEqual([["v0.51.0", ["T2", "T3"]]]);
  });
  it("refuses a version not in the plan, one that isn't planned, no items, and an item it doesn't hold", () => {
    expect(() => unplanFrom(lines, tags, plan, "v0.60.0", ["T1"])).toThrow(/no version v0.60.0/);
    expect(() => unplanFrom(lines, tags, [{ ...plan[0], status: "ready" }], "v0.51.0", ["T1"])).toThrow(/v0.51.0 is ready: unplan takes items out of a planned version only/);
    expect(() => unplanFrom(lines, tags, plan, "v0.51.0", [])).toThrow(/name the items/);
    expect(() => unplanFrom(lines, tags, plan, "v0.51.0", ["T2"])).toThrow(/v0.51.0 doesn't hold T2 \(it holds T1, T515\)/);
  });
});

describe("a card planned ahead that lands early ships in the next release (T1072; was T627 fault 3)", () => {
  // T365 planned into v0.52 before it merged; the merge's step 6 runs `release plan` (autoPlan) with v0.51 still open
  const plan = [{ version: "v0.51.0", items: ["T351", "T353"], status: "planned" }, { version: "v0.52.0", items: ["T359", "T365", "T400"], status: "planned" }];
  const before = [L("Round 1 switches (T359, eng3)"), L("Both hands retired (T353)"), L("Skip clearing empty drawings (T351)")];
  it("its line, even one mentioning a v0.51 card, is in v0.51, still the cut; a card not landed stays in v0.52", () => {
    for (const text of ["Optics 2, tap anywhere: merge (T365, D-T365-merge)", "Optics 2, after T351's drawings: merge (T365, D-T365-merge)"]) {
      const lines = [L(text), ...before];
      const p = autoPlan(lines, tags, plan);
      expect(p.map((v: { version: string; items: string[] }) => [v.version, v.items])).toEqual([["v0.51.0", ["T351", "T353", "T359", "T365"]], ["v0.52.0", ["T400"]]]);
      const s = releaseState(lines, tags, p);
      expect(s.versions.map((v: { version: string; lines: { text: string }[] }) => [v.version, v.lines.length])).toEqual([["v0.51.0", 4], ["v0.52.0", 0]]);
      expect(s.lines.find((l: { text: string }) => l.text === text).version).toBe("v0.51.0");
      expect(cutPlan(lines, tags, p).version).toBe("v0.51.0");
    }
  });
});

describe("planned versions oldest first by semver (fault 4)", () => {
  const group = (version: string) => ({ version, status: "planned", lines: [{ text: `Work in ${version} (T1)`, version }], pending: [] });
  const done = (versions: string[]) => ideasOf({ completed: { lines: [], releases: [] }, releases: { versions: versions.map(group), lines: [] } }, new Date("2026-12-12T00:00:00Z").getTime()).doneGroups.map((g: { version: string }) => g.version);
  it("every open version is a Done group, by number, not the plan's order", () => {
    expect(done(["v0.10.0", "v0.9.0"])).toEqual(["v0.9.0", "v0.10.0"]);
    expect(done(["v0.52.0", "v0.51.0"])).toEqual(["v0.51.0", "v0.52.0"]);
    expect(done(["v0.51.0", "v0.52.0", "v0.51.1"])).toEqual(["v0.51.0", "v0.51.1", "v0.52.0"]);
  });
  it("the plan itself is kept in version order, so the first open version (the cut, Release…) is the oldest", () => {
    const lines = [L("Fix: b (T2)"), L("Feature a (T1)")];
    // a planned version renumbered past a ready one comes after it
    const plan = [{ version: "v0.51.0", items: ["T1"], status: "planned" }, { version: "v0.52.0", items: ["T2"], status: "ready" }];
    const p = planInto(lines, tags, plan, "v0.51.0", ["T1"], undefined);
    expect(p.map((v: { version: string; status: string }) => [v.version, v.status])).toEqual([["v0.52.0", "ready"], ["v0.53.0", "planned"]]);
    expect(cutPlan(lines, tags, p).version).toBe("v0.52.0");
  });
});

describe("ringmaster release unplan (the CLI)", () => {
  const ROOT = path.resolve(__dirname, "..");
  let dir: string, repo: string;
  const data = (f: string) => path.join(repo, ".ringmaster", f);
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
  const run = (...a: string[]) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    return spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude" } });
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t627-"));
    repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
    execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "start"]);
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    put(data("team-status.json"), { people: [], done: [T384, "Both hands retired (T353, eng1)"] });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T353", "T515"], status: "planned" }, { version: "v0.2.0", items: ["T384"], status: "planned" }]);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("drops the item, writes the plan and shows it; refuses an item the version doesn't hold", () => {
    const r = run("unplan", "v0.1.0", "T515");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("out of v0.1.0: T515");
    expect(JSON.parse(fs.readFileSync(data("releases.json"), "utf8")).map((v: { items: string[] }) => v.items)).toEqual([["T353"], ["T384"]]);
    const no = run("unplan", "v0.1.0", "T515");
    expect(no.status).not.toBe(0);
    expect(no.stderr).toContain("v0.1.0 doesn't hold T515");
  });
});
