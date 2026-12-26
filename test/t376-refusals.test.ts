// T376: each refusal by the PM's stop check (pm-guard) or the tool check (tool-guard) puts one {kind: "refused", role,
// who, rule} on the metrics events log; the rule names live in one list (REFUSAL_RULES), and a failed write is ignored.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REFUSAL_RULES, refused } from "../core/metrics-events.mjs";
import { whoseSession } from "../core/tool-guard.mjs";
import { CORE, ROOT, repo, env, data, write, guard } from "./helpers/harness";

const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const toolGuard = (command: string, extra: Record<string, string> = {}, cwd = repo) =>
  execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd }), env: env(extra), encoding: "utf8" });

describe("the rule names", () => {
  /** Every rule a check names in its source: refuse("…", …) in pm-guard, deny("…", …) in tool-guard, and the laptop
   *  kinds' `${kind}-on-laptop`. */
  const named = (file: string, call: string) => [...fs.readFileSync(path.join(ROOT, "core", file), "utf8").matchAll(new RegExp(`\\b${call}\\("([a-z-]+)"`, "g"))].map(m => m[1]);

  it("lists every rule the stop check and the tool check name, and nothing they don't", () => {
    const pm = named("pm-guard.mjs", "refuse"), tool = named("tool-guard.mjs", "deny");
    expect(pm.length).toBeGreaterThan(10);
    expect(tool.length).toBeGreaterThan(20);
    for (const r of [...pm, ...tool]) expect(Object.keys(REFUSAL_RULES), r).toContain(r);
    // the laptop check's kinds: `${no.kind}-on-laptop`, and config's own
    const laptop = ["suite", "test", "build", "browser"].map(k => `${k}-on-laptop`);
    // pr open's and merge's name check (T505, core/pr.mjs namesAt), and pr open's private-data scan (T980, scanAt)
    const pr = [...fs.readFileSync(path.join(ROOT, "core/pr.mjs"), "utf8").matchAll(/\brefused\(DATA, "pm", "pm", "([a-z-]+)"\)/g)].map(m => m[1]);
    expect(pr).toEqual(["pr-private-name", "pr-private-data"]);
    // the stop check's rules that refuse every stop, stop_hook_active too (T571): hard.push(["<rule>", …]), refused() by name
    const hard = [...fs.readFileSync(path.join(ROOT, "core/pm-guard.mjs"), "utf8").matchAll(/\bhard\.push\(\["([a-z-]+)"/g)].map(m => m[1]);
    expect(hard).toEqual(["pr-passed-idle", "choice-open"]);
    for (const r of hard) expect(Object.keys(REFUSAL_RULES), r).toContain(r);
    const all = new Set([...pm, ...tool, ...laptop, ...pr, ...hard, "config-deny", "ask-off-topic"]);
    expect(Object.keys(REFUSAL_RULES).filter(r => !all.has(r))).toEqual([]);
  });
  it("are short fixed names with a description, never message text", () => {
    for (const [name, what] of Object.entries(REFUSAL_RULES)) {
      expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(typeof what).toBe("string");
    }
    for (const r of ["board-stale", "answer-waiting", "no-category", "promise", "ask-in-chat", "browser-on-laptop", "build-on-laptop", "test-on-laptop"]) expect(REFUSAL_RULES).toHaveProperty(r);
  });
  it("each pm-guard refuse and tool-guard deny passes its rule first, so no message is ever logged", () => {
    const src = fs.readFileSync(path.join(ROOT, "core/pm-guard.mjs"), "utf8");
    // the one why.push is refuse's own
    expect([...src.matchAll(/\bwhy\.push\(/g)]).toHaveLength(1);
    expect(src).toMatch(/const refuse = \(rule, text\) => \{ why\.push\(text\); rules\.push\(rule\); \};/);
    const tg = fs.readFileSync(path.join(ROOT, "core/tool-guard.mjs"), "utf8");
    // a deny with a message and no rule (one argument) would log nothing
    for (const m of tg.matchAll(/\bdeny\(([^)]{0,40})/g)) expect(m[1], m[0]).toMatch(/^("[a-z-]+"|no\.kind|rule|which)/);
  });
});

describe("refused()", () => {
  it("writes one line per rule, once each, skipping a name not on the list", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "t376-"));
    expect(refused(d, "pm", "pm", ["board-stale", "promise", "board-stale", "not-a-rule"])).toBe(2);
    const lines = fs.readFileSync(`${d}/metrics/events.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines.map(l => [l.kind, l.role, l.who, l.rule])).toEqual([["refused", "pm", "pm", "board-stale"], ["refused", "pm", "pm", "promise"]]);
    expect(Date.parse(lines[0].at)).toBeGreaterThan(0);
    fs.rmSync(d, { recursive: true, force: true });
  });
  it("never throws: a log it can't write, or no data folder, is ignored", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "t376-"));
    fs.writeFileSync(`${d}/metrics`, "a file where the folder should be");
    expect(refused(d, "member", "eng1", "test-on-laptop")).toBe(0);
    expect(refused("", "member", "eng1", "test-on-laptop")).toBe(0);
    expect(refused(d, "member", "eng1", [])).toBe(0);
    fs.rmSync(d, { recursive: true, force: true });
  });
});

describe("the stop check's refusals", () => {
  it("logs each rule that blocked the stop, role pm, with the message unchanged", () => {
    write(data("decisions-answers.json"), { D1: "yes" });
    const reason = guard({});
    expect(reason).toContain('The designer answered on the board: D1 "yes".');
    expect(events().filter(e => e.kind === "refused")).toEqual([expect.objectContaining({ kind: "refused", role: "pm", who: "pm", rule: "answer-waiting" })]);
  });
  it("logs nothing when it lets the turn end, or outside the PM", () => {
    expect(guard({})).toBe("");
    write(data("decisions-answers.json"), { D1: "yes" });
    expect(guard({}, {})).toBe("");
    expect(events()).toEqual([]);
  });
  it("a refusal it can't log still refuses", () => {
    write(data("decisions-answers.json"), { D1: "yes" });
    write(data("metrics"), "a file where the folder should be");
    expect(guard({})).toContain("D1");
  });
});

describe("the tool check's refusals", () => {
  it("logs the rule with role member and whose session it is, or role pm", () => {
    const out = toolGuard('codex exec "explore"', { RINGMASTER_SLOT: "eng7" });
    expect(JSON.parse(out).hookSpecificOutput.permissionDecision).toBe("deny");
    toolGuard('codex exec "explore"', { RINGMASTER_PM: "1" });
    expect(events().map(e => [e.kind, e.role, e.who, e.rule])).toEqual([["refused", "member", "eng7", "bare-codex"], ["refused", "pm", "pm", "bare-codex"]]);
  });
  it("logs nothing for a command it lets through, and still refuses when the log can't be written", () => {
    expect(toolGuard("ls")).toBe("");
    expect(events()).toEqual([]);
    write(data("metrics"), "a file where the folder should be");
    expect(JSON.parse(toolGuard('codex exec "x"')).hookSpecificOutput.permissionDecision).toBe("deny");
  });
  it("names the session: the asker, an agy member, a slot, the member folder under the team, else the folder", () => {
    expect(whoseSession("/x", { RINGMASTER_ASKER: "1", RINGMASTER_SLOT: "eng1" }, "/t")).toBe("asker");
    expect(whoseSession("/x", { RINGMASTER_AGY_NAME: "gem1" }, "/t")).toBe("gem1");
    expect(whoseSession("/x", { RINGMASTER_SLOT: "eng2" }, "/t")).toBe("eng2");
    expect(whoseSession("/t/eng4/board", {}, "/t")).toBe("eng4");
    expect(whoseSession("/home/x/proj", {}, "/t")).toBe("proj");
  });
});
