// T670: an Opus PM answers a Codex pool member between turns. The slot loop is
// simulated, but reply, team, the launcher and its hooks run in the scratch project.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { CORE, data, dir, inbox, read, repo, state, tree, write } from "./helpers/agy-member";
import { cenv, hooksRun, run, runs } from "./helpers/codex-member";

const pm = { harness: "claude", model: "opus" };
const branch = "feature/t235-x", task = "tasks/T235-x.md";
// Distinct from the launcher's Astra / medium defaults so falling back is visible.
const model = "gpt-5.4", effort = "high", session = "thread-new";
const slot = () => state + "/slots/eng2.json";
const answer = "Use the v2 API. DO: touch api.txt";

beforeEach(() => {
  write(data("settings.json"), { pm, workerHarness: "codex" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(state + "/sessions.json", { members: [{ name: "eng2", unit: "u", tree, slot: true, started: 1 }] });
  const first = run(["--model", model, "--effort", effort, "--", "Ask which API to use."], { FAKE_MODE: "question" });
  expect(first.status, first.stderr + first.stdout).toBe(0);
  expect(read(state + "/sessions.json").last.eng2).toMatchObject({ agent: "codex", session, branch, task, model, effort });
  expect(inbox()).toMatchObject([{ kind: "question", text: "Which API?", branch }]);

  // As in codex-member.test.ts, the test process stands in for a free slot loop.
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(state + "/slots/eng2.state.json", { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
});

function reply(text: string, ...flags: string[]) {
  const r = spawnSync("node", [CORE + "/reply.mjs", ...flags, "eng2", text], { cwd: repo, env: cenv(), encoding: "utf8", timeout: 30_000 });
  expect(r.status, r.stderr + r.stdout).toBe(0);
  return r.stdout;
}

function takeAssignment(text: string) {
  const a = read(slot());
  fs.rmSync(slot());
  expect(a).toMatchObject({ cwd: tree, branch, brief: task, sid: session, model });
  expect(a.cmd).toEqual(["node", CORE + "/codex-member.mjs", "run", "--name", "eng2", "--branch", branch,
    "--task", task, "--core", CORE, "--conversation", session, "--model", model, "--effort", effort, "--", expect.stringContaining(text)]);
  expect(a.cmd.at(-1).split(text)).toHaveLength(2);
  return a;
}

it("assigns one resume for the open question and only records a second plain reply", () => {
  reply(answer);
  takeAssignment(answer);
  expect(inbox().filter(l => l.kind === "answer")).toMatchObject([{ text: answer, branch }]);
  // No pending assignment or done line to prevent a second launch.
  expect(reply("One more note")).toContain("has no question or blocker open");
  expect(inbox().at(-1)).toMatchObject({ kind: "answer", text: "One more note", branch });
  expect(fs.existsSync(slot())).toBe(false);
}, 30_000);

it("keeps the recorded Codex worker after the project switches to Claude, including a review send-back", () => {
  write(data("settings.json"), { pm, workerHarness: "claude" });
  reply(answer);
  const a = takeAssignment(answer);
  const resumed = spawnSync(a.cmd[0], a.cmd.slice(1), {
    cwd: a.cwd, env: cenv({ ...a.env, FAKE_MODE: "done" }), encoding: "utf8", timeout: 30_000,
  });
  expect(resumed.status, resumed.stderr + resumed.stdout).toBe(0);
  expect(runs()).toHaveLength(2);
  const { args } = runs()[1];
  expect(args.slice(0, 2)).toEqual(["exec", "resume"]);
  expect(args.slice(-2)).toEqual([session, "-"]);
  expect(args[args.indexOf("-m") + 1]).toBe(model);
  expect(args).toContain(`model_reasoning_effort="${effort}"`);
  const context = hooksRun().map(h => h.o.hookSpecificOutput?.additionalContext).join("\n");
  expect(context.split(answer)).toHaveLength(2);
  expect(inbox().at(-1)).toMatchObject({ kind: "done", branch });

  const fix = "T235: cover the empty response";
  reply(fix, "--back", "--why", "review");
  const back = takeAssignment(fix);
  expect(back.cmd.at(-1)).toContain("The PM sends your work back");
  expect(back.cmd.at(-1)).not.toContain(answer);
}, 30_000);
