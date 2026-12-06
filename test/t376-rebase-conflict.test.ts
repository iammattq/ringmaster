// T376: the harness's "main moved, rebase" notice for a branch that conflicts writes a back-like event with why
// conflict (marked `notice`), once per notice; a branch that doesn't conflict gets none.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, state: string, team: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP_USAGE: "0,100", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
function member(name: string, branch: string) {
  const tree = path.join(team, name);
  gitIn(repo, "worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree });
  write(data("team-status.json"), b);
  return tree;
}
const notices = (code: string) => execFileSync("node", ["--input-type=module", "-e", `const m = await import(${JSON.stringify(`${CORE}/notices.mjs`)}); ${code}`], { env: env(), encoding: "utf8", cwd: repo }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t376-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\ntwo\nthree\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the rebase notice's conflict round", () => {
  it("logs {kind: back, why: conflict, notice: rebase} with the card, member and branch, once per notice", () => {
    const t1 = member("eng1", "feature/t118-a");
    commit(t1, "app.txt", "uno\ntwo\nthree\n", "T118");
    const t2 = member("eng2", "feature/t119-b");
    commit(t2, "other.txt", "x", "T119: no conflict");
    commit(repo, "app.txt", "ONE\ntwo\nthree\n", "T88");
    const told = JSON.parse(notices(`console.log(JSON.stringify(m.rebaseNotices("T88 merged").map(t => [t.name, t.text])))`));
    expect(told.map((t: string[]) => t[0])).toEqual(["eng1"]);
    // T519: merge main in, never rebase
    expect(told[0][1]).toMatch(/^main moved: T88 merged; your branch feature\/t118-a conflicts in app\.txt; merge main into your branch \(git merge main, no rebase\), fix the conflict in those files only, rerun the touched tests/);
    expect(told[0][1]).toContain("Never rebase or force-push");
    expect(events()).toEqual([expect.objectContaining({ kind: "back", code: "T118", member: "eng1", branch: "feature/t118-a", why: "conflict", notice: "rebase" })]);
    // told once per (main head, branch head): no second notice, no second event
    notices(`m.rebaseNotices("T88 merged")`);
    expect(events()).toHaveLength(1);
  });
});
