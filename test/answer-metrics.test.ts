// T179: `ringmaster answer` puts each answer on the metrics events log (<data>/metrics/events.jsonl), with when it was
// asked (stamped by `ringmaster ask` and `looks add`), whether it was a merge, the rec's tag and merge.mjs's approval.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORE, repo, env, PM, data, write, read, state } from "./helpers/harness";
import { addRun } from "../core/queue-lib.mjs";

const run = (script: string, ...a: string[]) => {
  const r = spawnSync("node", [CORE + "/" + script, ...a], { env: env(PM), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout + r.stderr };
};
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const queue = (q: object) => write(data("decisions.json"), { decide: [], look: [], run: [], ...q });
const ASKED = "2026-11-25T10:00:00.000Z";

describe("answer: the answered event (T179)", () => {
  it("a choice decide: asked, answered, no merge, the rec and its tag, approved by the rec's option", () => {
    queue({ decide: [{ id: "D-T50x", title: "T50: frosted or clear?", q: "q", rec: "Frosted: it reads better", options: ["Frosted", "Clear"], asked: ASKED }] });
    expect(run("answer.mjs", "D-T50x", "Frosted").code).toBe(0);
    const [e] = events();
    expect(e).toMatchObject({ kind: "answered", id: "D-T50x", code: "T50", asked: ASKED, merge: false, rec: "Frosted: it reads better", tag: "with", approved: true });
    expect(Date.parse(e.answered)).toBeGreaterThanOrEqual(Date.parse(ASKED));
    expect(e.at).toBeTruthy();
  });

  it("a merge decide (a branch): merge true; a Hold is against the rec and not approved", () => {
    queue({ decide: [{ id: "D9", title: "Merge the fold (T57)", q: "q", rec: "Merge: reviewed", options: ["Merge", "Hold"], branch: "feature/t57-fold" }] });
    run("answer.mjs", "D9", "Hold");
    expect(events()[0]).toMatchObject({ id: "D9", code: "T57", asked: null, merge: true, tag: "against", approved: false });
  });

  it("an unlanded Merge emits no event; Yes on a choice still approves", () => {
    queue({ decide: [{ id: "D1", title: "Merge T1?", q: "q", branch: "feature/t1-a" }, { id: "D2", title: "Ship it?", q: "q" }] });
    expect(run("answer.mjs", "D1", "Merge, and tag it").code).toBe(1);
    run("answer.mjs", "D2", "Yes");
    expect(events().map(e => [e.id, e.merge, e.rec, e.tag, e.approved])).toEqual([["D2", false, null, null, true]]);
  });

  it("merge approvals stay pending by kind or paired branch, Hold still logs both as merges", () => {
    queue({ decide: [{ id: "D3", title: "T60 row", q: "q", kind: "feature" }, { id: "D4", title: "T61 row", q: "q" }], look: [{ id: "L4", what: "w", for: "D4", branch: "feature/t61-row" }] });
    for (const id of ["D3", "D4"]) expect(run("answer.mjs", id, "Merge").code).toBe(1);
    expect(events()).toEqual([]);
    for (const id of ["D3", "D4"]) run("answer.mjs", id, "Hold");
    expect(events().map(e => [e.id, e.merge])).toEqual([["D3", true], ["D4", true]]);
  });

  it("a look: approved only on a bare Good; merge when it carries a branch", () => {
    queue({ look: [{ id: "L1", what: "w", branch: "feature/t70-a", asked: ASKED }, { id: "L2", what: "w", branch: "feature/t71-b" }, { id: "L3", what: "w" }] });
    write(data("decisions-answers.json"), { L1: "Good", L2: "Good, but the rim is off", L3: "Good" });
    expect(run("answer.mjs", "L1").code).toBe(1);
    for (const id of ["L2", "L3"]) expect(run("answer.mjs", id).code).toBe(0);
    expect(events().map(e => [e.id, e.code, e.asked, e.merge, e.tag, e.approved])).toEqual([
      ["L2", "T71", null, true, null, false], ["L3", null, null, false, null, true]]);
  });

  it("a run item: no approved", () => {
    queue({ run: [{ id: "R-x", title: "Restart the board", what: "w", commands: [], asked: ASKED }] });
    run("answer.mjs", "R-x");
    const [e] = events();
    expect(e).toMatchObject({ kind: "answered", id: "R-x", asked: ASKED, merge: false, rec: null, tag: null });
    expect("approved" in e).toBe(false);
  });

  it("nothing is logged when the answer isn't acted on (--expect no longer matches, or not on the queue)", () => {
    queue({ decide: [{ id: "D1", title: "x", q: "q" }] });
    write(data("decisions-answers.json"), { D1: "Hold" });
    expect(run("answer.mjs", "D1", "--expect", "Merge").code).toBe(3);
    expect(run("answer.mjs", "D7", "x").code).toBe(1);
    expect(events()).toEqual([]);
  });

  it("a log that can't be written says so in one line; the answer still goes through", () => {
    queue({ decide: [{ id: "D1", title: "x", q: "q" }] });
    write(data("metrics"), "a file where the folder goes");
    const r = run("answer.mjs", "D1", "Yes");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/metrics: event not logged/);
    expect(read(data("decisions.json")).decide).toEqual([]);
  });
});

describe("asked: stamped when an item goes on the queue (T179)", () => {
  const near = (at: string) => Math.abs(Date.parse(at) - Date.now()) < 60_000;
  it("ringmaster ask stamps a decide and a run item", () => {
    expect(run("ask.mjs", JSON.stringify({ id: "D1", title: "Name the bench?", q: "Name it?", newBecause: "new" })).code).toBe(0);
    expect(run("ask.mjs", JSON.stringify({ kind: "run", id: "R1", title: "Restart", what: "w", checked: "c" })).code).toBe(0);
    const q = read(data("decisions.json"));
    expect(near(q.decide[0].asked)).toBe(true);
    expect(near(q.run[0].asked)).toBe(true);
  });

  it("addRun stamps every run item it adds (the release cut's and permission's too), and keeps the rest as given", () => {
    expect(addRun(data("decisions.json"), { id: "R-cut", title: "Cut v1", what: "w", commands: [] })).toBe(true);
    expect(addRun(data("decisions.json"), { id: "R-cut", title: "again", what: "w", commands: [] })).toBe(false);
    const [r] = read(data("decisions.json")).run;
    expect(r).toMatchObject({ id: "R-cut", title: "Cut v1", what: "w", commands: [] });
    expect(near(r.asked)).toBe(true);
  });

  it("looks add stamps a look, and answer carries it to the event", () => {
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
    git("add", "-A");
    git("commit", "-qm", "start");
    write(path.join(repo, "shots/row.png"), "after");
    write(path.join(repo, "shots/row-before.png"), "before");
    const r = run("looks.mjs", "add", JSON.stringify({ id: "L1", what: "the row", branch: "main", kind: "feature" }), "--capture", "shots/row.png");
    expect(r.code, r.out).toBe(0);
    const asked = read(data("decisions.json")).look[0].asked;
    expect(near(asked)).toBe(true);
    run("answer.mjs", "L1", "Needs work");
    expect(events()[0]).toMatchObject({ id: "L1", asked, merge: true, approved: false });
  });
});

describe("answer: the answered time is the designer's board answer (T605)", () => {
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const bell = (file: string, ...lines: object[]) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, lines.map(l => JSON.stringify({ v: 1, ...l }) + "\n").join("")); };
  const near = (iso: string) => Math.abs(Date.parse(iso) - Date.now()) < 60_000;

  it("an answer given on the board, cleared minutes later: answered is the board's time, cleared is now", () => {
    const given = ago(40);
    queue({ decide: [{ id: "D-T80m", title: "Merge T80?", q: "q", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t80-x", asked: ago(60) }] });
    write(data("decisions-answers.json"), { "D-T80m": "Hold" });
    // an older line with other words, and one for another id, don't count; the newest with these words does
    bell(data("bell.jsonl"), { kind: "answer", id: "D-T80m", text: "Merge", at: ago(50) }, { kind: "answer", id: "D-T80m", text: "Hold", at: given }, { kind: "answer", id: "D-T81m", text: "Hold", at: ago(5) });
    expect(run("answer.mjs", "D-T80m").code).toBe(0);
    const [e] = events();
    expect(e).toMatchObject({ id: "D-T80m", answered: given, merge: true, approved: false });
    expect(near(e.cleared)).toBe(true);
  });

  it("reads the state folder's bell too (a project the machine doesn't register)", () => {
    const given = ago(12);
    queue({ look: [{ id: "L-T82", what: "w" }] });
    write(data("decisions-answers.json"), { "L-T82": "Good" });
    bell(path.join(state, "bell.jsonl"), { kind: "answer", id: "L-T82", text: "Good", at: given });
    run("answer.mjs", "L-T82");
    expect(events()[0]).toMatchObject({ id: "L-T82", answered: given });
  });

  it("a direct answer (typed, nothing on the board) is unchanged: answered and cleared are now", () => {
    queue({ decide: [{ id: "D2", title: "Ship it?", q: "q" }] });
    run("answer.mjs", "D2", "Yes");
    const [e] = events();
    expect(near(e.answered)).toBe(true);
    expect(e.answered).toBe(e.cleared);
  });

  it("a board line from before the item was asked (an id used again) doesn't count", () => {
    queue({ decide: [{ id: "D3", title: "Again?", q: "q", asked: ago(10) }] });
    write(data("decisions-answers.json"), { D3: "Yes" });
    bell(data("bell.jsonl"), { kind: "answer", id: "D3", text: "Yes", at: ago(300) });
    run("answer.mjs", "D3");
    expect(near(events()[0].answered)).toBe(true);
  });
});
