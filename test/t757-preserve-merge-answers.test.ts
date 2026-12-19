// T757, D-lostpress. All writes go to the harness fixture.
import fs from "node:fs";
import { withAnswerLock } from "../core/answer-lock.mjs";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { CORE, repo, env, PM, data, write, read } from "./helpers/harness";

const answer = (...args: string[]) => spawnSync("node", [CORE + "/answer.mjs", ...args], {
  env: env(PM), encoding: "utf8", cwd: repo,
});
const decide = { id: "D1", title: "Merge T1?", branch: "feature/t1", head: "abcdef1234" };

it("a hand-recorded Merge cannot retire an unlanded decision", () => {
  write(data("decisions.json"), { decide: [decide], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  const result = answer("D1", "Merge");
  expect(result.status).not.toBe(0);
  expect(read(data("decisions.json")).decide).toEqual([decide]);
  expect(read(data("decisions-answers.json"))).toEqual({});
});

// Run the board with the same isolated environment as the CLI, including its bell.
function script(body: string) {
  const r = spawnSync("node", ["--input-type=module", "-e", `
    import { apply } from "${CORE}/board/actions.mjs";
    import { mergeAnswers, clearMerged } from "${CORE}/answer.mjs";
    const press = action => apply(process.cwd(), action);
    ${body}
  `], { env: env(PM), encoding: "utf8", cwd: repo });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
}
const press = (action: object) => script(`console.log(press(${JSON.stringify(action)}))`);
const pair = { kind: "answers", answers: [{ id: "L1", text: "Good", images: ["attachments/private.png"] }, { id: "D1", text: "Merge" }] };
const other = { kind: "answer", id: "D2", text: "private words", images: ["attachments/other.png"] };
function setup() {
  write(data("decisions.json"), { decide: [decide, { id: "D2", title: "Choice" }], look: [{ id: "L1", for: "D1", what: "look" }], run: [] });
  for (const name of ["private", "other"]) write(data("attachments/" + name + ".png"), "x");
}
const answers = () => read(data("decisions-answers.json"));
const images = () => read(data("decisions-answer-images.json"));

it("links receipt to success and refusal for each action without logging messages, keys or images", () => {
  setup();
  expect(press({ ...other, key: "secret" })).toBe("");
  expect(press(pair)).toBe("");
  expect(press({ ...other, images: ["attachments/missing.png"] })).toContain("no image");
  expect(press({ kind: "answers", answers: [other, other] })).toContain("twice");
  const raw = fs.readFileSync(data("answer-presses.jsonl"), "utf8");
  expect(raw).not.toMatch(/private|secret|attachments|png|Good|Merge|missing/);
  const lines = raw.trim().split("\n").map(l => JSON.parse(l));
  expect(lines).toHaveLength(8);
  expect(new Set(lines.map(l => l.press)).size).toBe(4);
  for (const i of [0, 2, 4, 6]) {
    const [start, end] = lines.slice(i, i + 2);
    expect(start.status).toBe("received");
    expect(Date.parse(end.at)).toBeGreaterThanOrEqual(Date.parse(start.at));
    expect(end).toMatchObject({ press: start.press, ids: start.ids, status: i < 4 ? "accepted" : "refused" });
  }
  expect(lines[1].ids).toEqual(["D2"]);
  expect(lines[3].ids).toEqual(["L1", "D1"]);
  expect(lines[5].reason).toBe("invalid answer images");
  expect(lines[7].reason).toBe("an item answered twice");
});

it.each([true, false])("unrelated PM clear and board pair preserve both updates, board first %s", boardFirst => {
  setup();
  expect(press(other)).toBe("");
  if (boardFirst) expect(press(pair)).toBe("");
  expect(answer("D2", "--expect", other.text).status).toBe(0);
  if (!boardFirst) expect(press(pair)).toBe("");
  expect(answer("D1", "Hold").status).toBe(1);
  expect(answer("L1").status).toBe(1);
  expect(answers()).toEqual({ D1: "Merge", L1: "Good" });
  expect(images()).toEqual({ L1: [data("attachments/private.png")] });
  expect(press(other)).toContain("isn't on the queue");
  expect(answers().D2).toBeUndefined();
});

it.each(["words", "images"])("a newer pair survives stale merge cleanup, changed %s", change => {
  setup();
  expect(press(pair)).toBe("");
  const changed = change === "words" ? { kind: "answer", id: "D1", text: "Hold" }
    : { kind: "answer", id: "L1", text: "Good", images: other.images };
  expect(script(`
    const before = mergeAnswers("D1");
    if (press(${JSON.stringify(changed)})) throw Error("press failed");
    try { clearMerged("D1", before.snapshot, ["L1", "D1"]); }
    catch (e) { console.log(e.message); }
  `)).toContain("changed during the merge");
  expect(answers()).toEqual({ D1: change === "words" ? "Hold" : "Merge", L1: "Good" });
  expect(images()).toEqual({ L1: [data(change === "words" ? "attachments/private.png" : "attachments/other.png")] });
  expect(fs.existsSync(data("decided.md"))).toBe(false);
  expect(read(data("decisions.json")).look).toHaveLength(1);
});

it("a stale typed clear cannot discard a newer board answer or its image", () => {
  setup();
  expect(press(other)).toBe("");
  expect(answer("D2", "old").status).toBe(3);
  expect(answer("D2", "--expect", "old").status).toBe(3);
  expect(answers()).toEqual({ D2: other.text });
  expect(images()).toEqual({ D2: [data(other.images[0])] });
});

it("a competing lock times out and an exited writer leaves no stale lock", () => {
  const q = data("decisions.json");
  withAnswerLock(q, () => expect(() => withAnswerLock(q, () => {}, 0.05)).toThrow("lock"));
  const r = spawnSync("node", ["--input-type=module", "-e", `
    import { withAnswerLock } from "${CORE}/answer-lock.mjs";
    withAnswerLock(".ringmaster/decisions.json", () => process.exit(17));
  `], { cwd: repo, env: env() });
  expect(r.status).toBe(17);
  expect(withAnswerLock(q, () => "ok", 0.1)).toBe("ok");
});

it.each([["D1", "L1"], ["L1", "D1"]])("a declined pair can be filed in either order, %s first", (first, second) => {
  setup();
  expect(press(pair)).toBe("");
  expect(press({ kind: "answer", id: "D1", text: "Hold" })).toBe("");
  expect(answer(first).status).toBe(0);
  expect(answer(second).status).toBe(0);
  expect(answers()).toEqual({});
  expect(images()).toEqual({});
});

it.each([other, pair])("records the last successful write on $kind failures", action => {
  for (const [file, status, stage, reason] of [
    ["decisions-answers.json", "refused", undefined, "could not save the answer"],
    ["decisions-answer-images.json", "failed", "answer saved", "could not save answer images"],
    ["bell.jsonl", "failed", "images saved", "could not notify the PM"],
  ] as const) {
    setup();
    // Make exactly one of the three destinations a directory.
    expect(script(`
      import fs from "node:fs";
      import { STATE, DATA } from "${CORE}/paths.mjs";
      const dest = (${file === "bell.jsonl"} ? STATE : DATA) + "/${file}";
      fs.rmSync(dest, { force: true });
      fs.mkdirSync(dest, { recursive: true });
      try { press(${JSON.stringify(action)}); }
      catch { console.log("failed"); }
      finally { fs.rmdirSync(dest); }
    `)).toBe("failed");
    const raw = fs.readFileSync(data("answer-presses.jsonl"), "utf8");
    expect(raw).not.toMatch(/private|secret|attachments|png|Good|Merge|EISDIR/);
    const [start, end] = raw.trim().split("\n").slice(-2).map(l => JSON.parse(l));
    expect(start.status).toBe("received");
    expect(end).toMatchObject({ press: start.press, status, reason });
    expect(end.stage).toBe(stage);
    if (!stage) expect(fs.existsSync(data("decisions-answers.json"))).toBe(false);
    else expect(answers()).toEqual(action.kind === "answer" ? { D2: other.text } : { L1: "Good", D1: "Merge" });
    if (stage === "images saved") expect(Object.keys(images())).toEqual([action.kind === "answer" ? "D2" : "L1"]);
  }
});
