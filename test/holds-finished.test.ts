// T131 (D-T114m): holds read finished from the taken card. A card is finished when its taken card has `finished` or
// `closed`, or a merge on main names it, never because a board done line ends with its code (a reused code in an old
// done line). Covers finishedCodes, the check-in's "can start", `next hold --after`, the automatic Touches hold and the
// board's waiting-for link. Run as the CLI runs them, against a scratch project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { waitingFor } from "../board/src/ly1/waitingFor";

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
const OLD_DONE = "Fix: an old card that once had this code (T50, D9)";
const board = (done: string[]) => write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done });
const taken = (t50: Record<string, unknown> = {}) => write(data("taken.json"), [{ id: "T50", text: "the blocker", at: "2026-11-24T10:00:00Z", ...t50 }]);
const canStartLines = (out: string) => out.split("\n").filter(l => / can start: /.test(l));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t131-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit("src/a.ts", "a\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  board([OLD_DONE]);
  write(dir + "/machine.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("finishedCodes reads the taken card and main's merges, never done lines", () => {
  it("an old done line naming T50 doesn't finish it", () => {
    taken();
    expect(finished()).toEqual([]);
  });
  it("T50's taken card finished, or closed, finishes it", () => {
    taken({ finished: { by: "merge", at: "t" } });
    expect(finished()).toEqual(["T50"]);
    taken({ closed: { why: "dropped", at: "t" } });
    expect(finished()).toEqual(["T50"]);
  });
  it("a merge on main naming T50 finishes it", () => {
    taken();
    mergeOnMain("T50, D-T50");
    expect(finished()).toEqual(["T50"]);
  });
});

describe("a held card --after T50 (the check-in's can start)", () => {
  const held = () => write(data("next.json"), [{ id: "T60", text: "after the blocker", at: "t", hold: { reason: "after T50", at: "t", after: ["T50"] } }]);
  const ring = () => canStartLines(run("checkin", ["--ring"]).out).filter(l => !l.startsWith("new: "));

  it("stays held while only an old done line names T50", () => {
    taken();
    held();
    run("checkin");
    expect(ring()).toEqual([]);
  });
  it("clears when T50's taken card gets finished", () => {
    taken();
    held();
    run("checkin");
    taken({ finished: { by: "done", at: "t" } });
    expect(ring()).toEqual(["T60 can start: T50 merged"]);
  });
  it("clears when a merge on main names T50", () => {
    taken();
    held();
    run("checkin");
    mergeOnMain("T50");
    expect(ring()).toEqual(["T60 can start: T50 merged"]);
  });
  it("clears when the PM closes T50 (next close)", () => {
    taken();
    held();
    run("checkin");
    expect(run("next", ["close", "T50", "dropped"]).code).toBe(0);
    expect(ring()).toEqual(["T60 can start: T50 closed"]);
  });
});

describe("next hold --after", () => {
  it("an old done line doesn't make T50 a card a hold can wait for; a merge on main does", () => {
    write(data("next.json"), [{ id: "T60", text: "after the blocker", at: "t" }]);
    expect(run("next", ["hold", "T60", "after T50", "--after", "T50"]).code).toBe(2);
    mergeOnMain("T50");
    expect(run("next", ["hold", "T60", "after T50", "--after", "T50"]).code).toBe(0);
    expect(read(data("next.json"))[0].hold.after).toEqual(["T50"]);
  });
});

describe("the automatic Touches hold after T50", () => {
  it("stays while only an old done line names T50; clears when T50's card is finished", () => {
    write(data("tasks/T50-blocker.md"), "# T50: the blocker\n\nTouches: src/a.ts\n");
    write(data("tasks/T60-after.md"), "# T60: after the blocker\n\nTouches: src/a.ts\n");
    taken();
    write(data("next.json"), [{ id: "T60", text: "after the blocker", at: "t" }]);
    run("next");
    expect(read(data("next.json"))[0].hold).toMatchObject({ reason: "after T50, same src/a.ts", auto: { after: "T50" } });
    taken({ finished: { by: "merge", at: "t" } });
    run("next");
    expect(read(data("next.json"))[0].hold).toBeUndefined();
  });
});

describe("the board's waiting-for link", () => {
  const From = (started: string[], merges: Record<string, "merged"> = {}) => ({
    next: [],
    work: { done: [OLD_DONE] },
    progress: { stages: { T50: { stage: merges.T50 ?? ("building" as const), who: "eng2" } }, started: started.map(id => ({ id, text: "", at: "t" })), members: {} },
  });
  it("T50 still started reads in progress, whatever an old done line says", () => {
    expect(waitingFor(["T50"], From(["T50"]))).toEqual([{ id: "T50", state: "progress", who: "eng2" }]);
  });
  it("T50 finished (off started) or merged on main reads merged", () => {
    expect(waitingFor(["T50"], From([]))[0]!.state).toBe("merged");
    expect(waitingFor(["T50"], From(["T50"], { T50: "merged" }))[0]!.state).toBe("merged");
  });
});
