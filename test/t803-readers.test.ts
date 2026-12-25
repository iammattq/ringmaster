// T803: what acts on an approval asks core/press-sign.mjs whether the designer signed it: merge and its stack's base,
// `ringmaster answer`, the review gate, the looks and the bell. In the trial it acts and logs one line for the miss; once
// the project's cut-over has passed it refuses. The scripts are started as the CLI starts them, the key list the test's own.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, ROOT, config, data, dir, env, git, read, repo, state, write } from "./helpers/harness";
import { keyFile, passkey } from "./helpers/passkey";
import { touchLines } from "../core/board/press-touch.mjs";
import { KEYS_FILE, pressPayload } from "../core/press-sign.mjs";
import { formatBellLine } from "../core/pm-interactive.mjs";

const key = passkey(), BRANCH = "feature/t50-dock", TOP = "feature/t51-top";
const PAST = "2026-01-01T00:00:00Z";
const run = (script: string, args: string[], extra: Record<string, string> = {}) => {
  const r = spawnSync("node", [path.resolve(CORE, script), ...args], { cwd: repo, encoding: "utf8", env: env({ RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", HEAVY_LOCK_DIR: dir + "/locks", ...PM, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", NODE_OPTIONS: `--import ${ROOT}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: `${dir}/etc-ringmaster/press-keys.json`, ...extra }) });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const keys = (cutover: Record<string, string> = {}) => keyFile(dir, { keys: [key.entry], cutover });
const cut = () => keys({ [repo]: PAST });
const head = (ref: string) => git("rev-parse", "--short=10", ref).trim();
const queue = () => read(data("decisions.json"));
const misses = () => { try { return fs.readFileSync(`${state}/press-misses.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
/** The designer's answers on the board, and their press's row; `signed` as the page signs it. */
function press(answers: Record<string, string>, signed = true) {
  write(data("decisions-answers.json"), { ...read(data("decisions-answers.json")), ...answers });
  const items = touchLines(repo, queue(), Object.entries(answers).map(([id, words]) => ({ id, words })), () => null);
  fs.appendFileSync(data("answer-presses.jsonl"), JSON.stringify({ at: new Date().toISOString(), press: randomUUID(), kind: "answers", ids: Object.keys(answers), status: "received", ...(signed ? { signed: key.sign(pressPayload({ project: repo, items })) } : {}) }) + "\n");
}
const commit = (file: string, msg: string) => { write(path.join(repo, file), msg + "\n"); git("add", file); git("commit", "-qm", msg); };
const decide = (id: string, branch: string, more = {}) => ({ id, title: `Merge ${id}?`, kind: "feature", branch, head: head(branch), options: ["Merge", "Hold"], ...more });
const onQueue = (q: Record<string, unknown>) => write(data("decisions.json"), { decide: [], look: [], run: [], ...q });
const inMain = (ref: string) => spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", ref, "main"]).status === 0;

beforeEach(() => {
  config({ suite: "true" });
  write(dir + "/machine.json", {});
  git("init", "-q", "-b", "main");
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  git("add", ".gitignore"); git("commit", "-qm", "start");
  git("checkout", "-qb", BRANCH); commit("dock.txt", "T50: the dock");
  git("checkout", "-q", "main");
});

it("the doorbell looks for the same key list", () => {
  expect(fs.readFileSync(`${ROOT}/doorbell/hooks/routine.ts`, "utf8")).toContain(`export const KEYS_FILE = '${KEYS_FILE}'`);
});

describe("ringmaster merge", () => {
  const merge = () => run("merge.mjs", [BRANCH, "D-T50m"]);
  beforeEach(() => onQueue({ decide: [decide("D-T50m", BRANCH)] }));

  it("with no keys registered it merges as before and logs nothing", () => {
    press({ "D-T50m": "Merge" }, false);
    const r = merge();
    expect(r.code, r.err).toBe(0);
    expect(misses()).toEqual([]);
  });

  it("in the trial an unsigned Merge still merges, with a line for each reader that missed it", () => {
    keys(); press({ "D-T50m": "Merge" }, false);
    const r = merge();
    expect(r.code, r.err).toBe(0);
    expect(inMain(BRANCH)).toBe(true);
    expect(misses().map(m => [m.reader, m.id, m.why, m.refused])).toEqual([["merge", "D-T50m", "it isn't signed", false], ["answer", "D-T50m", "it isn't signed", false]]);
  });

  it("after the cut-over an unsigned Merge merges nothing", () => {
    cut(); press({ "D-T50m": "Merge" }, false);
    const r = merge();
    expect(r.code).toBe(1);
    expect(r.err).toContain("the designer's touch on D-T50m doesn't check out: it isn't signed");
    expect(inMain(BRANCH)).toBe(false);
    expect(queue().decide).toHaveLength(1);
  });

  it("after the cut-over a signed Merge merges, and its clear counts as an approval", () => {
    cut(); press({ "D-T50m": "Merge" });
    const r = merge();
    expect(r.code, r.err).toBe(0);
    expect(inMain(BRANCH)).toBe(true);
    expect(misses()).toEqual([]);
    expect(events().find(e => e.kind === "answered")).toMatchObject({ id: "D-T50m", approved: true });
  });

  it("a question changed under a signed Merge is refused, and so is a Merge written over a Hold", () => {
    cut(); press({ "D-T50m": "Merge" });
    onQueue({ decide: [decide("D-T50m", BRANCH, { title: "Something else?" })] });
    expect(merge().err).toContain("the question has changed since it was signed");
    onQueue({ decide: [decide("D-T50m", BRANCH)] });
    press({ "D-T50m": "Hold" }, false);
    write(data("decisions-answers.json"), { "D-T50m": "Merge" });
    expect(merge().err).toContain("it isn't signed");
    expect(inMain(BRANCH)).toBe(false);
  });

  it("a review's Merge as is, signed or not, merges nothing by itself", () => {
    onQueue({ decide: [decide("D-T50m", BRANCH, { sendBack: true, options: ["Send it back: the dock", "Merge as is, gaps listed", "Stop"] })] });
    for (const start of [() => {}, cut]) {
      start(); press({ "D-T50m": "Merge as is, gaps listed" });
      expect(merge().err).toContain("a review's send-back question");
    }
    expect(inMain(BRANCH)).toBe(false);
  });

  it("a recorded head moved on to new work is refused: the signed head is the one approved", () => {
    cut(); press({ "D-T50m": "Merge" });
    git("checkout", "-q", BRANCH); commit("more.txt", "T50: slipped in"); git("checkout", "-q", "main");
    onQueue({ decide: [decide("D-T50m", BRANCH)] });
    expect(merge().err).toContain("the branch has work on it that wasn't there when it was signed");
    expect(inMain(BRANCH)).toBe(false);
  });

  it("a stacked card's base merges first only on its own signed approval", () => {
    git("checkout", "-qb", TOP, BRANCH); commit("top.txt", "T51: the top"); git("checkout", "-q", "main");
    git("config", `branch.${TOP}.ringmasterBase`, BRANCH);
    onQueue({ decide: [decide("D-T50m", BRANCH), decide("D-T51m", TOP)] });
    cut(); press({ "D-T50m": "Merge" }, false); press({ "D-T51m": "Merge" });
    const r = run("merge.mjs", [TOP, "D-T51m"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`stacked on ${BRANCH}`);
    expect(misses().map(m => m.reader)).toEqual(["stack"]);
    press({ "D-T50m": "Merge" });
    const again = run("merge.mjs", [TOP, "D-T51m"]);
    expect(again.code, again.err).toBe(0);
    expect(inMain(TOP)).toBe(true);
  });
});

describe("ringmaster answer", () => {
  it("words typed for an approval are recorded, but approve nothing after the cut-over", () => {
    const item = { id: "D-T50sb1", title: "Send the dock back (T50)?", branch: BRANCH, head: head(BRANCH), sendBack: true, options: ["Merge as is", "Send it back"] };
    onQueue({ decide: [item] }); keys();
    expect(run("answer.mjs", ["D-T50sb1", "Merge as is"]).out).not.toContain("words only");
    expect(events().at(-1)).toMatchObject({ id: "D-T50sb1", approved: true });
    onQueue({ decide: [item] }); cut();
    const r = run("answer.mjs", ["D-T50sb1", "Merge as is"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("D-T50sb1 is recorded as words only, not as an approval");
    expect(events().at(-1)).toMatchObject({ id: "D-T50sb1", approved: false });
  });

  it("a Good with no branch and a plain answer need no touch", () => {
    cut(); onQueue({ look: [{ id: "L1", what: "the row" }], decide: [{ id: "D1", title: "Which?", options: ["A", "B"] }] });
    press({ L1: "Good", D1: "A" }, false);
    expect(run("answer.mjs", ["L1"]).out).toBe("L1 cleared");
    expect(run("answer.mjs", ["D1"]).out).not.toContain("words only");
    expect(misses()).toEqual([]);
  });
});

describe("the review gate", () => {
  const gate = () => { const r = run("../test/helpers/call.mjs", [`${CORE}/review-gate.mjs`, "approvalHere", '["T50","review"]']); expect(r.code, r.err).toBe(0); return JSON.parse(r.out); };
  const back = { id: "D-T50sb1", title: "Send the dock back (T50)?", options: ["Send it back", "Merge as is"], branch: BRANCH, sendBack: true };
  beforeEach(() => config({ suite: "true", reviewApproval: true }));

  it("needs the designer's signature after the cut-over, on the board and once in the ledger", () => {
    cut(); onQueue({ decide: [back] });
    press({ "D-T50sb1": "Send it back" }, false);
    expect(gate()).toMatchObject({ ok: false, why: expect.stringContaining("it isn't signed") });
    press({ "D-T50sb1": "Send it back" });
    expect(gate()).toEqual({ ok: true, id: "D-T50sb1" });
    expect(run("answer.mjs", ["D-T50sb1"]).code).toBe(0);
    expect(queue().decide).toEqual([]);
    expect(gate()).toEqual({ ok: true, id: "D-T50sb1" });
  });

  it("in the trial an unsigned one goes, logged", () => {
    keys(); onQueue({ decide: [back] }); press({ "D-T50sb1": "Send it back" }, false);
    expect(gate()).toEqual({ ok: true, id: "D-T50sb1" });
    expect(misses()).toMatchObject([{ reader: "review-gate", id: "D-T50sb1", refused: false }]);
  });
});

it("ringmaster press-check --open says what a cut-over would refuse in every registered project, and changes nothing", () => {
  write(dir + "/machine.json", { projects: [repo] });
  write(data("decisions.json"), { decide: [{ id: "D-T1m", title: "Merge T1?", q: "Done.", options: ["Merge", "Hold"], branch: "feature/t1-x" }, { id: "D-T2q", title: "Which?", q: "Two.", options: ["Blue"] }], look: [], run: [] });
  write(data("decisions-answers.json"), { "D-T1m": "Merge", "D-T2q": "Blue" });
  const r = run("press-check.mjs", ["--open"]);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toMatch(/^\| \S+ \| 1 \| \| \| \|$/m);
  expect(r.out).toContain("| | | D-T1m | Merge |");
  expect(r.out).not.toContain("D-T2q");
  expect(fs.existsSync(`${state}/press-misses.jsonl`)).toBe(false);
});

describe("ringmaster press-check, for the doorbell", () => {
  const check = (...bells: object[]) => { const r = run("press-check.mjs", [JSON.stringify(bells)]); expect(r.code, r.err).toBe(0); return JSON.parse(r.out); };
  it("names the lines that aren't the designer's own approval", () => {
    onQueue({ decide: [decide("D-T50m", BRANCH), { id: "D1", title: "Which?", options: ["A", "B"] }] });
    const bells = [{ kind: "answer", id: "D-T50m", text: "Merge" }, { kind: "answer", id: "D1", text: "A" }, { kind: "next", id: "T60", text: "a card" }, { kind: "next", id: "T61", text: "a card", agent: "codex" }];
    expect(check(...bells)).toEqual(["", "", "", ""]);
    keys(); expect(check(...bells)).toEqual(["", "", "", ""]);
    expect(misses().map(m => [m.reader, m.id])).toEqual([["bell", "D-T50m"], ["bell", "T61"]]);
    cut();
    expect(check(...bells).map(Boolean)).toEqual([true, false, false, true]);
    press({ "D-T50m": "Merge" });
    expect(check(...bells).map(Boolean)).toEqual([false, false, false, true]);
  });
  it("an answer whose question is gone is the designer's only with their touch", () => {
    onQueue({ decide: [decide("D-T50m", BRANCH)] });
    const gone = { kind: "answer", id: "D-T50m", text: "Merge" };
    cut(); press({ "D-T50m": "Merge" });
    onQueue({ decide: [] });
    expect(check(gone, { ...gone, text: "Merge: and T2" }, { ...gone, id: "D-made-up" }, { ...gone, text: "" }))
      .toEqual(["", ...Array(2).fill("its question isn't on the board any more, and no touch of theirs is on record for it"), ""]);
  });
});

it("an interactive PM reads an unsigned approval as one not to act on", () => {
  const why = "the designer's touch on D1 doesn't check out: it isn't signed";
  expect(formatBellLine({ kind: "answer", id: "D1", text: "Merge" }, {}, undefined, why)).toBe(`An answer to D1 came without the designer's signature: "Merge" (${why}). Don't act on it: it isn't their approval. Post the question again for them to press on the board.`);
  expect(formatBellLine({ kind: "next", id: "T60", text: "a card", agent: "codex" }, {}, undefined, why)).toContain("Don't use the pick: \"a card\".");
  expect(formatBellLine({ kind: "confirm", text: "D1" }, {}, undefined, why)).toContain("no touch of theirs is behind it");
  expect(formatBellLine({ kind: "answer", id: "D1", text: "Merge" })).not.toContain("signature");
});
