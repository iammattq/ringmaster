// T239 (PM review v0.16.0): finding 1, the PM's tool guard refuses a background sub-agent on an /ask turn (the board keeps
// only that turn's reply); finding 9, the pipe check lets `… --help | head` through and catches `ask "$(…)" | tail`.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ASK_FOREGROUND, gatePipedToTail } from "../core/tool-guard.mjs";
import { ASK_FRAME } from "../core/pm-asks.mjs";
import { CORE, PM, dir, env } from "./helpers/harness";

/** A transcript whose current turn's prompt is `prompt`. */
function turn(prompt: string) {
  const f = path.join(dir, "t.jsonl");
  const lines = [
    { message: { role: "user", content: "earlier" } },
    { message: { role: "assistant", content: [{ type: "text", text: "ok" }] } },
    { message: { role: "user", content: prompt } },
    { message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "ls" } }] } },
    { message: { role: "user", content: [{ type: "tool_result", content: "x" }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  return f;
}
const hook = (input: Record<string, unknown>, extra: Record<string, string> = PM) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", ...input }), env: env(extra), encoding: "utf8" });
  return out ? JSON.parse(out).hookSpecificOutput : null;
};
const agent = (transcript: string, extra: Record<string, unknown> = {}) => ({ tool_name: "Agent", transcript_path: transcript, tool_input: { subagent_type: "Explore", description: "look", prompt: "read", ...extra } });

describe("a background sub-agent on an /ask turn (finding 1)", () => {
  const ask = () => turn(`${ASK_FRAME} If an action would follow, end with a one-line offer.\n\nDid I remove the results of the codex assessment?`);
  it("is refused, saying to run it in the foreground", () => {
    const out = hook(agent(ask(), { run_in_background: true }));
    expect(out?.permissionDecision).toBe("deny");
    expect(out?.permissionDecisionReason).toBe(ASK_FOREGROUND);
    expect(ASK_FOREGROUND).toMatch(/foreground/);
  });
  // one per test: each let through is logged as running, and the PM runs two at most
  it("a foreground one on an /ask turn is let through", () => expect(hook(agent(ask()))).toBeNull());
  it("a background one on another turn is let through", () => expect(hook(agent(turn("go"), { run_in_background: true }))).toBeNull());
  it("a member's is let through", () => expect(hook(agent(ask(), { run_in_background: true }), {})).toBeNull());
  it("with no transcript to read, it is let through", () => expect(hook(agent(path.join(dir, "missing.jsonl"), { run_in_background: true }))).toBeNull());
});

describe("the pipe check (finding 9)", () => {
  it("lets help into head or tail", () => {
    expect(gatePipedToTail("ringmaster looks add --help | head")).toBe("");
    expect(gatePipedToTail("ringmaster ask --help 2>&1 | head -20")).toBe("");
    expect(gatePipedToTail("ringmaster ask -h | tail")).toBe("");
  });
  it("catches a $(…) or backquoted item piped into tail or head", () => {
    expect(gatePipedToTail(`ringmaster ask "$(cat /tmp/d.json)" | tail`)).toBe("tail");
    expect(gatePipedToTail(`ringmaster ask "$(jq -c . d.json)" 2>&1 | tail -3`)).toBe("tail");
    expect(gatePipedToTail("ringmaster looks add `cat l.json` --capture x.png | head")).toBe("head");
    expect(gatePipedToTail(`ringmaster ask "$(cat d.json | tail -1)"`)).toBe("");
    // a "--help" inside the item's text isn't a help run
    expect(gatePipedToTail(`ringmaster ask '{"q":"--help"}' | tail`)).toBe("tail");
  });
  it("still catches an item piped into tail inside a $(…) or backquote, as main did", () => {
    expect(gatePipedToTail(`out=$(ringmaster ask '{"id":"D1"}' | tail -1)`)).toBe("tail");
    expect(gatePipedToTail("x=`ringmaster looks add l.json | head`; echo $x")).toBe("head");
    expect(gatePipedToTail(`echo "$(ringmaster ask "$(cat d.json)" | tail)"`)).toBe("tail");
    // in single quotes nothing runs, and a help run may still go into head inside one
    expect(gatePipedToTail(`ringmaster ask '{"q":"was $(ringmaster ask x | tail) right?"}'`)).toBe("");
    expect(gatePipedToTail(`h=$(ringmaster ask --help | head -5)`)).toBe("");
  });
});
