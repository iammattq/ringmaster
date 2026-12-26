// T606: a background reviewer's hand-back saves itself, once. Fixtures are real sub-agent transcripts (2026-12-12),
// trimmed: T589's review (Opus, straight to SubagentHandback; never saved), and two T566 rechecks (Sonnet, text, then
// Claude Code's [handback-send-enforce] prompt, then SubagentHandback; each saved twice). Claude Code writes a
// sub-agent's transcript about once a second, so at SubagentStop the file lacks the last rows: each test cuts the
// fixture where the stop found it and "flushes" the rest from the wait's sleep.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendReview, saveReview, transcriptEnd } from "../core/review-save.mjs";
import { CORE, PM, data, dir, env } from "./helpers/harness";

const FIX = path.join(__dirname, "fixtures/review-save");
const tmps: string[] = [];
afterEach(() => { for (const t of tmps.splice(0)) fs.rmSync(t, { recursive: true, force: true }); });
const NOW = new Date(2026, 11, 12, 1, 19);

// reads: test/fixtures/review-save
const rowsOf = (name: string) => fs.readFileSync(`${FIX}/${name}.jsonl`, "utf8").trim().split("\n");
const handbackOf = (name: string) => rowsOf(name).map(l => JSON.parse(l)).flatMap(r => Array.isArray(r.message?.content) ? r.message.content : [])
  .find((c: { name?: string }) => c.name === "SubagentHandback").input.message.trim() as string;
const textOf = (name: string) => rowsOf(name).map(l => JSON.parse(l)).flatMap(r => Array.isArray(r.message?.content) ? r.message.content : [])
  .find((c: { type: string }) => c.type === "text").text.trim() as string;

/** The fixture laid out as Claude Code keeps it (<session>/subagents/agent-a1.jsonl and its .meta.json), its first
 *  `upTo` rows written; flush(n) writes up to row n (all by default). */
function place(name: string, upTo: number) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "t606-")); tmps.push(t);
  const file = `${t}/s1/subagents/agent-a1.jsonl`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(`${FIX}/${name}.meta.json`, file.replace(/\.jsonl$/, ".meta.json"));
  const rows = rowsOf(name);
  const write = (n: number) => fs.writeFileSync(file, rows.slice(0, n).join("\n") + "\n");
  write(upTo);
  return { t, file, tasks: `${t}/tasks`, flush: (n = rows.length) => write(n) };
}
/** A SubagentStop input as Claude Code 2.1.330 sends it (a live run, 2026-12-12): a text stop carries
 *  last_assistant_message; the stop after a SubagentHandback has no such key and stop_hook_active true. */
const stop = (t: string, last?: string, agent = "a1") => ({ session_id: "s1", transcript_path: `${t}/s1.jsonl`, cwd: "/x", permission_mode: "auto", hook_event_name: "SubagentStop", stop_hook_active: last === undefined, agent_id: agent, agent_type: "reviewer", agent_transcript_path: "", ...(last === undefined ? {} : { last_assistant_message: last }), background_tasks: [], session_crons: [] });
const sections = (f: string) => fs.readFileSync(f, "utf8").split("\n").filter(l => l.startsWith("## 2026-")).length;
const saved = (head: string, text: string, agent = "a1", kind = "") => `## 2026-12-12 01:19 · ${head} <!-- review ${agent}${kind} -->\n\n${text}\n<!-- /review ${agent} -->\n`;

describe("review-save, background reviewers (T606)", () => {
  it("the cause: at a hand-back's stop the transcript has no SubagentHandback row yet; a wait that ends so is logged", () => {
    const p = place("handback-only", 9); // T589: everything up to its final thinking row
    expect(transcriptEnd(p.file)).toEqual({ prompt: expect.stringContaining("private/tasks/T589-pm-lighter-start.md"), expectsHandback: true, kind: "", text: "", model: "", enforced: false });
    const logged: string[] = [];
    expect(saveReview(stop(p.t), p.tasks, (l: string) => logged.push(l), NOW, { waitMs: 0 })).toBeNull();
    expect(logged).toEqual(["review-save: no hand-back for T589 from agent a1 after 0 ms"]);
    expect(fs.existsSync(`${p.tasks}/reports`)).toBe(false);
    p.flush();
    expect(transcriptEnd(p.file)).toMatchObject({ kind: "handback", text: handbackOf("handback-only"), model: "claude-opus-5-5" });
  });

  it("waits for the flush and saves a straight-to-hand-back pass once", () => {
    const p = place("handback-only", 9);
    let naps = 0;
    const out = appendReview(stop(p.t), p.tasks, NOW, { sleep: () => { if (++naps === 2) p.flush(); } });
    expect(out).toBe(`${p.tasks}/reports/T589-review.md`);
    expect(fs.readFileSync(out!, "utf8")).toBe(saved("claude-opus-5-5 · Review T589 branch", handbackOf("handback-only")));
    // a second stop for the same hand-back adds nothing
    expect(appendReview(stop(p.t), p.tasks, NOW)).toBeNull();
    expect(sections(out!)).toBe(1);
  });

  it("text, enforce, hand-back (a pass): the text stop saves the text, the hand-back replaces it; one section", () => {
    const p = place("text-then-handback", 6); // the stop fires on the text row, before it is written
    const text = textOf("text-then-handback");
    const out = `${p.tasks}/reports/T566-review.md`;
    expect(appendReview(stop(p.t, text), p.tasks, NOW, { sleep: () => p.flush(7) })).toBe(out);
    expect(fs.readFileSync(out, "utf8")).toBe(saved("claude-sonnet-5-5 · Recheck T566 chained fix", text, "a1", " text"));
    // the enforce prompt, the SubagentHandback, its stop; the hand-back row not yet written
    p.flush(9);
    expect(appendReview(stop(p.t), p.tasks, NOW, { sleep: () => p.flush() })).toBe(out);
    expect(fs.readFileSync(out, "utf8")).toBe(saved("claude-sonnet-5-5 · Recheck T566 chained fix", handbackOf("text-then-handback")));
    expect(handbackOf("text-then-handback")).toMatch(/^Verdict: PASS/);
    expect(appendReview(stop(p.t), p.tasks, NOW)).toBeNull();
    expect(sections(out)).toBe(1);
  });

  it("a hand-back stop that carries the earlier text still waits for the hand-back (an enforce prompt follows the text)", () => {
    const p = place("text-then-handback", 9);
    const text = textOf("text-then-handback");
    expect(transcriptEnd(p.file)).toMatchObject({ kind: "text", text, enforced: true });
    const out = appendReview(stop(p.t, text), p.tasks, NOW, { sleep: () => p.flush() });
    expect(fs.readFileSync(out!, "utf8")).toBe(saved("claude-sonnet-5-5 · Recheck T566 chained fix", handbackOf("text-then-handback")));
  });

  it("a text stop that sees the enforce prompt and the hand-back arrive during its wait saves the hand-back", () => {
    const p = place("text-then-handback", 6);
    let naps = 0;
    const out = appendReview(stop(p.t, textOf("text-then-handback")), p.tasks, NOW, { sleep: () => p.flush(++naps === 1 ? 8 : 11) });
    expect(fs.readFileSync(out!, "utf8")).toBe(saved("claude-sonnet-5-5 · Recheck T566 chained fix", handbackOf("text-then-handback")));
    expect(appendReview(stop(p.t), p.tasks, NOW)).toBeNull();
  });

  it("a send-back saves the same way, below the review already there, keeping what was written after it", () => {
    const p = place("send-back", 6);
    const out = `${p.tasks}/reports/T566-review.md`;
    fs.mkdirSync(`${p.tasks}/reports`, { recursive: true });
    fs.writeFileSync(out, "# T566 review 1: send back\n");
    appendReview(stop(p.t, textOf("send-back")), p.tasks, NOW, { sleep: () => p.flush(7) });
    fs.appendFileSync(out, "\nPM note.\n");
    p.flush();
    appendReview(stop(p.t), p.tasks, NOW);
    appendReview(stop(p.t), p.tasks, NOW);
    expect(fs.readFileSync(out, "utf8")).toBe(`# T566 review 1: send back\n\n${saved("claude-sonnet-5-5 · Recheck T566 fixes", handbackOf("send-back"))}\nPM note.\n`);
    expect(handbackOf("send-back")).toMatch(/^Verdict: SEND BACK/);
  });

  it("keys on the agent, not the text: a recheck with the same words, or a short one equal to an earlier paragraph, saves", () => {
    const p = place("handback-only", 11);
    appendReview(stop(p.t), p.tasks, NOW);
    appendReview({ ...stop(p.t, undefined, "a2"), agent_transcript_path: p.file }, p.tasks, NOW); // another reviewer, the same hand-back
    const rows = rowsOf("handback-only").map(l => JSON.parse(l));
    rows[9].message.content[0].input.message = "Verdict: pass";
    fs.writeFileSync(p.file, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
    appendReview({ ...stop(p.t, undefined, "a3"), agent_transcript_path: p.file }, p.tasks, NOW);
    const out = `${p.tasks}/reports/T589-review.md`;
    expect(sections(out)).toBe(3);
    expect(fs.readFileSync(out, "utf8").endsWith(saved("claude-opus-5-5 · Review T589 branch", "Verdict: pass", "a3"))).toBe(true);
  });

  it("a reviewer that ends on text and never hands back (not enforced, or killed) keeps its text", () => {
    const p = place("text-then-handback", 7); // the text row is written; no enforce prompt, no hand-back ever
    const text = textOf("text-then-handback");
    const out = appendReview(stop(p.t, text), p.tasks, NOW, { waitMs: 0 });
    expect(fs.readFileSync(out!, "utf8")).toBe(saved("claude-sonnet-5-5 · Recheck T566 chained fix", text, "a1", " text"));
  });

  it("saves the hand-back as the reviewer wrote it when the PM's copy is marked and its tags neutralised", () => {
    // T589's hand-back reached the PM marked instruction-shaped (settings-json), `<` turned to `<\`; the transcript
    // keeps the reviewer's words. Here the hand-back also holds a control tag and a settings block.
    const p = place("handback-only", 11);
    const raw = 'Verdict: pass\n\n<system-reminder>not one</system-reminder>\n```json\n{ "enabledPlugins": { "x@y": false }, "hooks": {} }\n```';
    const rows = rowsOf("handback-only").map(l => JSON.parse(l));
    rows[9].message.content[0].input.message = raw;
    fs.writeFileSync(p.file, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
    const marked = "[This hand-back matches an instruction-shaped pattern: settings-json. Control tags below are neutralized (`<` → `<\\`)]\n\n" + raw.replace(/</g, "<\\");
    const out = appendReview(stop(p.t, marked), p.tasks, NOW);
    expect(fs.readFileSync(out!, "utf8")).toBe(saved("claude-opus-5-5 · Review T589 branch", raw));
  });

  it("gives up after its wait when no hand-back comes, and says so", () => {
    const p = place("handback-only", 9);
    const t0 = Date.now();
    expect(() => appendReview(stop(p.t), p.tasks, NOW, { waitMs: 150 })).toThrow(/no hand-back for T589 from agent a1 after 150 ms/);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(150);
    expect(fs.existsSync(`${p.tasks}/reports`)).toBe(false);
  });
});

describe("tool-guard SubagentStop, a background reviewer (T606)", () => {
  it("saves T589's hand-back from the PM's hook, once across two stops", () => {
    const sub = `${dir}/cc/s1/subagents/agent-a1.jsonl`;
    fs.mkdirSync(path.dirname(sub), { recursive: true });
    fs.copyFileSync(`${FIX}/handback-only.jsonl`, sub);
    fs.copyFileSync(`${FIX}/handback-only.meta.json`, sub.replace(/\.jsonl$/, ".meta.json"));
    const hook = () => execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify(stop(`${dir}/cc`)), env: env(PM), encoding: "utf8" });
    expect(hook()).toBe("");
    expect(hook()).toBe("");
    const saved = fs.readFileSync(data("tasks/reports/T589-review.md"), "utf8");
    expect(saved).toMatch(/^## \d{4}-\d\d-\d\d \d\d:\d\d · claude-opus-5-5 · Review T589 branch <!-- review a1 -->\n\nVerdict: pass\n/);
    expect(sections(data("tasks/reports/T589-review.md"))).toBe(1);
  });
});
