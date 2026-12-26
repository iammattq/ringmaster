// T980, from the v0.72.0 PM review: `ringmaster pr open` runs the private-data scan before a card's first PR, `ringmaster
// merge` refuses a paired look whose page changed since it was checked (test/pr-merge.test.ts), and board.md's word table
// is the ask check's own.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { INTERNAL } from "../core/pm-asks.mjs";

const ROOT = path.resolve(__dirname, "..");
const DEV = "https://github.com/o/proj-dev", BRANCH = "feature/t50-dock";
let dir: string, repo: string, bare: string;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER_|HEAVY_|CLAUDE)/.test(k)) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: dir + "/bin/gh", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const open = () => { const r = spawnSync("node", [`${ROOT}/core/pr.mjs`, "open", BRANCH], { env: env(), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const pushed = () => at(bare, "branch", "--list", BRANCH) !== "";
const rules = () => { try { return fs.readFileSync(repo + "/.ringmaster/metrics/events.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "refused").map(e => e.rule); } catch { return []; } };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t980-"));
  repo = dir + "/proj"; bare = dir + "/dev.git";
});
// a background check can still be writing its log: retried
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("pr open scans a card's commits before its first PR (T980)", () => {
  // a stranger's address, in pieces so that this file doesn't hold one
  const mail = ["jo.stranger", "some-company.com"].join("@");
  beforeEach(() => {
    put(dir + "/bin/gh", `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
    fs.chmodSync(dir + "/bin/gh", 0o755);
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    put(repo + "/.gitignore", ".ringmaster/\n");
    commit("app.txt", "one\n", "start");
    at(repo, "remote", "add", "dev", DEV);
    at(repo, "config", `url.${bare}.insteadOf`, DEV);
    at(repo, "push", "-q", "dev", "main");
    config({});
    put(dir + "/machine.json", {});
    at(repo, "checkout", "-qb", BRANCH);
    commit("dock.txt", "dock\n", "T50 step 1: the dock");
  });
  const config = (extra: object) => put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV, suiteOncePerCard: false, ...extra });

  it("refuses a hit with its commit, file and line, and pushes nothing; a later commit that removes it doesn't clear it", () => {
    commit("notes.txt", `one\ntwo ${mail}\n`, "T50 step 2: notes");
    const bad = at(repo, "rev-parse", "HEAD").slice(0, 9);
    let r = open();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`${bad} notes.txt:2: `);
    expect(r.err).toContain("not pushed, no PR opened");
    expect(r.err).toContain("a new commit that takes a line out doesn't clear the commit that added it");
    expect(pushed()).toBe(false);
    expect(rules()).toEqual(["pr-private-data"]);
    commit("notes.txt", "one\n", "T50 step 3: the address out");
    r = open();
    expect(r.err).toContain(`${bad} notes.txt:2: `);
    expect(pushed()).toBe(false);
    // the project's own exception lets it through, as it does the check after the push
    config({ pushAllow: ["notes.txt"] });
    r = open();
    expect(r.code, r.err).toBe(0);
    expect(pushed()).toBe(true);
  });

  it("opens a clean branch as before, and leaves later pushes of an open PR to the check after the push", () => {
    let r = open();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened");
    expect(rules()).toEqual([]);
    // a tailnet host: the push to the private dev repo lets it by, and the scan finds it
    commit("host.txt", `see ${["box", "tail9a8b7c", "ts", "net"].join(".")}\n`, "T50 step 2: a host");
    r = open();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 updated");
  });
});

describe("the PM's guide lists the words the ask check refuses (T980)", () => {
  it("board.md's Plain words table is the ask check's own, row for row", () => {
    const doc = fs.readFileSync(`${ROOT}/playbook/pm/board.md`, "utf8");
    const part = doc.split("### Plain words\n")[1].split(/\n#+ /)[0];
    const rows = part.split("\n").filter(l => l.startsWith("|")).slice(2).map(l => l.split("|").slice(1, 3).map(c => c.trim()));
    expect(rows.length).toBeGreaterThan(5);
    expect(rows).toEqual(Object.entries(INTERNAL));
  });
});
