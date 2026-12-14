// T463 (D-stallwatch): two guards so a sent-back card can't sit with nobody on it. On 2026-12-05 T450's send-back went to
// eng1, the inbox its done came from, while eng1 was on T452; T450 sat two hours with no alarm.
// 1. reply --back refuses a send-back to a member on another branch than the card it names (core/back-branch.mjs).
// 2. the check-in rings once for a sent-back card with nobody on it for 20 minutes (core/checkin.mjs stalls).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, state, env, data, write, claudeRuns } from "./helpers/harness";
import { backCard, branchOf, wrongBranch } from "../core/back-branch.mjs";
import { STALL_MIN, delta, stalls } from "../core/checkin.mjs";

const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const inbox = (who: string, ...lines: object[]) => write(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
const inboxLines = (who: string) => fs.readFileSync(data(`inbox/${who}.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l));
const opened = (last: Record<string, object>, history: Record<string, object[]> = {}) => write(`${state}/sessions.json`, { members: [], last, history });

describe("reply --back: the member must be on the card it names (T463 step 1)", () => {
  beforeEach(() => claudeRuns("eng1"));

  it("a send-back leading with a card's code, to a member on another branch, is refused and nothing recorded", () => {
    inbox("eng1", { at: "2026-12-05T14:42:09Z", kind: "done", text: "T450: security review", branch: "t450-security-review" },
      { at: "2026-12-05T14:56:36Z", kind: "progress", text: "T452 started", branch: "t452-card-chat-notes" });
    opened({ eng1: { session: "s2", branch: "t452-card-chat-notes", task: "T452.md", at: 2 } }, { eng1: [{ session: "s1", branch: "t450-security-review", task: "T450.md", at: 1 }] });
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng1", "T450 round 2: run the whole PC suite");
    expect(r.status).toBe(2);
    // its Claude runs, so the remedy is its done, not --branch (refused for a running member)
    expect(r.stderr).toContain("eng1 is on t452-card-chat-notes (T452), not t450-security-review: name the member that holds t450-security-review, or send it back once eng1 has reported done (then --branch t450-security-review resumes it there)");
    expect(inboxLines("eng1")).toHaveLength(2);
  });

  it("on the card's branch it goes through, tagged with that branch", () => {
    inbox("eng1", { at: "2026-12-05T14:42:09Z", kind: "done", text: "T449: x", branch: "t449-x" });
    opened({ eng1: { session: "s2", branch: "t450-security-review", task: "T450.md", at: 2 } });
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng1", "T450 round 2: fix it");
    expect(r.status, r.stderr).toBe(0);
    expect(inboxLines("eng1").at(-1)).toMatchObject({ kind: "answer", back: true, branch: "t450-security-review" });
  });

  it("a send-back naming no card keeps today's behaviour", () => {
    inbox("eng1", { at: "2026-12-05T14:42:09Z", kind: "done", text: "T450: x", branch: "t450-security-review" });
    opened({ eng1: { session: "s2", branch: "t452-card-chat-notes", task: "T452.md", at: 2 } });
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng1", "round 2: fix the test");
    expect(r.status, r.stderr).toBe(0);
    expect(inboxLines("eng1").at(-1)).toMatchObject({ back: true, branch: "t450-security-review" });
  });

  it("a branch carrying two codes: the gate and the back event take the code the text names, not the branch's first", () => {
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", reviewApproval: true });
    inbox("eng1", { at: "2026-12-05T14:42:09Z", kind: "done", text: "T460 T450: both", branch: "feature/t460-t450-x" });
    opened({ eng1: { session: "s2", branch: "feature/t460-t450-x", task: "T460.md", at: 2 } });
    write(data("decisions.json"), { decide: [{ id: "D-T450sb1", title: "T450: send back?" }] });
    write(data("decisions-answers.json"), { "D-T450sb1": "Send it back: fix" });
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng1", "T450 round 2: fix");
    expect(r.status, r.stderr).toBe(0);
    const backs = fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "back");
    expect(backs.map(e => [e.code, e.approval, e.branch])).toEqual([["T450", "D-T450sb1", "feature/t460-t450-x"]]);
  });

  it("--branch to a member whose Claude runs on another branch is refused", () => {
    inbox("eng1", { at: "2026-12-05T14:42:09Z", kind: "done", text: "T450: x", branch: "t450-security-review" });
    opened({ eng1: { session: "s2", branch: "t452-card-chat-notes", task: "T452.md", at: 2 } });
    const r = reply("--back", "--why", "review", "--class", "requirement", "--branch", "t450-security-review", "eng1", "fix it");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("eng1 is working on t452-card-chat-notes (T452) now, not t450-security-review");
  });
});

describe("back-branch (T463 step 1)", () => {
  it("the card is --branch, else the text's leading code, else none", () => {
    expect(backCard("T450 round 2", "t9-x")).toEqual({ code: "T9", branch: "t9-x" });
    expect(backCard("T450 round 2: fix")).toEqual({ code: "T450", branch: "" });
    expect(backCard("round 2: fix T450")).toBeNull();
  });
  it("the remedy follows whether its Claude runs: running, wait for its done; exited, --branch", () => {
    const args = { who: "eng1", text: "T450 x", current: "t452-b", cardBranch: () => "t450-a" };
    expect(wrongBranch({ ...args, alive: true })).toContain("or send it back once eng1 has reported done (then --branch t450-a resumes it there)");
    expect(wrongBranch({ ...args, alive: true })).not.toContain("or --branch");
    expect(wrongBranch({ ...args, alive: false })).toContain("or --branch t450-a to resume it there");
  });
  it("a decision, finding or question code leading the text isn't a card", () => {
    expect(backCard("D349: the reviewer goes first")).toBeNull();
    expect(backCard("F12 then Q3: fix")).toBeNull();
    expect(backCard("D349 T450: fix")).toEqual({ code: "T450", branch: "" });
    expect(wrongBranch({ who: "eng1", text: "D349: fix it", current: "t452-b", alive: true })).toBeNull();
  });
  it("a member on a branch with no code is not on the card the text names", () => {
    expect(wrongBranch({ who: "eng1", text: "T450 x", current: "fix-the-board", alive: false, cardBranch: () => "t450-a" }))
      .toBe("eng1 is on fix-the-board, not t450-a: name the member that holds t450-a, or --branch t450-a to resume it there. Nothing recorded.");
  });
  it("--branch passes for an exited member on another branch (it is resumed there); the code's branch is looked up", () => {
    expect(wrongBranch({ who: "eng1", text: "x", brArg: "t450-a", current: "t452-b", alive: false })).toBeNull();
    expect(wrongBranch({ who: "eng1", text: "T450 x", current: "t452-b", alive: false })).toContain("--branch <branch> to resume it there");
    expect(wrongBranch({ who: "eng1", text: "T450 x", current: "" })).toBeNull();
    expect(branchOf("T450", { history: { eng1: [{ branch: "t450-a", at: 1 }] }, inboxes: { eng2: [{ at: "2026-12-05T00:00:00Z", branch: "t450-b" }] } })).toBe("t450-b");
  });

  // step 3: the real files of 2026-12-05 (eng1's inbox and sessions.json as they stood at 15:06Z, trimmed to the fields read)
  it("replays T450: eng1's send-back at 15:06Z is refused", () => {
    const eng1 = [
      { at: "2026-12-05T14:40:10.276Z", kind: "progress", text: "T450 started", branch: "t450-security-review" },
      { at: "2026-12-05T14:42:09.685Z", kind: "done", text: "T450: ringmaster security-review (scratch clone at main...HEAD), MEMBER/review rules, tally, tests; real run 0 findings $0.23", hash: "985e7386", branch: "t450-security-review" },
      { at: "2026-12-05T14:42:52.316Z", kind: "progress", text: "T455 started", branch: "t455-clear-stuck-question" },
      { at: "2026-12-05T14:43:24.643Z", kind: "done", text: "T455: unanswered question with no live asker job can be dismissed", hash: "7d272017", branch: "t455-clear-stuck-question" },
      { at: "2026-12-05T14:56:36.706Z", kind: "progress", text: "T452 started", branch: "t452-card-chat-notes" },
      { at: "2026-12-05T15:01:44.600Z", kind: "progress", text: "T452 steps 1-3, 5-7, 9 drafted: host drafts, memberState and price, Send/Wake/Stop, reply --wake, held notes on --back" },
    ];
    const history = { eng1: [
      { session: "a", branch: "t450-security-review", task: "private/tasks/T450-security-review.md", at: Date.parse("2026-12-05T14:40:00Z") },
      { session: "b", branch: "t455-clear-stuck-question", task: "private/tasks/T455-small.md", at: Date.parse("2026-12-05T14:42:40Z") },
      { session: "c", branch: "t452-card-chat-notes", task: "private/tasks/T452-card-chat-notes.md", at: Date.parse("2026-12-05T14:56:30Z") },
    ] };
    const last = { eng1: history.eng1[2] };
    const text = "T450 round 2 (branch t450-security-review, reviewed at 985e7386; review: private/tasks/reports/T450-review.md). Fix: 1) run the whole PC suite and report it";
    // what reply.mjs did then: the line went to the latest done's branch, T455's
    expect(eng1.findLast(l => l.kind === "done")?.branch).toBe("t455-clear-stuck-question");
    const why = wrongBranch({ who: "eng1", text, current: last.eng1.branch, alive: true, cardBranch: c => branchOf(c, { history, last, inboxes: { eng1 } }) });
    expect(why).toBe("eng1 is on t452-card-chat-notes (T452), not t450-security-review: name the member that holds t450-security-review, or send it back once eng1 has reported done (then --branch t450-security-review resumes it there). Nothing recorded.");
  });
});

describe("the stall alarm (T463 step 2)", () => {
  const BACK = Date.parse("2026-12-05T15:06:20Z");
  const back = { at: new Date(BACK).toISOString(), kind: "answer", back: true, branch: "t450-security-review", text: "T450 round 2: fix" };
  const base = { inboxes: { eng1: [back] }, people: { eng1: { alive: true, branch: "t452-card-chat-notes" } } };
  const at = (min: number) => BACK + min * 60_000;
  const LINE = "alarm: T450 sent back 20m ago and nobody is on it: resume its member (eng1, t450-security-review)";

  it("fires at 20 minutes, not at 19", () => {
    expect(STALL_MIN).toBe(20);
    expect(stalls({ ...base, now: at(19) })).toEqual({});
    expect(Object.values(stalls({ ...base, now: at(20) }))).toEqual([LINE]);
  });

  it("rings once per stall: the check-in's delta has it the first time only", () => {
    const snap = (min: number) => ({ heads: {}, inbox: {}, people: {}, answers: {}, runs: {}, pc: { last: [] }, stalls: stalls({ ...base, now: at(min) }) });
    const first = delta(snap(19), snap(20));
    expect(first).toEqual([LINE]);
    expect(delta(snap(20), snap(30))).toEqual([]);
    expect(delta(snap(30), snap(40))).toEqual([]);
  });

  it("not for a parked member, a card waiting on the designer, a finished card, or a live member on the branch", () => {
    expect(stalls({ ...base, now: at(30), parked: ["eng1"] })).toEqual({});
    expect(stalls({ ...base, now: at(30), designer: [{ id: "D-T450m", title: "merge?" }] })).toEqual({});
    expect(stalls({ ...base, now: at(30), finished: new Set(["T450"]) })).toEqual({});
    expect(stalls({ ...base, now: at(30), people: { eng3: { alive: true, branch: "t450-security-review" } } })).toEqual({});
    // a parked member on the branch whose Claude exited
    expect(stalls({ ...base, now: at(30), people: { eng3: { alive: false, branch: "t450-security-review" } }, parked: ["eng3"] })).toEqual({});
  });

  it("a commit, progress or done on the card holds it off; another card's progress doesn't", () => {
    expect(stalls({ ...base, now: at(30), commitAt: () => at(15) })).toEqual({});
    expect(Object.keys(stalls({ ...base, now: at(40), commitAt: () => at(15) }))).toHaveLength(1);
    const prog = (text: string, min: number, extra = {}) => ({ at: new Date(at(min)).toISOString(), kind: "progress", text, ...extra });
    expect(stalls({ ...base, now: at(30), inboxes: { eng1: [back, prog("T450 round 2: suite", 15)] } })).toEqual({});
    expect(stalls({ ...base, now: at(30), inboxes: { eng1: [back, prog("resumed in its slot on t450-security-review", 15)] } })).toEqual({});
    expect(Object.keys(stalls({ ...base, now: at(30), inboxes: { eng1: [back, prog("T452 step 1", 15), prog("T452 started", 16, { branch: "t452-card-chat-notes" })] } }))).toHaveLength(1);
    const done = { at: new Date(at(5)).toISOString(), kind: "done", text: "T450 round 2", branch: "t450-security-review" };
    expect(stalls({ ...base, now: at(60), inboxes: { eng1: [back, done] } })).toEqual({});
  });

  it("only the branch's latest send-back counts, and a voided rebase notice none", () => {
    const later = { ...back, at: new Date(at(10)).toISOString() };
    expect(stalls({ ...base, now: at(25), inboxes: { eng1: [back, later] } })).toEqual({});
    expect(stalls({ ...base, now: at(60), inboxes: { eng1: [{ ...back, kind: "voided", notice: "rebase" }] } })).toEqual({});
  });
});
