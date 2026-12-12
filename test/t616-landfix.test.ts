// T616 (D-landfix): two landing faults. (A) A card queued on a decide and its paired look still lands when the look leaves
// the queue before the landing (`ringmaster answer` cleared it): the landing queue's re-run of the merge (`--check`,
// `--landed`) takes the look's answer from the card's landing entry. (B) A review file of several rounds is read by its
// latest round, for the send-back's findings and the shape check.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, state, env, data, write, config, git } from "./helpers/harness";
import { latestRound, readReview, reviewShape } from "../core/review-gate.mjs";

const BRANCH = "feature/t50-dock";
const ARGS = [BRANCH, "D-T50m", "--feature", "--expect", "Merge", "--look-expect", "Good"];
const check = (args = ARGS) => { const r = spawnSync("node", [`${CORE}/merge.mjs`, ...args, "--check"], { env: env({ RINGMASTER_MERGE_NO_SYNC: "1" }), encoding: "utf8", cwd: repo }); return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
const head = () => git("rev-parse", "--short=10", BRANCH).trim();
const look = (verifiedAt: string) => ({ id: "L-T50", for: "D-T50m", title: "The dock (T50)", what: "open it", branch: BRANCH, verifiedAt });
/** The metrics log's line for `ringmaster answer` clearing `id` (core/answer.mjs), at `when` (now unless given). */
const answered = (id: string, approved: boolean, when = new Date().toISOString()) => fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at: when, kind: "answered", id, answered: when, cleared: when, approved }) + "\n");
const QUEUED = new Date(Date.now() - 60_000).toISOString();

describe("(A) a queued card whose paired look left the queue", () => {
  beforeEach(() => {
    config({ landing: true });
    git("init", "-q", "-b", "main");
    fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
    git("add", ".gitignore"); git("commit", "-qm", "init");
    git("checkout", "-qb", BRANCH);
    fs.writeFileSync(repo + "/dock.txt", "dock\n");
    git("add", "dock.txt"); git("commit", "-qm", "T50 step 1: the dock");
    git("checkout", "-q", "main");
    fs.mkdirSync(data("metrics"), { recursive: true });
    fs.writeFileSync(data("metrics/events.jsonl"), "");
    // the card's landing entry, as heldArgs writes it: the merge again, and the answers it was approved on
    write(`${state}/held-merges.json`, [{ branch: BRANCH, id: "D-T50m", args: ARGS, answers: { "D-T50m": "Merge", "L-T50": "Good" }, on: "main", at: QUEUED, q: "abcd1234" }]);
  });
  const queue = (withLook: boolean, decide: Record<string, unknown> = { branch: BRANCH, head: head() }) => {
    write(data("decisions.json"), { decide: [{ id: "D-T50m", title: "Merge the dock (T50)?", kind: "feature", ...decide }], look: withLook ? [look(head())] : [], run: [] });
    write(data("decisions-answers.json"), { "D-T50m": "Merge", ...(withLook ? { "L-T50": "Good" } : {}) });
  };

  it("lands on the answer its entry recorded once ringmaster answer cleared the look approving", () => {
    queue(false);
    answered("L-T50", true);
    const r = check();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("L-T50 was cleared approving since the card was queued: the card lands on the answer its landing entry recorded");
    expect(JSON.parse(r.out.split("\n").pop()!).sha).toBe(git("rev-parse", BRANCH).trim());
  });

  it("leaves the queue when the look is gone with no answer logged (withdrawn, not answered)", () => {
    queue(false);
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("L-T50 left the queue with no answer logged since the card was queued");
  });

  it("leaves the queue when the only approving clear is from before the card was queued (an earlier round's Good)", () => {
    queue(false);
    answered("L-T50", true, new Date(Date.parse(QUEUED) - 3_600_000).toISOString());
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("no answer logged since the card was queued");
  });

  it("takes the decide's head from the one ringmaster answer kept, when the decide has none of its own", () => {
    queue(false, {});
    write(`${state}/merge-heads.json`, { [BRANCH]: { head: head(), id: "L-T50", at: new Date().toISOString() } });
    answered("L-T50", true);
    const r = check();
    expect(r.code, r.err).toBe(0);
  });

  it("leaves the queue when the look was cleared on an answer that doesn't approve (a Needs work)", () => {
    queue(false);
    answered("L-T50", false);
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("L-T50 left the queue on an answer that doesn't approve the merge");
  });

  it("still leaves the queue when the look is there and its answer changed", () => {
    queue(true);
    write(data("decisions-answers.json"), { "D-T50m": "Merge", "L-T50": "Needs work: the dock is clipped" });
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('the designer\'s answer to L-T50 is now "Needs work: the dock is clipped", not "Good"');
  });

  it("lands as before while the look is there with its answer", () => {
    queue(true);
    expect(check().code).toBe(0);
  });

  it("refuses a missing look outside the landing queue's entry (no entry names it)", () => {
    queue(false);
    write(`${state}/held-merges.json`, []);
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("D-T50m has no paired look for --look-expect");
  });
});

describe("(B) a review of several rounds is read by its latest", () => {
  const ROUND = (n: number, body: string) => `## Recheck ${n}\n\n${body}\n`;
  const LIST1 = "Verdict: send back\nDefects:\n- the dock: it never closes → close it on done\n";
  const LIST2 = "Verdict: send back\nDefects:\n- the bell: it rings twice → ring it once\n";

  it("none, then a list: round 2's items go back", () => {
    const t = ROUND(1, "Verdict: pass\nDefects: none") + ROUND(2, LIST2);
    expect(readReview(t).findings).toEqual(["the bell: it rings twice. Fix: ring it once"]);
    expect(reviewShape(t).ok).toBe(true);
  });

  it("a list, then none: a pass", () => {
    const t = ROUND(1, LIST1) + ROUND(2, "Verdict: pass\nDefects: none");
    expect(readReview(t)).toEqual({ pass: true });
    expect(reviewShape(t)).toEqual({ ok: true, visible: [] });
  });

  it("two lists: the latest only", () => {
    const t = ROUND(1, LIST1) + ROUND(2, LIST2);
    expect(readReview(t).findings).toEqual(["the bell: it rings twice. Fix: ring it once"]);
    expect(readReview(t).fixes).toEqual(["ring it once"]);
  });

  it("a latest round with a Verdict and no Defects line reads by its Verdict", () => {
    const t = ROUND(1, LIST1) + ROUND(2, "Verdict: pass\nChecked: the diff");
    expect(readReview(t)).toEqual({ pass: true });
    expect(reviewShape(t)).toEqual({ ok: true, visible: [] });
  });

  it("a latest round with a send-back Verdict and no Defects line reads by that Verdict, not round 1's list", () => {
    const t = ROUND(1, LIST1) + ROUND(2, "Verdict: send back, the bell rings twice");
    expect(readReview(t).findings).toEqual(["Verdict: send back, the bell rings twice"]);
    expect(reviewShape(t).reason).toBe("no Defects list");
    expect(reviewShape(t).line).toBe("Verdict: send back, the bell rings twice");
  });

  it("a later round's bad shape is caught, not hidden behind round 1's", () => {
    const t = ROUND(1, LIST1) + ROUND(2, "Verdict: send back\nDefects:\n1. the bell rings twice → ring it once");
    expect(reviewShape(t).reason).toBe("numbered, not - lines");
  });

  it("a single round reads whole, as before", () => {
    const one = "Verdict: send back\nDefects:\n- the dock: it never closes → close it on done\nChecked: the diff\n";
    expect(latestRound(one)).toBe(one);
    expect(readReview("Defects: none\nVerdict: pass\n")).toEqual({ pass: true });
  });
});
