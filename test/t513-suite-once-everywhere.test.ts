// T513 (D-suite4x): the whole suite once per card wherever there are pull requests. suiteOncePerCard is on whenever a
// devRemote is set (an explicit false wins); heavy refuses a member's run of a script the config's wholeSuite.scripts
// lists, arguments or not; doctor warns about a devRemote with it off, it on with suiteAfter "every", and a member role
// doc that tells members to run the suite or a listed script.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { harnessEnv, suiteOnce } from "../core/paths.mjs";
// @ts-ignore
import { listedScript, memberSuiteRefusal } from "../core/heavy.mjs";
// @ts-ignore
import { plainLines, roleDocs, suiteMentions, suiteWarnings } from "../core/doctor.mjs";

const CORE = path.resolve(__dirname, "../core");
const DEV = "https://github.com/o/proj-dev";
let dir: string, proj: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const config = (extra: Record<string, unknown> = {}) => put(proj + "/.ringmaster/config.json", { name: "proj", suite: "sh tests.sh", ...extra });
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && k !== "TEST_WORKERS") e[k] = v;
  return { ...e, RINGMASTER_PROJECT: proj, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: dir + "/state", ...extra };
}
const heavy = (cmd: string[], extra: Record<string, string> = {}) => {
  const r = spawnSync("node", [`${CORE}/heavy.mjs`, "t513", "--kind", "suite", "--on", "laptop", ...cmd], { cwd: proj, env: env(extra), encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const MEMBER = { RINGMASTER_SLOT: "eng1" };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t513-"));
  proj = dir + "/proj";
  put(proj + "/tests.sh", 'echo "ran ${1:-all}"\n');
  put(proj + "/package.json", { scripts: { test: "vitest run", "test:changed": "sh tests.sh" } });
  put(dir + "/machine.json", {});
  config({ devRemote: DEV, wholeSuite: { scripts: ["test:changed"] } });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("suiteOncePerCard defaults on with a devRemote (T513)", () => {
  it("on with a devRemote and the flag unset; off with an explicit false; off with no devRemote", () => {
    expect(suiteOnce({ devRemote: DEV })).toBe(true);
    expect(suiteOnce({ devRemote: DEV, suiteOncePerCard: true })).toBe(true);
    expect(suiteOnce({ devRemote: DEV, suiteOncePerCard: false })).toBe(false);
    expect(suiteOnce({})).toBe(false);
    expect(suiteOnce({ suiteOncePerCard: true })).toBe(false);
    expect(suiteOnce({ devRemote: "  " })).toBe(false);
  });

  it("heavy refuses a member's whole suite with the flag unset, and runs it with an explicit false", () => {
    const r = heavy(["sh", "tests.sh"], MEMBER);
    expect(r.code, r.err).toBe(2);
    expect(r.err).toContain("a member doesn't run the whole suite (T487");
    config({ devRemote: DEV, suiteOncePerCard: false });
    const off = heavy(["sh", "tests.sh"], MEMBER);
    expect(off.code, off.err).toBe(0);
    expect(off.out).toContain("ran all");
  });
});

describe("heavy refuses a member's run of a wholeSuite.scripts script (T513)", () => {
  it("bare and with a base or file arguments, saying why and what to run instead", () => {
    for (const cmd of [["pnpm", "test:changed"], ["pnpm", "test:changed", "main"], ["pnpm", "run", "test:changed", "test/a.test.ts"], ["sh", "-c", "pnpm test:changed main | tail -30"]]) {
      const r = heavy(cmd, MEMBER);
      expect(r.code, cmd.join(" ")).toBe(2);
      expect(r.err).toContain("ringmaster heavy: a member doesn't run test:changed (T513: this project's wholeSuite.scripts lists it as running everything, arguments or not");
      expect(r.err).toContain("the PR's check runs the touched tests, and main runs the whole suite once per batch of merges");
      expect(r.err).toContain("Run the test files your change touches instead: ringmaster heavy <label> --kind suite --on pc sh tests.sh <test files>");
    }
  });

  it("lets through touched files, and a script the config doesn't list", () => {
    const r = heavy(["sh", "tests.sh", "a"], MEMBER);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ran a");
    config({ devRemote: DEV, wholeSuite: { scripts: ["test:all"] } });
    const other = heavy(["pnpm", "test:changed", "main"], MEMBER);
    expect(other.err).not.toContain("a member doesn't run");
    expect(other.out).toContain("ran main");
  });

  it("lets the harness's own runs through (no member's mark, from the project)", () => {
    const r = heavy(["pnpm", "test:changed", "main"]);
    expect(r.err).not.toContain("a member doesn't run");
    expect(r.out).toContain("ran main");
  });

  it("lets the PM's session through from a team-folder tree (its release suite in a rel-* tree, round 1)", () => {
    config({ devRemote: DEV, wholeSuite: { scripts: ["test:changed"] }, teamDir: dir + "/team" });
    const rel = dir + "/team/rel-v1.0.0";
    put(rel + "/tests.sh", 'echo "ran ${1:-all}"\n');
    put(rel + "/package.json", { scripts: { "test:changed": "sh tests.sh" } });
    const at = (extra: Record<string, string>) => spawnSync("node", [`${CORE}/heavy.mjs`, "t513", "--kind", "suite", "--on", "laptop", "pnpm", "test:changed", "main"], { cwd: rel, env: env(extra), encoding: "utf8" });
    const pm = at({ RINGMASTER_PM: "1" });
    expect(pm.stderr).not.toContain("a member doesn't run");
    expect(pm.stdout).toContain("ran main");
    // the same tree without the PM's mark is a member's
    expect(at({}).status).toBe(2);
  });

  it("lets a harness run through when its env was a member's, stripped by harnessEnv", () => {
    const stripped = harnessEnv({ ...env(MEMBER), RINGMASTER_AGY_NAME: "agy1" });
    const r = spawnSync("node", [`${CORE}/heavy.mjs`, "t513", "--kind", "suite", "--on", "laptop", "pnpm", "test:changed", "main"], { cwd: proj, env: stripped, encoding: "utf8" });
    expect(r.stderr).not.toContain("a member doesn't run");
    expect(r.stdout).toContain("ran main");
  });

  it("refuses nothing with once per card off", async () => {
    expect(await memberSuiteRefusal(["pnpm", "test:changed", "main"], proj, { on: false, member: true, listed: ["test:changed"] })).toBe("");
    expect(await memberSuiteRefusal(["pnpm", "test:changed", "main"], proj, { on: true, member: false, listed: ["test:changed"] })).toBe("");
  });

  it("never suggests a listed script as the runner for touched files", async () => {
    const no = await memberSuiteRefusal(["pnpm", "test:all"], proj, { on: true, member: true, suite: "pnpm test:all", listed: ["test:all"] });
    expect(no).toContain("a member doesn't run the whole suite");
    expect(no).toContain("--on pc <your test runner> <test files>");
  });
});

describe("listedScript (T513)", () => {
  const L = ["test:all", "test:changed"];
  it("finds a listed script through a package manager, its flags, run, an env setting, sh -c, or a chain", () => {
    expect(listedScript(["pnpm", "test:all"], L)).toBe("test:all");
    expect(listedScript(["npm", "run", "test:changed", "main"], L)).toBe("test:changed");
    expect(listedScript(["pnpm", "--filter", "web", "test:all"], L)).toBe("test:all");
    expect(listedScript(["TEST_ALL=1", "pnpm", "test:all"], L)).toBe("test:all");
    expect(listedScript(["sh", "-c", "cd x && yarn test:changed $(git merge-base HEAD main) 2>&1 | tail"], L)).toBe("test:changed");
    expect(listedScript(["sh", "-c", '"pnpm test:all"'], L)).toBe("test:all");
  });
  it("ignores a script not listed, a name that only starts like one, and a word that isn't run by a package manager", () => {
    expect(listedScript(["pnpm", "test"], L)).toBe("");
    expect(listedScript(["pnpm", "test:all-fast"], L)).toBe("");
    expect(listedScript(["pnpm", "vitest", "run", "test/x.test.ts"], L)).toBe("");
    expect(listedScript(["echo", "test:all"], L)).toBe("");
    expect(listedScript(["pnpm", "test:all"], [])).toBe("");
  });
  it("skips flags after run too (round 2: pnpm run --silent test:changed)", () => {
    expect(listedScript(["pnpm", "run", "--silent", "test:changed", "main"], L)).toBe("test:changed");
    expect(listedScript(["pnpm", "-r", "run", "--filter", "web", "test:all"], L)).toBe("test:all");
    expect(listedScript(["sh", "-c", "npm run --silent test:all | tail -5"], L)).toBe("test:all");
  });
  it("keeps a direct run's arguments whole; only an sh -c or bash -c text is read as shell (round 2)", () => {
    expect(listedScript(["pnpm", "exec", "vitest", "run", "test/a.test.ts", "-t", "a|pnpm test:changed"], L)).toBe("");
    expect(listedScript(["pnpm", "exec", "vitest", "run", "test/a.test.ts", "-t", "a; pnpm test:all"], L)).toBe("");
    expect(listedScript(["--", "pnpm", "test:all", "x"], L)).toBe("test:all");
    expect(listedScript(["bash", "-c", "pnpm test:changed main | tail -30"], L)).toBe("test:changed");
    expect(listedScript(["sh", "-c", "pnpm test:changed main > out.log 2>&1"], L)).toBe("test:changed");
    // a string is shell text (the refusal's runner check)
    expect(listedScript("TEST_ALL=1 pnpm test:all", L)).toBe("test:all");
    expect(listedScript("pnpm exec TEST_ALL=1 vitest run", L)).toBe("");
  });
});

describe("doctor's whole-suite warnings (T513)", () => {
  const member = () => dir + "/MEMBER.md";
  beforeEach(() => put(member(), "# Team member\n- Run touched files only: `ringmaster heavy x --kind suite --on pc sh tests.sh test/a.test.ts`.\n"));

  it("(a) a devRemote with suiteOncePerCard false: says members may run it, and how to refuse it", () => {
    const w = suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suiteOncePerCard: false }, member());
    expect(w).toEqual([`members may run the whole suite (suiteOncePerCard: false), on top of the landing queue's run; to refuse it, remove "suiteOncePerCard": false from ${proj}/.ringmaster/config.json`]);
    expect(suiteWarnings(proj, { suiteOncePerCard: false }, member())).toEqual([]);
  });

  it("(b) suiteAfter, mainSuite or suiteBatch: no longer read (T517: the landing queue replaced them)", () => {
    const line = (keys: string[]) => `${keys.join(", ")} ${keys.length === 1 ? "is" : "are"} no longer read (T517: the go queues a card and the landing queue runs the whole suite once before main; "landing": true or false turns it on or off, on by default with a devRemote); remove ${keys.map(k => `"${k}"`).join(", ")} from ${proj}/.ringmaster/config.json`;
    expect(suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suiteAfter: "every", touchedTests: "pnpm exec vitest run" }, member())).toEqual([line(["suiteAfter"])]);
    expect(suiteWarnings(proj, { mainSuite: true, suiteBatch: 3 }, member())).toEqual([line(["mainSuite", "suiteBatch"])]);
  });

  it("(b2) a devRemote with landing false: nothing runs the whole suite; landing on with no fingerprintIgnore is said (T517)", () => {
    expect(suiteWarnings(proj, { devRemote: DEV, landing: false, touchedTests: "pnpm exec vitest run" }, member())).toEqual([`the landing queue is off ("landing": false) while each PR runs only its touched tests: nothing runs the whole suite; remove "landing": false from ${proj}/.ringmaster/config.json`]);
    expect(suiteWarnings(proj, { landing: false }, member())).toEqual([]);
    const none = `the landing queue is on with no "fingerprintIgnore": list the board's own files (no test reads them; [] for none) in ${proj}/.ringmaster/config.json, so a board commit doesn't rerun a tested batch`;
    expect(suiteWarnings(proj, { devRemote: DEV, touchedTests: "pnpm exec vitest run" }, member())).toEqual([none]);
    expect(suiteWarnings(proj, { landing: true }, member())).toEqual([none]);
    expect(suiteWarnings(proj, {}, member())).toEqual([]);
  });

  it("(d) a suite that takes no test files: each PR would run it whole; touchedTests settles it (T515)", () => {
    const line = `the config's suite (pnpm typecheck && pnpm test:all) takes no test files, so each PR's check runs it whole; set "touchedTests" (the test runner, files go after it) and "fastChecks" (typecheck, lint) in ${proj}/.ringmaster/config.json`;
    expect(suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suite: "pnpm typecheck && pnpm test:all" }, member())).toEqual([line]);
    expect(suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suite: "pnpm typecheck && pnpm test:all", touchedTests: "pnpm exec vitest run" }, member())).toEqual([]);
    put(proj + "/package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
    expect(suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suite: "pnpm test" }, member())).toEqual([]);
  });

  it("(c) a role doc that tells members to run the suite or a listed script: the file and line", () => {
    put(proj + "/docs/ENGINEER.md", [
      "# Engineer",
      "- Before done, run `pnpm test:changed main` on the PC.",
      "- Never run `pnpm test:changed`: it picks nearly every file.",
      "- Run touched files: `sh tests.sh test/a.test.ts`.",
    ].join("\n"));
    put(proj + "/AGENTS.md", "# Agents\n\n- **Whole suites may run on the PC** (D203): `heavy.sh x --kind suite --on pc sh tests.sh`. The tool guard allows it.\n");
    const cfg = { devRemote: DEV, fingerprintIgnore: [], suite: "sh tests.sh", touchedTests: "sh tests.sh", wholeSuite: { scripts: ["test:changed"] }, roles: { "*": "docs/ENGINEER.md" }, readFirst: ["AGENTS.md"] };
    expect(roleDocs(proj, cfg, member())).toEqual([proj + "/docs/ENGINEER.md", proj + "/AGENTS.md"]);
    expect(suiteWarnings(proj, cfg, member())).toEqual([
      `${proj}/docs/ENGINEER.md:2 tells members to run test:changed, which ringmaster heavy refuses a member (T487, T517: PRs run the touched tests, the landing queue the whole suite)`,
      `${proj}/AGENTS.md:3 tells members to run the whole suite (sh tests.sh), which ringmaster heavy refuses a member (T487, T517: PRs run the touched tests, the landing queue the whole suite)`,
    ]);
    // with once per card off the docs are no conflict
    expect(suiteWarnings(proj, { ...cfg, devRemote: undefined }, member())).toEqual([]);
  });

  it("(c) reads MEMBER.md when no \"*\" role replaces it, and says when a role doc can't be read", () => {
    put(member(), "- Before done, run `pnpm test` on the PC.\n");
    expect(suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suite: "pnpm test", touchedTests: "pnpm exec vitest run", roles: { audio: "gone.md" } }, member())).toEqual([
      `can't read ${proj}/gone.md, one of its member role docs (the config's roles and readFirst, or the playbook's MEMBER.md)`,
      `${member()}:1 tells members to run the whole suite (pnpm test), which ringmaster heavy refuses a member (T487, T517: PRs run the touched tests, the landing queue the whole suite)`,
    ]);
  });

  it("a suite that isn't a command line is a warning, not a throw (and heavy's guard falls back to pnpm test)", async () => {
    put(proj + "/AGENTS.md", "- run `pnpm test:changed main` first.\n");
    expect(suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suite: ["pnpm", "test"], wholeSuite: { scripts: ["test:changed"] }, roles: { "*": "AGENTS.md" } }, member())).toEqual([
      `the config's suite is ["pnpm","test"], not a command line; set "suite" to one in ${proj}/.ringmaster/config.json`,
      `${proj}/AGENTS.md:1 tells members to run test:changed, which ringmaster heavy refuses a member (T487, T517: PRs run the touched tests, the landing queue the whole suite)`,
    ]);
    config({ devRemote: DEV, fingerprintIgnore: [], suite: ["sh", "tests.sh"] });
    const r = heavy(["sh", "tests.sh", "a"], MEMBER);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("ran a");
    expect(suiteWarnings(proj, { devRemote: DEV, fingerprintIgnore: [], suite: 5, wholeSuite: { scripts: "test:all" }, roles: "x", readFirst: [3] }, member())).toEqual([
      `the config's suite is 5, not a command line; set "suite" to one in ${proj}/.ringmaster/config.json`,
    ]);
  });

  it("suiteMentions: a sentence's full stop after the command counts; a longer name and files after -- don't (round 2)", () => {
    expect(suiteMentions("Run pnpm test.", "pnpm test", [])).toEqual([{ line: 1, what: "pnpm test" }]);
    expect(suiteMentions("Then run pnpm test:changed. Commit after.", "x", ["test:changed"])).toEqual([{ line: 1, what: "test:changed" }]);
    expect(suiteMentions("Run pnpm test:all-extra.", "x", ["test:all"])).toEqual([]);
    expect(suiteMentions("Run pnpm test.x first", "pnpm test", [])).toEqual([]);
    expect(suiteMentions("run `pnpm test -- test/a.test.ts`", "pnpm test", [])).toEqual([]);
    expect(suiteMentions("run `pnpm test -- <files>`", "pnpm test", [])).toEqual([]);
    expect(suiteMentions("run `pnpm test --` alone", "pnpm test", [])).toEqual([{ line: 1, what: "pnpm test" }]);
  });

  it("suiteMentions: a partial run, a longer script name and a sentence that says not to don't count", () => {
    const t = ["run `pnpm test test/a.test.ts`", "run pnpm test:all", "`pnpm test` is refused", "run pnpm test <files>", "run `pnpm test` then commit. Never pnpm test:x."].join("\n");
    expect(suiteMentions(t, "pnpm test", [])).toEqual([{ line: 5, what: "pnpm test" }]);
    expect(suiteMentions("run `npm run test:x -- a`", "pnpm test", ["test:x"])).toEqual([{ line: 1, what: "test:x" }]);
  });

  it("doctor prints each as a suite line under the project's name", () => {
    expect(plainLines({ current: "1", unit: "active", port: 1, version: null, phone: "phone  x", notify: "notify  y", units: [], doorbells: [], suite: [{ name: "proj", text: "a warning" }] }))
      .toContain("suite     proj: a warning");
  });
});
