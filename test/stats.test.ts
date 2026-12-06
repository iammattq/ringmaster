// Time, tokens and cost per finished task (T40): core/stats.mjs against fixture transcripts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { backfill, backfillKeep, briefId, doneCode, measure, mergedCodes, PRICES, replyCost, sessions, taskIds, taskStats, teamSessions, transcriptDir } from "../core/stats.mjs";

const T0 = Date.parse("2026-11-23T05:00:00.000Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const pm = (s: number, text: string) => ({ type: "user", timestamp: at(s), message: { role: "user", content: `<cross-session-message from="x" from-name="pm-proj">\n${text}\n</cross-session-message>` } });
/** `ringmaster team`'s opening prompt, as Claude Code writes it: metadata lines with no time first (T177's cause). */
const opened = (s: number, brief: string) => [
  { type: "custom-title", customTitle: "proj-eng1" }, { type: "agent-name", agentName: "proj-eng1" },
  { type: "user", timestamp: at(s), origin: { kind: "human" }, message: { role: "user", content: `You are proj-eng1 (eng1 on the board) on the proj team. You are in your own git worktree on branch feature/x. Read /h/playbook/MEMBER.md (your role), then /p/private/tasks/${brief} (your task). Do the task completely.` } },
];
const user = (s: number) => ({ type: "user", timestamp: at(s), message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } });
const reply = (s: number, id: string, model: string, usage: Record<string, unknown>) => ({ type: "assistant", timestamp: at(s), message: { id, model, role: "assistant", usage } });
/** A session for T9: two models, cache writes of both kinds, one reply written as two lines, a 10-minute gap, and a
 *  reply after the window. */
const session = () => [
  { type: "custom-title", customTitle: "eng1" },
  pm(0, "Your task is T9: the thing. Brief: /x/tasks/T9-thing.md"),
  reply(60, "m1", "claude-opus-5-5", { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 }, cache_read_input_tokens: 5000 }),
  reply(61, "m1", "claude-opus-5-5", { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 }, cache_read_input_tokens: 5000 }),
  reply(121, "m2", "claude-sonnet-5-5", { input_tokens: 20, output_tokens: 200, cache_creation_input_tokens: 400, cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 400 }, cache_read_input_tokens: 0 }),
  reply(721, "m3", "claude-opus-5-5", { input_tokens: 5, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000 }),
  user(781),
  reply(7200, "m4", "claude-opus-5-5", { input_tokens: 1e6, output_tokens: 1e6 }),
];

describe("measure", () => {
  it("gives the window's wall time, active time (gaps under 5 min), tokens by kind and model, and cost", () => {
    const m = measure(session(), { from: at(0), to: at(3600) });
    expect(m.wallMs).toBe(3600_000);
    // gaps: 60 + 1 + 60 + (600: away) + 60
    expect(m.activeMs).toBe(181_000);
    expect(m.tokens).toEqual({ input: 35, output: 350, cacheWrite: 1400, cacheRead: 7000, fresh: 1435 });
    expect(Object.keys(m.models).sort()).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    // opus: m1 10×4 + 100×20 + 1000×8 (1h) + 5000×0.2 = 11040; m3 5×4 + 50×20 + 2000×0.2 = 1420 (per million)
    expect(m.models["claude-opus-5-5"].cost).toBeCloseTo(0.01246, 8);
    // sonnet: 20×2 + 200×10 + 400×2.5 (5m) = 3040
    expect(m.models["claude-sonnet-5-5"].cost).toBeCloseTo(0.00304, 8);
    expect(m.cost).toBeCloseTo(0.0155, 8);
  });

  it("counts an unknown model's tokens and leaves the cost unknown", () => {
    const lines = [...session().slice(0, 4), reply(130, "m9", "claude-new-9", { input_tokens: 7, output_tokens: 70 })];
    const m = measure(lines, { from: at(0), to: at(3600) });
    expect(m.models["claude-new-9"]).toEqual({ tokens: { input: 7, output: 70, cacheWrite: 0, cacheRead: 0, fresh: 7 }, cost: null });
    expect(m.models["claude-opus-5-5"].cost).toBeCloseTo(0.01104, 8);
    expect(m.cost).toBeNull();
    expect(m.tokens.input).toBe(17);
  });

  it("prices Haiku's long prompts at its higher rate, and a write without a breakdown as 5-minute", () => {
    expect(replyCost("claude-haiku-5-5", { input_tokens: 1000, output_tokens: 1000 })).toBeCloseTo((1000 * 0.1 + 1000 * 0.5) / 1e6, 12);
    expect(replyCost("claude-haiku-5-5", { input_tokens: 1000, output_tokens: 1000, cache_read_input_tokens: 200_000 })).toBeCloseTo((1000 * 0.5 + 1000 * 2.5 + 200_000 * 0.05) / 1e6, 12);
    expect(replyCost("claude-opus-5-5", { cache_creation_input_tokens: 1000 })).toBeCloseTo(1000 * 5 / 1e6, 12);
    expect(replyCost("claude-x", { input_tokens: 1 })).toBeNull();
    // fast mode: twice the price where the model has it, unknown where it hasn't
    expect(replyCost("claude-opus-5-5", { input_tokens: 1000, output_tokens: 1000, speed: "fast" })).toBeCloseTo((1000 * 8 + 1000 * 40) / 1e6, 12);
    expect(replyCost("claude-sonnet-5-5", { input_tokens: 1000, speed: "fast" })).toBeNull();
    expect(replyCost("claude-sonnet-5-5", { input_tokens: 1000, speed: "standard" })).toBeCloseTo(1000 * 2 / 1e6, 12);
    expect(Object.keys(PRICES).sort()).toEqual(["claude-fable-5-2", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]);
  });
});

describe("whose task", () => {
  it("reads the task from the PM's handover and IDs from text", () => {
    expect(briefId("Another Claude session sent a message:\nYour task is T40: stats")).toBe("T40");
    expect(briefId("<cross-session-message from=\"x\">\nHF1 is yours: four fixes")).toBe("HF1");
    expect(briefId("Start your task: read /p/private/tasks/LV5-drag-tilt.md and do it")).toBe("LV5");
    expect(briefId("PM review of LY4: good")).toBeNull();
    expect(taskIds("Fix: the board takes free ports (D263, HB1, eng5) F12 Q3")).toEqual(["HB1"]);
  });
});

describe("sessions on disk", () => {
  let dir: string;
  const put = (tree: string, id: string, lines: unknown[]) => {
    const d = transcriptDir(tree, dir + "/projects");
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(`${d}/${id}.jsonl`, lines.map(l => JSON.stringify(l)).join("\n") + "\nnot json\n");
    return d;
  };
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-stats-")); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("adds a task's sessions across members and sub-agents, and leaves other tasks' out", () => {
    put("/p/team/eng1", "a", session());
    const d = put("/p/team/eng2", "b", [pm(1800, "T9 is yours: finish it"), reply(1860, "n1", "claude-opus-5-5", { input_tokens: 1, output_tokens: 1 })]);
    fs.mkdirSync(`${d}/b/subagents`, { recursive: true });
    fs.writeFileSync(`${d}/b/subagents/agent-1.jsonl`, JSON.stringify({ ...reply(1870, "s1", "claude-haiku-5-5", { input_tokens: 2, output_tokens: 2 }), isSidechain: true }) + "\n");
    put("/p/team/eng3", "c", [pm(100, "Your task is T8: other"), reply(160, "o1", "claude-opus-5-5", { input_tokens: 999, output_tokens: 999 })]);
    put("/elsewhere/lev", "d", [pm(10, "Your task is T9: no"), reply(20, "x1", "claude-opus-5-5", { input_tokens: 5, output_tokens: 5 })]);
    const all = teamSessions({ team: "/p/team", trees: [], root: dir + "/projects" });
    expect(all.map((s: { who: string; task: string }) => `${s.who}:${s.task}`).sort()).toEqual(["eng1:T9", "eng2:T9", "eng3:T8"]);
    const s = taskStats("T9", all, { until: at(3600) });
    expect(s.members.sort()).toEqual(["eng1", "eng2"]);
    expect(s.sessions).toBe(2);
    expect(s.from).toBe(at(0));
    expect(s.tokens).toEqual({ input: 38, output: 353, cacheWrite: 1400, cacheRead: 7000, fresh: 1438 });
    expect(Object.keys(s.models).sort()).toEqual(["claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]);
    expect(taskStats("T7", all, {})).toBeNull();
    // a board tree outside the team folder counts too
    expect(teamSessions({ team: "/p/team", trees: ["/elsewhere/lev"], root: dir + "/projects" }).length).toBe(4);
  });

  it("takes the task from ringmaster team's opening prompt, behind Claude Code's untimed metadata lines (T177)", () => {
    put("/p/team/eng1", "a", [...opened(0, "T12-thing.md"), reply(60, "r1", "claude-opus-5-5", { input_tokens: 3, output_tokens: 4, cache_creation_input_tokens: 10 })]);
    // a review brief ("T12R-…") isn't the card's
    put("/p/team/eng2", "b", [...opened(0, "T12R-thing-review.md"), reply(60, "r2", "claude-opus-5-5", { input_tokens: 1, output_tokens: 1 })]);
    const all = teamSessions({ team: "/p/team", root: dir + "/projects" });
    expect(all.map((s: { who: string; task: string; taskAt: string }) => `${s.who}:${s.task}:${s.taskAt}`).sort()).toEqual([`eng1:T12:${at(0)}`, "eng2:null:null"]);
    expect(taskStats("T12", all, {}).tokens).toEqual({ input: 3, output: 4, cacheWrite: 10, cacheRead: 0, fresh: 13 });
  });

  it("falls back on the registry when the transcript names no brief: the session's recorded conversation, else the live member's worktree", () => {
    const quiet = (s: number, id: string) => [{ type: "custom-title", customTitle: "x" }, { type: "user", timestamp: at(s), message: { role: "user", content: "hello" } }, reply(s + 5, id, "claude-opus-5-5", { input_tokens: 1, output_tokens: 1 })];
    put("/p/team/eng1", "s1", quiet(0, "q1"));
    put("/p/team/eng2", "s2", quiet(100, "q2"));
    put("/p/team/eng2", "s3", quiet(10, "q3")); // before the live member's task was opened: not its
    put("/p/team/eng2", "s4", [...opened(120, "T21R-b-review.md"), reply(125, "q4", "claude-opus-5-5", { input_tokens: 1, output_tokens: 1 })]); // handed a review: never the member's task
    const all = teamSessions({ team: "/p/team", root: dir + "/projects",
      history: { eng1: [{ session: "s1", branch: "feature/a", task: "private/tasks/T20-a.md", at: T0 }] },
      registry: [{ name: "eng2", tree: "/p/team/eng2", task: "private/tasks/T21-b.md", started: T0 + 50_000 }] });
    expect(all.map((s: { id: string; task: string; taskAt: string }) => `${s.id}:${s.task}:${s.taskAt}`).sort()).toEqual([`s1:T20:${at(0)}`, `s2:T21:${at(100)}`, "s3:null:null", "s4:null:null"]);
  });

  it("names the merged cards: releases' items, then the done lines' codes, each once; not hashes, fix cards, decisions or looks", () => {
    expect(mergedCodes({
      releases: [{ version: "v0.1.0", items: ["T44", "F1", "bf79d4c", "HF7"] }, { version: "v0.2.0", items: ["T158b", "T44", "V0"] }],
      done: ["V0.6.0 review fixes (T132, D-T132m, eng3)", "Breaking: pairs (T176, D-T176m, eng3)", "A way back (T174, L-T174, eng3)", "Queued (T51, T53, eng34)",
        "Lenny's Brain in its own repo (T97, T138, D-T97carve, eng4)", "Folds (T57, T56)", "On levain v0.3.2 (T20; PC check by eng4, merge 3369a9f)",
        "T61 follow-up as T62 says (no parenthesis code here)", "eng1's window closed by the harness", "Old (HF7)"],
    })).toEqual(["T44", "HF7", "T158b", "T132", "T176", "T174", "T51", "T97", "T57", "T20", "T61"]);
    expect(doneCode("Lenny's Brain (T97, T138, D-T97carve, eng4)")).toBe("T97");
    expect(doneCode("eng1's window closed")).toBeNull();
  });

  it("backfills merged cards without stats, ending at the inbox's done; leaves existing files unless forced, and says why it can't for the rest", () => {
    put("/p/team/eng1", "a", session());
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", [
      { at: at(300), kind: "done", text: "T9: first round" }, { at: at(800), kind: "done", text: "T9 review fixes" }, { at: at(900), kind: "progress", text: "T9: later" },
    ].map(l => JSON.stringify(l)).join("\n") + "\n");
    const statsDir = dir + "/stats";
    fs.mkdirSync(statsDir);
    fs.writeFileSync(statsDir + "/T5.json", "{}");
    const args = { codes: ["T9", "T37", "T5", "T38"], statsDir, inboxDir: dir + "/inbox", all: teamSessions({ team: "/p/team", root: dir + "/projects" }), recorded: new Set(["T38"]) };
    const dry = backfill({ ...args, dry: true });
    expect(dry.wrote.map((w: { id: string }) => w.id)).toEqual(["T9"]);
    expect(fs.existsSync(statsDir + "/T9.json")).toBe(false);
    const r = backfill(args);
    expect(r.wrote.map((w: { id: string }) => w.id)).toEqual(["T9"]);
    expect(r.kept).toEqual(["T5"]);
    expect(r.missed).toEqual([
      { id: "T37", why: expect.stringContaining("no member session was handed it") },
      { id: "T38", why: expect.stringContaining("transcripts are gone") },
    ]);
    const s = JSON.parse(fs.readFileSync(statsDir + "/T9.json", "utf8"));
    expect(s).toMatchObject({ id: "T9", members: ["eng1"], from: at(0), to: at(800), source: "backfill", tokens: { output: 350, fresh: 1435, cacheRead: 7000 } });
    expect(s.wallMs).toBe(800_000);
    // idempotent: a second run leaves both files alone; --force writes them again
    fs.writeFileSync(statsDir + "/T9.json", "{\"mine\":1}");
    expect(backfill(args)).toMatchObject({ wrote: [], kept: ["T9", "T5"] });
    expect(fs.readFileSync(statsDir + "/T9.json", "utf8")).toBe("{\"mine\":1}");
    expect(backfill({ ...args, force: true }).wrote.map((w: { id: string }) => w.id)).toEqual(["T9"]);
    expect(JSON.parse(fs.readFileSync(statsDir + "/T9.json", "utf8")).id).toBe("T9");
  });

  it("counts a session whose brief was misnamed for the card its own done lines name", () => {
    // MP1's brief was T46-member-pool.md; the real T46 was eng2's
    put("/p/team/eng1", "a", [...opened(0, "T46-member-pool.md"), reply(60, "r1", "claude-opus-5-5", { input_tokens: 1, output_tokens: 10 }), user(900)]);
    put("/p/team/eng2", "b", [...opened(0, "T46-stacked.md"), reply(60, "r2", "claude-opus-5-5", { input_tokens: 1, output_tokens: 20 }), user(900)]);
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", [{ at: at(500), kind: "done", text: "MP1 member pool: done" }, { at: at(800), kind: "done", text: "abc123 feature/x: rebased" }].map(l => JSON.stringify(l)).join("\n") + "\n");
    fs.writeFileSync(dir + "/inbox/eng2.jsonl", JSON.stringify({ at: at(600), kind: "done", text: "T46: stacked" }) + "\n");
    const r = backfill({ codes: ["MP1", "T46"], statsDir: dir + "/stats", inboxDir: dir + "/inbox", all: teamSessions({ team: "/p/team", root: dir + "/projects" }), dry: true });
    expect(r.moved).toEqual([{ who: "eng1", from: "T46", to: "MP1" }]);
    expect(r.wrote.map((w: { id: string; stats: { members: string[]; tokens: { output: number } } }) => [w.id, w.stats.members, w.stats.tokens.output])).toEqual([["MP1", ["eng1"], 10], ["T46", ["eng2"], 20]]);
  });

  it("done keeps only its task's sessions, a session handed another task read no further than its handover (T430)", () => {
    put("/p/team/eng1", "a", session());
    // eng2's session was handed T8: its later lines (one a handover naming T9) are never read
    put("/p/team/eng2", "b", [pm(100, "Your task is T8: other"), reply(160, "o1", "claude-opus-5-5", { input_tokens: 999, output_tokens: 999 }), pm(200, "Your task is T9: no")]);
    put("/p/team/eng3", "c", [{ type: "user", timestamp: at(5), message: { role: "user", content: "hello" } }, reply(10, "q1", "claude-opus-5-5", { input_tokens: 1, output_tokens: 1 })]);
    const full = teamSessions({ team: "/p/team", root: dir + "/projects" });
    const only = teamSessions({ team: "/p/team", root: dir + "/projects", task: "T9" });
    const shape = (all: { who: string; task: string; lines: unknown[] }[]) => all.map(s => `${s.who}:${s.task}:${s.lines.length}`).sort();
    expect(shape(only)).toEqual(["eng1:T9:8", "eng2:T8:0", "eng3:null:0"]);
    // a handover naming no card (a review's brief) is read through: the registry's history may give it the task
    put("/p/team/eng4", "e", [...opened(300, "T9R-review.md"), reply(360, "v1", "claude-opus-5-5", { input_tokens: 1, output_tokens: 1 })]);
    const history = { eng4: [{ session: "e", task: "private/tasks/T9-thing.md" }] };
    const e = teamSessions({ team: "/p/team", root: dir + "/projects", task: "T9", history }).find((s: { who: string }) => s.who === "eng4");
    expect([e.task, e.taskAt, e.lines.length]).toEqual(["T9", at(300), 4]);
    fs.rmSync(transcriptDir("/p/team/eng4", dir + "/projects"), { recursive: true });
    expect(taskStats("T9", only, { until: at(3600), now: new Date(0) })).toEqual(taskStats("T9", full, { until: at(3600), now: new Date(0) }));
    // the lines kept are the fields stats reads, nothing else
    const r = only.find((s: { who: string }) => s.who === "eng1").lines.find((l: { type: string }) => l.type === "assistant");
    expect(Object.keys(r).sort()).toEqual(["effort", "isSidechain", "message", "timestamp", "type", "uuid"]);
    expect(Object.keys(r.message).sort()).toEqual(["id", "model", "usage"]);
  });

  it("reads a transcript a line at a time: long lines across reads, a last line with no newline, multi-byte text (T430)", () => {
    const d = transcriptDir("/p/team/eng1", dir + "/projects");
    fs.mkdirSync(d, { recursive: true });
    const big = { type: "user", timestamp: at(30), message: { role: "user", content: "é😀".repeat(700_000) } };
    fs.writeFileSync(`${d}/a.jsonl`, [pm(0, "Your task is T9: x"), big, reply(60, "m1", "claude-opus-5-5", { input_tokens: 1, output_tokens: 2 })].map(l => JSON.stringify(l)).join("\n"));
    const [s] = sessions(d);
    expect(s.task).toBe("T9");
    expect(s.lines.map((l: { timestamp: string }) => l.timestamp)).toEqual([at(0), at(30), at(60)]);
    expect(s.lines[1].message.content).toBe(big.message.content);
  });

  it("reads a CRLF transcript, gives an empty file no lines, and skips a folder named *.jsonl (T430)", () => {
    const d = transcriptDir("/p/team/eng1", dir + "/projects");
    fs.mkdirSync(`${d}/dir.jsonl`, { recursive: true });
    fs.writeFileSync(`${d}/crlf.jsonl`, [pm(0, "Your task is T9: x"), reply(60, "m1", "claude-opus-5-5", { input_tokens: 1, output_tokens: 2 })].map(l => JSON.stringify(l)).join("\r\n") + "\r\n");
    fs.writeFileSync(`${d}/empty.jsonl`, "");
    const got = Object.fromEntries(sessions(d).map((s: { id: string; task: string; lines: unknown[] }) => [s.id, [s.task, s.lines.length]]));
    expect(got).toEqual({ crlf: ["T9", 2], dir: [null, 0], empty: [null, 0] });
    expect(taskStats("T9", teamSessions({ team: "/p/team", root: dir + "/projects" }), {}).tokens.output).toBe(2);
  });

  it("the backfill keeps only the sessions of the cards it will write, with the same results as reading them all (T430)", () => {
    put("/p/team/eng1", "a", [...opened(0, "T46-member-pool.md"), reply(60, "r1", "claude-opus-5-5", { input_tokens: 1, output_tokens: 10 }), user(900)]);
    put("/p/team/eng2", "b", [...opened(0, "T46-stacked.md"), reply(60, "r2", "claude-opus-5-5", { input_tokens: 1, output_tokens: 20 }), user(900)]);
    put("/p/team/eng3", "c", session());
    put("/p/team/eng4", "d", [...opened(0, "T7-done.md"), reply(60, "r4", "claude-opus-5-5", { input_tokens: 1, output_tokens: 5 })]);
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", JSON.stringify({ at: at(500), kind: "done", text: "MP1 member pool: done" }) + "\n");
    fs.writeFileSync(dir + "/inbox/eng2.jsonl", JSON.stringify({ at: at(600), kind: "done", text: "T46: stacked" }) + "\n");
    fs.mkdirSync(dir + "/stats");
    fs.writeFileSync(dir + "/stats/T9.json", "{}");
    for (const force of [false, true]) {
      const args = { codes: ["MP1", "T46", "T9", "T7", "T5"], statsDir: dir + "/stats", inboxDir: dir + "/inbox", force, dry: true, now: new Date(0) };
      const keep = backfillKeep(args);
      const lean = teamSessions({ team: "/p/team", root: dir + "/projects", keep });
      // T9 has stats: its session's lines go, unless forced
      expect(lean.find((s: { who: string }) => s.who === "eng3").lines.length).toBe(force ? 8 : 0);
      expect(backfill({ ...args, all: lean })).toEqual(backfill({ ...args, all: teamSessions({ team: "/p/team", root: dir + "/projects" }) }));
    }
    // a session not kept still moves to the card its done lines name: MP1 has stats, so eng1's session is dropped, and T46
    // stays eng2's alone
    fs.writeFileSync(dir + "/stats/MP1.json", "{}");
    const args = { codes: ["MP1", "T46"], statsDir: dir + "/stats", inboxDir: dir + "/inbox", dry: true, now: new Date(0) };
    const r = backfill({ ...args, all: teamSessions({ team: "/p/team", root: dir + "/projects", keep: backfillKeep(args) }) });
    expect(r.moved).toEqual([{ who: "eng1", from: "T46", to: "MP1" }]);
    expect(r.wrote.map((w: { id: string; stats: { members: string[] } }) => [w.id, w.stats.members])).toEqual([["T46", ["eng2"]]]);
  });

  it("report.sh done keeps the task's stats in <data>/stats/<ID>.json", () => {
    const repo = dir + "/proj";
    const g = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" });
    fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
    fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", teamDir: dir + "/team" }));
    fs.writeFileSync(repo + "/.ringmaster/team-status.json", JSON.stringify({ people: [{ who: "eng1", now: "T9: the thing", tree: dir + "/team/eng1" }], done: [] }));
    g("init", "-q", "-b", "main"); g("commit", "-q", "--allow-empty", "-m", "x");
    g("worktree", "add", "-q", dir + "/team/eng1", "-b", "feature/x");
    // the session started an hour ago, so the window reaches now
    const recent = session().map(l => ("timestamp" in l ? { ...l, timestamp: new Date(Date.parse(l.timestamp as string) - T0 + Date.now() - 3600_000).toISOString() } : l)).slice(0, -1);
    put(dir + "/team/eng1", "a", recent);
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    const run = (text: string) => execFileSync("bash", [path.resolve(__dirname, "../core/report.sh"), "done", text], { cwd: dir + "/team/eng1", encoding: "utf8",
      env: { ...e, RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json" } });
    const out = run("landed, with no ID in the line");
    expect(out).toContain("stats: T9");
    expect(out).toContain("send the PM one line");
    const s = JSON.parse(fs.readFileSync(repo + "/.ringmaster/stats/T9.json", "utf8"));
    expect(s).toMatchObject({ id: "T9", members: ["eng1"], source: "done" });
    expect(s.cost).toBeCloseTo(0.0155, 8);
    // T472: the same object, the round's one line
    expect(fs.readFileSync(repo + "/.ringmaster/stats/T9.rounds.jsonl", "utf8")).toBe(JSON.stringify(s) + "\n");
    // no session handed the task: no file, one printed failure line, and the report still goes through
    const no = run("T4: something else");
    expect(no).toMatch(/^stats: FAILED, none kept: no session of yours was handed T4 .*\(the report went through; tell the PM\)$/m);
    expect(no).toContain("send the PM one line");
    expect(fs.existsSync(repo + "/.ringmaster/stats/T4.json")).toBe(false);
    // stats.mjs throws (the stats folder is a file): the error, on one line, and the report still goes through
    fs.rmSync(repo + "/.ringmaster/stats", { recursive: true });
    fs.writeFileSync(repo + "/.ringmaster/stats", "");
    const crash = run("T9: again");
    expect(crash.split("\n").filter(l => l.startsWith("stats:"))).toEqual([expect.stringMatching(/^stats: FAILED, none kept: Error: .*EEXIST.*tell the PM\)$/)]);
    expect(crash).toContain("send the PM one line");
  });
});
