// T114: a taken card finishes on a fact written when it finishes (`finished: {by, at}`, from `ringmaster merge` and
// `ringmaster done`), not from an old done line that happens to end with its code; a one-off sweep moves the old
// inference onto the cards; `ringmaster status` warns when a now leads with work already merged on main.
// The commands run as the CLI runs them, against a scratch project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markFinished, progression } from "../core/board/progress.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_PM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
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
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
function member(name: string, branch: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree, now: `${name}'s task`, since: "t" });
  write(data("team-status.json"), b);
  return tree;
}
const at = "2026-11-23T06:00:00.000Z";
const take = (id: string, more: object = {}) => ({ id, text: `card ${id}`, at, ...more });
const ids = (cards: { id: string }[]) => cards.map(c => c.id);
const facts = (taken: object[], more: object = {}) => ({ next: [], taken, people: [], registry: [], inbox: {}, queue: { decide: [], look: [] }, briefs: {}, merges: [], ...more });
const taken = () => read(data("taken.json")) as { id: string; finished?: { by: string; at: string } }[];
const card = (id: string) => taken().find(t => t.id === id);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t114-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\ntwo\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: at, people: [{ who: "PM" }], done: [] });
  write(data("next.json"), []);
  write(dir + "/machine.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("finished on the card", () => {
  it("progression reads finished first: a finished card isn't started, with no merge or done line naming it", () => {
    const p = progression(facts([take("T5", { finished: { by: "done", at } }), take("T6")]));
    expect(ids(p.started)).toEqual(["T6"]);
  });
  it("a finished card still in review keeps its stage and member (T421: every taken card is indexed, finished or not)", () => {
    const p = progression(facts([take("T5", { finished: { by: "done", at } })], {
      people: [{ who: "eng2", now: "" }], registry: [{ name: "eng2", task: "/d/tasks/T5-x.md", started: Date.parse(at) }],
      inbox: { eng2: [{ at, kind: "done", text: "T5: landed" }] } }));
    expect(p.stages.T5).toEqual({ stage: "review", who: "eng2" });
    expect(p.started).toEqual([]);
  });
  it("markFinished marks the taken cards named, once; closed and unknown codes are left alone", () => {
    const list = [take("T5"), take("T6", { closed: { why: "x", at } }), take("T7", { finished: { by: "merge", at: "old" } })];
    expect(markFinished(list, ["T5", "T6", "T7", "T99", "D12"], "done", at)).toEqual(["T5"]);
    expect(list[0]).toEqual(take("T5", { finished: { by: "done", at } }));
    expect(list[1]).not.toHaveProperty("finished");
    expect(list[2].finished).toEqual({ by: "merge", at: "old" });
  });
  it("ringmaster done '<line> (T##…)' writes finished onto the taken cards its final parenthetical names", () => {
    write(data("taken.json"), [take("T70"), take("T71"), take("T80")]);
    const chat = data("card-chats/T70.jsonl");
    write(chat, JSON.stringify({ from: "note", text: "later", status: "held" }) + "\n");
    const r = run("done", ["--fix", "Fix: pinned to levain's T80 (T70, T71, D358)", "--area", "board"]);
    expect(r.code).toBe(0);
    expect(fs.readFileSync(chat, "utf8").trim().split("\n").map(l => JSON.parse(l))).toMatchObject([
      { from: "note", status: "card", text: "later" },
      { from: "host", text: expect.stringContaining("This card finished.") },
    ]);
    expect(r.out).toContain("Done: Fix: pinned to levain's T80 (T70, T71, D358)");
    expect(r.out).toContain("finished: T70, T71");
    expect(card("T70")!.finished).toEqual({ by: "done", at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(card("T71")!.finished!.by).toBe("done");
    expect(card("T80")).not.toHaveProperty("finished");
  });
  it("ringmaster merge writes finished onto the taken card(s) it merges", () => {
    write(data("taken.json"), [take("T65"), take("T66")]);
    const chat = data("card-chats/T65.jsonl");
    write(chat, JSON.stringify({ from: "note", text: "later", status: "held" }) + "\n");
    const t1 = member("eng1", "feature/t65-merge");
    commit(t1, "app.txt", "ONE\ntwo\n", "T65: the merge command");
    write(data("decisions.json"), { decide: [{ id: "D346", title: "Merge: one command for the whole merge (T65)", q: "Merge T65?", rec: "Merge", kind: "feature", branch: "feature/t65-merge", head: gitIn(t1, "rev-parse", "--short=10", "HEAD") }], look: [], run: [] });
    write(data("decisions-answers.json"), { D346: "Merge" });
    const r = run("merge", ["feature/t65-merge", "D346"]);
    expect(r.err).toBe("");
    expect(r.out).toContain("done: One command for the whole merge (T65, D346, eng1); finished: T65");
    expect(fs.readFileSync(chat, "utf8")).toContain("This card merged.");
    expect(card("T65")!.finished).toEqual({ by: "merge", at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(card("T66")).not.toHaveProperty("finished");
  });
});

describe("the old inference, gone", () => {
  it("an old done line ending with a fresh card's code no longer finishes it", () => {
    const p = progression(facts([take("T5"), take("T6")], { done: ["Fix: something else entirely (T5, D12)"] }));
    expect(ids(p.started)).toEqual(["T5", "T6"]);
  });
  it("a merge commit naming the card still finishes it", () => {
    const p = progression(facts([take("T5"), take("T6")], { merges: ["Merge t5-x: x (T5, D1)"] }));
    expect(ids(p.started)).toEqual(["T6"]);
  });
});

describe("ringmaster next sweep", () => {
  beforeEach(() => {
    write(data("taken.json"), [take("T5"), take("T6"), take("T7", { closed: { why: "x", at } }), take("T8"), take("T9"), take("T10")]);
    // T10 is merged on main: that fact finishes it already, so the sweep leaves it out
    git("checkout", "-q", "-b", "feature/t10-x");
    commit(repo, "x.txt", "x", "T10: x");
    git("checkout", "-q", "main");
    git("merge", "--no-ff", "-q", "-m", "Merge t10-x: ten (T10, D2)", "feature/t10-x");
    const b = read(data("team-status.json"));
    b.done = ["Ten (T10, D2)", "Fix: five (T5, D1)", "Queued: two at once (T6, T7)", "Earlier work on T8 and more", "Nine again (T9)"];
    b.people.push({ who: "eng2", now: "T9: still at it" });
    write(data("team-status.json"), b);
  });
  it("--dry lists what it would mark, and what it skips because a member still carries it, writing nothing", () => {
    const before = fs.readFileSync(data("taken.json"), "utf8");
    const r = run("next", ["sweep", "--dry"]);
    expect(r.code).toBe(0);
    expect(r.out.split("\n")).toEqual([
      'would finish T5 (card T5): done line "Fix: five (T5, D1)"',
      'would finish T6 (card T6): done line "Queued: two at once (T6, T7)"',
      'skipped T9 (card T9): done line "Nine again (T9)", but eng2 carries it (now "T9: still at it")',
      "2 to finish, 1 skipped (dry run: nothing written)",
    ]);
    expect(fs.readFileSync(data("taken.json"), "utf8")).toBe(before);
  });
  it("without --dry writes finished {by: sweep} onto those cards only", () => {
    const r = run("next", ["sweep"]);
    expect(r.code).toBe(0);
    expect(r.out.split("\n").at(-1)).toBe("2 finished, 1 skipped");
    expect(card("T5")!.finished!.by).toBe("sweep");
    expect(card("T6")!.finished!.by).toBe("sweep");
    for (const id of ["T7", "T8", "T9", "T10"]) expect(card(id)).not.toHaveProperty("finished");
    expect(run("next", ["sweep", "--dry"]).out.split("\n").at(-1)).toBe("0 to finish, 1 skipped (dry run: nothing written)");
  });
});

describe("ringmaster status warns on a now naming merged work", () => {
  it("warns (and still sets the now) when the now's leading code is merged on main; silent otherwise", () => {
    write(data("team-status.json"), { updated: at, people: [{ who: "PM" }, { who: "eng1" }], done: [] });
    git("checkout", "-q", "-b", "feature/t88-x");
    commit(repo, "x.txt", "x", "T88: x");
    git("checkout", "-q", "main");
    git("merge", "--no-ff", "-q", "-m", "Merge t88-x: the x (T88, D400)", "feature/t88-x");
    let r = run("status", [JSON.stringify({ eng1: "T88: more on x" })]);
    expect(r.code).toBe(0);
    expect(r.err).toBe("warning: eng1's now leads with T88, already merged on main (Merge t88-x: the x (T88, D400)); is this new work?");
    expect(read(data("team-status.json")).people[1].now).toBe("T88: more on x");
    r = run("status", [JSON.stringify({ eng1: "T89: other" })]);
    expect(r.err).toBe("");
    // a code named later in the now doesn't warn
    expect(run("status", [JSON.stringify({ eng1: "T89: after T88" })]).err).toBe("");
    expect(run("status", [JSON.stringify({ eng1: null })]).err).toBe("");
  });
});
