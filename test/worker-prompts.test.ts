// Capture what reaches each worker without starting a model. A free slot accepts
// the real assignments. Claude gets shell results inline, Codex gets another turn.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { CODEX_NOTE } from "../core/codex-member.mjs";
import { CORE, data, dir, inbox, read, repo, say, state, tree, write } from "./helpers/agy-member";
import { cenv, fakePc, hooksRun, runs } from "./helpers/codex-member";

const branch = "feature/t235-x", task = "tasks/T235-x.md";
const answer = "Use v2. DO: touch api.txt", fix = "Handle empty. DO: touch empty.txt";
const defaults = (workerHarness: string) => write(data("settings.json"), { pm: { harness: "claude", model: "opus" }, workerHarness });

beforeEach(() => {
  write(data(task), "# T235: x\nTarget: x\nDone = x\nStop if: y\nSettled: y\n");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  // Git 2.54+ runs team's configured pre-push hook even when the Codex launcher
  // disables file hooks. Install just that entry point so worker paths stay at CORE.
  fs.mkdirSync(dir + "/h/current/core", { recursive: true });
  fs.symlinkSync(CORE + "/pre-push.mjs", dir + "/h/current/core/pre-push.mjs");
  write(state + "/sessions.json", { members: [{ name: "eng2", unit: "u", tree, slot: true, started: 1 }] });
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(state + "/slots/eng2.state.json", { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
});

function invoke(cmd: string[], extra = {}, input = "", cwd = tree) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd, env: cenv(extra), input, encoding: "utf8", timeout: 30_000 });
  expect(r.status, r.stderr + r.stdout).toBe(0);
  return r.stdout;
}
function take() {
  const slot = state + "/slots/eng2.json";
  const assignment = read(slot);
  fs.rmSync(slot);
  return assignment;
}
function start(agent: string, extra = {}) {
  defaults(agent);
  invoke(["bash", CORE + "/team.sh", "eng2", branch, task], extra, "", repo);
  return take();
}
function reply(text: string, ...flags: string[]) {
  invoke(["node", CORE + "/reply.mjs", ...flags, "eng2", text], {}, "", repo);
}
function capture(label: string, text: string) {
  if (process.env.SHOW_WORKER_PROMPTS) console.log(label, text.replaceAll(dir, "<tmp>"));
  return text;
}

it("keeps Claude on a Claude conversation when the default becomes Codex", () => {
  const a = start("claude");
  expect(a.cmd[0]).toBe("claude");
  expect(capture("Claude start", a.cmd.at(-1))).toContain("message the PM");
  defaults("codex");
  const hook = () => invoke(["node", CORE + "/member-notes.mjs"], {}, JSON.stringify({ session_id: a.sid, hook_event_name: "PostToolUse" }));
  hook();
  say("question", "Which API?", { branch });
  reply(answer);
  expect(capture("Claude answer", JSON.parse(hook()).hookSpecificOutput.additionalContext)).toContain(answer);
  expect(hook()).toBe("");
  const result = invoke(["node", CORE + "/heavy.mjs", "t235", "--kind", "suite", "--on", "pc", "echo", "PC passed"], fakePc());
  expect(capture("Claude PC", result)).toContain("PC passed");
  say("done", "T235 done", { branch });
  reply(fix, "--back", "--why", "review", "--class", "requirement");
  const back = take();
  expect(back.cmd.slice(0, 3)).toEqual(["claude", "--resume", a.sid]);
  const prompt = capture("Claude back", back.cmd.at(-1));
  expect(prompt).toContain(fix);
  expect(prompt).toContain("report.sh done and message the PM");
  expect(prompt).not.toContain("codex-finish");
}, 45_000);

it("returns the answer, PC result and review to the original Codex thread after a default change", () => {
  const a = start("codex");
  expect(a.cmd[1]).toBe(CORE + "/codex-member.mjs");
  invoke(a.cmd, { ...a.env, FAKE_MODE: "question" });
  defaults("claude");
  reply(answer);
  const resumed = take();
  invoke(resumed.cmd, { ...resumed.env, ...fakePc(), FAKE_MODE: "heavy", FAKE_FILES: "api.txt",
    FAKE_HEAVY: "ringmaster heavy t235 --kind suite --on pc echo 'PC passed'" });
  expect(inbox().at(-1)).toMatchObject({ kind: "done", branch });
  reply(fix, "--back", "--why", "review", "--class", "requirement");
  const back = take();
  expect(back.cmd[1]).toBe(CORE + "/codex-member.mjs");
  invoke(back.cmd, { ...back.env, FAKE_MODE: "done" });
  expect(runs().map(r => r.args.at(-2)).slice(1)).toEqual(["thread-new", "thread-new", "thread-new"]);
  const prompts = hooksRun().map(h => h.o.hookSpecificOutput?.additionalContext).filter(t => t?.includes("Ringmaster: your branch"));
  expect(prompts).toHaveLength(4);
  prompts.forEach((p, i) => capture(["Codex start", "Codex answer", "Codex PC", "Codex back"][i], p));
  for (const prompt of prompts) {
    expect(prompt).toContain(CODEX_NOTE);
    expect(prompt.split("codex-finish <<'FINISH'")).toHaveLength(2);
    expect(prompt).toContain("ringmaster heavy <label> --kind suite --on pc");
    expect(prompt).not.toMatch(/report(\.sh)? done|message the PM|fix, commit|ringmaster laptop/);
  }
  expect(prompts[1]).toContain(answer);
  expect(prompts[2]).toContain("PC passed");
  expect(prompts[3]).toContain(fix);
  expect(prompts[3]).toContain("update the report in codex-finish");
  for (const note of [answer, fix]) expect(prompts.join("\n").split(note)).toHaveLength(2);

  reply("One more case", "--wake", "--branch", branch);
  const wake = take();
  expect(wake.cmd[1]).toBe(CORE + "/codex-member.mjs");
  expect(wake.cmd.at(-1)).toContain("One more case");
  expect(wake.cmd.at(-1)).not.toMatch(/report(\.sh)? done|message the PM/);
}, 60_000);

it("keeps Gemini's own report command without a Claude message", () => {
  const a = start("agy");
  expect(a.cmd[1]).toBe(CORE + "/agy-member.mjs");
  expect(a.cmd.at(-1)).toContain("report.sh done");
  expect(a.cmd.at(-1)).not.toMatch(/message the PM|codex-finish/);
});

it("gives a small Codex fix a short report and a harness commit", () => {
  write(data("taken.json"), [{ id: "T235", text: "x", at: "t", tier: "S" }]);
  write(data(task), "# T235: x\nDone = x\nTouches: api.txt\n");
  const prompt = start("codex").cmd.at(-1);
  expect(prompt).toContain("codex-finish subject");
  expect(prompt).not.toMatch(/ringmaster laptop|message the PM|report.sh done|one commit per fix/);
});

it("checks the uncommitted worktree on the Codex self-check side", () => {
  write(data("taken.json"), [{ id: "T235", text: "x", at: "t", tier: "L" }]);
  const a = start("codex", { SIDE: "check", PICK_WHY: "exercise the self-check prompt" });
  expect(a.cmd.at(-1)).toContain("Self-check before codex-finish: check every Done = line in your worktree");
});

// T674: start at each creation path and inspect the command delivered to the live slot.
for (const source of ["New task", "Make a task", "CLI"]) {
  it.each(["codex", "inherited", "sonnet", "unavailable"])(source + " assigns %s to the right worker", async choice => {
    const pick = choice === "codex" ? { agent: "codex" }
      : choice === "sonnet" ? { agent: "claude", model: "sonnet" } : {};
    defaults(source === "CLI" ? (choice === "sonnet" ? "claude" : "codex") : (choice === "codex" ? "pm" : "codex"));
    write(data("categories.json"), [{ name: "feature", meaning: "new behavior" }]);
    const next = (...args: string[]) => invoke(["node", CORE + "/next.mjs", ...args], { RINGMASTER_PM: "1" }, "", repo);
    if (source === "CLI") {
      // A model-only CLI card also covers old Sonnet cards without an agent.
      next("add", "Build this", ...(choice === "codex" ? ["--agent", "codex"] : choice === "sonnet" ? ["--model", "sonnet"] : []));
    } else {
      const { apply, setAskerStarter } = await import("../core/board/actions.mjs");
      if (source === "New task") {
        expect(apply(repo, { kind: "task", text: "Build this", ...pick }, { designer: true })).toBe("");
      } else {
        const { settleIdeas } = await import("../core/board/questions.mjs");
        const { projectPaths } = await import("../core/paths.mjs");
        setAskerStarter(() => {});
        try {
          expect(apply(repo, { kind: "question", text: "Feature", brainstorm: true })).toBe("");
          const answers = { Q1: { at: new Date().toISOString(), text: "Build this" } };
          write(data("question-answers.json"), answers);
          const make = { kind: "question", makeTask: "Q1" };
          expect(apply(repo, { ...make, model: "fable" }, { designer: true })).toMatch(/Fable/);
          expect(apply(repo, { ...make, model: "sonnet" })).toMatch(/designer/);
          expect(apply(repo, { ...make, ...pick }, { designer: true })).toBe("");
          write(data("question-answers.json"), { ...answers, Q2: { at: new Date().toISOString(), text: "Build this" } });
          settleIdeas(projectPaths(repo));
        } finally { setAskerStarter(null); }
      }
    }
    const [card] = read(data("next.json"));
    expect(card.agentBy).toBe(source !== "CLI" && pick.agent ? "designer" : undefined);
    if (choice === "inherited") expect(card.agent ?? card.model ?? card.effort).toBeUndefined();
    next("category", card.id, "feature");
    next("take", card.id, "--as", "T235", "--tier", "L");
    if (source === "Make a task") {
      expect(read(data("taken.json"))[0].question).toBe("Q1");
      expect(read(data("questions.json"))[0].tasks).toContain(card.id);
    }
    if (choice === "unavailable") {
      const r = spawnSync("bash", [CORE + "/team.sh", "eng2", branch, task], {
        cwd: repo, encoding: "utf8", env: cenv({ CODEX_BIN: dir + "/missing-codex" }),
      });
      expect(r.status, r.stderr).toBe(2);
      expect(r.stderr).toMatch(/codex is unavailable.*Install codex.*choose another worker/);
      expect(fs.existsSync(state + "/slots/eng2.json")).toBe(false);
      return;
    }
    invoke(["bash", CORE + "/team.sh", "eng2", branch, task], {}, "", repo);
    const { cmd } = take();
    if (choice === "sonnet") {
      expect(cmd[0]).toBe("claude");
      expect(cmd.slice(cmd.indexOf("--model"), cmd.indexOf("--model") + 2)).toEqual(["--model", "sonnet"]);
    } else expect(cmd.slice(0, 3)).toEqual(["node", CORE + "/codex-member.mjs", "run"]);
  }, 30_000);
}
