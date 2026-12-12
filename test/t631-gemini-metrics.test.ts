// T631: Metrics count work done on Gemini (agy): a card's first done from the inbox when it has no rounds file, the
// members' agy tokens from the runs' logs, and the PM's agy transcripts in the PM bank ($ unknown: Gemini isn't priced).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { firstDones } from "../core/stats.mjs";
// @ts-expect-error plain .mjs
import { agyCardTokens, agyPmLines, agyTranscript, bankFor, bankPmCost, pmCostIn, snapshot, windows, withAgy } from "../core/metrics.mjs";
import { removeScratch } from "./helpers/scratch-leftovers";

let dir = "";
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t631-")); });
afterEach(() => removeScratch(dir));

const at = (min: number) => new Date(Date.UTC(2026, 11, 8, 12, 0) + min * 60_000).toISOString();
const jsonl = (file: string, rows: object[]) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join("\n") + "\n"); };

describe("firstDones (T631: the inbox when there's no rounds file)", () => {
  it("takes a card's first done line leading with its code; a rounds file still wins; other kinds and cards don't count", () => {
    jsonl(path.join(dir, "T1.rounds.jsonl"), [{ source: "done", to: at(50) }]);
    const inbox = [
      { at: at(10), kind: "done", text: "T1 round 1: early", who: "eng1" },
      { at: at(30), kind: "done", text: "T2 round 2: the fixes", who: "eng2" },
      { at: at(20), kind: "done", text: "T2 Phone bench part 1", who: "eng2" },
      { at: at(5), kind: "progress", text: "T2 step 1", who: "eng2" },
      { at: at(1), kind: "done", text: "T3 names T2 but leads with T3", who: "eng3" },
    ];
    expect(firstDones(dir, ["T1", "T2", "T9"], inbox)).toEqual({ T1: at(50), T2: at(20) });
    // no inbox given: as before
    expect(firstDones(dir, ["T1", "T2"])).toEqual({ T1: at(50) });
  });
});

describe("agy members' tokens (agyCardTokens, withAgy)", () => {
  const usage = (i: number, o: number, th: number, cr: number) => ({ input_tokens: i, output_tokens: o, thinking_tokens: th, cache_read_tokens: cr });
  it("each conversation's largest exit (agy's running totals) goes to its branch's card, thinking counted as output", () => {
    jsonl(path.join(dir, "agy", "eng1.log"), [
      { at: at(0), event: "start", conversation: null, branch: "feature/t341-phone-bench" },
      { at: at(10), event: "exit", conversation: "c1", status: "ERROR", usage: usage(100, 10, 5, 1000) },
      { at: at(11), event: "reprompt", conversation: "c1" },
      { at: at(12), event: "start", conversation: "c1", branch: "feature/t341-phone-bench" },
      { at: at(13), event: "exit", conversation: "c1", status: "ERROR", usage: usage(100, 10, 5, 1000) },
      { at: at(20), event: "start", conversation: "c1", branch: "feature/t341-phone-bench" },
      { at: at(30), event: "exit", conversation: "c1", status: "SUCCESS", usage: usage(300, 30, 20, 5000) },
      { at: at(40), event: "refused", usage: { left: 9 } },
      { at: at(41), event: "start", conversation: null, branch: "fix/no-code-here" },
      { at: at(42), event: "exit", conversation: "c3", usage: usage(1, 1, 0, 1) },
    ]);
    jsonl(path.join(dir, "agy", "eng2.log"), [
      { at: at(0), event: "start", conversation: null, branch: "feature/t350-budget" },
      { at: at(9), event: "exit", conversation: "c2", usage: usage(50, 5, 0, 500) },
    ]);
    fs.writeFileSync(path.join(dir, "agy", "usage.json"), "{}");
    expect(agyCardTokens(path.join(dir, "agy"))).toEqual({
      T341: { input: 300, output: 50, cacheWrite: 0, cacheRead: 5000, fresh: 300, conversations: 1 },
      T350: { input: 50, output: 5, cacheWrite: 0, cacheRead: 500, fresh: 50, conversations: 1 },
    });
    expect(agyCardTokens(path.join(dir, "none"))).toEqual({});
  });

  it("adds them to the card's stats and leaves its cost unknown; a card only on agy gets tokens and no cost", () => {
    const tok = { input: 10, output: 1, cacheWrite: 5, cacheRead: 100, fresh: 15 };
    const agy = { input: 300, output: 50, cacheWrite: 0, cacheRead: 5000, fresh: 300, conversations: 1 };
    const out = withAgy({ T342: { id: "T342", cost: 3, tokens: tok }, T1: { id: "T1", cost: 2, tokens: tok } }, { T342: agy, T341: agy });
    expect(out.T1).toEqual({ id: "T1", cost: 2, tokens: tok });
    expect(out.T342).toMatchObject({ cost: null, tokens: { input: 310, output: 51, cacheWrite: 5, cacheRead: 5100, fresh: 315 }, agy });
    expect(out.T341).toEqual({ id: "T341", cost: null, tokens: { input: 300, output: 50, cacheWrite: 0, cacheRead: 5000, fresh: 300 }, agy });
  });
});

// ---------------- the PM on agy ----------------
const GAME = "/p/game", HARNESS = "/p/ringmaster", ROOTS = [HARNESS, GAME, "/p/game-team"];
const PM_START = "The following is a <SYSTEM_MESSAGE>…\n<SYSTEM_MESSAGE>\nThe following system message was injected by a SessionStart hook:\n# The PM\n\nYou turn the designer's instructions into work";
const step = (i: number, over: object) => ({ step_index: i, status: "DONE", created_at: at(i), ...over });
const reply = (i: number, inp: number, cr: number, out: number, cmd = "") => step(i, { source: "MODEL", type: "PLANNER_RESPONSE", model: "gemini-4-neon-medium", input_tokens: inp, cache_read_tokens: cr, output_tokens: out, ...(cmd ? { tool_calls: [{ name: "run_command", args: { CommandLine: cmd } }] } : {}) });
const typed = (i: number, text: string) => step(i, { source: "USER_EXPLICIT", type: "USER_INPUT", content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: x\n</ADDITIONAL_METADATA>` });
const system = (i: number, content: string) => step(i, { source: "SYSTEM_SDK", type: "SYSTEM_MESSAGE", content });
const brainFile = (brain: string, id: string) => path.join(brain, id, ".system_generated", "logs", "transcript_full.jsonl");

function brainOf() {
  const brain = path.join(dir, "brain");
  // the game PM: typed into, two calls and a compaction, one sub-agent created
  jsonl(brainFile(brain, "pm-main"), [
    typed(0, "Queued by the designer: the deploy seems stuck"),
    system(1, PM_START),
    reply(2, 1000, 0, 50, `cd ${GAME} && ringmaster release status`),
    step(3, { source: "MODEL", type: "GENERIC", content: `Created the following subagent:\n{\n  "conversationId":  "11111111-2222-3333-4444-555555555555",\n  "workspaceUris": ["file://${GAME}"]\n}` }),
    step(4, { source: "SYSTEM", type: "CHECKPOINT", input_tokens: 30, cache_read_tokens: 900, output_tokens: 40 }),
    typed(5, "eng1 asks: \"which way?\""),
    reply(6, 200, 1000, 20, `cat ${GAME}/docs/releases.json ${GAME}-team/eng1/x`),
  ]);
  // its sub-agent: the PM's hooks ran (SessionStart), nobody typed into it, it names no project
  jsonl(brainFile(brain, "11111111-2222-3333-4444-555555555555"), [system(0, PM_START), reply(1, 500, 0, 10)]);
  // the harness's own PM, the same days
  jsonl(brainFile(brain, "pm-harness"), [typed(0, "Check-in"), system(1, PM_START), reply(2, 70, 0, 7, `cd ${HARNESS} && ringmaster show; ls ${GAME}`), reply(3, 70, 0, 7, `ls ${HARNESS}/core`)]);
  // a member on agy: no PM message, so never the PM's
  jsonl(brainFile(brain, "member"), [typed(0, `You are game-eng1 … ${GAME}`), reply(1, 9999, 0, 999, `cd ${GAME}`)]);
  fs.mkdirSync(path.join(brain, "empty"), { recursive: true });
  return brain;
}

describe("the PM on agy (agyTranscript, agyPmLines)", () => {
  it("reads a transcript's calls as replies, a compaction on the side, typed inputs as wakes, and its sub-agents", () => {
    const t = agyTranscript(brainFile(brainOf(), "pm-main"), "pm-main", ROOTS);
    expect(t).toMatchObject({ pm: true, main: true, subs: ["11111111-2222-3333-4444-555555555555"] });
    // "/p/game-team/…" is the team folder's, not the game's
    expect(t.named).toEqual({ [HARNESS]: 0, [GAME]: 3, "/p/game-team": 1 });
    expect(t.lines).toEqual([
      { type: "wake", agy: true, timestamp: at(0), session: "pm-main", wake: "board", message: { id: "wake:pm-main:0" } },
      { type: "assistant", agy: true, timestamp: at(2), session: "pm-main", message: { id: "pm-main:2", model: "gemini-4-neon-medium", usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 0 } } },
      { type: "assistant", agy: true, timestamp: at(4), session: "pm-main", sidechain: true, message: { id: "pm-main:4", model: "gemini-4-neon-medium", usage: { input_tokens: 30, output_tokens: 40, cache_read_input_tokens: 900 } } },
      { type: "wake", agy: true, timestamp: at(5), session: "pm-main", wake: "member", message: { id: "wake:pm-main:5" } },
      { type: "assistant", agy: true, timestamp: at(6), session: "pm-main", message: { id: "pm-main:6", model: "gemini-4-neon-medium", usage: { input_tokens: 200, output_tokens: 20, cache_read_input_tokens: 1000 } } },
    ]);
  });

  it("gives each project its PM's conversations (the one it names most) and their sub-agents; never a member's", () => {
    const brain = brainOf();
    const game = agyPmLines(GAME, ROOTS, { brain });
    expect([...new Set(game.lines.map((l: { session: string }) => l.session))].sort()).toEqual(["11111111-2222-3333-4444-555555555555", "pm-main"]);
    expect(game.lines.filter((l: { session: string }) => l.session !== "pm-main").every((l: { sidechain?: boolean }) => l.sidechain)).toBe(true);
    expect(game.oldest).toBe(at(0));
    const harness = agyPmLines(HARNESS, ROOTS, { brain });
    expect([...new Set(harness.lines.map((l: { session: string }) => l.session))]).toEqual(["pm-harness"]);
    expect(agyPmLines("/p/other", [...ROOTS, "/p/other"], { brain })).toEqual({ lines: [], oldest: null });
    expect(agyPmLines(GAME, ROOTS, { brain: path.join(dir, "nowhere") })).toEqual({ lines: [], oldest: null });
  });

  it("banks its turns, tokens and wakes; its $ is unknown and says why, and the window isn't partial for it", () => {
    const { lines } = agyPmLines(GAME, ROOTS, { brain: brainOf() });
    const rel = [{ version: "v0.46.0", status: "tagged", at: at(-60), items: [] }, { version: "v0.47.0", status: "tagged", at: at(60), items: ["T341"] }];
    const w = windows(rel)[1];
    const c = pmCostIn(w, lines, { oldest: at(-120), start: at(-600) });
    // 3 calls and a compaction are replies; the PM's own 2 calls are its turns (the compaction and the sub-agent's aren't)
    expect(c).toMatchObject({ usd: null, partial: false, replies: 4, turns: 2, sessions: 2, out: 120, in: 1000 + 30 + 900 + 200 + 1000 + 500, why: "a reply's model isn't priced (gemini-4-neon-medium)" });
    expect(c.wakes).toMatchObject({ board: 1, member: 1 });
    expect(bankPmCost(null, windows(rel), lines, { start: at(-600), oldest: at(-120) }).bank.windows["v0.47.0"]).toMatchObject({ turns: 2, usd: null, partial: false });
  });
});

describe("bankFor with the PM on agy", () => {
  const rel = [{ version: "v0.46.0", status: "tagged", at: at(-60), items: [] }, { version: "v0.47.0", status: "tagged", at: at(60), items: ["T341"] }];
  const env = { claude: process.env.RINGMASTER_CLAUDE_PROJECTS, brain: process.env.RINGMASTER_AGY_BRAIN };
  afterEach(() => {
    for (const [k, v] of [["RINGMASTER_CLAUDE_PROJECTS", env.claude], ["RINGMASTER_AGY_BRAIN", env.brain]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
  function project(claude: boolean) {
    const data = path.join(dir, "data");
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, "releases.json"), JSON.stringify(rel));
    process.env.RINGMASTER_CLAUDE_PROJECTS = path.join(dir, "claude");
    // the PM on Claude before the switch: one reply in v0.46.0's window
    if (claude) jsonl(path.join(dir, "claude", "-p-game", "s1.jsonl"), [{ type: "assistant", timestamp: at(-600), message: { id: "c1", model: "claude-opus-5-5", usage: { input_tokens: 10, output_tokens: 5 } } }]);
    return { data, project: GAME };
  }
  // bankFor's roots are the machine's registered projects, not ROOTS: leave out the harness PM's conversation
  const gameBrain = () => { const b = brainOf(); fs.rmSync(path.join(b, "pm-harness"), { recursive: true }); return b; };
  const bankOf = (p: { data: string }) => JSON.parse(fs.readFileSync(path.join(p.data, "metrics", "pm-cost.json"), "utf8"));

  it("never works out a window already banked again from agy alone; release redate's `only` adds agy's turns", async () => {
    const p = project(true);
    process.env.RINGMASTER_AGY_BRAIN = path.join(dir, "nowhere");
    await bankFor(p, { start: at(-600) });
    expect(bankOf(p).windows["v0.47.0"]).toMatchObject({ replies: 0, partial: false });
    // agy's transcripts turn up after both windows were banked: an ordinary bank leaves them as they are
    process.env.RINGMASTER_AGY_BRAIN = gameBrain();
    expect((await bankFor(p, { start: at(-600) })).changed).toEqual([]);
    expect(bankOf(p).windows["v0.47.0"]).toMatchObject({ replies: 0 });
    // redating v0.47.0 works it out afresh, agy included; v0.46.0 keeps its Claude reply
    expect((await bankFor(p, { start: at(-600), only: ["v0.47.0"] })).changed).toEqual(["v0.47.0"]);
    expect(bankOf(p).windows["v0.47.0"]).toMatchObject({ replies: 4, turns: 2, usd: null, partial: false });
    expect(bankOf(p).windows["v0.46.0"]).toMatchObject({ replies: 1, turns: 1, partial: false });
  });

  it("agy adds to a window but never vouches it complete: with no Claude transcripts left it's partial", async () => {
    const p = project(false);
    process.env.RINGMASTER_AGY_BRAIN = gameBrain();
    await bankFor(p, { start: at(-600) });
    expect(bankOf(p).windows["v0.47.0"]).toMatchObject({ replies: 4, turns: 2, partial: true, why: "no PM transcripts left" });
  });
});

describe("a release worked on Gemini, in the snapshot", () => {
  it("fills PM turns, tokens and replies per card; $ stays not recorded (Gemini isn't priced)", () => {
    const rel = [{ version: "v0.1.0", status: "tagged", at: at(-60), items: [] }, { version: "v0.2.0", status: "tagged", at: at(60), items: ["T341", "T350"] }];
    const src = {
      releases: rel, start: at(-600), bellStart: at(-600), bell: [], ledger: [], inbox: [], events: [], merges: [],
      lines: [{ text: "v0.2.0 released" }, { text: "Phone bench budget (T350, eng2)" }, { text: "Phone bench (T341, eng2)" }, { text: "v0.1.0 released" }],
      stats: withAgy({}, {
        T341: { input: 300, output: 50, cacheWrite: 0, cacheRead: 5000, fresh: 300, conversations: 1 },
        T350: { input: 100, output: 10, cacheWrite: 0, cacheRead: 1000, fresh: 100, conversations: 1 },
      }),
      pmCost: { windows: { "v0.2.0": { usd: null, out: 120, fresh: 2000, in: 3600, replies: 40, turns: 30, wakes: { member: 4, checkin: 2, board: 2, guard: 0, reviewer: 0, other: 0 }, partial: false, why: "a reply's model isn't priced (gemini-4-neon-medium)" } } },
    };
    const s = snapshot(windows(rel)[1], src);
    expect(s.cards.merged).toBe(2);
    expect(s.perCard.pmTurns).toBe(15);
    expect(s.perCard.pmReplies).toBe(20);
    // PM 3600 in + 120 out, members 6400 in + 60 out: 10180 over 2 cards
    expect(s.perCard.tokens).toEqual({ total: 5090, pm: { in: 1800, out: 60 }, members: { in: 3200, out: 30 } });
    expect(s.cost).toEqual({ pm: null, members: null });
    expect(s.perCard.usd).toBeNull();
    expect(s.partial).toEqual(expect.arrayContaining(["cost.pm", "cost.members", "perCard.usd"]));
    expect(s.partial).not.toEqual(expect.arrayContaining(["perCard.pmTurns", "perCard.tokens", "perCard.pmReplies"]));
  });
});
