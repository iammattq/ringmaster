import { commandKeys, readEvent, unguardedWhy, verifyRedactions } from "../core/codex-member.mjs";
import fs from "node:fs";
import { expect, it } from "vitest";
import { data, inbox, lines, state, say as reply, tree } from "./helpers/agy-member";
import { codex, fakePc, hook, run as launch } from "./helpers/codex-member";

const branch = "feature/t235-x";
const job = "ringmaster heavy t235 --kind suite --on pc sh job.sh";
const ask = "report.sh question 'Which API?'";
function shell(command: string, run = "876511-1797269994058") {
  return hook("PreToolUse", { tool_name: "Bash", tool_input: { command } }, {
    RINGMASTER_CODEX_RUN: run, RINGMASTER_CODEX_TREE: fs.realpathSync(tree),
  }).hookSpecificOutput.permissionDecisionReason;
}

it("holds only until a real answer on this branch, then holds again for a new question", () => {
  expect(shell(ask)).toContain("went to the PM");
  reply("answer", "note", { branch, cardNote: true });
  reply("answer", "merge", { branch, notice: "rebase" });
  reply("answer", "elsewhere", { branch: "feature/t999-other" });
  expect(shell(job)).toContain("You reported question");
  reply("answer", "yes", { branch });
  expect(shell(job)).toContain("PC job recorded");
  expect(shell(ask)).toContain("went to the PM");
  expect(shell(job)).toContain("You reported question");
});

it("accepts a job on resume after the answer", () => {
  shell(ask, "1068287-1797271168366");
  reply("answer", "yes", { branch });
  hook("PostToolUse", { tool_name: "Bash", tool_input: { command: "ls" } });
  expect(shell(job, "1075291-1797271208158")).toContain("PC job recorded");
  // A new run ID alone always passed PreToolUse. Stop also needs the stale
  // question released to hand the request to the launcher without a retry.
  expect(hook("Stop", {}, {
    RINGMASTER_CODEX_RUN: "1075291-1797271208158", RINGMASTER_CODEX_SEEN: "2",
    RINGMASTER_CODEX_SINCE: new Date(Date.now() - 5000).toISOString(),
  })).toEqual({});
});

function answerDuringFirstTurn() {
  const answer = JSON.stringify({ kind: "answer", branch, text: "yes", at: new Date().toISOString() });
  fs.writeFileSync(codex, fs.readFileSync(codex, "utf8").replace('shell("git status");',
    `if (!resumed) {
      shell(${JSON.stringify(ask)});
      fs.appendFileSync(${JSON.stringify(data("inbox/eng2.jsonl"))}, ${JSON.stringify(answer + "\n")});
    }`));
}

it("dispatches the live turn's request and resumes to finish", () => {
  answerDuringFirstTurn();
  const result = launch(["--", "DO: touch worked.txt"], {
    ...fakePc(), FAKE_MODE: "heavy", FAKE_FILES: "worked.txt", FAKE_HEAVY: "ringmaster heavy t235 --kind suite --on pc cat worked.txt",
  });
  expect(result.status, result.stderr).toBe(0);
  expect(lines(state + "/codex/eng2.log").filter(l => l.event === "heavy").map(l => l.code)).toEqual([0]);
  expect(inbox().map(l => l.kind)).toEqual(["question", "answer", "done"]);
});

it("reports unfinished work once when the PM already answered in the live turn", () => {
  answerDuringFirstTurn();
  const result = launch(["--", "DO: touch left.txt"]);
  expect(result.status, result.stderr).toBe(0);
  expect(inbox().map(l => l.kind)).toEqual(["question", "answer", "blocked"]);
  expect(inbox().at(-1).text).toMatch(/T235.*run ended without done/);
});

// Reduced from the two T735 rollout commands and their real CLI --json
// replays. The display loses part of each token expression, including quotes.
it.each([
  ["t735-bench-reboot", 'randomBytes(12).toString("hex")', '[REDACTED_SECRET]"hex\\")'],
  ["t516-bench-later", 'expect.stringMatching(/^[a-f0-9]{24}$/)', `[REDACTED_SECRET]"'^[a-f0-9]{24}$/)`],
])("requires the exact execution and hook record for %s", (file, expression, masked) => {
  const prefix = `python3 - <<'PY'\np='test/${file}.test.ts'\ns=open(p).read()\n# token: `;
  const cmd = prefix + expression + "\nPY";
  const shown = `/usr/bin/bash -lc "${prefix}${masked}\nPY"`;
  const result = readEvent(JSON.stringify({ type: "item.started", item: {
    type: "command_execution", id: "item_2", command: shown,
  } }), { id: "thread" });
  const allow = { decision: "allow", tool: "Bash", key: commandKeys(cmd).at(-1), turn: "turn", use: "exec-1" };
  const record = JSON.stringify({ type: "event_msg", payload: {
    type: "item_completed", thread_id: "thread", turn_id: "turn",
    item: { type: "CommandExecution", id: "exec-1", command: ["/usr/bin/bash", "-lc", cmd] },
  } });
  for (const change of [{ decision: "deny" }, { key: "different" }, { turn: "previous" }, { use: "unused" }]) {
    expect(verifyRedactions(result, [{ ...allow, ...change }], record)).toBe(false);
  }
  expect(verifyRedactions(result, [allow], "")).toBe(false);
  expect(unguardedWhy(result, [allow])).toContain("never allowed");
  expect(verifyRedactions(result, [allow], record)).toBe(true);
  expect(unguardedWhy(result, [allow])).toBe("");
  readEvent(JSON.stringify({ type: "item.started", item: {
    type: "command_execution", id: "item_3", command: shown,
  } }), result);
  expect(verifyRedactions(result, [allow], record + "\n" + record)).toBe(false);
  expect(unguardedWhy(result, [allow])).toContain("never allowed");
});

it("stops a masked call with no execution record even with an unused allow", () => {
  const result = launch(["--", "Go."], {
    FAKE_MODE: "item",
    FAKE_PRE: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status" }, turn_id: "turn", tool_use_id: "unused" }),
    FAKE_ITEM: JSON.stringify({ type: "command_execution", command: "/bin/bash -lc 'echo [REDACTED_SECRET]'" }),
  });
  expect(result.status).toBe(12);
  expect(inbox().at(-1).text).toContain("never allowed");
});

// Run the real hook and launcher around the stand-in's two event streams.
// Leave the process alive after completion so a missing proof must time out.
it.each([
  { runtime: 0, lag: 0, status: 0 },
  { runtime: 100, lag: 150, status: 0 },
  { runtime: 1500, lag: 150, status: 0 },
  { runtime: 100, lag: 1800, status: 12 },
])("masked command running $runtime ms with rollout lag $lag ms exits $status", ({ runtime, lag, status }) => {
  fs.writeFileSync(codex, fs.readFileSync(codex, "utf8").replace('shell("git status");', `
    const wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const command = "echo 'token: randomBytes(12)'";
    call("PreToolUse", { tool_name: "Bash", tool_input: { command }, turn_id: "turn", tool_use_id: "exec-1" });
    const masked = { id: "item_2", type: "command_execution", command: "/bin/bash -lc 'echo token: [REDACTED_SECRET]'" };
    out({ type: "item.started", item: masked });
    wait(${runtime});
    out({ type: "item.completed", item: masked });
    wait(${lag});
    fs.appendFileSync(D + "/rollout.jsonl", JSON.stringify({ type: "event_msg", payload: {
      type: "item_completed", thread_id: conv, turn_id: "turn",
      item: { type: "CommandExecution", id: "exec-1", command: ["/bin/bash", "-lc", command] },
    } }) + "\\n");
  `));
  const result = launch(["--", "Go."], { FAKE_MODE: "question" });
  expect(result.status, result.stderr).toBe(status);
  expect(inbox().map(l => l.kind)).toEqual(status === 0 ? ["question"] : ["blocked"]);
});
