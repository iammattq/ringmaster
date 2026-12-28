// T1103 (D-T1103cut): a check-in that rings shows what's new and what still needs the PM, then one line for the rest; a
// card's passed check waits for the next one. The same check-in by hand prints everything. Changes 3 and 4 (the idle and
// the job alarm) are in t728-alerts.test.ts and t767-flow-watch.test.ts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { delta, newSince, shorter } from "../core/checkin.mjs";
import { memberTree } from "./helpers/member-tree";
import { CORE, data, dir, env, repo, state, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const inbox = (who: string, ...lines: object[]) => {
  fs.mkdirSync(data("inbox"), { recursive: true });
  fs.appendFileSync(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l) + "\n").join(""));
};
const checkin = (args: string[] = [], at = state) => execFileSync("node", [CORE + "/checkin.mjs", ...args], { env: env({ RINGMASTER_STATE: at }), encoding: "utf8", cwd: repo }).trim().split("\n").filter(Boolean);
const ring = () => checkin(["--ring"]);
const job = (label: string, m: number, code = 0) => fs.appendFileSync(state + "/heavy-times.jsonl", JSON.stringify({ at: ago(m), machine: "pc", kind: "suite", label, cmd: "x", secs: 40, code }) + "\n");
const alarm = (...titles: string[]) => write(data("watch.json"), { runs: titles.map(title => ({ id: "W-" + title.split(" ")[0], title })) });
/** The PM's last turn, from `start` to `end` minutes ago. */
const turn = (start: number, end: number) => write(state + "/pm-turn.json", { start: ago(start), end: ago(end) });
const words = (l: string[]) => l.join(" ").split(/\s+/).length;
const tail = () => `a member's own lines: tail -n 5 ${data("inbox")}/<name>.jsonl`;

describe("a check-in that rings", () => {
  it("shows an unanswered question again beside the next new line, and not once it's answered", () => {
    fs.mkdirSync(state, { recursive: true });
    inbox("eng2", { at: ago(60), kind: "progress", text: "T2 step 1" });
    ring();
    inbox("eng2", { at: ago(9), kind: "question", text: "T2: which port?" });
    expect(ring()).toEqual(["new: eng2 question T2", "eng2 question: T2: which port?"]);
    turn(8, 5);
    expect(ring()).toEqual([]); // the question alone doesn't ring again
    inbox("eng3", { at: ago(2), kind: "done", text: "T3 landed" });
    expect(ring()).toEqual(["new: eng3 done T3", "eng3 done: T3 landed", "eng2 question: T2: which port?"]);
    // the harness's own notice answers nothing
    inbox("eng2", { at: ago(1.5), kind: "answer", notice: true, text: "main moved" });
    inbox("eng3", { at: ago(1), kind: "blocked", text: "T4 needs a key" });
    expect(ring()).toEqual(expect.arrayContaining(["eng3 blocked: T4 needs a key", "eng2 question: T2: which port?"]));
    inbox("eng2", { at: ago(0.6), kind: "answer", text: "4100" });
    inbox("eng3", { at: ago(0.5), kind: "done", text: "T4 landed" });
    expect(ring().join("\n")).not.toMatch(/which port|needs a key/);
  });

  it("a question answered before any check-in saw it neither rings nor shows", () => {
    ring();
    inbox("eng2", { at: ago(3), kind: "question", text: "T2: which port?" }, { at: ago(2), kind: "answer", text: "4100" });
    expect(ring()).toEqual([]);
    alarm("eng4 silent 20 min: check its window");
    expect(ring().join("\n")).not.toContain("which port");
  });

  it("puts a done the PM already had in the last line, by worker and card, and leaves the last line out when there's nothing to add", () => {
    ring();
    turn(10, 1);
    inbox("eng2", { at: ago(12), kind: "done", text: "T1 landed: a long account of what it changed" });
    inbox("eng3", { at: ago(0.5), kind: "done", text: "T2 landed" });
    expect(ring()).toEqual(["new: eng3 done T2", "eng3 done: T2 landed", `also: you had eng2 done T1; ${tail()}`]);
    inbox("eng3", { at: ago(0.2), kind: "question", text: "T5: red or blue?" });
    expect(ring()).toEqual(["new: eng3 question T5", "eng3 question: T5: red or blue?"]);
  });

  it("names every failed job since the last one, also past the five the snapshot keeps, and counts the rest", () => {
    fs.mkdirSync(state, { recursive: true });
    job("old-red", 90, 1);
    ring();
    job("eng2 menu", 30, 1);
    for (const n of [1, 2, 3, 4, 5, 6]) job(`eng3 run ${n}`, 20 - n);
    expect(ring()).toEqual([]);
    alarm("eng4 silent 20 min: check its window");
    expect(ring()).toEqual(["new: alarm: eng4 silent 20 min: check its window", "alarm: eng4 silent 20 min: check its window",
      "also: 7 jobs ended, failed: eng2 menu (exit 1)", "ringmaster guide recovery"]);
    job("eng3 run 7", 1);
    alarm("eng4 silent 30 min: check its window");
    expect(ring()).toContain("also: 1 job ended, none failed");
  });

  it("keeps the harness's own lines and why members sit idle whole; the rest is named once", () => {
    const own = ["harness: T7 was merged; its branch is gone", "eng5 answer: harness: main moved and your branch conflicts", "kept notice: a draft question waits",
      "idle: eng1, eng2; every waiting card is held by a real limit: T21 waits for v0.38.0 to be released"];
    const fresh = ["eng3 done: T2 landed"];
    const out = [...own, "eng4: 2 new commits: a | b", "eng4 progress: T4 step 2", "eng4: 3 more inbox lines", "eng6 now: T6: the menu", "eng3: 1 new commit: c", ...fresh,
      "alarm cleared: PC down", "eng1 answer: use 4100"];
    expect(shorter(out, { fresh, inbox: "/x" })).toEqual([...own, ...fresh,
      "also: eng4, eng6 moved; a member's own lines: tail -n 5 /x/<name>.jsonl; alarm cleared: PC down"]);
    expect(shorter(fresh, { fresh })).toEqual(fresh);
  });

  it("shows a \"main moved\" notice as the harness writes it to a member, also behind later progress; by hand is as before", () => {
    ring();
    inbox("eng5", { at: ago(5), kind: "answer", back: true, notice: "rebase", text: "main moved: your branch conflicts in menu.ts" });
    inbox("eng6", { at: ago(5), kind: "answer", notice: "base", text: "the branch you build on has landed" },
      ...[4, 3, 2, 1].map(m => ({ at: ago(m), kind: "progress", text: `T6 step ${5 - m}` })));
    expect(ring()).toEqual([]);
    inbox("eng3", { at: ago(0.5), kind: "done", text: "T3 landed" });
    fs.cpSync(state, dir + "/by-hand", { recursive: true });
    expect(checkin([], dir + "/by-hand")).toContain("eng6: 2 more inbox lines");
    expect(ring()).toEqual(["new: eng3 done T3", "eng3 done: T3 landed", "eng5 answer: main moved: your branch conflicts in menu.ts", "eng6 answer: the branch you build on has landed"]);
  });

  it("shows every line of a harness inbox, however many came at once: five merge questions given back, and the bench's and the reviewer's (review 1)", () => {
    ring();
    const back = [1, 2, 3, 4, 5].map(n => `The merge question D-T${n}m, kept back since 2026-01-0${n} 09:00, is not going up: feature/t${n}-x is no longer a branch. Ask it again.`);
    inbox("kept", ...back.map((text, i) => ({ at: ago(9 - i), kind: "progress", text })));
    for (const who of ["bench", "reviewer"]) inbox(who, ...[1, 2, 3, 4].map(n => ({ at: ago(5), kind: "progress", text: `${who} result ${n}` })));
    inbox("eng4", { at: ago(5), kind: "progress", text: "harness: eng4: a shell has been waiting 20 min" }, ...[1, 2, 3].map(n => ({ at: ago(4 - n), kind: "progress", text: `T4 step ${n}` })));
    expect(ring()).toEqual([]);
    inbox("eng3", { at: ago(0.5), kind: "done", text: "T3 landed" });
    fs.cpSync(state, dir + "/by-hand", { recursive: true });
    expect(checkin([], dir + "/by-hand")).toEqual(expect.arrayContaining(["kept: 2 more inbox lines", "bench: 1 more inbox line"]));
    const rung = ring();
    for (const l of [...back.map(t => `kept progress: ${t}`), ...["bench", "reviewer"].flatMap(w => [1, 2, 3, 4].map(n => `${w} progress: ${w} result ${n}`)), "eng4 progress: harness: eng4: a shell has been waiting 20 min"])
      expect(rung.filter(x => x === l)).toHaveLength(1);
    expect(rung.join("\n")).not.toMatch(/more inbox line|also: /);
  });

  it("a busy one comes out under 200 words, every line that asks for something on its own; by hand it's all there", () => {
    const trees = ["eng1", "eng2", "eng3", "eng4"].map(who => memberTree(repo, `${dir}/${who}`, 60));
    const people = (step: number) => write(data("team-status.json"), { updated: new Date().toISOString(), done: [],
      people: trees.map((tree, i) => ({ who: `eng${i + 1}`, tree, now: `T${i + 1}: the made-up card ${i + 1}, step ${step} of 6 with its tests and its guide` })) });
    const long = (what: string) => `${what}, ` + "with the empty state, the long names, the narrow screen and the keyboard checked against the plan one by one";
    write(data("watch.json"), { runs: [{ id: "W-eng8", title: "eng8 silent 20 min: check its window" }] });
    people(1);
    turn(10, 1);
    ring();
    people(4);
    for (const [i, t] of trees.entries()) for (let n = 1; n <= 5; n++)
      execFileSync("git", ["-C", t, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", long(`T${i + 1} step ${n}: part ${n}`)]);
    for (const n of [1, 2, 3, 4]) inbox(`eng${n}`, ...[1, 2, 3, 4, 5].map(s => ({ at: ago(20 - s), kind: "progress", text: long(`T${n} step ${s} is in`) })));
    inbox("eng5", { at: ago(12), kind: "done", text: long("T5 landed") });
    inbox("eng6", { at: ago(12), kind: "done", text: long("T6 landed") });
    inbox("eng7", { at: ago(12), kind: "question", text: "T7: keep the old name in the menu?" });
    job("eng1 menu", 15, 1);
    for (const n of [1, 2, 3, 4, 5, 6]) job(`eng2 run ${n}`, 14 - n);
    inbox("eng1", { at: ago(0.5), kind: "done", text: long("T1 landed") });
    inbox("eng2", { at: ago(0.4), kind: "blocked", text: "T2: the test server refuses the new key" });
    inbox("eng3", { at: ago(0.3), kind: "rebased", text: "T3 merged main in, checks green" });
    alarm("PC down: unreachable");
    // the same moment by hand, on a copy of the state
    fs.cpSync(state, dir + "/by-hand", { recursive: true });
    const byHand = checkin([], dir + "/by-hand"), rung = ring();
    expect(words(byHand)).toBeGreaterThan(700);
    expect(words(rung)).toBeLessThan(200);
    for (const re of [/^eng1 done: T1 landed/, /^eng2 blocked: T2: the test/, /^eng3 rebased: T3 /, /^eng7 question: T7: keep/, /^alarm: PC down/]) {
      expect(byHand.filter(l => re.test(l))).toHaveLength(1);
      expect(rung.filter(l => re.test(l))).toEqual(byHand.filter(l => re.test(l)));
    }
    expect(rung.filter(l => l.startsWith("also: "))).toEqual([
      `also: eng4 moved; you had eng5 done T5, eng6 done T6; ${tail()}; 7 jobs ended, failed: eng1 menu (exit 1); alarm cleared: eng8 silent 20 min: check its window`]);
    expect(byHand.filter(l => /new commits: |progress: |^pc job /.test(l)).length).toBeGreaterThan(15);
    expect(byHand.join("\n")).not.toContain("also: ");
    if (process.env.T1103_SHOW) console.log([`by hand, ${words(byHand)} words`, ...byHand, "", `rings, ${words(rung)} words`, ...rung].join("\n"));
  });
});

describe("a pull request's checks", () => {
  const snap = (pulls: object) => ({ heads: {}, people: {}, inbox: {}, runs: {}, answers: {}, asks: {}, pc: { last: [], down: null }, publishing: {}, pulls, stalls: {}, parks: {} });
  const pr = (state: string, x: object = {}) => ({ pr: 4, url: "https://x/4", head: "abc", state, failed: state === "fail" ? ["Test suite"] : [], codes: [], ...x });
  /** The lines of `branch` going from pending to `x`, and those that ring. */
  const goes = (branch: string, x: object) => {
    const stamps = new Map();
    const out = delta(snap({ [branch]: pr("pending") }), snap({ [branch]: x }), undefined, stamps).filter((l: string) => l.startsWith("pr "));
    return { out, fresh: newSince(out, stamps, 0) };
  };

  it("a card's pass doesn't ring; it's named in the next check-in's last line", () => {
    for (const [branch, x] of [["feature/t50-dock", pr("pass")], ["dock", pr("pass", { codes: ["T50"] })]] as const) {
      const { out, fresh } = goes(branch, x);
      expect(out).toHaveLength(1);
      expect(fresh).toEqual([]);
      expect(shorter([...out, "alarm: PC down"], { fresh: ["alarm: PC down"] })).toEqual(["alarm: PC down", `also: ${branch}'s checks passed (#4)`]);
    }
  });

  it("a card's failure and a check that didn't run ring, and so does a pass on a pull request with no card", () => {
    for (const [branch, x] of [["feature/t50-dock", pr("fail")], ["feature/t50-dock", pr("pending", { unrun: { head: "abc", why: "the PC is down", retried: true } })], ["release-notes", pr("pass")], ["release-notes", pr("fail")]] as const) {
      const { out, fresh } = goes(branch, x);
      expect(out).toHaveLength(1);
      expect(fresh).toEqual(out);
    }
  });

  it("a release's own pull request rings on a pass and on a failure", () => {
    const at = (state: string) => ({ ...snap({}), publishing: { "v0.4.0": { pr: 9, url: "https://x/9", state, failed: state === "fail" ? ["Test suite"] : [] } } });
    for (const s of ["pass", "fail"]) {
      const stamps = new Map(), out = delta(at("pending"), at(s), undefined, stamps);
      expect(out).toHaveLength(1);
      expect(newSince(out, stamps, 0)).toEqual(out);
    }
  });
});
