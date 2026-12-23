// T670: an Opus PM answers a Codex pool member between turns. The slot loop is
// simulated, but reply, team, the launcher and its hooks run in the scratch project.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { CORE, data, dir, inbox, read, repo, state, tree, write } from "./helpers/agy-member";
import { cenv, git, hook, hooksRun, run, runs } from "./helpers/codex-member";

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

it("keeps checks classifications out of the saved reply and Codex prompt", () => {
  const text = "T235 fix the failing check";
  const r = spawnSync("node", [CORE + "/reply.mjs", "--back", "--why", "checks", "--branch", branch,
    "eng2", "--class", "regression", text], { cwd: repo, env: cenv(), encoding: "utf8", timeout: 30_000 });
  expect(r.status, r.stderr + r.stdout).toBe(0);
  const prompt = takeAssignment(text).cmd.at(-1);
  const saved = inbox().find(line => line.back);
  expect(saved).toMatchObject({ back: true, branch });
  expect([saved.text, prompt.split("\n").find(line => line.includes(text))]).toEqual([text, text]);
}, 30_000);

it("routes a conflict send-back and a mid-merge answer through team to the same worker", () => {
  for (const root of [tree, repo]) {
    write(root + "/both", root === tree ? "ours\n" : "theirs\n");
    git(root, "add", "both"); git(root, "commit", "-qm", "diverge");
  }
  const head = git(tree, "rev-parse", "HEAD"), main = git(repo, "rev-parse", "main");
  function resume(text: string, mode: string, ...flags: string[]) {
    reply(text, ...flags);
    const a = takeAssignment(text);
    const r = spawnSync(a.cmd[0], a.cmd.slice(1), {
      cwd: a.cwd, env: cenv({ ...a.env, FAKE_MODE: mode }), encoding: "utf8", timeout: 30_000,
    });
    expect(r.status, r.stderr + r.stdout).toBe(0);
  }
  resume("T235 resolve the clash", "question", "--back", "--why", "conflict", "--branch", branch);
  expect(git(tree, "rev-parse", "MERGE_HEAD")).toBe(main);
  resume("Use both. DO: touch both", "done");
  expect(git(tree, "show", "-s", "--format=%P")).toBe(head + " " + main);
  expect(inbox().at(-1).kind).toBe("done");
}, 30_000);

it("resumes an exited Codex worker with the stop words when a question is open", () => {
  // A stop must not fold the held change into its resume prompt.
  expect(card("sendNote(p,id,'pending change')")).toBe("");
  const words = "Stop work on the API.";
  expect(reply(words, "--stop")).toContain("runs on codex and its run had ended");
  takeAssignment(words);
  const line = inbox().find(l => l.stop);
  expect(line).toMatchObject({ stop: true, said: words, branch });
  expect(line).not.toHaveProperty("targets");
}, 30_000);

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

  // The finished fixture now has an unmerged commit, so the PM is reviewing it.
  const count = inbox().length;
  expect(card("sendNote(p,id,'review this')")).toBe("");
  expect(card("thread(p,id).at(-1).status")).toBe("pm");
  expect(inbox()).toHaveLength(count);

  const fix = "T235: cover the empty response";
  reply(fix, "--back", "--why", "review", "--class", "requirement");
  const back = takeAssignment(fix);
  expect(back.cmd.at(-1)).toContain("The PM sends your work back");
  expect(back.cmd.at(-1)).not.toContain(answer);
}, 30_000);

// The launcher stays alive while heavy runs. Only the Codex child (and its
// per-turn run suffix) changes when the PC result comes back.
function liveSlot() {
  const base = state + "/slots/eng2";
  const start = read(base + ".state.json").start;
  write(base + ".pid", process.pid + " " + start);
  write(base + ".run.json", { at: "assignment-1", branch, cwd: tree, sid: "initial", cmd: ["node", CORE + "/codex-member.mjs", "run"], env: { RINGMASTER_PROJECT: repo } });
  write(state + "/codex/eng2.json", { conversation: session, run: process.pid + "-1" });
  fs.rmSync(state + "/codex/eng2.finish.json", { force: true });
  write(data("taken.json"), [{ id: "T235" }]);
}

function card(code: string) {
  const r = spawnSync("node", ["--input-type=module", "-e", `
    import { memberState, sendNote, wakeNotes } from "${CORE}/card-note.mjs";
    import { projectPaths } from "${CORE}/paths.mjs";
    import { pulse } from "${CORE}/board/pulse.mjs";
    import { finishTaken } from "${CORE}/done.mjs";
    import { thread } from "${CORE}/card-chat.mjs";
    const p = projectPaths(process.cwd()), id = "T235";
    console.log(JSON.stringify(${code}));
  `], { cwd: repo, env: cenv(), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout);
}

it("routes a live Codex slot without a Claude transcript and waits for hook acknowledgement", () => {
  liveSlot();
  expect(card("memberState(p,id)")).toMatchObject({ state: "working", onCard: true });
  expect(card("sendNote(p,id,'blue rim')")).toBe("");
  expect(inbox().at(-1)).toMatchObject({ cardNote: true, branch });
  expect(card("thread(p,id).at(-1)")).toMatchObject({ status: "held" });
  expect(fs.existsSync(slot())).toBe(false);
  // Even the first hook in the thread can take a note before a cursor exists.
  fs.rmSync(state + "/member-notes/eng2.json", { force: true });
  expect(receive()).toContain("blue rim");
  expect(receive()).not.toContain("blue rim");
  expect(card("thread(p,id).at(-1)")).toMatchObject({ status: "sent", acknowledgedBy: { session, assignment: "assignment-1" } });
}, 30_000);

function receive(event = "PostToolUse", suffix = 1, sid = session) {
  const o = hook(event, { session_id: sid }, { RINGMASTER_CODEX_RUN: process.pid + "-" + suffix });
  return o?.hookSpecificOutput?.additionalContext ?? o?.reason ?? "";
}

it("keeps a PC wait busy and delivers once on the next turn of that assignment", () => {
  liveSlot();
  write(data("team-status.json"), { people: [{ who: "eng2", tree }] });
  write(state + "/codex/eng2.json", { conversation: session, run: process.pid + "-1", event: "Stop" });
  const live = card("(await pulse(p)).sessions.eng2");
  expect(live.status).toBe("busy");
  expect(live).not.toHaveProperty("tokens");
  expect(card("sendNote(p,id,'while waiting')")).toBe("");
  expect(receive("SessionStart", 2)).toContain("while waiting");
  expect(receive("PostToolUse", 2)).not.toContain("while waiting");
}, 30_000);

it("holds through an open question until the PM resumes that thread", () => {
  expect(card("sendNote(p,id,'with answer')")).toBe("");
  expect(fs.existsSync(slot())).toBe(false);
  reply(answer);
  const a = takeAssignment(answer);
  expect(a.cmd.at(-1)).not.toContain("with answer");
  expect(card("thread(p,id).at(-1).status")).toBe("held");
  liveSlot();
  write(state + "/slots/eng2.run.json", a);
  expect(receive("SessionStart", 2)).toContain("with answer");
  expect(receive("PostToolUse", 2)).not.toContain("with answer");
}, 30_000);

it("wakes an exited thread and leaves the note pending until the resume hook", () => {
  reply(answer);
  takeAssignment(answer);
  expect(card("memberState(p,id).state")).toBe("exited");
  expect(card("sendNote(p,id,'after exit')")).toBe("");
  expect(card("wakeNotes(p,id)")).toBe("");
  const a = takeAssignment("pending designer notes");
  expect(card("thread(p,id).at(-1).status")).toBe("held");
  liveSlot();
  write(state + "/slots/eng2.run.json", a);
  expect(receive("SessionStart", 2)).toContain("after exit");
  expect(card("thread(p,id).at(-1)")).toMatchObject({ status: "sent", via: "wake" });
}, 30_000);

it("keeps the note pending across wrong project, branch, assignment, launcher and thread hooks", () => {
  liveSlot();
  expect(card("sendNote(p,id,'only this slot')")).toBe("");
  const file = state + "/slots/eng2.run.json", a = read(file);
  for (const change of [{ env: { RINGMASTER_PROJECT: repo + "-other" } }, { branch: "feature/t99-y" }, { at: "assignment-2" }]) {
    write(file, { ...a, ...change });
    expect(receive()).not.toContain("only this slot");
  }
  write(file, a);
  expect(receive("PostToolUse", 1, "wrong-thread")).not.toContain("only this slot");
  write(state + "/slots/eng2.pid", "1 stale");
  expect(receive()).not.toContain("only this slot");
  expect(card("thread(p,id).at(-1).status")).toBe("held");
}, 30_000);

it("does not resume or pass a late answer to a reused slot even with the old branch named", () => {
  const file = state + "/sessions.json", reg = read(file);
  const late = (...flags: string[]) => {
    const r = spawnSync("node", [CORE + "/reply.mjs", ...flags, "eng2", answer], { cwd: repo, env: cenv(), encoding: "utf8" });
    expect(r.stderr).toContain("assignment changed");
    expect(r.status).toBe(1);
    expect(fs.existsSync(slot())).toBe(false);
    expect(inbox()).toHaveLength(1);
  };
  // The new worker has been assigned but has not yet recorded a conversation.
  write(state + "/slots/eng2.run.json", { branch, cwd: tree, sid: "new", cmd: ["node", CORE + "/codex-member.mjs", "run"] });
  late();
  fs.rmSync(state + "/slots/eng2.run.json");
  reg.members[0].branch = "feature/t99-y";
  write(file, reg);
  late();
  reg.last.eng2 = { ...reg.last.eng2, branch: reg.members[0].branch, session: "thread-other", task: "tasks/T99-y.md" };
  write(file, reg);
  late("--branch", branch);
  late();
  expect(card("sendNote(p,id,'for the old thread')")).toBe("");
  expect(card("thread(p,id).at(-1).status")).toBe("held");
  expect(fs.existsSync(slot())).toBe(false);
}, 30_000);

it("queues a note between thread registration and the first hook", () => {
  liveSlot();
  const reg = read(state + "/sessions.json");
  reg.last.eng2.run = process.pid + "-1";
  write(state + "/sessions.json", reg);
  fs.rmSync(state + "/codex/eng2.json");
  expect(card("sendNote(p,id,'early note')")).toBe("");
  expect(receive("SessionStart")).toContain("early note");
  expect(receive()).not.toContain("early note");
}, 30_000);

it("delivers a note caught at finish on a resume of the same thread", () => {
  liveSlot();
  write(state + "/codex/eng2.finish.json", { run: process.pid + "-1" });
  expect(card("sendNote(p,id,'late note')")).toBe("");
  expect(receive()).not.toContain("late note");
  const file = state + "/slots/eng2.run.json", a = read(file);
  write(file, { ...a, at: "next", sid: session, cmd: [...a.cmd, "--conversation", session] });
  expect(receive("SessionStart", 2)).toContain("late note");
  expect(receive("PostToolUse", 2)).not.toContain("late note");
}, 30_000);

it("leaves undelivered notes on the card with an explanation at merge", () => {
  liveSlot();
  expect(card("sendNote(p,id,'too late')")).toBe("");
  expect(card("finishTaken([id],'merge')")).toEqual(["T235"]);
  expect(card("thread(p,id)")).toMatchObject([{ status: "card", text: "too late" }, { text: expect.stringContaining("merged") }]);
  expect(receive()).not.toContain("too late");
}, 30_000);

it("accepts the answer after Wake refreshed the same thread's timestamp", () => {
  expect(card("sendNote(p,id,'wake up')")).toBe("");
  expect(card("wakeNotes(p,id)")).toBe("");
  takeAssignment("pending designer notes");
  const reg = read(state + "/sessions.json");
  reg.last.eng2.at = Date.now();
  write(state + "/sessions.json", reg);
  reply(answer);
  takeAssignment(answer);
}, 30_000);

it("records an answer to a refused start without resuming the previous worker", () => {
  write(dir + "/limits.json", { primary: { usedPercent: 100, windowDurationMins: 300 } });
  expect(run(["--", "Start."]).status).toBe(5);
  const reg = read(state + "/sessions.json");
  reg.last.eng2.branch = "feature/t99-old";
  write(state + "/sessions.json", reg);
  expect(reply(answer)).toContain("Recorded");
  expect(inbox().at(-1)).toMatchObject({ branch, text: answer });
  expect(fs.existsSync(slot())).toBe(false);
}, 30_000);
