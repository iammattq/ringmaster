// T889 (D-recapprove): on a merge question that offers Merge or Yes, only an answer starting with one of them approves.
// One project's D-T877-merge recommended leaving the work out; picking that read as the go to merge it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvalRefusal } from "../core/answer.mjs";
import { approves, baseApproval, stackOf } from "../core/stack.mjs";

const LEAVE = "Leave it out for now, and keep the finished work";
const leaveOut = {
  id: "D-T877-merge", kind: "fix", branch: "fix/T877-stone-in-loading", head: "e8368bdbeb", options: [LEAVE, "Merge"],
  rec: `${LEAVE}: it missed its target, and the worst stall is only about 17 ms shorter. It can go in later beside a fix for the rest of the stall.`,
};

describe("a question that offers Merge or Yes (T889)", () => {
  it("D-T877-merge: the rec to leave it out doesn't approve, Merge does", () => {
    expect(approves(LEAVE, leaveOut)).toBe(false);
    expect(approves("Merge", leaveOut)).toBe(true);
  });

  it("so it can be cleared, and a branch stacked on it finds no approval", () => {
    const refusal = (answer: string) => approvalRefusal({ kind: "decide", item: leaveOut, given: { [leaveOut.id]: answer }, answer } as Parameters<typeof approvalRefusal>[0]);
    expect(refusal(LEAVE)).toBeUndefined();
    expect(refusal("Merge")).toBe("approval");
    expect(baseApproval(leaveOut.branch, { decide: [leaveOut] }, { [leaveOut.id]: LEAVE })).toBeNull();
    expect(baseApproval(leaveOut.branch, { decide: [leaveOut] }, { [leaveOut.id]: "Merge" })).toEqual({ id: leaveOut.id, answer: "Merge" });
  });

  it("one more round, as recommended, doesn't approve; merging with the gaps does", () => {
    const item = { rec: "One more round: fix the label", options: ["One more round: fix the label", "Merge with the gaps: the label stays off", "Stop"] };
    expect(approves("One more round: fix the label", item)).toBe(false);
    expect(approves("Merge with the gaps: the label stays off", item)).toBe(true);
    expect(approves("Merge with the gaps", item)).toBe(true);
  });

  it("nor does one whose words end in a merge, or a bare One more round", () => {
    const fix = "One more round: fix the black square under the extractor on dried floor, then merge";
    expect(approves(fix, { rec: fix, options: [fix, "Merge with the gap"] })).toBe(false);
    const rec = "One more round. Keep the reviewed artwork, fix the two style checks and verify the result.";
    expect(approves("One more round", { rec, options: ["One more round", "Merge with the gaps", "Stop"] })).toBe(false);
  });

  it("a recommended Merge approves; a Yes option counts as a Merge one", () => {
    expect(approves("Merge", { rec: "Merge", options: ["Merge", "Send it back"] })).toBe(true);
    expect(approves("Send it back", { rec: "Merge", options: ["Merge", "Send it back"] })).toBe(false);
    const yes = { rec: "Leave it out", options: ["Leave it out", "Yes, put it in"] };
    expect(approves("Leave it out", yes)).toBe(false);
    expect(approves("Yes, put it in", yes)).toBe(true);
  });
});

describe("a question that offers neither keeps its rule", () => {
  it("the rec's option approves, unless it is a refusal", () => {
    expect(approves("Ship it", { rec: "Ship it: checked", options: ["Ship it", "Hold"] })).toBe(true);
    expect(approves("Hold", { rec: "Ship it: checked", options: ["Ship it", "Hold"] })).toBe(false);
    expect(approves("Hold", { rec: "Hold until T50", options: ["Ship it", "Hold"] })).toBe(false);
    expect(approves("Commit and merge", { rec: "Commit and merge", options: ["Commit and merge", "Wait"] })).toBe(true);
    expect(approves("Merged view", { rec: "Merged view", options: ["Merged view", "Split view"] })).toBe(true); // not the word Merge
  });

  it("the rec's option put off doesn't approve; pressed with a note, or an option that says after itself, does", () => {
    const item = { rec: "Ship it: checked", options: ["Ship it", "Hold"] };
    for (const answer of ["Ship it later", "Ship it, but not yet", "Ship it after the release"]) expect(approves(answer, item)).toBe(false);
    for (const answer of ["Ship it now", "Ship it: next time, add a test"]) expect(approves(answer, item)).toBe(true);
    const queue = "Queue it, after the cards already queued";
    expect(approves(queue, { rec: queue, options: [queue, "Leave it"] })).toBe(true);
  });

  it("no options or no rec: Merge or Yes", () => {
    expect(approves("Yes", { rec: "Yes: small" })).toBe(true);
    expect(approves("Merge", {})).toBe(true);
    expect(approves("Ship it", {})).toBe(false);
    expect(approves("", { rec: "Ship it", options: ["Ship it"] })).toBe(false);
  });
});

describe("Merge or Yes put off isn't approval", () => {
  it.each(["Merge later", "Yes, after the release", "Merge after T40", "Merge once the checks land", "Yes, when T50 is in", "Merge tomorrow", "Merge next week",
    "Yes, not yet", "Merge it later", "Merge this after T31", "Yes, but not yet", "Yes, merge it after the release",
    "Merge only after the release", "Yes, please wait", "Yes, but hold it", "Yes, but don't merge yet", "Yes, but don’t merge yet", "Merge, just not today"])("%s", answer => {
    expect(approves(answer, { rec: "Merge", options: ["Merge", "Send it back"] })).toBe(false);
    expect(approves(answer, {})).toBe(false);
  });

  it("a recommended option that puts it off doesn't approve either", () => {
    expect(approves("Merge after T858", { rec: "Merge after T858", options: ["Merge after T858", "Merge now"] })).toBe(false);
  });

  it.each(["Merge: next time, add a test", "Merge: not a blocker, the gap is fine", "Merge: after this, make a card for the gap", "Yes: later we can polish it"])("a press with a note approves: %s", answer => {
    expect(approves(answer, { rec: "Merge", options: ["Merge", "Send it back"] })).toBe(true);
  });

  // the board sends the option's own words, a colon, then the note
  it("a longer option pressed with a note reads as the option", () => {
    const longer = { rec: "Yes, merge", options: ["Yes, merge", "Merge it", "Merge after the release", "Not yet"] };
    for (const answer of ["Yes, merge", "Yes, merge: not urgent", "Yes, merge: next time, add a test", "Merge it: later we can polish it"])
      expect(approves(answer, longer)).toBe(true);
    for (const answer of ["Merge after the release", "Merge after the release: thanks", "Not yet: merge it tomorrow"]) expect(approves(answer, longer)).toBe(false);
  });

  // the shapes past merges were approved in: the word comes later in the answer, about something else
  it.each(["merge", "Merge now; the motion follows as a small card once the library ships it", "Merge: review passed after one round of fixes, tests green",
    "Merge: two lines, so the next PM follows what the harness now does", "Merge with the gap", "Merge, with the warning in amber (a warning, not an alarm)",
    "Merge: review passed; check it on the phone after", "Merge, and make a card: the next one says so", "Merge all three", "Merge it by hand now, without the whole suite",
    "Merge as it is", "Merge, don't wait", "Yes, don’t hold it up", "Yes: move the design system's main first, then merge", "Yes, queue it"])("still approves: %s", answer => {
    expect(approves(answer, { rec: "Merge", options: ["Merge", "Send it back"] })).toBe(true);
  });
});

// merge's guard reads the branch's recorded base, never the card named in the answer
describe("Merge after a card approves only on a branch stacked on that card's", () => {
  const TOP = "feature/t511-opening", BASE = "feature/t510-beacons", ALONE = "feature/t42-ledger";
  const after = "Merge after T510, switched on"; // one project's D-T511-merge, word for word
  const item = (branch?: string) => ({ id: "D-T511-merge", kind: "feature", branch, head: "0123456789", rec: after, options: [after, "Not yet"] });
  let repo: string;
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" });
  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "stack-approves-"));
    git("init", "-qb", "main");
    git("commit", "-q", "--allow-empty", "-m", "main");
    git("checkout", "-qb", BASE);
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("branch", TOP);
    git("branch", ALONE, "main");
    git("config", `branch.${TOP}.ringmasterBase`, BASE);
  });
  afterAll(() => fs.rmSync(repo, { recursive: true, force: true }));

  it.each([after, "Merge after T510", "Yes, after T510", "Merge it after t510 lands"])("stacked on it: %s", answer => {
    expect(approves(answer, item(TOP), repo)).toBe(true);
  });

  it("stacked on it, pressed with a note: the note's words and cards put nothing off", () => {
    for (const note of ["next time, add a test", "not a blocker", "make a card like T520"]) expect(approves(`${after}: ${note}`, item(TOP), repo)).toBe(true);
    expect(approves(`${after}: not a blocker`, item(ALONE), repo)).toBe(false);
  });

  it("the guard holds that approval until the base is in main", () => {
    const at = { q: { decide: [item(TOP)] }, given: { "D-T511-merge": after }, root: repo, data: repo };
    expect(stackOf(TOP, at)).toMatchObject({ base: BASE, state: "no merge on the queue" });
    expect(baseApproval(TOP, at.q, at.given, repo)).toEqual({ id: "D-T511-merge", answer: after });
  });

  it("not stacked, or no branch on the item: not approved", () => {
    expect(approves("Merge after T40", item(ALONE), repo)).toBe(false);
    expect(approves(after, item(ALONE), repo)).toBe(false);
    expect(approves(after, item(), repo)).toBe(false);
  });

  it("stacked, but put off by something else: not approved", () => {
    for (const answer of ["Merge after T40", "Merge after T510 and T40", "Merge after T510 and after the release", "Merge after T510, but not yet", "Merge after the release", "Merge once T510 lands", "Merge later", "Merge after 510"])
      expect(approves(answer, item(TOP), repo)).toBe(false);
  });
});
