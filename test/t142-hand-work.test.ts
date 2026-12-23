import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// T142 (D-review080): hand work the PM did with a tool now. `ringmaster ask` takes a run item ("kind":"run") through
// addRun; `looks add --capture` with no target defaults it to the capture's -before.png, and a target that is neither a
// file nor a URL (prose) is refused. Run as the CLI runs them, against a scratch project and its git repo.
const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(script: string, args: string[] = []) {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t142-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit("app.txt", "one\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [{ id: "D1", title: "x", q: "y" }], look: [], run: [] });
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster ask with a run item", () => {
  it("lands on the queue's run list with its id, title, what and commands, no ledger read", () => {
    const r = run("ask", [JSON.stringify({ kind: "run", id: "R-pc", title: "Start the PC", what: "Wake it for the suite", commands: ["wakeonlan aa:bb", "ssh pc true"], wake: true, checked: "wakeonlan is installed; eng1 woke the PC with it" })]);
    expect(r).toMatchObject({ code: 0, out: "R-pc added (run)", err: "" });
    const q = read(data("decisions.json"));
    expect(q.run).toEqual([{ id: "R-pc", title: "Start the PC", what: "Wake it for the suite Checked: wakeonlan is installed; eng1 woke the PC with it", checked: "wakeonlan is installed; eng1 woke the PC with it", commands: ["wakeonlan aa:bb", "ssh pc true"], wake: true, asked: expect.any(String) }]);
    expect(q.decide.map((d: { id: string }) => d.id)).toEqual(["D1"]);
  });
  it("commands may be left out (an empty list); a missing title or a bad commands list is refused", () => {
    expect(run("ask", ['{"kind":"run","id":"R-a","title":"A","what":"Do a","checked":"c"}']).code).toBe(0);
    expect(read(data("decisions.json")).run[0].commands).toEqual([]);
    expect(run("ask", ['{"kind":"run","id":"R-b","what":"Do b","checked":"c"}'])).toMatchObject({ code: 1, err: "a run item needs title" });
    expect(run("ask", ['{"kind":"run","id":"R-c","title":"C","what":"Do c","checked":"c","commands":"ls"}'])).toMatchObject({ code: 1, err: "a run item's commands are a list of command lines" });
  });
  it("an id already on the queue, as any kind, is refused; an unknown kind too", () => {
    expect(run("ask", ['{"kind":"run","id":"D1","title":"A","what":"Do a","checked":"c"}'])).toMatchObject({ code: 1, err: "D1 is already on the queue" });
    expect(run("ask", ['{"kind":"look","id":"L1","title":"A","q":"b"}']).code).toBe(2);
  });
});

describe("looks add --capture's target", () => {
  /** A branch with a commit, and a capture taken after it. */
  function branch() {
    git("checkout", "-qb", "feature/a");
    commit("a.txt", "a", "T1: a");
    git("checkout", "-q", "main");
  }
  const look = (extra: object = {}) => JSON.stringify({ id: "L1", what: "the row", branch: "feature/a", kind: "feature", ...extra });

  it("with no target, the capture's -before.png beside it", () => {
    branch();
    write(path.join(repo, "shots/row.png"), "after");
    write(path.join(repo, "shots/row-before.png"), "before");
    const r = run("looks", ["add", look(), "--capture", "shots/row.png"]);
    expect(r.err).toBe("");
    expect(read(data("decisions.json")).look[0]).toMatchObject({ screenshot: "shots/row.png", target: "shots/row-before.png" });
  });
  it("an -after.png capture pairs with the -before.png of the same name", () => {
    branch();
    write(path.join(repo, "shots/row-after.png"), "after");
    write(path.join(repo, "shots/row-before.png"), "before");
    expect(run("looks", ["add", look(), "--capture", "shots/row-after.png"]).err).toBe("");
    expect(read(data("decisions.json")).look[0].target).toBe("shots/row-before.png");
  });
  it("with no target and no -before.png the gate still asks for one", () => {
    branch();
    write(path.join(repo, "shots/row.png"), "after");
    expect(run("looks", ["add", look(), "--capture", "shots/row.png"])).toMatchObject({ code: 1, err: expect.stringContaining("no target") });
  });
  it("a prose target is refused: target must be a file or URL", () => {
    branch();
    write(path.join(repo, "shots/row.png"), "after");
    const r = run("looks", ["add", look({ target: "the row as it was on main" }), "--capture", "shots/row.png"]);
    expect(r).toMatchObject({ code: 1, err: 'target must be a file or URL: no file at "the row as it was on main"' });
    expect(read(data("decisions.json")).look).toEqual([]);
  });
  it("a given target wins over the -before.png", () => {
    branch();
    write(path.join(repo, "shots/row.png"), "after");
    write(path.join(repo, "shots/row-before.png"), "before");
    write(path.join(repo, "ref/t.png"), "ref");
    expect(run("looks", ["add", look({ target: "ref/t.png" }), "--capture", "shots/row.png"]).err).toBe("");
    expect(read(data("decisions.json")).look[0].target).toBe("ref/t.png");
  });
});
