// T487: the whole suite once per card. With the project config's `suiteOncePerCard` on, `ringmaster heavy` (and
// `ringmaster laptop`, where a whole suite goes while the PC is down) refuses a member's whole-suite run; a run of
// touched files passes, and so does the PM's or pr open's own run (no member's slot, from the project). Off: nothing
// changes. pr open's half (no review pass at the head) is in test/pr.test.ts.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { isWholeSuite, memberSuiteRefusal, parseArgs, untrimmed } from "../core/heavy.mjs";
// @ts-ignore
import { passedRun, wholeSuiteCmds } from "../core/suite.mjs";
// @ts-ignore
import { harnessEnv } from "../core/paths.mjs";
// @ts-ignore
import { heavyRuns, laptopRefusal } from "../core/tool-guard.mjs";

const CORE = path.resolve(__dirname, "../core");
let dir: string, proj: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const config = (extra: Record<string, unknown> = {}) => put(proj + "/.ringmaster/config.json", { name: "proj", suite: "sh tests.sh", ...extra });
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && k !== "TEST_WORKERS") e[k] = v;
  return { ...e, RINGMASTER_PROJECT: proj, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: dir + "/state", ...extra };
}
const run = (script: string, args: string[], extra: Record<string, string> = {}) => {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { cwd: proj, env: env(extra), encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const heavy = (cmd: string[], extra: Record<string, string> = {}) => run("heavy", ["t487", "--kind", "suite", "--on", "laptop", ...cmd], extra);
const MEMBER = { RINGMASTER_SLOT: "eng1" };
const ON = { suiteOncePerCard: true, devRemote: "https://github.com/o/proj-dev" };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t487-"));
  proj = dir + "/proj";
  // the stand-in suite: `sh tests.sh` runs every "test", `sh tests.sh a` one; each says what ran
  put(proj + "/tests.sh", 'echo "ran ${1:-all}"\n');
  put(proj + "/package.json", { scripts: { test: "vitest run" } });
  put(dir + "/machine.json", {});
  config(ON);
  execFileSync("git", ["init", "-q", "-b", "main", proj]);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster heavy refuses a member's whole suite (T487)", () => {
  it("refuses it bare and as sh -c, saying why and what to run instead", () => {
    for (const cmd of [["sh", "tests.sh"], ["sh", "-c", "sh tests.sh"]]) {
      const r = heavy(cmd, MEMBER);
      expect(r.code, r.err).toBe(2);
      expect(r.err).toContain("ringmaster heavy: a member doesn't run the whole suite (T487: this project's suiteOncePerCard is on)");
      expect(r.err).toContain("The PM's ringmaster pr open runs it once per card, after the review passes");
      expect(r.err).toContain("ringmaster heavy <label> --kind suite --on pc sh tests.sh <test files>");
      expect(r.out).not.toContain("ran all");
    }
  });

  it("refuses it booked as another kind too", () => {
    expect(run("heavy", ["t487", "--kind", "build", "--on", "laptop", "sh", "tests.sh"], MEMBER).code).toBe(2);
  });

  it("a team-folder cwd marks a member as a slot does", () => {
    config({ ...ON, teamDir: dir + "/team" });
    fs.mkdirSync(dir + "/team/eng3", { recursive: true });
    const r = spawnSync("node", [`${CORE}/heavy.mjs`, "t487", "--on", "laptop", "sh", proj + "/tests.sh"], { cwd: dir + "/team/eng3", env: env(), encoding: "utf8" });
    // its own path to the script isn't the configured suite's words: a run of something else passes
    expect(r.status, r.stderr).toBe(0);
    put(dir + "/team/eng3/tests.sh", 'echo "ran ${1:-all}"\n');
    const whole = spawnSync("node", [`${CORE}/heavy.mjs`, "t487", "--on", "laptop", "sh", "tests.sh"], { cwd: dir + "/team/eng3", env: env(), encoding: "utf8" });
    expect(whole.status).toBe(2);
  });

  it("runs a member's touched files", () => {
    const r = heavy(["sh", "tests.sh", "a"], MEMBER);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ran a");
  });

  it("runs the PM's or pr open's whole suite (no member's slot, from the project)", () => {
    const r = heavy(["sh", "-c", "sh tests.sh"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ran all");
  });

  it("with the setting off (or absent), a member's whole suite runs as before", () => {
    config();
    const r = heavy(["sh", "tests.sh"], MEMBER);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ran all");
    config({ suiteOncePerCard: false });
    expect(heavy(["sh", "tests.sh"], MEMBER).code).toBe(0);
  });

  it("with the setting on but no devRemote (no PR check to run it), a member's whole suite runs", () => {
    config({ suiteOncePerCard: true });
    const r = heavy(["sh", "tests.sh"], MEMBER);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ran all");
    expect(run("laptop", ["sh", "tests.sh"], MEMBER).code).toBe(0);
  });

  it("the suite on main is the harness's: started from a member-marked env, its heavy run isn't refused", async () => {
    execFileSync("git", ["-C", proj, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base"]);
    const r = run("suite", ["run"], { ...MEMBER, RINGMASTER_AGY_NAME: "agy1", RINGMASTER_SUITE_ON: "laptop" });
    expect(r.code, r.err).toBe(0);
    let s: any;
    for (let i = 0; i < 300 && !(s && s.state !== "running"); i++) {
      await new Promise(res => setTimeout(res, 100));
      s = fs.existsSync(dir + "/state/main-suite.json") ? JSON.parse(fs.readFileSync(dir + "/state/main-suite.json", "utf8")) : null;
    }
    expect(s?.state, s && fs.readFileSync(s.log, "utf8")).toBe("green");
  }, 40_000);

  it("ringmaster laptop refuses it too (the PC-down route), and runs touched files", () => {
    const r = run("laptop", ["sh", "tests.sh"], MEMBER);
    expect(r.code).toBe(2);
    expect(r.err).toContain("ringmaster laptop: a member doesn't run the whole suite");
    expect(r.err).toContain("Run the test files your change touches instead: ringmaster laptop sh tests.sh <test files>");
    const ok = run("laptop", ["sh", "tests.sh", "a"], MEMBER);
    expect(ok.code, ok.err).toBe(0);
  });
});

describe("harnessEnv: a harness suite's env carries no member's or PM's mark (T487)", () => {
  it("strips RINGMASTER_PM, RINGMASTER_SLOT and RINGMASTER_AGY_NAME, keeps the rest, leaves its input alone", () => {
    const e = { RINGMASTER_PM: "1", RINGMASTER_SLOT: "eng1", RINGMASTER_AGY_NAME: "agy1", RINGMASTER_PROJECT: "/p", PATH: "/bin" };
    expect(harnessEnv(e)).toEqual({ RINGMASTER_PROJECT: "/p", PATH: "/bin" });
    expect(e.RINGMASTER_SLOT).toBe("eng1");
  });
});

describe("what counts as the whole suite (T487, wholeSuiteCmds)", () => {
  const cmds = wholeSuiteCmds("pnpm test", { test: "vitest run" });
  it("the suite, sh -c, and its package script's body run bare; files or flags make it partial", () => {
    for (const c of [["pnpm", "test"], ["sh", "-c", "pnpm test"], ["vitest", "run"], ["npx", "vitest", "run"], ["pnpm", "exec", "vitest", "run"], ["pnpm", "vitest", "run"]]) expect(isWholeSuite(c, cmds), c.join(" ")).toBe(true);
    for (const c of [["pnpm", "exec", "vitest", "run", "test/a.test.ts"], ["pnpm", "test", "test/a.test.ts"], ["pnpm", "test:doorbell"], ["sh", "-c", "pnpm exec vitest run test/a.test.ts"]]) expect(isWholeSuite(c, cmds), c.join(" ")).toBe(false);
  });

  it("memberSuiteRefusal names the package script's runner, and says nothing when off or not a member", async () => {
    put(dir + "/pkg/package.json", { scripts: { test: "vitest run" } });
    const no = await memberSuiteRefusal(["pnpm", "test"], dir + "/pkg", { on: true, member: true, suite: "pnpm test" });
    expect(no).toContain("ringmaster heavy <label> --kind suite --on pc pnpm exec vitest run <test files>");
    expect(await memberSuiteRefusal(["pnpm", "test"], dir + "/pkg", { on: false, member: true, suite: "pnpm test" })).toBe("");
    expect(await memberSuiteRefusal(["pnpm", "test"], dir + "/pkg", { on: true, member: false, suite: "pnpm test" })).toBe("");
    expect(await memberSuiteRefusal(["pnpm", "exec", "vitest", "run", "test/a.test.ts"], dir + "/pkg", { on: true, member: true, suite: "pnpm test" })).toBe("");
  });
});

describe("trimmed output is still the whole suite (T496, untrimmed)", () => {
  const cmds = wholeSuiteCmds("pnpm test", { test: "vitest run" });
  const sh = (c: string) => ["sh", "-c", c];
  it("a trailing pipe into tail, head, grep or tee, or a redirect, is taken off", () => {
    for (const c of ["pnpm test | tail -30", "pnpm test > out.log 2>&1", "pnpm test >> out.log", "pnpm test &> out.log", "pnpm test 2>&1 | grep -E \"Tests |FAIL\"",
      "pnpm test |& tee out.log", "pnpm test 2>&1 | head -40", "npx vitest run 2>&1 | tail -6", "vitest run | tail -15 > last.txt"]) {
      expect(untrimmed(c), c).not.toBe(c.replace(/^sh -c /, ""));
      expect(isWholeSuite(sh(c), cmds), c).toBe(true);
      expect(isWholeSuite(["bash", "-c", c], cmds), `bash -c ${c}`).toBe(true);
    }
    expect(isWholeSuite(["pnpm", "test", "|", "tail", "-30"], cmds)).toBe(true);
  });

  it("a partial run stays partial: files, -t, a shard, anything else chained or piped elsewhere", () => {
    for (const c of ["pnpm exec vitest run test/a.test.ts | tail -30", "pnpm test test/a.test.ts > out.log 2>&1", "pnpm exec vitest run -t \"x\" 2>&1 | grep FAIL",
      "pnpm exec vitest run --shard 1/4 | tail", "pnpm test | sort", "pnpm test | tail -3 && echo ok", "pnpm test; echo ok", "pnpm test || true",
      "pnpm test | tail | head", "cd board && pnpm test", "pnpm test >out.log;true", "pnpm test >out.log&&echo ok", "pnpm test > out.log; true", "pnpm test 2>&1 >out.log|sort", "pnpm test $(cat files) | tail", "pnpm test:doorbell | tail"]) expect(isWholeSuite(sh(c), cmds), c).toBe(false);
  });

  it("ringmaster heavy refuses a member's trimmed whole suite, and runs a trimmed run of named files", () => {
    for (const c of ["sh tests.sh | tail -30", "sh tests.sh > out.log 2>&1", "sh tests.sh 2>&1 | grep ran"]) {
      const r = heavy(sh(c), MEMBER);
      expect(r.code, c).toBe(2);
      expect(r.err).toContain("a member doesn't run the whole suite (T487");
      expect(r.err).toContain('add --timing "<why>"');
    }
    const ok = heavy(sh("sh tests.sh a | tail -1"), MEMBER);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain("ran a");
  });

  it("ringmaster laptop refuses it too", () => {
    expect(run("laptop", sh("sh tests.sh | tail -30"), MEMBER).code).toBe(2);
  });
});

describe("a marked timing run (T496, --timing)", () => {
  const times = () => fs.readFileSync(dir + "/state/heavy-times.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
  it("a member's whole suite marked --timing runs, and its times line says why", () => {
    const r = run("heavy", ["t496", "--kind", "suite", "--on", "laptop", "--timing", "T330: the suite's length under load", "sh", "tests.sh"], MEMBER);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ran all");
    expect(r.err).toContain("a timing run (T496): T330: the suite's length under load");
    expect(times().at(-1)).toMatchObject({ label: "t496", cmd: "sh tests.sh", timing: "T330: the suite's length under load" });
  });

  it("no mark, no timing on the line; an empty reason is refused", () => {
    expect(heavy(["sh", "tests.sh", "a"], MEMBER).code).toBe(0);
    expect(times().at(-1).timing).toBeUndefined();
    expect(parseArgs(["t", "--timing", "why", "pnpm", "test"])).toMatchObject({ timing: "why", cmd: ["pnpm", "test"] });
    expect(parseArgs(["t", "pnpm", "test"])).not.toHaveProperty("timing");
    expect(() => parseArgs(["t", "--timing", " ", "pnpm", "test"])).toThrow(/--timing needs a reason/);
    expect(() => parseArgs(["t", "--timing", "--kind", "suite", "pnpm", "test"])).toThrow(/--timing needs a reason/);
  });
});

describe("the tool guard reads --timing as heavy's flag, in any order (T496 round 2)", () => {
  const orders = (rest: string) => [`ringmaster heavy t --kind suite --on laptop --timing "x y" ${rest}`, `ringmaster heavy t --timing "x y" --kind suite --on laptop ${rest}`, `ringmaster heavy t --kind suite --timing "x y" --on laptop ${rest}`];
  it("a member's whole suite --on laptop with the PC up is refused, marked or not", () => {
    expect(laptopRefusal("ringmaster heavy t --kind suite --on laptop pnpm test", "/x", {}, false, true)?.kind).toBe("suite");
    for (const c of orders("pnpm test")) expect(laptopRefusal(c, "/x", {}, false, true)?.kind, c).toBe("suite");
  });

  it("the PM's suite through heavy is refused with --timing first or after --kind", () => {
    for (const c of [`ringmaster heavy t --timing "x" --kind suite --on pc pnpm test`, `ringmaster heavy t --kind suite --timing "x" --on pc pnpm test`, ...orders("pnpm test")])
      expect(laptopRefusal(c, "/x", {}, true, true)?.kind, c).toBe("pm");
  });

  it("a browser script booked as a suite is still caught, and the fix keeps the mark", () => {
    for (const c of [`ringmaster heavy t --timing "x y" --kind suite --on pc node e2e/x.mjs`, `ringmaster heavy t --kind suite --timing "x y" --on pc node e2e/x.mjs`]) {
      const r = laptopRefusal(c, "/x", {}, false, true);
      expect(r?.kind, c).toBe("booking");
      expect(r?.fix).toBe('ringmaster heavy t --kind capture --on pc --timing "x y" node e2e/x.mjs');
    }
  });

  it("heavyRuns takes --timing and its value off the command", () => {
    expect(heavyRuns(`ringmaster heavy t --timing "x y" --kind suite --on pc pnpm test`)).toMatchObject([{ kind: "suite", on: "pc", timing: '"x y"', cmd: "pnpm test" }]);
  });
});

describe("a timing run never covers a merge (T496 round 3, passedRun)", () => {
  it("a passing whole-suite run on the tree is found unless it was marked --timing", () => {
    const cmds = wholeSuiteCmds("pnpm test", { test: "vitest run" });
    const row = { kind: "suite", machine: "pc", code: 0, tree: "t1", cmd: "pnpm test", label: "x" };
    expect(passedRun([row], "t1", cmds)).not.toBeNull();
    expect(passedRun([{ ...row, timing: "T330: the suite under load" }], "t1", cmds)).toBeNull();
    expect(passedRun([row, { ...row, label: "y", timing: "T330" }], "t1", cmds)?.label).toBe("x");
  });

  it("a quoted redirect target is still a redirect", () => {
    expect(untrimmed('pnpm test > "my out.log" 2>&1')).toBe("pnpm test");
  });
});
