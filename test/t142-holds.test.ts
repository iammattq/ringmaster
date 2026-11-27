import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// T142 (D-review080): `next hold` and `next add --hold` link every known card their reason names by themselves (the
// set the PM guard's check asks for: queued, taken, running, finished), and a reason naming the harness line or a
// harness card suggests --after harness. Run as the CLI runs them, against a scratch project and its git repo.

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const PM = { RINGMASTER_PM: "1" };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(script: string, args: string[] = [], extra: Record<string, string> = PM) {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
/** finishedCodes() as the CLI reads it, in the scratch project. */
function finished(): string[] {
  const r = spawnSync("node", ["--input-type=module", "-e", `import { finishedCodes } from ${JSON.stringify(CORE + "/tiers.mjs")}; console.log(JSON.stringify([...finishedCodes()].sort()));`], { env: env(PM), encoding: "utf8", cwd: repo });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}
/** A merge commit on main whose subject names `codes` in its final parenthetical, as `ringmaster merge` writes it. */
function mergeOnMain(codes: string) {
  git("checkout", "-qb", "side");
  commit("src/side.ts", "s\n", "side work");
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "side", "-m", `Merge side: the side work (${codes})`);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t142-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit("src/a.ts", "a\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1", now: "T70 step 2" }], done: [] });
  write(data("taken.json"), [{ id: "T50", text: "running", at: "t" }, { id: "T51", text: "finished", at: "t", finished: { by: "merge", at: "t" } }]);
  write(data("next.json"), [{ id: "T60", text: "the held one", at: "t" }, { id: "T61", text: "queued too", at: "t" }]);
  write(dir + "/machine.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const guard = () => run("pm-guard", [], PM);

describe("next hold links the cards its reason names", () => {
  it("queued, taken, a member's and finished cards are linked; an unknown code and the card itself are not", () => {
    mergeOnMain("T52");
    const r = run("next", ["hold", "T60", "stacks on T50's branch; after T61, T70 and T52; T51 landed it; T99 is a typo; T60 itself"]);
    expect(r.code).toBe(0);
    expect(r.out).toBe("Held: T60 (after T50, T61, T70, T52, T51)");
    expect(read(data("next.json"))[0].hold.after).toEqual(["T50", "T61", "T70", "T52", "T51"]);
  });
  it("--after's cards come first, the named ones after, each once", () => {
    const r = run("next", ["hold", "T60", "after T50 and T61", "--after", "T61"]);
    expect(r.out).toBe("Held: T60 (after T61, T50)");
  });
  it("a reason naming a finished card holds cleanly: the PM guard's link check has nothing to say", () => {
    run("next", ["hold", "T60", "redo of T51's fix"]);
    run("next", ["hold", "T61", "waits on T50"]);
    expect(read(data("next.json"))[0].hold.after).toEqual(["T51"]);
    expect(guard().err + guard().out).not.toContain("--after doesn't list");
  });
  it("negative control: the same reason written by hand with no link is what the guard flags", () => {
    write(data("next.json"), [{ id: "T60", text: "the held one", at: "t", hold: { reason: "redo of T51's fix", at: "t" } }, { id: "T61", text: "queued too", at: "t", hold: { reason: "later", at: "t" } }]);
    const g = guard();
    expect(g.err + g.out).toContain("A hold's reason names cards its --after doesn't list: T60 names T51.");
  });
  it("a reason without codes holds as before, with no links", () => {
    expect(run("next", ["hold", "T60", "the designer's call first"]).out).toBe("Held: T60");
    expect(read(data("next.json"))[0].hold.after).toBeUndefined();
  });
  it("a reason naming the harness line suggests --after harness in one line", () => {
    const r = run("next", ["hold", "T60", "waits for the harness line"]);
    expect(r.out).toBe("Held: T60\nIts reason names the harness line: to hold it there instead (it lifts itself when the line has room), ringmaster next hold T60 --after harness");
    expect(run("next", ["hold", "T61", "after the other Harness card, T50"]).out.split("\n")).toEqual(["Held: T61 (after T50)", expect.stringContaining("next hold T61 --after harness")]);
  });
});

describe("next add --hold links the same way", () => {
  it("links the named cards and suggests --after harness", () => {
    const r = run("next", ["add", "a new card", "--hold", "after T50, on the harness line"]);
    expect(r.code).toBe(0);
    const added = read(data("next.json")).at(-1);
    expect(added.hold.after).toEqual(["T50"]);
    expect(r.out.split("\n")[1]).toContain("--after harness");
  });
  it("--after still refuses an unknown card", () => {
    expect(run("next", ["add", "x", "--hold", "after T99", "--after", "T99"]).code).toBe(2);
  });
});
