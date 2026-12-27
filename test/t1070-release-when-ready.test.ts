// T1070: a release stays open until the designer presses Release. No size limit: every landed change no version names
// joins the next planned version. `release plan` never readies one; `release ready <v>` and the board's Release do.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { autoPlan, goPlan, readPlan, releaseState } from "../core/release.mjs";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { ReleaseActions } from "../board/src/Release";
import { releaseView } from "../board/src/release-lists";

const ROOT = path.resolve(__dirname, "..");
type V = { version: string; items: string[]; status: string; [k: string]: unknown };
const L = (text: string) => ({ text, release: null as string | null, by: "none" });
/** `n` landed features, newest first as `done` is: T1 is the oldest. */
const done = (n: number) => Array.from({ length: n }, (_, i) => `Feature ${n - i} (T${n - i})`);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => `T${i + 1}`);

describe("autoPlan has no size limit", () => {
  const lines = done(25).map(L), tags = [{ tag: "v0.3.0" }];
  it("25 landed with no plan make one planned version holding all 25", () => {
    const p = autoPlan(lines, tags, []);
    expect(p).toEqual([{ version: "v0.4.0", items: upTo(25), status: "planned" }]);
    expect(autoPlan(lines, tags, p)).toEqual(p);
  });
  it("a version that already holds ten takes the eleventh", () => {
    expect(autoPlan(done(11).map(L), tags, [{ version: "v0.4.0", items: upTo(10), status: "planned" }])).toEqual([{ version: "v0.4.0", items: upTo(11), status: "planned" }]);
  });
  it("with several planned, landed work joins the next one to be released; one held open (Keep adding) comes first", () => {
    const plan = [{ version: "v0.4.0", items: ["T1"], status: "planned" }, { version: "v0.5.0", items: ["T90"], status: "planned" }];
    expect(autoPlan(done(3).map(L), tags, plan).map((v: V) => v.items)).toEqual([["T1", "T2", "T3"], ["T90"]]);
    expect(autoPlan(done(3).map(L), tags, [plan[0], { ...plan[1], held: "h" }]).map((v: V) => v.items)).toEqual([["T1"], ["T90", "T2", "T3"]]);
  });
  it("a ready version is never added to by itself: later work opens the next one", () => {
    const p = autoPlan(done(3).map(L), tags, [{ version: "v0.4.0", items: ["T1"], status: "ready", at: "x" }]);
    expect(p).toEqual([{ version: "v0.4.0", items: ["T1"], status: "ready", at: "x" }, { version: "v0.5.0", items: ["T2", "T3"], status: "planned" }]);
  });
});

describe("ringmaster release on a scratch project", () => {
  let dir: string, repo: string;
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const data = (f: string) => path.join(repo, ".ringmaster", f);
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" });
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude" };
  };
  const release = (...a: string[]) => {
    const r = spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout;
  };
  const plan = (): V[] => read(data("releases.json"));
  const landed = (lines: string[]) => put(data("team-status.json"), { people: [], done: lines });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1070-"));
    repo = dir + "/proj";
    fs.mkdirSync(repo);
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "start");
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    put(data("decisions.json"), { decide: [], look: [], run: [] });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("25 landed: one planned version with all of them, and a second plan changes nothing", () => {
    landed(done(25));
    expect(release("plan")).toContain("v0.1.0 planned: 25 done");
    const file = fs.readFileSync(data("releases.json"), "utf8");
    expect(plan()).toEqual([{ version: "v0.1.0", items: upTo(25), status: "planned" }]);
    release("plan");
    expect(fs.readFileSync(data("releases.json"), "utf8")).toBe(file);
  });

  it("a version planned ahead stays planned when its cards have all landed, and takes the next landed change; ready readies it", () => {
    landed(done(1));
    release("plan", "next", "T1", "T2");
    landed(done(2));
    release("plan");
    expect(plan()).toEqual([{ version: "v0.1.0", items: ["T1", "T2"], status: "planned" }]);
    landed(done(3));
    release("plan");
    expect(plan()).toEqual([{ version: "v0.1.0", items: ["T1", "T2", "T3"], status: "planned" }]);
    expect(release("ready", "v0.1.0")).toContain("v0.1.0 ready");
    expect(plan()).toEqual([{ version: "v0.1.0", items: ["T1", "T2", "T3"], status: "ready", at: expect.any(String) }]);
  });

  it("a file from before: ready stays ready and releasable; a waited mark is ignored, and gone at the next write", () => {
    landed(done(3));
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "ready", at: "x", waited: true }, { version: "v0.2.0", items: ["T2"], status: "planned", waited: true }]);
    expect(release("status")).toContain("v0.2.0 planned: 1 done");
    release("plan");
    expect(plan()).toEqual([{ version: "v0.1.0", items: ["T1"], status: "ready", at: "x" }, { version: "v0.2.0", items: ["T2", "T3"], status: "planned" }]);
    const lines = done(3).map(L), g = goPlan(lines, [], plan(), "v0.1.0", repo, "go");
    expect(g.plan[0]).toEqual({ version: "v0.1.0", items: ["T1"], status: "ready", at: "x", go: "go" });
    expect(releaseState(lines, [], g.plan).cut).toMatchObject({ version: "v0.1.0", go: "go" });
  });

  // the Mac check starting at Release from a planned version: test/t511-mac-gate.test.ts, "Release on the board starts…"
  it.each([1, 25])("the dialog offers Release on a planned version of %i, and the go cuts exactly the lines it shows", n => {
    // the board's own reading (releasesFor) and action (apply), as its server runs them
    const run = (code: string) => {
      const r = spawnSync("node", ["--input-type=module", "-e", code], { cwd: repo, encoding: "utf8", env: env() });
      expect(r.status, r.stderr).toBe(0);
      return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
    };
    const core = (f: string) => JSON.stringify(`${ROOT}/core/${f}`), at = JSON.stringify(repo);
    const releases = () => run(`const r = await import(${core("release.mjs")}); const { projectPaths } = await import(${core("paths.mjs")}); console.log(JSON.stringify(r.releasesFor(projectPaths(${at}))));`);
    const act = (a: object) => run(`import { apply } from ${core("board/actions.mjs")}; console.log(JSON.stringify(apply(${at}, ${JSON.stringify(a)})));`);

    landed(done(n));
    release("plan", "next", "T99"); // promised, not landed
    release("plan");
    expect(plan().map(v => [v.version, v.status])).toEqual([["v0.1.0", "planned"]]);
    expect([...plan()[0]!.items].sort()).toEqual([...upTo(n), "T99"].sort());

    const v = releaseView(releases())!;
    expect([...v.raw].sort()).toEqual(done(n).sort());
    expect(v).toMatchObject({ version: "v0.1.0", count: n, moved: ["T99"], to: "v0.2.0" });
    const html = renderToStaticMarkup(createElement(ReleaseActions, { v, phase: "ready", onRelease: async () => true }));
    expect(html).toMatch(/<button(?![^>]*\sdisabled=)[^>]*>(?:(?!<\/button>).)*Release v0\.1\.0/);

    // a line the dialog didn't show is refused, with nothing cut
    expect(act({ kind: "release-go", version: v.version, lines: v.raw.slice(1) })).not.toBe("");
    expect(plan()[0]!.status).toBe("planned");
    expect(act({ kind: "release-go", version: v.version, lines: v.raw })).toBe("");
    const [cut, next, ...rest] = plan();
    expect(cut).toMatchObject({ version: "v0.1.0", status: "ready", go: expect.any(String) });
    expect([...cut!.items].sort()).toEqual(upTo(n).sort());
    expect(next).toMatchObject({ version: "v0.2.0", items: ["T99"], status: "planned" });
    expect(rest).toEqual([]);
    expect([...releaseView(releases())!.raw].sort()).toEqual(done(n).sort());
  });

  it("readPlan: anything but a list is an empty plan, and an odd entry is left as it is", () => {
    put(data("releases.json"), { waited: true });
    expect(readPlan(data("releases.json"))).toEqual([]);
    put(data("releases.json"), [null, "x", { version: "v0.1.0", waited: true }]);
    expect(readPlan(data("releases.json"))).toEqual([null, "x", { version: "v0.1.0" }]);
  });
});
