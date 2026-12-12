// Release planning (T44): kinds, the next version per D278, the plan, the warning; and `ringmaster release` on a
// scratch project with a real git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { askedFor, autoPlan, bump, releaseKind, cutCommit, cutPlan, cutRun, readyPlan, rootArg, goPlan, holdPlan, kindOf, latestTag, names, planInto, prepOf, releaseState, releaseWarning } from "../core/release.mjs";

const L = (text: string, extra: object = {}) => ({ text, release: null as string | null, by: "none", ...extra });

describe("kinds and versions (D278)", () => {
  it("reads a line's kind from its prefix", () => {
    expect(kindOf("Fix: the rim")).toBe("fix");
    expect(kindOf("Breaking: the config moved")).toBe("breaking");
    expect(kindOf("Nudge on a queued card (T30)")).toBe("feature");
  });
  it("in v0: a feature or breaking change is a minor, fixes only a patch; the first release is v0.1.0", () => {
    expect(bump(null, ["feature", "fix"])).toBe("v0.1.0");
    expect(bump(null, ["fix"])).toBe("v0.0.1");
    expect(bump("v0.3.1", ["fix", "fix"])).toBe("v0.3.2");
    expect(bump("v0.3.1", ["breaking"])).toBe("v0.4.0");
  });
  it("from v1: strict semver", () => {
    expect(bump("v1.2.3", ["breaking", "fix"])).toBe("v2.0.0");
    expect(bump("v1.2.3", ["feature", "fix"])).toBe("v1.3.0");
    expect(bump("v1.2.3", ["fix"])).toBe("v1.2.4");
  });
  it("the next release's kind (T34): v0 feature or breaking is a minor, fixes only a patch; v1+ breaking is a major", () => {
    expect(releaseKind(null, ["feature", "fix"])).toBe("minor");
    expect(releaseKind("v0.3.1", ["fix", "fix"])).toBe("patch");
    expect(releaseKind("v0.3.1", ["breaking", "fix"])).toBe("minor");
    expect(releaseKind("v1.2.3", ["breaking", "fix"])).toBe("major");
    expect(releaseKind("v1.2.3", ["feature"])).toBe("minor");
    expect(releaseKind("v1.2.3", ["fix"])).toBe("patch");
  });
  it("the state carries the kind with the count, and agrees with `next`", () => {
    const tags = [{ tag: "v0.3.1" }];
    const fixes = releaseState([L("Fix: a (B1)"), L("Fix: b (B2)")], tags, []);
    expect(fixes).toMatchObject({ count: 2, nextKind: "patch", next: "v0.3.2" });
    const mixed = releaseState([L("Fix: a (B1)"), L("Search (B2)")], tags, []);
    expect(mixed).toMatchObject({ count: 2, nextKind: "minor", next: "v0.4.0" });
    // fixes only and no release yet: a patch on 0.0.0
    expect(releaseState([L("Fix: a (B1)")], [], [])).toMatchObject({ count: 1, nextKind: "patch", next: "v0.0.1" });
    expect(releaseState([L("v0.3.1 live"), L("Fix: a (B1)", { release: "v0.3.1" })], tags, []).count).toBe(0);
  });
  it("the newest tag is by version, not by name", () => {
    expect(latestTag([{ tag: "v0.9.0" }, { tag: "v0.10.0" }, { tag: "vnext" }])).toBe("v0.10.0");
    expect(latestTag([])).toBeNull();
  });
  it("an item names a line by task ID, card number or hash", () => {
    expect(names("T44", L("Release planning (T44, merged)"))).toBe(true);
    expect(names("F3", L("x", { id: "F3" }))).toBe(true);
    expect(names("2c91a7e", L("x", { hash: "2c91a7e" }))).toBe(true);
    expect(names("T4", L("Release planning (T44, merged)"))).toBe(false);
  });
});

describe("the plan", () => {
  // newest first, as `done` is; a release line and a released line don't count
  const lines = [
    ...Array.from({ length: 12 }, (_, i) => L(i % 4 === 0 ? `Fix: thing ${12 - i} (T${12 - i})` : `Feature ${12 - i} (T${12 - i})`)),
    L("v0.3.1 live on staging", { release: "v0.3.1" }),
    L("Old (T0)", { release: "v0.3.1" }),
  ];
  const tags = [{ tag: "v0.3.1" }];
  it("counts the unreleased lines, each with its kind, and the next version", () => {
    const s = releaseState(lines, tags, []);
    expect(s.count).toBe(12);
    expect(s.latest).toBe("v0.3.1");
    expect(s.next).toBe("v0.4.0");
    expect(s.lines.filter((l: any) => l.kind === "fix")).toHaveLength(3);
  });
  it("plan with no items fills planned versions of 10, oldest first, numbered per D278", () => {
    const p = autoPlan(lines, tags, []);
    expect(p.map((v: any) => [v.version, v.items.length, v.status])).toEqual([["v0.4.0", 10, "planned"], ["v0.5.0", 2, "planned"]]);
    expect(p[0].items[0]).toBe("T1");
    // running it again changes nothing
    expect(autoPlan(lines, tags, p)).toEqual(p);
    const s = releaseState(lines, tags, p);
    expect(s.versions[0].lines).toHaveLength(10);
    expect(s.lines.every((l: any) => l.version)).toBe(true);
  });
  it("a fixes-only planned version is a patch; a task not done yet is forecast as a feature and shows as pending", () => {
    const p = planInto(lines, tags, [], "next", ["T4", "T8"], undefined);
    expect(p[0].version).toBe("v0.3.2");
    const q = planInto(lines, tags, p, "v0.3.2", ["T99"], "notes");
    expect(q[0].version).toBe("v0.4.0");
    const s = releaseState(lines, tags, q);
    expect(s.versions[0].pending).toEqual(["T99"]);
    expect(s.targets.T99).toBe("v0.4.0");
  });
  it("plan into a version moves the items out of another planned one, and won't touch a releasing or tagged one", () => {
    const p = autoPlan(lines, tags, []);
    const q = planInto(lines, tags, p, p[1].version, ["T1"], undefined);
    expect(q[0].items).not.toContain("T1");
    expect(q[1].items).toContain("T1");
    const go = q.map((v: any, i: number) => (i === 0 ? { ...v, status: "ready", go: "x" } : v));
    expect(() => planInto(lines, tags, go, go[0].version, ["T1"], undefined)).toThrow(/v0\.4\.0 is releasing/);
    const tagged = q.map((v: any, i: number) => (i === 0 ? { ...v, status: "tagged" } : v));
    expect(() => planInto(lines, tags, tagged, tagged[0].version, ["T1"], undefined)).toThrow(/v0\.4\.0 is tagged/);
  });
  it("a ready version takes landed items that keep its number, out of the planned ones (T286)", () => {
    const p = planInto(lines, tags, autoPlan(lines, tags, []), "v0.5.0", ["T1"], undefined).map((v: any, i: number) => (i === 0 ? { ...v, status: "ready", at: "x" } : v));
    expect(p[0].items).not.toContain("T1");
    const q = planInto(lines, tags, p, "v0.4.0", ["T1"], "new notes");
    expect(q[0]).toMatchObject({ version: "v0.4.0", status: "ready", notes: "new notes" });
    expect(q[0].items).toContain("T1");
    expect(q.flatMap((v: any) => v.items).filter((i: string) => i === "T1")).toHaveLength(1);
    // work not landed yet can't go into a ready version
    expect(() => planInto(lines, tags, p, "v0.4.0", ["T99"], undefined)).toThrow(/only work that has landed goes into it, and T99 hasn't/);
    // nor a feature into a ready patch: its number is frozen
    const patch = [{ version: "v0.3.2", items: ["T4"], status: "ready", at: "x" }];
    expect(() => planInto(lines, tags, patch, "v0.3.2", ["T1"], undefined)).toThrow(/would be v0\.4\.0, not v0\.3\.2/);
    expect(planInto(lines, tags, patch, "v0.3.2", ["T8"], undefined)[0].items).toEqual(["T4", "T8"]);
  });
  it("a ready version keeps its number; the planned ones after it count from it", () => {
    const p = autoPlan(lines, tags, []).map((v: any, i: number) => (i === 0 ? { ...v, version: "v0.4.0", status: "ready" } : v));
    expect(autoPlan(lines, tags, p).map((v: any) => v.version)).toEqual(["v0.4.0", "v0.5.0"]);
  });
  it("the Cut item carries the notes by kind and the tag command, never run; with no commit naming it, on main", () => {
    const p = autoPlan(lines, tags, []);
    const r = cutRun(p[0], lines, "/x/proj");
    expect(r.title).toBe("Cut v0.4.0");
    expect(r.note).toMatch(/^Features: .*\nFixes: thing 8 \(T8\); thing 4 \(T4\)$/);
    expect(r.commands[0]).toMatch(/^git -C '\/x\/proj' tag -a v0\.4\.0 main -m 'v0\.4\.0\n\nFeatures: .*' && if git -C '\/x\/proj' remote get-url origin >\/dev\/null 2>&1; then git -C '\/x\/proj' push origin v0\.4\.0; fi$/s);
  });
  it("the tag goes on the version's last commit on main (T100): the newest naming an item, not main's head", () => {
    const v = { version: "v0.4.0", items: ["T1", "T2", "F7", "bf79d4c"], status: "ready" };
    const ls = [L("Card work (T5, from F7)", { id: "F7" }), L("Fix: b (T2)"), L("a (T1)")];
    const log = [
      { hash: "9".repeat(40), subject: "Merge t3-next: the next version's work (T3, D-T3)" },
      { hash: "8".repeat(40), subject: "Merge t2-b: b (T2, D-T2)" },
      { hash: "7".repeat(40), subject: "Merge t1-a: a (T1, L-T1)" },
    ];
    expect(cutCommit(v, ls, log)).toBe("8".repeat(40));
    expect(cutRun(v, ls, "/x", log).commands[0]).toMatch(/^git -C '\/x' tag -a v0\.4\.0 888888888888 -m /);
    // a card-number item: the tasks its done line names; a hash item: that commit itself
    expect(cutCommit(v, ls, [{ hash: "6".repeat(40), subject: "Merge t5: card work (T5)" }, ...log.slice(1)])).toBe("6".repeat(40));
    expect(cutCommit(v, ls, [{ hash: "bf79d4c" + "0".repeat(33), subject: "PM: a hand fix" }, ...log.slice(1)])).toBe("bf79d4c" + "0".repeat(33));
    // T1 isn't T11; no commit names it: null (the command tags main)
    expect(cutCommit({ ...v, items: ["T1"] }, ls, [{ hash: "5".repeat(40), subject: "Merge t11 (T11)" }])).toBeNull();
    expect(cutCommit(v, ls, [])).toBeNull();
  });
});

describe("plan readies a landed version (T100)", () => {
  const landed = [L("Fix: c (T12)"), L("b (T11)"), L("a (T10)")];
  it("an auto-planned version (landed lines only) isn't readied until it's full", () => {
    const p = autoPlan(landed, [], []);
    expect(readyPlan(landed, p).ready).toBeNull();
    const ten = Array.from({ length: 10 }, (_, i) => L(`F ${i} (T${i + 20})`));
    const r = readyPlan(ten, autoPlan(ten, [], []), [], "2026-11-24T00:00:00Z");
    expect(r.ready).toMatchObject({ version: "v0.1.0", status: "ready", at: "2026-11-24T00:00:00Z" });
    expect(r.plan[0].status).toBe("ready");
  });
  it("a version planned ahead is marked waited, kept once set, and readied once its work has all landed", () => {
    const plan = [{ version: "v0.1.0", items: ["T10", "T99"], status: "planned" }, { version: "v0.2.0", items: ["T11"], status: "planned" }];
    const a = readyPlan(landed, plan);
    expect(a.ready).toBeNull();
    expect(a.plan.map((v: any) => v.waited)).toEqual([true, undefined]);
    expect(plan[0]).not.toHaveProperty("waited"); // the plan given isn't touched
    // T99 moved on: v0.1.0 holds only landed work now, still waited (not recomputed): readied
    const moved = planInto(landed, [], a.plan, "v0.2.0", ["T99"], undefined);
    expect(moved[0]).toMatchObject({ items: ["T10"], waited: true });
    const b = readyPlan(landed, moved);
    expect(b.ready).toMatchObject({ version: "v0.1.0", items: ["T10"] });
    // only the first open version: v0.2.0 waits on T99 and isn't touched
    expect(b.plan[1]).toMatchObject({ status: "planned", waited: true });
  });
  it("is idempotent: nothing when the first version is ready or its Cut item is posted; only the first open version", () => {
    const ready = [{ version: "v0.1.0", items: ["T10"], status: "ready", at: "x" }, { version: "v0.2.0", items: ["T11"], status: "planned", waited: true }];
    const r = readyPlan(landed, ready);
    expect(r.ready).toBeNull();
    expect(r.plan).toEqual(ready);
    const planned = [{ version: "v0.1.0", items: ["T10"], status: "planned", waited: true }];
    expect(readyPlan(landed, planned, [{ id: "R-cut-v0.1.0" }]).ready).toBeNull();
    expect(readyPlan(landed, planned, [{ id: "R-cut-v0.1.0" }]).plan[0].status).toBe("planned");
    // a tagged version is past: the next open one is first
    expect(readyPlan(landed, [{ version: "v0.1.0", items: ["T1"], status: "tagged" }, ...planned]).ready?.version).toBe("v0.1.0");
  });
});

describe("the release caution (D318, T635)", () => {
  const state = (count: number) => releaseState(Array.from({ length: count }, (_, i) => L(`F ${i} (T${i})`)), [], []);
  it("none at or under 10; past 10 its words, with nothing to dismiss: no id, tone, commands or Not now memory", () => {
    expect(releaseWarning(state(0))).toBeNull();
    expect(releaseWarning(state(10))).toBeNull();
    const w = releaseWarning(state(12))!;
    expect(w.title).toBe("12 features and fixes since the last release");
    expect(w.what).toMatch(/^12 done lines haven't shipped \(no release yet\)\./);
    for (const n of [11, 23, 25, 40]) {
      const r = releaseWarning(state(n));
      expect(r, String(n)).not.toBeNull();
      expect(Object.keys(r!).sort(), String(n)).toEqual(["prep", "title", "what"]);
    }
  });
  it("names the planned version, or the ready one to cut", () => {
    const lines = Array.from({ length: 12 }, (_, i) => L(`F ${i} (T${i})`));
    const p = autoPlan(lines, [], []);
    expect(releaseWarning(releaseState(lines, [], p))!.what).toMatch(/The PM plans v0\.1\.0 \(10 of them\)/);
    const ready = p.map((v: any, i: number) => (i === 0 ? { ...v, status: "ready" } : v));
    expect(releaseWarning(releaseState(lines, [], ready))!.what).toMatch(/v0\.1\.0 is ready: Release… is your go/);
  });
  it("Prep next release (T61): the first planned version with lines, else the next; none while one is ready", () => {
    expect(releaseWarning(state(12))!.prep).toEqual({ version: "v0.1.0", count: 12 });
    expect(releaseWarning(state(23))).toMatchObject({ prep: { version: "v0.1.0", count: 23 } });
    const lines = Array.from({ length: 12 }, (_, i) => L(`F ${i} (T${i})`));
    const p = autoPlan(lines, [], []);
    expect(prepOf(releaseState(lines, [], p))).toEqual({ version: "v0.1.0", count: 10 });
    expect(releaseWarning(releaseState(lines, [], [{ ...p[0], status: "ready" }, p[1]]))!.prep).toBeUndefined();
  });
  it("the ask stands until a version is ready (T636: no Cut item) or the count or tag moves on (T61)", () => {
    const asked = { version: "v0.1.0", lines: 12, count: 12, latest: null, at: "t" };
    expect(askedFor(state(12), asked)).toEqual(asked);
    expect(releaseWarning(state(12), asked)!.prep).toEqual({ version: "v0.1.0", count: 12, asked: "t" });
    const lines = Array.from({ length: 12 }, (_, i) => L(`F ${i} (T${i})`));
    const p = autoPlan(lines, [], []);
    expect(askedFor(releaseState(lines, [], p), { ...asked, count: 12 })).toEqual(asked);
    expect(askedFor(releaseState(lines, [], [{ ...p[0], status: "ready" }, p[1]]), asked)).toBeNull();
    expect(askedFor(state(13), asked)).toBeNull();
    expect(askedFor(state(12), { ...asked, latest: "v0.0.1" })).toBeNull();
    expect(askedFor(state(12), null)).toBeNull();
  });
});

describe("ringmaster release", () => {
  const ROOT = path.resolve(__dirname, "..");
  let dir: string, repo: string;
  const data = (f: string) => path.join(repo, ".ringmaster", f);
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  const runWith = (extra: Record<string, string>, ...a: string[]) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    return spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude", ...extra } });
  };
  const run = (...a: string[]) => runWith({}, ...a);
  /** The cut as the board reads it (releasesFor's `cut`): its tag command, and its eval offer when one is due (T636:
   *  what the Cut item in Your work carried). */
  const cutNow = (extra: Record<string, string> = {}) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    const js = `const r = await import(${JSON.stringify(ROOT + "/core/release.mjs")}); const { projectPaths } = await import(${JSON.stringify(ROOT + "/core/paths.mjs")}); console.log(JSON.stringify(r.releasesFor(projectPaths(process.env.RINGMASTER_PROJECT)).cut));`;
    const r = spawnSync("node", ["--input-type=module", "-e", js], { cwd: repo, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", ...extra } });
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout);
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-test-"));
    repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    git("init", "-q", "-b", "main");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "start");
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    put(data("team-status.json"), { people: [], done: ["Newest (T3)", "Fix: middle (T2)", "Oldest (T1)"] });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("offers the eval on the ready cut (the Release dialog's, T636) in a project with frozen cards and no eval yet (T183), and not without cards", () => {
    expect(run("plan").status).toBe(0);
    expect(run("ready", "v0.1.0").status).toBe(0);
    expect(cutNow()).not.toHaveProperty("eval");
    put(data("releases.json"), []);
    put(repo + "/eval/cards/T1/card.json", {});
    expect(run("plan").status).toBe(0);
    expect(cutNow()).not.toHaveProperty("eval"); // planned, not ready: nothing offered yet
    const r = run("ready", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(cutNow().eval).toContain("No eval yet: `ringmaster eval --version <v>`");
    expect(read(data("decisions.json")).run).toEqual([]);
  });

  it("the Cut item names a root under the home folder as \"$HOME\"/'<rest>' (T311): no home path in the posted command; it still tags from another folder", () => {
    // the home folder is the scratch folder, so the project sits in it as the designer's do
    put(repo + "/.ringmaster/config.json", { name: "proj", publicRepo: "https://example.com/proj" });
    let r = runWith({ HOME: dir }, "plan");
    expect(r.status, r.stderr).toBe(0);
    r = runWith({ HOME: dir }, "ready", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("decisions.json")).run).toEqual([]);
    const cmd: string = cutNow({ HOME: dir }).command;
    expect(cmd).toMatch(/^git -C "\$HOME"\/'proj' tag -a v0\.1\.0 /);
    expect(cmd).toContain(`RINGMASTER_PROJECT="$HOME"/'proj' ringmaster release publish v0.1.0`);
    // run as the PM runs it, from another folder, up to the publish (which needs the CLI): the tag is made
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "release-elsewhere-"));
    try {
      const tagOnly = cmd.split(" && RINGMASTER_PROJECT=")[0];
      const e: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined) e[k] = v;
      const ran = spawnSync("bash", ["-c", tagOnly], { cwd: other, encoding: "utf8", env: { ...e, HOME: dir, GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t" } });
      expect(ran.status, ran.stderr).toBe(0);
      expect(git("tag").trim()).toBe("v0.1.0");
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
    // tagged: the board's release line goes in through the board's tidy write (rows' trees relative, T311)
    put(data("team-status.json"), { people: [{ who: "eng1", tree: dir + "/proj-team/eng1" }], done: ["Newest (T3)", "Fix: middle (T2)", "Oldest (T1)"] });
    expect(runWith({ HOME: dir }, "tagged", "v0.1.0").status).toBe(0);
    const b = fs.readFileSync(data("team-status.json"), "utf8");
    expect(b).not.toContain(dir);
    expect(JSON.parse(b).people[0].tree).toBe("../proj-team/eng1");
  });

  it("rootArg: \"$HOME\"/'<rest>' only under the home folder; elsewhere quoted in full", () => {
    expect(rootArg("/h/u/Projects/it's", "/h/u")).toBe(`"$HOME"/'Projects/it'\\''s'`);
    expect(rootArg("/h/u", "/h/u")).toBe(`"$HOME"`);
    expect(rootArg("/h/u2/p", "/h/u")).toBe(`'/h/u2/p'`);
    expect(rootArg("/x/proj", "/h/u")).toBe(`'/x/proj'`);
    expect(rootArg("/x/proj", "/")).toBe(`'/x/proj'`);
    expect(cutRun({ version: "v1.0.0", items: ["T1"], status: "ready" }, [L("a (T1)")], "/h/u/p", [], "/h/u").commands[0]).not.toContain("/h/u");
  });

  it("a version held open (T307): plan doesn't ready it, however landed; ready (Prep's answer) readies it, no longer held", () => {
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1", "T2"], status: "planned", held: "h", waited: true }]);
    let r = run("plan");
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("releases.json"))).toEqual([{ version: "v0.1.0", items: ["T1", "T2", "T3"], status: "planned", held: "h", waited: true }]);
    expect(read(data("decisions.json")).run).toEqual([]);
    r = run("ready", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("releases.json"))[0]).toMatchObject({ status: "ready" });
    expect(read(data("releases.json"))[0]).not.toHaveProperty("held");
    expect(read(data("decisions.json")).run).toEqual([]);
  });

  it("plan, ready, tagged: ready puts no Cut item in Your work (T636), the box reads it; tagged wants the tag; nothing is tagged by it", () => {
    let r = run("plan");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^3 unreleased since the start \(next v0\.1\.0\)/);
    expect(read(data("releases.json"))).toEqual([{ version: "v0.1.0", items: ["T1", "T2", "T3"], status: "planned" }]);
    // T3 goes to a version of its own; v0.1.0 keeps T1, T2
    expect(run("plan", "later", "T3").status).toBe(0);
    expect(read(data("releases.json")).map((v: any) => [v.version, v.items])).toEqual([["v0.1.0", ["T1", "T2"]], ["v0.2.0", ["T3"]]]);
    r = run("ready", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.1.0 ready: the board's release box reads v0.1.0 ready, and its Release… is the designer's go");
    expect(read(data("decisions.json")).run).toEqual([]);
    expect(cutNow()).toMatchObject({ version: "v0.1.0", status: "ready" });
    expect(cutNow().command).toContain("Features: Oldest (T1)\nFixes: middle (T2)");
    expect(git("tag")).toBe("");
    r = run("tagged", "v0.1.0");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/no tag v0\.1\.0/);
    git("tag", "v0.1.0");
    expect(run("tagged", "v0.1.0").status).toBe(0);
    expect(read(data("releases.json"))[0].status).toBe("tagged");
    expect(read(data("decisions.json")).run).toEqual([]);
    // its metrics snapshot (T181), in the plan's shape; the PM's cost banked (no transcripts here: partial)
    const snap = read(data("metrics/v0.1.0.json"));
    expect(snap).toMatchObject({ v: 3, version: "v0.1.0", from: null, cards: { merged: 2, feature: 1, fix: 1 } });
    expect(snap.partial).toContain("cost.pm");
    expect(read(data("metrics/pm-cost.json")).windows["v0.1.0"]).toMatchObject({ partial: true, replies: 0 });
    // its release line sits above its newest line; T3 stays unreleased
    expect(read(data("team-status.json")).done).toEqual(["Newest (T3)", "v0.1.0 released: 2 features and fixes", "Fix: middle (T2)", "Oldest (T1)"]);
    r = run("status");
    expect(r.stdout).toMatch(/^1 unreleased since v0\.1\.0 \(next v0\.2\.0\)\nv0\.2\.0 planned: 1 done\n {2}\+ Newest \(T3\)/);
  });
  it("plan into a ready version gives its cut the new notes and tag commit (T286); a Cut item left from before T636 goes", () => {
    expect(run("plan", "next", "T1").status).toBe(0);
    expect(run("plan", "later", "T2", "T3").status).toBe(0);
    expect(run("ready", "v0.1.0").status).toBe(0);
    expect(cutNow().command).toContain("Features: Oldest (T1)'");
    put(data("decisions.json"), { decide: [], look: [], run: [{ id: "R-cut-v0.1.0", title: "Cut v0.1.0", what: "w", note: "Features: Oldest (T1)", commands: ["old"] }] });
    const r = run("plan", "v0.1.0", "T2");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.1.0 is ready, with the new notes and tag command: the board's release box reads v0.1.0 ready");
    expect(read(data("releases.json")).map((v: any) => [v.version, v.items, v.status])).toEqual([["v0.1.0", ["T1", "T2"], "ready"], ["v0.2.0", ["T3"], "planned"]]);
    expect(cutNow().command).toContain("Features: Oldest (T1)\nFixes: middle (T2)");
    expect(read(data("decisions.json")).run).toEqual([]);
  });
  it("tagged exits 0 however the snapshot goes: a 96 MB PM transcript on a 48 MB heap is streamed, a failed write only prints (T181)", () => {
    const pm = `${dir}/claude/${repo.replace(/[^A-Za-z0-9]/g, "-")}`;
    fs.mkdirSync(pm, { recursive: true });
    // the window ends at the tag's own date (T344): the reply falls between the first commit (the project's start) and
    // an annotated tag dated two seconds after it
    const t0 = Date.parse(git("log", "-1", "--format=%cI").trim());
    const reply = JSON.stringify({ type: "assistant", timestamp: new Date(t0 + 1000).toISOString(), message: { id: "m1", model: "claude-opus-5-5", usage: { input_tokens: 1_000_000, output_tokens: 0 } } }) + "\n";
    const big = JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: "x".repeat(1 << 20) } }) + "\n";
    const fd = fs.openSync(`${pm}/s1.jsonl`, "w");
    fs.writeSync(fd, reply);
    for (let i = 0; i < 96; i++) fs.writeSync(fd, big); // read whole, this alone runs a 48 MB heap out of memory
    fs.closeSync(fd);
    expect(run("plan", "next", "T1", "T2").status).toBe(0);
    expect(run("ready", "v0.1.0").status).toBe(0);
    execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "tag", "-a", "v0.1.0", "-m", "v0.1.0"], { env: { ...process.env, GIT_COMMITTER_DATE: new Date(t0 + 2000).toISOString() } });
    let r = runWith({ NODE_OPTIONS: "--max-old-space-size=48" }, "tagged", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("metrics/v0.1.0.json written");
    expect(read(data("metrics/pm-cost.json")).windows["v0.1.0"]).toMatchObject({ usd: 4, replies: 1 });
    // a snapshot that can't be written (metrics/ is a file): the release is tagged all the same, and it says so
    expect(run("plan", "next", "T3").status).toBe(0);
    expect(run("ready", "v0.2.0").status).toBe(0);
    git("tag", "v0.2.0");
    fs.rmSync(data("metrics"), { recursive: true });
    fs.writeFileSync(data("metrics"), "in the way");
    r = run("tagged", "v0.2.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^v0\.2\.0 tagged\n/);
    expect(r.stderr).toMatch(/metrics: no snapshot for v0\.2\.0/);
    expect(read(data("releases.json")).find((v: { version: string }) => v.version === "v0.2.0").status).toBe("tagged");
  });
  it("metrics backfill keeps a snapshot written at its tag; --force writes it again (T181)", () => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    const metrics = (...a: string[]) => spawnSync("node", [ROOT + "/core/metrics.mjs", ...a], { cwd: repo, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude" } });
    expect(run("plan", "next", "T1", "T2").status).toBe(0);
    expect(run("ready", "v0.1.0").status).toBe(0);
    git("tag", "v0.1.0");
    expect(run("tagged", "v0.1.0").status).toBe(0);
    const file = data("metrics/v0.1.0.json");
    fs.writeFileSync(file, JSON.stringify({ ...read(file), marker: "at its tag" }));
    let r = metrics("backfill");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^Wrote 0 snapshots .*; 1 already written, kept \(--force rewrites them\)/);
    expect(r.stdout).toContain("(kept)");
    expect(read(file).marker).toBe("at its tag");
    r = metrics("backfill", "--force");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^Wrote 1 snapshots/);
    expect(read(file).marker).toBeUndefined();
  });
  it("the Cut command tags the version's last merge, not main's head, and pushes only to an origin that exists (T100)", () => {
    const g = (...a: string[]) => git("-c", "user.email=t@t", "-c", "user.name=t", ...a);
    const merge = (id: string) => {
      g("checkout", "-q", "-b", `t-${id}`);
      g("commit", "-q", "--allow-empty", "-m", `${id} work`);
      g("checkout", "-q", "main");
      g("merge", "-q", "--no-ff", `t-${id}`, "-m", `Merge t-${id}: work (${id}, D-${id})`);
      return git("rev-parse", "HEAD").trim();
    };
    merge("T1");
    const last = merge("T2");
    merge("T3"); // the next version's work, on main before the go
    expect(run("plan").status).toBe(0);
    expect(run("plan", "later", "T3").status).toBe(0);
    const r = run("ready", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/tags main/);
    const cmd = cutNow().command;
    expect(cmd).toContain(`tag -a v0.1.0 ${last.slice(0, 12)} `);
    // no origin: the tag is made, nothing is pushed, and it exits clean
    let sh = spawnSync("bash", ["-c", cmd], { encoding: "utf8" });
    expect(sh.status, sh.stderr).toBe(0);
    expect(sh.stderr).toBe("");
    expect(git("rev-parse", "v0.1.0^{commit}").trim()).toBe(last);
    // with an origin: pushed
    const bare = dir + "/origin.git";
    execFileSync("git", ["init", "-q", "--bare", bare]);
    git("remote", "add", "origin", bare);
    expect(run("tagged", "v0.1.0").status).toBe(0);
    expect(run("ready", "v0.2.0").status).toBe(0);
    const cmd2 = cutNow().command;
    sh = spawnSync("bash", ["-c", cmd2], { encoding: "utf8" });
    expect(sh.status, sh.stderr).toBe(0);
    expect(execFileSync("git", ["-C", bare, "tag"], { encoding: "utf8" }).trim()).toBe("v0.2.0");
  });
  it("plan readies the version it planned ahead once its last item lands, once (T100)", () => {
    let r = run("plan", "next", "T1", "T9");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/ready/);
    expect(read(data("releases.json"))[0]).toMatchObject({ version: "v0.1.0", status: "planned", waited: true });
    expect(read(data("decisions.json")).run).toEqual([]);
    // T9 lands
    put(data("team-status.json"), { people: [], done: ["Last (T9)", "Newest (T3)", "Fix: middle (T2)", "Oldest (T1)"] });
    r = run("plan");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/v0\.1\.0 ready: all its work has landed; the board's release box reads v0\.1\.0 ready/);
    // (plan with no items put the loose lines in it first, as it fills the last planned version)
    expect(read(data("releases.json"))).toEqual([expect.objectContaining({ version: "v0.1.0", items: ["T1", "T9", "T2", "T3"], status: "ready" })]);
    expect(read(data("decisions.json")).run).toEqual([]);
    r = run("plan");
    expect(r.stdout).not.toMatch(/all its work has landed/);
    expect(read(data("decisions.json")).run).toEqual([]);
  });
  it("tagged clears the Cut item's answer, and reads done entries shaped { at, text } (T100)", () => {
    put(data("team-status.json"), { people: [], done: [{ at: "2026-11-24T00:00:00Z", text: "Newest (T3)" }, "Fix: middle (T2)", { at: "2026-11-23T00:00:00Z", text: "Oldest (T1)" }] });
    expect(run("plan", "next", "T1", "T2").status).toBe(0);
    expect(run("ready", "v0.1.0").status).toBe(0);
    put(data("decisions-answers.json"), { "R-cut-v0.1.0": "Release", "R-cut-v0.0.9": "Release", "D5": "Yes" });
    git("tag", "v0.1.0");
    const r = run("tagged", "v0.1.0");
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("decisions-answers.json"))).toEqual({ D5: "Yes" });
    expect(read(data("decisions.json")).run).toEqual([]);
    expect(read(data("team-status.json")).done).toEqual([{ at: "2026-11-24T00:00:00Z", text: "Newest (T3)" }, "v0.1.0 released: 2 features and fixes", "Fix: middle (T2)", { at: "2026-11-23T00:00:00Z", text: "Oldest (T1)" }]);
    // a second tagged doesn't add the line again
    expect(run("tagged", "v0.1.0").status).toBe(0);
    expect(read(data("team-status.json")).done).toHaveLength(4);
  });
  it("refuses an unknown version and an unknown command", () => {
    expect(run("ready", "v9.9.9").stderr).toMatch(/no version v9\.9\.9/);
    expect(run("frob").status).toBe(2);
    // ready wants every item landed
    expect(run("plan", "next", "T1", "T9").status).toBe(0);
    const r = run("ready", "v0.1.0");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/still waits on T9/);
  });
});

describe("the cut and Release (T87)", () => {
  // newest first; T10..T12 landed, T99 not
  const lines = [L("Fix: c (T12)"), L("b (T11)"), L("a (T10)")];
  it("cuts the first open version at what has landed: unlanded items move to the next planned version", () => {
    const plan = [{ version: "v0.1.0", items: ["T10", "T11", "T99"], status: "planned" }, { version: "v0.2.0", items: ["T12"], status: "planned" }];
    const c = cutPlan(lines, [], plan)!;
    expect(c).toMatchObject({ version: "v0.1.0", planned: "v0.1.0", status: "planned", moved: ["T99"], to: "v0.2.0" });
    expect(c.plan.map((v: { items: string[] }) => v.items)).toEqual([["T10", "T11"], ["T12", "T99"]]);
    expect(plan[0]!.items).toEqual(["T10", "T11", "T99"]); // the plan given isn't touched
  });
  it("with no planned version after it, a new one at the end; a forecast number can change (fixes alone: a patch)", () => {
    const c = cutPlan(lines, [{ tag: "v0.3.1" }], [{ version: "v0.4.0", items: ["T12", "T99"], status: "planned" }])!;
    expect(c).toMatchObject({ version: "v0.3.2", planned: "v0.4.0", moved: ["T99"], to: "v0.4.0" });
  });
  it("a ready version is cut as it is; nothing landed, or no open version: no cut", () => {
    expect(cutPlan(lines, [], [{ version: "v0.1.0", items: ["T10"], status: "ready" }])).toMatchObject({ version: "v0.1.0", moved: [], to: null });
    expect(cutPlan(lines, [], [{ version: "v0.1.0", items: ["T98", "T99"], status: "planned" }])).toBeNull();
    expect(cutPlan(lines, [], [{ version: "v0.1.0", items: ["T10"], status: "tagged" }])).toBeNull();
  });
  it("the state carries the cut: its lines, what moves, the tag command", () => {
    const s = releaseState(lines, [], [{ version: "v0.1.0", items: ["T10", "T99"], status: "planned" }], "/srv/app");
    expect(s.cut).toMatchObject({ version: "v0.1.0", moved: ["T99"], lines: [expect.objectContaining({ text: "a (T10)" })] });
    expect(s.cut!.command).toBe(`git -C '/srv/app' tag -a v0.1.0 main -m 'v0.1.0\n\nFeatures: a (T10)' && if git -C '/srv/app' remote get-url origin >/dev/null 2>&1; then git -C '/srv/app' push origin v0.1.0; fi`);
    const log = [{ hash: "c".repeat(40), subject: "Merge (T12)" }, { hash: "a".repeat(40), subject: "Merge (T10)" }];
    expect(releaseState(lines, [], [{ version: "v0.1.0", items: ["T10", "T99"], status: "planned" }], "/srv/app", log).cut!.command).toMatch(/tag -a v0\.1\.0 aaaaaaaaaaaa -m/);
  });
  it("goPlan: the cut made ready with the go; only the cut's version; a second go changes nothing", () => {
    const plan = [{ version: "v0.1.0", items: ["T10", "T99"], status: "planned" }];
    expect(() => goPlan(lines, [], plan, "v0.2.0")).toThrow("the next release is v0.1.0, not v0.2.0");
    const g = goPlan(lines, [], plan, "v0.1.0", "/srv/app", "2026-11-23T12:00:00Z");
    expect(g).toMatchObject({ again: false, version: "v0.1.0", count: 1, moved: ["T99"] });
    expect(g.plan[0]).toMatchObject({ version: "v0.1.0", items: ["T10"], status: "ready", go: "2026-11-23T12:00:00Z" });
    expect(g.command).toMatch(/^git -C '\/srv\/app' tag -a v0\.1\.0 main/);
    expect(releaseState(lines, [], g.plan).cut).toMatchObject({ status: "ready", go: "2026-11-23T12:00:00Z" });
    expect(goPlan(lines, [], g.plan, "v0.1.0").again).toBe(true);
    // the warning, after a go from Releases (no Cut item): says it's releasing, not that a Cut item waits
    const many = Array.from({ length: 12 }, (_, i) => L(`F ${i} (T${i + 10})`));
    const go = goPlan(many, [], [{ version: "v0.1.0", items: many.map((_, i) => `T${i + 10}`), status: "planned" }], "v0.1.0").plan;
    expect(releaseWarning(releaseState(many, [], go))!.what).toMatch(/v0\.1\.0 is releasing: the PM is tagging it\.$/);
    expect(() => goPlan(lines, [], [{ version: "v0.1.0", items: ["T99"], status: "planned" }], "v0.1.0")).toThrow(/no release to cut/);
  });
});

describe("Keep adding: a ready version held open (T307, D-T307)", () => {
  const ten = Array.from({ length: 10 }, (_, i) => L(`F ${i} (T${i + 20})`));
  const items = ten.map((_, i) => `T${i + 20}`);
  const ready = [{ version: "v0.1.0", items, status: "ready", at: "x", waited: true }];
  it("back to planned, held; only the next version; a held one again changes nothing; never while releasing", () => {
    const h = holdPlan(ten, [], ready, "v0.1.0", "2026-11-28T00:00:00Z");
    expect(h).toMatchObject({ again: false, version: "v0.1.0", was: "v0.1.0" });
    expect(h.plan[0]).toEqual({ version: "v0.1.0", items, status: "planned", held: "2026-11-28T00:00:00Z" });
    expect(ready[0]!.status).toBe("ready"); // the plan given isn't touched
    expect(holdPlan(ten, [], h.plan, "v0.1.0").again).toBe(true);
    // a planned version (opened from Releases) is only marked held
    expect(holdPlan(ten, [], [{ version: "v0.1.0", items, status: "planned" }], "v0.1.0", "t").plan[0]).toMatchObject({ status: "planned", held: "t" });
    expect(() => holdPlan(ten, [], ready, "v0.2.0")).toThrow("the next release is v0.1.0, not v0.2.0");
    expect(() => holdPlan(ten, [], [{ ...ready[0]!, go: "t" }], "v0.1.0")).toThrow(/is releasing/);
    expect(() => holdPlan(ten, [], [], "v0.1.0")).toThrow(/the next release is not planned yet/);
  });
  it("its number follows what joins it: a ready patch held open becomes a minor when a feature lands", () => {
    const fixes = [L("Fix: a (T1)")];
    const h = holdPlan(fixes, [{ tag: "v0.3.1" }], [{ version: "v0.3.2", items: ["T1"], status: "ready", at: "x" }], "v0.3.2");
    expect(h.plan[0]).toMatchObject({ version: "v0.3.2", status: "planned" });
    const more = [L("A feature (T2)"), ...fixes];
    const p = autoPlan(more, [{ tag: "v0.3.1" }], h.plan);
    expect(p).toEqual([expect.objectContaining({ version: "v0.4.0", items: ["T1", "T2"], held: h.plan[0].held })]);
  });
  it("new lines plan into it however full, and plan never readies it", () => {
    const h = holdPlan(ten, [], ready, "v0.1.0").plan;
    const more = [L("Later (T40)"), L("Fix: later still (T41)"), ...ten];
    const p = autoPlan(more, [], h);
    expect(p).toHaveLength(1);
    expect(p[0].items).toEqual([...items, "T41", "T40"]);
    const r = readyPlan(more, p);
    expect(r.ready).toBeNull();
    expect(r.plan[0]).toMatchObject({ status: "planned", held: expect.any(String) });
  });
  it("Releases shows it as the next version, held, with its lines; Release from there works as today", () => {
    const more = [L("Later (T40)"), ...ten];
    const p = autoPlan(more, [], holdPlan(ten, [], ready, "v0.1.0", "h").plan);
    const s = releaseState(more, [], p);
    expect(s.versions[0]).toMatchObject({ version: "v0.1.0", status: "planned", held: "h" });
    expect(s.versions[0]!.lines).toHaveLength(11);
    expect(s.cut).toMatchObject({ version: "v0.1.0", planned: "v0.1.0", status: "planned", moved: [] });
    const g = goPlan(more, [], p, "v0.1.0", "/srv/app", "go");
    expect(g.plan[0]).toEqual({ version: "v0.1.0", items: [...items, "T40"], status: "ready", at: "go", go: "go" });
  });
  it("the warning says it's held open, and Prep next release offers it (the PM readies it)", () => {
    const many = Array.from({ length: 12 }, (_, i) => L(`F ${i} (T${i + 20})`));
    const p = autoPlan(many, [], holdPlan(ten, [], ready, "v0.1.0").plan);
    const w = releaseWarning(releaseState(many, [], p))!;
    expect(w.what).toMatch(/You're keeping v0\.1\.0 open \(12 of them\): new work joins it; release it from Releases when you choose\./);
    expect(w.prep).toEqual({ version: "v0.1.0", count: 12 });
  });
});
