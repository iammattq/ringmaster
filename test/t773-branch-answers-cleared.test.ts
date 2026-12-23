// T773: a landing clears every answered decide and look on its branch, not only the pair that approved the merge. One
// project's D-T706-round ("One more round", with branch and kind) stayed on the board after T706 landed, and answer,
// withdraw and merge all refused it. One with no answer, or changed during the merge, stays, named; only a change to the approving pair stops it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, state, env, PM, data, write, read, config, git } from "./helpers/harness";

const BRANCH = "feature/t50-dock", OTHER = "feature/t51-pier";
const NO_SYNC = { RINGMASTER_MERGE_NO_SYNC: "1" };
const run = (script: string, args: string[], extra: Record<string, string> = {}) => {
  const r = spawnSync("node", [`${CORE}/${script}`, ...args], { env: env({ ...NO_SYNC, ...extra }), encoding: "utf8", cwd: repo });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const head = (ref = BRANCH) => git("rev-parse", "--short=10", ref).trim();
const events = () => fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(e => e.kind === "answered");
const ids = () => { const q = read(data("decisions.json")); return [...q.decide, ...q.look].map((x: { id: string }) => x.id); };
const ledger = () => fs.readFileSync(data("decided.md"), "utf8");

const ROUND = "One more round: eng8 splits the slow test";
const round = () => ({ id: "D-T50-round", title: "The dock: one more round to fix a slow test?", kind: "feature", branch: BRANCH, head: head(), options: [ROUND, "Drop it"], rec: ROUND });
const merging = () => ({ id: "D-T50m", title: "Merge T50: the dock opens", kind: "feature", branch: BRANCH, head: head() });
const early = () => ({ id: "L-T50a", title: "The dock, first look (T50)", what: "open it", branch: BRANCH, verifiedAt: head() });
const ARGS = [BRANCH, "D-T50m", "--feature", "--expect", "Merge"];

function board(decide: object[], look: object[], answers: Record<string, string>) {
  write(data("decisions.json"), { decide, look, run: [] });
  write(data("decisions-answers.json"), answers);
}
/** The branch on main and its entry in the queue, as the landing runner leaves them before --landed. */
function land(id: string | null = "D-T50m", args = ARGS, answers: Record<string, string> = { "D-T50m": "Merge" }) {
  write(`${state}/held-merges.json`, [{ branch: BRANCH, id, args, answers, codes: ["T50"], on: "main", at: new Date().toISOString(), q: "abcd1234" }]);
  git("merge", "-q", "--no-ff", "-m", "Merge t50-dock", BRANCH);
  return [...args, "--landed", head("main")];
}

/** D-T50m was cleared, approving, after the card was queued: the metrics log's line for it. */
function gone() {
  const now = new Date().toISOString();
  write(data("metrics/events.jsonl"), JSON.stringify({ at: now, kind: "answered", id: "D-T50m", answered: now, cleared: now, merge: true, branch: BRANCH, approved: true, head: head() }) + "\n");
}

beforeEach(() => {
  config({ landing: true });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  git("add", ".gitignore"); git("commit", "-qm", "init");
  git("branch", OTHER);
  git("checkout", "-qb", BRANCH);
  fs.writeFileSync(repo + "/dock.txt", "dock\n");
  git("add", "dock.txt"); git("commit", "-qm", "T50: the dock");
  git("checkout", "-q", "main");
  write(data("metrics/events.jsonl"), "");
});

describe("a landing clears its branch's answered items (T773)", () => {
  it("the D-T706-round case: answer refuses it before the landing; the landing clears it, an earlier Needs work look and the Merge", () => {
    board([round(), merging()], [early()], { "D-T50-round": ROUND, "D-T50m": "Merge", "L-T50a": "Needs work: the rope floats" });
    expect(run("answer.mjs", ["D-T50-round"], PM).err).toContain("the merge clears this approval when it lands");
    const r = run("merge.mjs", land());
    expect(r.code, r.err).toBe(0);
    expect(ids()).toEqual([]);
    expect(read(data("decisions-answers.json"))).toEqual({});
    expect(r.out).toContain("answer: D-T50m recorded and cleared");
    expect(r.out).toContain(`answer: also cleared, answered on ${BRANCH}: L-T50a ("Needs work: the rope floats"), D-T50-round ("${ROUND}")`);
    expect(r.out).not.toContain("still on the board");
    for (const words of [ROUND, "Needs work: the rope floats", "Merge"]) expect(ledger()).toContain(`— ${words}`);
    // only the approving item is the merge's go on the metrics log (approvalToMainMin)
    expect(events().map(e => [e.id, e.approved, e.merge])).toEqual([["L-T50a", false, true], ["D-T50-round", true, false], ["D-T50m", true, true]]);
    expect(read(`${state}/merge-heads.json`)[BRANCH].id).toBe("D-T50m");
  });

  it("the direct merge clears them too", () => {
    config({ landing: false });
    board([round(), merging()], [], { "D-T50-round": ROUND, "D-T50m": "Merge" });
    const r = run("merge.mjs", ARGS, PM);
    expect(r.code, r.err).toBe(0);
    expect(ids()).toEqual([]);
    expect(r.out).toContain("also cleared");
  });

  it("joining the queue clears nothing", () => {
    board([round(), merging()], [], { "D-T50-round": ROUND, "D-T50m": "Merge" });
    write(`${state}/landing.json`, { paused: { why: "test", at: new Date().toISOString() } });
    const r = run("merge.mjs", ARGS, PM);
    expect(r.code, r.err).toBe(0);
    expect(ids()).toEqual(["D-T50-round", "D-T50m"]);
  });

  it("an unanswered item stays and is named, its branch its own or its decide's; another branch's answered item is left alone", () => {
    const pier = { ...round(), id: "D-T51-round", branch: OTHER };
    board([round(), merging(), pier], [early(), { id: "L-T50b", for: "D-T50m", what: "the dock again" }], { "D-T50-round": ROUND, "D-T50m": "Merge", "D-T51-round": ROUND });
    const r = run("merge.mjs", land());
    expect(r.code, r.err).toBe(0);
    expect(ids()).toEqual(["D-T51-round", "L-T50a", "L-T50b"]);
    expect(read(data("decisions-answers.json"))).toEqual({ "D-T51-round": ROUND });
    expect(r.out.split("\n").filter(l => l.includes("still on the board"))).toEqual([`answer: still on the board for ${BRANCH}, not cleared: L-T50a (no answer), L-T50b (no answer)`]);
    expect(r.out).not.toContain("D-T51-round");
  });

  it("a decide cleared before the landing: its unanswered look, with no branch of its own, is still named", () => {
    board([round()], [{ id: "L-T50b", for: "D-T50m", what: "the dock again" }], { "D-T50-round": ROUND });
    const args = land();
    gone();
    const r = run("merge.mjs", args);
    expect(r.code, r.err).toBe(0);
    expect(ids()).toEqual(["L-T50b"]);
    expect(r.out).toContain("D-T50m was recorded and cleared already");
    expect(r.out).toContain("not cleared: L-T50b (no answer)");
  });

  it("an S merge, with no approving item, clears and names them the same way", () => {
    write(data("taken.json"), [{ id: "T50", text: "the dock", at: "t", tier: "S" }]);
    write(`${state}/reviewed.json`, { [BRANCH]: { head: git("rev-parse", BRANCH).trim() } });
    board([round()], [early()], { "D-T50-round": ROUND });
    const r = run("merge.mjs", land(null, [BRANCH, "--feature"], {}));
    expect(r.code, r.err).toBe(0);
    expect(ids()).toEqual(["L-T50a"]);
    expect(r.out).toContain("answer: none (an S merge");
    expect(r.out).toContain(`also cleared, answered on ${BRANCH}: D-T50-round`);
    expect(r.out).toContain("not cleared: L-T50a (no answer)");
  });
});

describe("an answer given during the merge (T773, as T757)", () => {
  /** --landed, with the designer's `press` (or a PM's clear of an id) arriving after the guard and before the clear. */
  function raced(args: string[], press: object | string) {
    return spawnSync("node", ["--input-type=module", "-e", `
      import { merge } from "${CORE}/merge.mjs";
      import { execFileSync } from "node:child_process";
      import { apply } from "${CORE}/board/actions.mjs";
      merge(${JSON.stringify(args)}, line => {
        console.log(line);
        if (!line.startsWith("merge:")) return;
        const press = ${JSON.stringify(press)};
        if (typeof press === "string") return void execFileSync("node", ["${CORE}/answer.mjs", press]);
        const error = apply(process.cwd(), press);
        if (error) throw new Error(error);
      });
    `], { env: env(NO_SYNC), cwd: repo, encoding: "utf8" });
  }

  it("a changed answer on another of the branch's items never stops the landing: it stays, named, and the rest clear", () => {
    board([round(), merging()], [early()], { "D-T50-round": ROUND, "D-T50m": "Merge", "L-T50a": "Needs work: the rope floats" });
    const r = raced(land(), { kind: "answer", id: "D-T50-round", text: "Drop it" });
    expect(r.status, r.stderr).toBe(0);
    expect(ids()).toEqual(["D-T50-round"]);
    expect(read(data("decisions-answers.json"))).toEqual({ "D-T50-round": "Drop it" });
    expect(r.stdout).toContain("answer: D-T50m recorded and cleared");
    expect(r.stdout).toContain(`also cleared, answered on ${BRANCH}: L-T50a ("Needs work: the rope floats")\n`);
    expect(r.stdout).toContain("not cleared: D-T50-round (changed during the merge)");
    expect(r.stdout).toContain("done: ");
    expect(ledger()).not.toContain("Drop it");
  });

  it("a direct merge finishes the same way", () => {
    config({ landing: false });
    board([round(), merging()], [], { "D-T50-round": ROUND, "D-T50m": "Merge" });
    const r = raced(ARGS, { kind: "answer", id: "D-T50-round", text: "Drop it" });
    expect(r.status, r.stderr).toBe(0);
    expect(ids()).toEqual(["D-T50-round"]);
    expect(r.stdout).toContain("not cleared: D-T50-round (changed during the merge)");
    expect(r.stdout).toContain("done: ");
  });

  it("a change to the approving decide still stops it, clearing nothing", () => {
    board([round(), merging()], [], { "D-T50-round": ROUND, "D-T50m": "Merge" });
    const r = raced(land(), { kind: "answer", id: "D-T50m", text: "Hold" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D-T50m: the item, answer or images changed during the merge. Nothing was cleared");
    expect(r.stderr).toContain("the PM finishes this step");
    expect(ids()).toEqual(["D-T50-round", "D-T50m"]);
    expect(events()).toEqual([]);
  });

  it("another item that is another queued card's approval stays, named, and the landing finishes", () => {
    board([round(), merging()], [], { "D-T50-round": ROUND, "D-T50m": "Merge" });
    const args = land();
    write(`${state}/held-merges.json`, [...read(`${state}/held-merges.json`), { branch: OTHER, id: "D-T50-round", args: [OTHER, "D-T50-round"], answers: { "D-T50-round": ROUND }, codes: ["T51"], on: "main", at: new Date().toISOString(), q: "efgh5678" }]);
    const r = run("merge.mjs", args);
    expect(r.code, r.err).toBe(0);
    expect(ids()).toEqual(["D-T50-round"]);
    expect(r.out).toContain("not cleared: D-T50-round (T51's approval in the landing queue)");
    expect(r.out).toContain("done: ");
  });

  it("the approving decide already gone: a changed answer on another item stays, named, and the landing finishes", () => {
    board([round()], [early()], { "D-T50-round": ROUND, "L-T50a": "Needs work: the rope floats" });
    const args = land();
    gone();
    const r = raced(args, { kind: "answer", id: "D-T50-round", text: "Drop it" });
    expect(r.status, r.stderr).toBe(0);
    expect(ids()).toEqual(["D-T50-round"]);
    expect(read(data("decisions-answers.json"))).toEqual({ "D-T50-round": "Drop it" });
    expect(r.stdout).toContain(`also cleared, answered on ${BRANCH}: L-T50a`);
    expect(r.stdout).toContain("not cleared: D-T50-round (changed during the merge)");
    expect(r.stdout).toContain("done: ");
  });

  it.each([["another item", "D-T50-round", "Drop it", 0], ["the approving item", "D-T50m", "Hold", 1]])("a carried landing: a change on %s", (_, id, text, code) => {
    board([round(), merging()], [], { "D-T50-round": ROUND, "D-T50m": "Merge" });
    const args = land();
    const [entry] = read(`${state}/held-merges.json`);
    write(`${state}/held-merges.json`, [{ ...entry, sha: git("rev-parse", BRANCH).trim() }]);
    const r = raced([...args, "--carried"], { kind: "answer", id, text });
    expect(r.status, r.stderr).toBe(code);
    if (code) {
      expect(r.stderr).toContain("D-T50m: the item, answer or images changed during the merge. Nothing was cleared");
      expect(ids()).toEqual(["D-T50-round", "D-T50m"]);
    } else {
      expect(ids()).toEqual(["D-T50-round"]);
      expect(r.stdout).toContain("not cleared: D-T50-round (changed during the merge)");
      expect(r.stdout).toContain("done: ");
    }
  });

  it("an S merge finishes too, the changed item left and named", () => {
    write(data("taken.json"), [{ id: "T50", text: "the dock", at: "t", tier: "S" }]);
    write(`${state}/reviewed.json`, { [BRANCH]: { head: git("rev-parse", BRANCH).trim() } });
    board([round()], [], { "D-T50-round": ROUND });
    const r = raced(land(null, [BRANCH, "--feature"], {}), { kind: "answer", id: "D-T50-round", text: "Drop it" });
    expect(r.status, r.stderr).toBe(0);
    expect(ids()).toEqual(["D-T50-round"]);
    expect(r.stdout).toContain("not cleared: D-T50-round (changed during the merge)");
    expect(r.stdout).toContain("done: ");
  });

  it("another item cleared by ringmaster answer during the merge is skipped: the landing finishes", () => {
    board([round(), merging()], [early()], { "D-T50-round": ROUND, "D-T50m": "Merge", "L-T50a": "Needs work: the rope floats" });
    const r = raced(land(), "L-T50a");
    expect(r.status, r.stderr).toBe(0);
    expect(ids()).toEqual([]);
    expect(r.stdout).toContain(`also cleared, answered on ${BRANCH}: D-T50-round ("${ROUND}")\n`);
    expect(r.stdout).toContain("done: ");
    expect(events().map(e => e.id)).toEqual(["L-T50a", "D-T50-round", "D-T50m"]);
  });

  it("an answered item whose branch was its decide's, moved to another branch during the merge, is left and the rest clear", () => {
    const pair = { ...round(), id: "D-T50b" };
    board([merging(), pair], [{ id: "L-T50b", for: "D-T50b", what: "the dock again" }], { "D-T50m": "Merge", "L-T50b": "Good" });
    const r = spawnSync("node", ["--input-type=module", "-e", `
      import fs from "node:fs";
      import { mergeAnswers, clearMerged } from "${CORE}/answer.mjs";
      const before = mergeAnswers("D-T50m", "${BRANCH}");
      console.log(before.others.join());
      const file = ${JSON.stringify(data("decisions.json"))}, q = JSON.parse(fs.readFileSync(file, "utf8"));
      q.decide.find(d => d.id === "D-T50b").branch = "${OTHER}";
      fs.writeFileSync(file, JSON.stringify(q));
      console.log(JSON.stringify(clearMerged("D-T50m", before.snapshot, ["D-T50m"], before.others)));
    `], { env: env(NO_SYNC), cwd: repo, encoding: "utf8" });
    expect(r.stdout.trim().split("\n"), r.stderr).toEqual(["L-T50b", '{"cleared":[],"left":[{"id":"L-T50b","why":"changed during the merge"}]}']);
    expect(ids()).toEqual(["D-T50b", "L-T50b"]);
  });

  it("another answered look made the approving decide's look during the merge is a change to the pair: it stops, clearing nothing", () => {
    board([merging()], [early()], { "D-T50m": "Merge", "L-T50a": "Needs work: the rope floats" });
    const r = spawnSync("node", ["--input-type=module", "-e", `
      import fs from "node:fs";
      import { mergeAnswers, clearMerged } from "${CORE}/answer.mjs";
      const before = mergeAnswers("D-T50m", "${BRANCH}");
      console.log(before.others.join());
      const file = ${JSON.stringify(data("decisions.json"))}, q = JSON.parse(fs.readFileSync(file, "utf8"));
      q.look[0].for = "D-T50m";
      fs.writeFileSync(file, JSON.stringify(q));
      clearMerged("D-T50m", before.snapshot, ["D-T50m"], before.others);
    `], { env: env(NO_SYNC), cwd: repo, encoding: "utf8" });
    expect(r.stdout.trim()).toBe("L-T50a");
    expect(r.stderr).toContain("L-T50a: the item, answer or images changed during the merge. Nothing was cleared");
    expect(ids()).toEqual(["D-T50m", "L-T50a"]);
  });

  it("a first answer to an unanswered item isn't cleared unread: it stays, named as answered during the merge", () => {
    board([merging()], [early()], { "D-T50m": "Merge" });
    const r = raced(land(), { kind: "answer", id: "L-T50a", text: "Needs work: the rope floats" });
    expect(r.status, r.stderr).toBe(0);
    expect(ids()).toEqual(["L-T50a"]);
    expect(read(data("decisions-answers.json"))).toEqual({ "L-T50a": "Needs work: the rope floats" });
    expect(r.stdout).toContain("not cleared: L-T50a (answered during the merge)");
  });
});
