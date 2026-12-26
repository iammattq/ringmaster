// T588: a PM reviewer sub-agent's hand-back saved by itself to <tasks>/reports/<ID>-review.md (core/review-save.mjs),
// from tool-guard's SubagentStop branch.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentTranscript, appendReview, cardOf, reviewOf, saveReview, transcriptEnd } from "../core/review-save.mjs";
import { CORE, PM, data, dir, env, state } from "./helpers/harness";

const tmps: string[] = [];
afterEach(() => { for (const t of tmps.splice(0)) fs.rmSync(t, { recursive: true, force: true }); });
const scratch = () => { const t = fs.mkdtempSync(path.join(os.tmpdir(), "t588-")); tmps.push(t); return t; };

/** A sub-agent transcript shaped as Claude Code 2.1.330 writes it: the prompt, a text reply, a tool call, then the
 *  hand-back as a SubagentHandback tool call; and its .meta.json. */
function subagent(file: string, prompt: string, handback = "PASS at abc1234.\n\nMinors: none.", meta: Record<string, unknown> = { agentType: "reviewer", description: "Review T42 round 1", model: "sonnet" }) {
  const lines = [
    { parentUuid: null, isSidechain: true, agentId: "a1", type: "user", message: { role: "user", content: prompt } },
    { isSidechain: true, agentId: "a1", type: "assistant", message: { model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "Reading the diff." }] } },
    { isSidechain: true, agentId: "a1", type: "assistant", message: { model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "git diff" } }] } },
    { isSidechain: true, agentId: "a1", type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "diff" }] } },
    { type: "api-request" },
    { isSidechain: true, agentId: "a1", type: "assistant", message: { model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "tool_use", id: "t2", name: "SubagentHandback", input: { message: handback } }] } },
    { isSidechain: true, agentId: "a1", type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: "ok" }] } },
  ];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  fs.writeFileSync(file.replace(/\.jsonl$/, ".meta.json"), JSON.stringify(meta));
  return file;
}
const stop = (extra: Record<string, unknown>) => ({ session_id: "s1", transcript_path: "/nowhere/s1.jsonl", cwd: "/x", permission_mode: "auto", hook_event_name: "SubagentStop", stop_hook_active: false, agent_id: "a1", agent_type: "reviewer", agent_transcript_path: "", last_assistant_message: undefined, background_tasks: [], session_crons: [], ...extra });
const NOW = new Date(2026, 11, 11, 9, 5);

describe("review-save", () => {
  it("takes the card from a brief path first, then a report path, else the first T<n>; none is null", () => {
    expect(cardOf("Recheck T7. Brief: /p/private/tasks/T42-review-autosave.md, report reports/T43.md")).toBe("T42");
    expect(cardOf("After T7: read private/tasks/reports/T592.md and the diff")).toBe("T592");
    expect(cardOf("Read private/tasks/reports/T592-review.md for the defects")).toBe("T592");
    expect(cardOf("Recheck T592 round 2, see T7")).toBe("T592");
    expect(cardOf("Review the release notes")).toBeNull();
  });

  it("is saved under what the description names, a card before a version, else under a brief or report path in the prompt (T1054)", () => {
    const brief = "Brief: private/tasks/T42-review-autosave.md";
    expect(reviewOf("Recheck T1029 send-back fixes", brief)).toBe("T1029");
    expect(reviewOf("Read T1044's question for v0.79.0", brief)).toBe("T1044");
    // v0.79.0's review, saved as T1036's: a card its prompt named
    expect(reviewOf("PM review of v0.79.0", brief + " and T1036")).toBe("v0.79.0");
    expect(reviewOf("Review the branch", brief)).toBe("T42");
    expect(reviewOf(undefined, "Read private/tasks/reports/T592.md")).toBe("T592");
    // D-rev079's, saved as T1049's
    expect(reviewOf("Read question D-rev079", "The cards T1049 and T1050 came first.")).toBeNull();
    expect(reviewOf()).toBeNull();
  });

  it("is saved as a version's PM review only when the description says it is one (T1054 review 1; the PM's real descriptions)", () => {
    for (const d of ["PM review of v0.79.0", "PM review for v0.79.0", "v0.79.0 release review", "v0.79.0 PM transcript review", "PM transcript review v0.79.0", "Review PM transcript for v0.79.0"]) expect(reviewOf(d), d).toBe("v0.79.0");
    const not = ["Review v0.75.0 rerun decide", "Triage CodeRabbit v0.48.0 findings", "Read v0.72.0 review question", "Check the v0.78.0 release question", "Second review of v0.63.0 findings", "Read the v0.80.0 PM review question"];
    for (const d of not) expect(reviewOf(d), d).toBeNull();
    expect(reviewOf(not[0], "Brief: private/tasks/T42-review-autosave.md")).toBe("T42");
  });

  it("finds the sub-agent's transcript from agent_transcript_path, else beside the session's", () => {
    expect(agentTranscript({ agent_transcript_path: "/a/b.jsonl", transcript_path: "/p/s.jsonl", agent_id: "x" })).toBe("/a/b.jsonl");
    expect(agentTranscript({ agent_transcript_path: "", transcript_path: "/p/s1.jsonl", agent_id: "a9" })).toBe("/p/s1/subagents/agent-a9.jsonl");
    expect(agentTranscript({})).toBe("");
  });

  it("reads the prompt, the SubagentHandback message (or the last text) and the model", () => {
    const t = scratch();
    const f = subagent(t + "/a.jsonl", "Review private/tasks/T42-x.md");
    expect(transcriptEnd(f)).toEqual({ prompt: "Review private/tasks/T42-x.md", expectsHandback: false, kind: "handback", text: "PASS at abc1234.\n\nMinors: none.", model: "claude-sonnet-5-5", enforced: false });
    // a plain text ending
    fs.appendFileSync(f, JSON.stringify({ message: { role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: "SEND BACK: x" }] } }) + "\n");
    expect(transcriptEnd(f)).toMatchObject({ kind: "text", text: "SEND BACK: x", model: "claude-haiku-5-5" });
  });

  it("saves a reviewer's hand-back for the card its brief path names, creating the file", () => {
    const t = scratch();
    subagent(t + "/s1/subagents/agent-a1.jsonl", "Review T7's sibling. Brief: private/tasks/T42-review-autosave.md", undefined, { agentType: "reviewer", description: "Review the branch", model: "sonnet" });
    const out = appendReview(stop({ transcript_path: t + "/s1.jsonl" }), t + "/tasks", NOW);
    expect(out).toBe(t + "/tasks/reports/T42-review.md");
    expect(fs.readFileSync(out!, "utf8")).toBe("## 2026-12-11 09:05 · claude-sonnet-5-5 · Review the branch <!-- review a1 -->\n\nPASS at abc1234.\n\nMinors: none.\n<!-- /review a1 -->\n");
  });

  it("saves under the card a report path names", () => {
    const t = scratch();
    const f = subagent(t + "/a.jsonl", "Recheck: read private/tasks/reports/T592.md, round 2", undefined, { agentType: "reviewer", description: "Recheck round 2", model: "sonnet" });
    expect(appendReview(stop({ agent_transcript_path: f }), t + "/tasks", NOW)).toBe(t + "/tasks/reports/T592-review.md");
  });

  it("appends to an existing review file, never overwriting it", () => {
    const t = scratch();
    const f = subagent(t + "/a.jsonl", "Review private/tasks/T42-x.md", "SEND BACK at 111.");
    fs.mkdirSync(t + "/tasks/reports", { recursive: true });
    fs.writeFileSync(t + "/tasks/reports/T42-review.md", "## round 1\n\nby hand");
    appendReview(stop({ agent_transcript_path: f }), t + "/tasks", NOW);
    expect(fs.readFileSync(t + "/tasks/reports/T42-review.md", "utf8")).toBe("## round 1\n\nby hand\n\n## 2026-12-11 09:05 · claude-sonnet-5-5 · Review T42 round 1 <!-- review a1 -->\n\nSEND BACK at 111.\n<!-- /review a1 -->\n");
  });

  it("saves a release's review under its version, one section across its two stops (T1054)", () => {
    const t = scratch();
    const f = subagent(t + "/a.jsonl", "Read T1036's send-backs first.", undefined, { agentType: "reviewer", description: "PM review of v0.79.0", model: "sonnet" });
    const out = t + "/tasks/reports/v0.79.0-pm-review.md";
    expect(appendReview(stop({ agent_transcript_path: f }), t + "/tasks", NOW)).toBe(out);
    expect(appendReview(stop({ agent_transcript_path: f }), t + "/tasks", NOW)).toBeNull();
    expect(fs.readFileSync(out, "utf8").match(/^## /gm)).toHaveLength(1);
    expect(fs.readdirSync(t + "/tasks/reports")).toEqual(["v0.79.0-pm-review.md"]);
  });

  it("saves nothing, with one log line, when only card numbers in the prompt's text say what it is about (T1054)", () => {
    const t = scratch();
    const f = subagent(t + "/a.jsonl", "Is this clear? It came after T1049.", undefined, { agentType: "reviewer", description: "Read question D-rev079", model: "sonnet" });
    const logged: string[] = [];
    expect(saveReview(stop({ agent_transcript_path: f }), t + "/tasks", (l: string) => logged.push(l), NOW)).toBeNull();
    expect(logged).toEqual(['review-save: not saved, no card or version\'s PM review named by "Read question D-rev079" and no brief or report path in the prompt (agent a1)']);
    expect(fs.existsSync(t + "/tasks/reports")).toBe(false);
  });

  it("saves nothing for another sub-agent type", () => {
    const t = scratch();
    const g = subagent(t + "/b.jsonl", "Look at private/tasks/T42-x.md");
    expect(appendReview(stop({ agent_transcript_path: g, agent_type: "Explore" }), t + "/tasks", NOW)).toBeNull();
    expect(fs.existsSync(t + "/tasks/reports")).toBe(false);
  });

  it("falls back to last_assistant_message when the transcript has no hand-back text", () => {
    const t = scratch();
    const f = t + "/a.jsonl";
    fs.writeFileSync(f, JSON.stringify({ message: { role: "user", content: [{ type: "text", text: "Review private/tasks/T42-x.md" }] } }) + "\n");
    appendReview(stop({ agent_transcript_path: f, last_assistant_message: "PASS." }), t + "/tasks", NOW);
    expect(fs.readFileSync(t + "/tasks/reports/T42-review.md", "utf8")).toBe("## 2026-12-11 09:05 <!-- review a1 text -->\n\nPASS.\n<!-- /review a1 -->\n");
  });

  it("never throws: a failed write is one log line", () => {
    const t = scratch();
    const f = subagent(t + "/a.jsonl", "Review private/tasks/T42-x.md");
    fs.writeFileSync(t + "/tasks", "a file, not a folder");
    const logged: string[] = [];
    expect(saveReview(stop({ agent_transcript_path: f }), t + "/tasks", (l: string) => logged.push(l), NOW)).toBeNull();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^review-save: /);
  });
});

describe("tool-guard SubagentStop (T588)", () => {
  const hook = (input: Record<string, unknown>, extra: Record<string, string> = PM) =>
    execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify(input), env: env(extra), encoding: "utf8" });

  it("saves the PM's reviewer hand-back to the card's -review.md from a real-shaped input, and still logs the end", () => {
    // the session transcript and its subagents/ folder as Claude Code lays them out; agent_transcript_path empty
    subagent(`${dir}/cc/s1/subagents/agent-a1.jsonl`, "Review T588. Brief: /p/private/tasks/T42-review-autosave.md");
    expect(hook(stop({ transcript_path: `${dir}/cc/s1.jsonl` }))).toBe("");
    const saved = fs.readFileSync(data("tasks/reports/T42-review.md"), "utf8");
    expect(saved).toMatch(/^## \d{4}-\d\d-\d\d \d\d:\d\d · claude-sonnet-5-5 · Review T42 round 1 <!-- review a1 -->\n\nPASS at abc1234\.\n\nMinors: none\.\n<!-- \/review a1 -->\n$/);
    const rows = fs.readFileSync(state + "/agents.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(rows.map(r => r.event + ":" + r.type)).toEqual(["end:reviewer"]);
  });

  it("saves nothing for a member's reviewer (not the PM) or the PM's other sub-agents", () => {
    const f = subagent(`${dir}/cc/s2/subagents/agent-a1.jsonl`, "Review private/tasks/T42-x.md");
    expect(hook(stop({ agent_transcript_path: f }), {})).toBe("");
    expect(hook(stop({ agent_transcript_path: f, agent_type: "Explore" }))).toBe("");
    expect(fs.existsSync(data("tasks/reports/T42-review.md"))).toBe(false);
  });

  it("logs a failed save as one line and ends quietly", () => {
    const f = subagent(`${dir}/cc/s3/subagents/agent-a1.jsonl`, "Review private/tasks/T42-x.md");
    fs.mkdirSync(data("tasks/reports"), { recursive: true });
    fs.mkdirSync(data("tasks/reports/T42-review.md")); // a folder where the file goes: the append fails
    expect(hook(stop({ agent_transcript_path: f }))).toBe("");
    const rows = fs.readFileSync(state + "/agents.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(rows.map(r => r.event)).toEqual(["end", "review-save-failed"]);
  });
});
