// T553: the PM's tool guard on a raw `git merge <branch>` (core/tool-guard.mjs, mergeCheck) refuses a branch that moved
// past its recorded head, reviewed or not: a raw merge checks no answer, PR or landing queue. Its words follow
// `ringmaster merge` (core/merge.mjs, T548, D-T548what): a fix built on that head is pointed at the review and
// `ringmaster merge` (no new ask); a rewrite is re-posted. The guard's older merge tests (T48) are in
// test/harness-core-team.test.ts.
import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, state, env, PM, data, write, git } from "./helpers/harness";

const BRANCH = "feature/x";
/** The guard's answer to the PM's shell line: its refusal ("" when it lets the line run) and its stderr (the note). */
const merge = (command: string) => {
  const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo }), env: env({ ...PM, RINGMASTER_PC: "pc" }), encoding: "utf8" });
  return { deny: r.stdout ? (JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason as string) : "", err: r.stderr };
};
const commit = (msg: string) => git("commit", "-q", "--allow-empty", "-m", msg);
const head = (ref = BRANCH) => git("rev-parse", ref).trim();
const short = (ref = BRANCH) => head(ref).slice(0, 10);
/** A commit on the branch, from main and back. */
const onBranch = (msg: string) => { git("checkout", "-q", BRANCH); commit(msg); git("checkout", "-q", "main"); };
const pass = (sha: string, branch = BRANCH) => write(state + "/reviewed.json", { [branch]: { head: sha, at: new Date().toISOString() } });
const CMD = `git merge --no-ff ${BRANCH} -m 'Merge x'`;

let approved: string;
beforeEach(() => {
  git("init", "-q", "-b", "main");
  commit("base");
  git("checkout", "-q", "-b", BRANCH);
  commit("x1");
  git("checkout", "-q", "main");
  approved = head();
  // the merge decide, stamped at the head the designer approved
  write(data("decisions.json"), { decide: [{ id: "D1", q: "Merge x?", branch: BRANCH, head: approved.slice(0, 10) }], look: [], run: [] });
  pass(approved);
});

describe("the tool guard's moved-head check words its refusals like merge (T553)", () => {
  it("a fix built on the approved head, the reviewer's pass at it: still refused on a raw git merge, naming ringmaster merge", () => {
    expect(merge(CMD)).toEqual({ deny: "", err: "" });
    onBranch("x2: the review's fix");
    pass(head());
    const r = merge(CMD);
    expect(r.deny).toContain(`${BRANCH} has moved since its head was recorded (new commits since ${approved.slice(0, 10)}:`);
    expect(r.deny).toContain("x2: the review's fix");
    expect(r.deny).toContain(`It builds on the approved head, so the answer stands once the reviewer passes the fix: review it, ringmaster reviewed ${BRANCH} ${short()}, then ringmaster merge ${BRANCH} <id> (no new ask). A raw git merge checks no answer, PR or landing queue.`);
    expect(r.deny).not.toContain("re-post");
  });

  it("a fix built on the approved head with no pass at it, or none recorded: the same refusal", () => {
    onBranch("x2: the review's fix");
    expect(merge(CMD).deny).toContain(`It builds on the approved head, so the answer stands once the reviewer passes the fix: review it, ringmaster reviewed ${BRANCH} ${short()}, then ringmaster merge ${BRANCH} <id> (no new ask). A raw git merge checks no answer, PR or landing queue.`);
    write(state + "/reviewed.json", {});
    const r = merge(CMD);
    expect(r.deny).toContain(`It builds on the approved head, so the answer stands once the reviewer passes the fix: review it, ringmaster reviewed ${BRANCH} ${short()}, then ringmaster merge ${BRANCH} <id> (no new ask). A raw git merge checks no answer, PR or landing queue.`);
    expect(r.deny).not.toContain("re-post");
  });

  it("a rewrite (the approved commit amended), even with the reviewer's pass at its head: refused, to re-post", () => {
    git("checkout", "-q", BRANCH);
    git("commit", "-q", "--amend", "--allow-empty", "-m", "x1 rewritten");
    git("checkout", "-q", "main");
    pass(head());
    const r = merge(CMD);
    expect(r.deny).toContain(`${BRANCH} has moved since its head was recorded (it no longer contains ${approved.slice(0, 10)}: rewritten or reset; it is at ${short()}`);
    expect(r.deny).toContain("x1 rewritten");
    expect(r.deny).toContain("Review, re-post the decide or look (or re-stamp with ringmaster ask / looks add), and merge again.");
    expect(r.deny).not.toContain("no new ask");
  });

  it("a recorded head under 7 characters matches nothing: a reviewed fix on it is still refused, to re-post", () => {
    write(data("decisions.json"), { decide: [{ id: "D1", q: "Merge x?", branch: BRANCH, head: approved.slice(0, 6) }], look: [], run: [] });
    onBranch("x2: the review's fix");
    pass(head());
    const r = merge(CMD);
    expect(r.deny).toContain("re-post the decide or look");
    expect(r.deny).not.toContain("no new ask");
  });
});
