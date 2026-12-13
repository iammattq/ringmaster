import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { beforeEach, expect, it } from "vitest";
import { stripTypeScriptTypes } from "node:module";
import { CORE, data, dir, env, git, read, repo, state, write } from "./helpers/harness";

// The plugin generates its own tsconfig only in the doorbell test runner.
const hook = stripTypeScriptTypes(fs.readFileSync(CORE + "/../doorbell/hooks/routine.ts", "utf8"));
const { checkinDue, routineResume } = await import("data:text/javascript;base64," + Buffer.from(hook).toString("base64"));

const kick = () => state + "/checkin-kick.json";
const inbox = (name: string) => data("inbox/" + name + ".jsonl");
const done = (name: string, text: string, codex = true) =>
  promisify(execFile)("bash", [CORE + "/report.sh", "done", text], {
    cwd: repo, env: env({ REPORT_NAME: name, RINGMASTER_CODEX_NAME: codex ? name : "" }),
  });
const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { cwd: repo, env: env(), encoding: "utf8" });

// The doorbell calls checkinDue only at idle. Advance its clock between idle polls
// and run the real check-in against the same scratch project as report.sh.
let now: number, calls: number;
const engine = {
  clock: { now: async () => now },
  state: { get: async () => ({}) },
  fs: { read: async (f: string) => fs.promises.readFile(f, "utf8") },
  process: { run: async () => { calls++; return { exitCode: 0, stdout: ring() }; } },
};
const idle = () => checkinDue(engine, { kick: kick(), project: repo });
beforeEach(async () => {
  now = 240_000;
  calls = 0;
  ring();
  await routineResume(engine);
  expect(await idle()).toBe("");
});

it("asks once for this project's Codex done and again after a correction, without a bell", async () => {
  for (const text of ["T7 landed", "T7 corrected"]) {
    await done("eng1", text);
    const last = JSON.parse(fs.readFileSync(inbox("eng1"), "utf8").trim().split("\n").at(-1)!);
    expect(last).toMatchObject({ kind: "done", text });
    expect(Date.parse(read(kick()).at)).toBeGreaterThanOrEqual(Date.parse(last.at));
    expect(await idle()).toContain("eng1 done: " + text);
    expect(await idle()).toBe("");
  }
  expect(calls).toBe(2);
  expect(fs.existsSync(state + "/bell.jsonl")).toBe(false);
  const other = dir + "/other";
  write(other + "/.ringmaster/config.json", { name: "other", dataDir: ".ringmaster" });
  const previous = read(kick());
  await promisify(execFile)("bash", [CORE + "/report.sh", "done", "T9 landed"], {
    cwd: other, env: env({ RINGMASTER_PROJECT: other, RINGMASTER_STATE: dir + "/other-state",
      REPORT_NAME: "eng2", RINGMASTER_CODEX_NAME: "eng2" }),
  });
  expect(read(dir + "/other-state/checkin-kick.json").why).toContain("eng2");
  expect(read(kick())).toEqual(previous);
  expect(await idle()).toBe("");
});

it("coalesces two finishes while busy and a repeated request shows neither card again", async () => {
  await Promise.all([done("eng1", "T7 landed"), done("eng2", "T8 landed")]);
  now += 60_000;
  const prompt = await idle();
  expect(prompt.match(/eng1 done: T7 landed/g)).toHaveLength(1);
  expect(prompt.match(/eng2 done: T8 landed/g)).toHaveLength(1);
  expect(calls).toBe(1);
  write(kick(), { at: new Date(Date.parse(read(kick()).at) + 1).toISOString() });
  expect(await idle()).toBe("");
  expect(calls).toBe(2);
});

it("leaves Claude done to SendMessage", async () => {
  expect((await done("eng1", "T7 landed", false)).stdout).toContain("SendMessage");
  expect(fs.existsSync(kick())).toBe(false);
});

it("never asks after a refusal or failed append", async () => {
  git("init", "-q", "-b", "t7-the-thing");
  write(data("tasks/T7-the-thing.md"), "# T7: the thing\n\nDone = it works.\n");
  await expect(done("eng1", "T7 landed")).rejects.toMatchObject({ stderr: expect.stringContaining("no report") });
  expect(fs.existsSync(kick())).toBe(false);
  fs.unlinkSync(data("tasks/T7-the-thing.md"));
  fs.mkdirSync(inbox("eng1"), { recursive: true });
  await expect(done("eng1", "T7 landed")).rejects.toMatchObject({ stderr: expect.stringContaining("EISDIR") });
  expect(fs.existsSync(kick())).toBe(false);
});

it("preserves the done for the next timer slot when the kick cannot be written", async () => {
  fs.mkdirSync(kick(), { recursive: true });
  expect((await done("eng1", "T7 landed")).stderr).toContain("check-in request failed");
  expect(await idle()).toBe("");
  now += 600_000;
  expect(await idle()).toContain("eng1 done: T7 landed");
});
