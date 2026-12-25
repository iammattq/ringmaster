// T969 (D-stuckgood): an approved look whose branch was rewritten afterwards (L-T958, squashed for a public scan) sat on the
// board for good: answer left it to the merge, the merge refused the rewritten branch, withdraw refused anything answered.
// `ringmaster withdraw` takes it off once its re-look is up, and still refuses every other answered item.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, state, env, PM, data, write, read, git } from "./helpers/harness";

const BRANCH = "feature/t50-dock";
const run = (script: string, ...args: string[]) => {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(PM), encoding: "utf8", cwd: repo });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const head = () => git("rev-parse", "--short=10", BRANCH).trim();
const commit = (text: string) => { fs.writeFileSync(repo + "/dock.txt", text); git("add", "dock.txt"); git("commit", "-qm", text); };
/** The branch's commits made one, as the member did for L-T958. */
const squash = () => { git("reset", "-q", "--soft", "main"); git("commit", "-qm", "T50: the dock, one commit"); };

let was: string;
const old = (extra = {}) => ({ id: "L-T50", title: "The dock (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: was, ...extra });
const relook = () => ({ id: "L-T50c", title: "The dock again (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: head(), relook: { of: "L-T50", base: was } });
function board(look: object[], answers: Record<string, string>, decide: object[] = []) {
  write(data("decisions.json"), { decide, look, run: [] });
  write(data("decisions-answers.json"), answers);
}
const looks = () => read(data("decisions.json")).look.map((l: { id: string }) => l.id);
/** A withdrawal of L-T50 that is refused and changes nothing; returns why. */
function refused(id = "L-T50") {
  const files = ["decisions.json", "decisions-answers.json"].map(f => data(f)), before = files.map(f => fs.readFileSync(f, "utf8"));
  const r = run("withdraw", id, "replaced");
  expect(r.code, r.out).toBe(1);
  expect(files.map(f => fs.readFileSync(f, "utf8"))).toEqual(before);
  expect(fs.existsSync(data("pm-log.json"))).toBe(false);
  expect(r.err).toContain(`the designer has answered ${id} (`);
  return r.err;
}
const REWRITTEN = "wasn't rewritten", REPLACED = "no look on the board replaces it", CARRIES = "it carries no branch and checked commit";

beforeEach(() => {
  git("init", "-q", "-b", "main");
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  git("add", ".gitignore"); git("commit", "-qm", "init");
  git("checkout", "-qb", BRANCH);
  commit("one"); commit("two");
  was = head();
});

describe("an approved look on a rewritten branch (T969)", () => {
  it("comes off with its answer once its re-look is up; the re-look and its Good stay; the log has both", () => {
    squash();
    board([old(), relook()], { "L-T50": "Good", "L-T50c": "Good" });
    write(data("decisions-answer-images.json"), { "L-T50c": ["b.png"] });
    write(`${state}/parked-answers.json`, { "L-T50": { text: "Good", why: "a check", at: new Date().toISOString() } });
    // the two other ways off, as they were
    expect(run("answer", "L-T50").err).toContain("the merge clears this approval when it lands");
    const r = run("withdraw", "L-T50", "squashed, L-T50c is up");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`L-T50 withdrawn (look, approved at ${was}, replaced by L-T50c): squashed, L-T50c is up`);
    expect(looks()).toEqual(["L-T50c"]);
    expect(read(data("decisions-answers.json"))).toEqual({ "L-T50c": "Good" });
    expect(read(data("decisions-answer-images.json"))).toEqual({ "L-T50c": ["b.png"] });
    // the head it was approved at stays known to the guard on a raw git merge
    expect(read(`${state}/merge-heads.json`)[BRANCH]).toMatchObject({ head: was, id: "L-T50" });
    expect(read(`${state}/parked-answers.json`)).toEqual({});
    expect(read(`${state}/bell-cleared.json`)).toEqual(["L-T50"]);
    expect(read(data("pm-log.json"))[0].text).toBe(`Withdrew L-T50, approved at ${was}, replaced by L-T50c: squashed, L-T50c is up (The dock (T50))`);
    // the re-look is an approval like any other: nothing replaces it
    fs.rmSync(data("pm-log.json"));
    expect(refused("L-T50c")).toContain(`${REPLACED} (one added with --relook L-T50c)`);
  });

  it("a long title never pushes the why off the log", () => {
    squash();
    board([old({ title: "The dock and everything that opens from it, in both themes and at both sizes (T50)" }), relook()], { "L-T50": "Good" });
    expect(run("withdraw", "L-T50", "squashed for the public scan").code).toBe(0);
    expect(read(data("pm-log.json"))[0].text).toContain(`approved at ${was}, replaced by L-T50c: squashed for the public scan (The dock`);
  });

  it("stays while the branch only moved forward, the old commit still in it", () => {
    commit("three");
    board([old(), relook()], { "L-T50": "Good" });
    const err = refused();
    expect(err).toContain(`${BRANCH} ${REWRITTEN}: it still holds ${was}`);
    expect(err).not.toContain(REPLACED);
  });

  it("stays with no re-look up: another look on the branch isn't one", () => {
    squash();
    board([old(), { ...relook(), relook: undefined }], { "L-T50": "Good" });
    const err = refused();
    expect(err).toContain(REPLACED);
    expect(err).not.toContain(REWRITTEN);
  });

  it("stays when its re-look doesn't show the rewritten branch: another branch's, or posted before the rewrite", () => {
    commit("three");
    const before = relook();
    squash();
    for (const other of [before, { ...relook(), branch: "main", verifiedAt: git("rev-parse", "--short=10", "main").trim() }, { ...relook(), verifiedAt: undefined }, { ...relook(), relook: { of: "L-T50", base: head() } }]) {
      board([old(), other], { "L-T50": "Good" });
      const err = refused();
      expect(err).toContain(`its re-look L-T50c doesn't show ${BRANCH} as it is now`);
      expect(err).not.toContain(REWRITTEN);
    }
  });

  it("a tag with the branch's name says nothing about the branch", () => {
    commit("three");
    git("tag", BRANCH, "main");
    board([old(), { ...relook(), verifiedAt: git("rev-parse", "--short=10", "main").trim() }], { "L-T50": "Good" });
    expect(refused()).toContain(REWRITTEN);
    git("checkout", "-q", "main"); git("branch", "-qD", BRANCH);
    expect(refused()).toContain(`${BRANCH} isn't a branch here`);
  });

  it("nor does a tag named as the commit it was checked at", () => {
    git("tag", was, git("commit-tree", "HEAD^{tree}", "-m", "elsewhere").trim());
    commit("three");
    board([old(), relook()], { "L-T50": "Good" });
    expect(refused()).toContain(`${BRANCH} ${REWRITTEN}`);
  });

  it("stays when the designer sent pictures with the Good, or that can't be read", () => {
    squash();
    board([old(), relook()], { "L-T50": "Good" });
    write(data("decisions-answer-images.json"), { "L-T50": ["a.png"] });
    expect(refused()).toContain("the designer sent pictures with it");
    for (const broken of ["{", "[]", "null"]) {
      write(data("decisions-answer-images.json"), broken);
      expect(refused()).toContain("can't be read, so the Good may have pictures");
    }
  });

  it("a look that names itself (a re-look of its own capture) doesn't replace itself", () => {
    squash();
    board([old({ relook: { of: "L-T50", base: was } })], { "L-T50": "Good" });
    expect(refused()).toContain(REPLACED);
  });

  it("stays without a branch or a checked commit, or once the branch is gone", () => {
    squash();
    for (const lacks of [{ branch: undefined }, { verifiedAt: undefined }, { verifiedAt: "--all" }]) {
      board([old(lacks), relook()], { "L-T50": "Good" });
      expect(refused()).toContain(CARRIES);
    }
    board([old({ branch: "feature/gone" }), relook()], { "L-T50": "Good" });
    expect(refused()).toContain("feature/gone isn't a branch here");
    board([old({ verifiedAt: "0123456789" }), relook()], { "L-T50": "Good" });
    expect(refused()).toContain("git can't say whether");
  });

  it("stays while the landing queue holds it as a card's approval", () => {
    squash();
    board([old(), relook()], { "L-T50": "Good" });
    const card = { branch: BRANCH, args: [], codes: ["T50"], on: "main", at: new Date().toISOString() };
    for (const held of [{ ...card, id: "L-T50", answers: {} }, { ...card, id: "D-T50m", answers: { "L-T50": "Good" } }, { ...card, id: null }, { ...card, branch: "feature/t50-other", args: ["feature/t50-other", "L-T50"] }]) {
      write(`${state}/held-merges.json`, [held]);
      expect(refused()).toContain(`T50 is in the landing queue (${held.branch})`);
    }
    // nor while that queue can't be read whole
    for (const broken of ["[{", "{}", "[null]", [{ id: "L-T50", branch: BRANCH }]]) {
      write(`${state}/held-merges.json`, broken);
      expect(refused()).toContain("can't be read, so it may hold this approval");
    }
  });

  it("every other answered item is refused as before: a decide on the rewritten branch, its look, and a look with notes", () => {
    squash();
    const TODAY = (id: string, said: string) => `ringmaster withdraw: the designer has answered ${id} ("${said}"): act on it and clear it with ringmaster answer ${id}`;
    const merge = { id: "D-T50m", title: "Merge T50", kind: "feature", branch: BRANCH, head: was };
    board([old({ for: "D-T50m" }), relook()], { "D-T50m": "Merge", "L-T50": "Good" }, [merge]);
    expect(refused("D-T50m")).toBe(TODAY("D-T50m", "Merge"));
    expect(refused()).toContain("it was answered with D-T50m, which is still on the board");
    // `ringmaster answer` clears these, with the designer's notes in the ledger
    for (const said of ["Needs work: the rope floats", "Good: a longer rope next"]) {
      board([old(), relook()], { "L-T50": said });
      expect(refused()).toBe(TODAY("L-T50", said));
    }
  });
});
