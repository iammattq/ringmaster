// T245 (PM review v0.17.0, finding 6): T238 was stacked on unmerged T239, and the PM's retry paired L-T238 with T239's
// branch. A Good on a stacked card's look now merges the base first, on the base's own approved decide or look; with
// none, the merge refuses, saying it waits for that card's merge (the doorbell rings the PM with a refusal's line).
// A two-branch stack, run as the CLI runs it.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PM: "1", RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}
const merge = (...args: string[]) => {
  const r = spawnSync("node", [`${CORE}/merge.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const mains = () => git("log", "--first-parent", "--format=%s", "main").split("\n");
const BASE = "feature/t239-base", TOP = "feature/t238-top";
const look = (id: string, branch: string) => ({ id, title: `${id} look`, what: "the row", branch, kind: "feature", verifiedAt: git("rev-parse", "--short=10", branch) });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t245-stack-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit("src/a.ts", "a\n", "start");
  git("checkout", "-qb", BASE);
  commit("src/base.ts", "base\n", "T239: the base");
  git("checkout", "-qb", TOP);
  commit("src/top.ts", "top\n", "T238: the top");
  git("checkout", "-q", "main");
  git("config", `branch.${TOP}.ringmasterBase`, BASE);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a Good on a stacked card's look", () => {
  it("merges the base first on its own Good, then the stacked branch", () => {
    write(data("decisions.json"), { decide: [], look: [look("L-T239", BASE), look("L-T238", TOP)], run: [] });
    write(data("decisions-answers.json"), { "L-T239": "Good", "L-T238": "Good" });
    const r = merge(TOP, "L-T238", "--expect", "Good");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`guard: ${TOP} is stacked on ${BASE}, not in main yet: merging ${BASE} first, on L-T239 ("Good")`);
    expect(mains().slice(0, 2)).toEqual(["Merge t238-top: L-T238 look (T238, L-T238)", "Merge t239-base: L-T239 look (T239, L-T239)"]);
    expect(read(data("decisions.json")).look).toEqual([]);
    const done = read(data("team-status.json")).done.map((d: { text?: string } | string) => (typeof d === "string" ? d : d.text));
    expect(done.join("\n")).toMatch(/T239, L-T239/);
    expect(done.join("\n")).toMatch(/T238, L-T238/);
  });

  it("merges the base on its approved merge decide", () => {
    const head = git("rev-parse", "--short=10", BASE);
    write(data("decisions.json"), { decide: [{ id: "D-T239m", title: "Merge: the base (T239)", q: "Merge?", rec: "Merge", options: ["Merge", "Not yet"], kind: "fix", area: "harness", branch: BASE, head }], look: [look("L-T238", TOP)], run: [] });
    write(data("decisions-answers.json"), { "D-T239m": "Merge", "L-T238": "Good" });
    const r = merge(TOP, "L-T238");
    expect(r.code, r.err).toBe(0);
    expect(mains().slice(0, 2)).toEqual(["Merge t238-top: L-T238 look (T238, L-T238)", "Merge t239-base: the base (T239, D-T239m)"]);
  });

  it("with no approval for the base, refuses: it waits for that card's merge, and nothing is merged", () => {
    for (const answers of [{ "L-T238": "Good" }, { "L-T238": "Good", "L-T239": "Needs work: the rim" }]) {
      write(data("decisions.json"), { decide: [], look: [look("L-T239", BASE), look("L-T238", TOP)], run: [] });
      write(data("decisions-answers.json"), answers);
      const r = merge(TOP, "L-T238", "--expect", "Good");
      expect(r.code).toBe(1);
      expect(r.err).toContain(`ringmaster merge stopped at guard: ${TOP} is stacked on ${BASE}, which isn't in main yet`);
      expect(r.err).toContain(`${TOP} waits for that card's merge: no approved decide or look for ${BASE} is on the queue. Nothing was merged`);
      expect(mains()).toEqual(["start"]);
      expect(read(data("decisions.json")).look.map((l: { id: string }) => l.id)).toEqual(["L-T239", "L-T238"]);
    }
  });

  it("a base whose own merge refuses stops both, saying so", () => {
    write(data("decisions.json"), { decide: [], look: [{ ...look("L-T239", BASE), kind: undefined }, look("L-T238", TOP)], run: [] });
    write(data("decisions-answers.json"), { "L-T239": "Good", "L-T238": "Good" });
    const r = merge(TOP, "L-T238");
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/no kind for L-T239's done line.*\(merging the base feature\/t239-base first, on L-T239; feature\/t238-top not merged\)/);
    expect(mains()).toEqual(["start"]);
  });
});
