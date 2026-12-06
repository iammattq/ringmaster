// T475: the ledger of replies (<data>/stats/replies.jsonl): the PM's, its sub-agents' and the members', each tagged with
// its card; the price of each round, and `stats cost`'s numbers.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { appendReplies, cardsIn, commandCards, costReport, lastWritten, memberReplies, newReplies, pmReplies, roundCosts, withLock } from "../core/card-cost.mjs";
// @ts-expect-error plain .mjs
import { byDoneLines, readInbox, teamSessions, transcriptDir } from "../core/stats.mjs";
// @ts-expect-error plain .mjs
import { percentile } from "../core/board/month.mjs";
import { removeScratch } from "./helpers/scratch-leftovers";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t475-")); });
afterEach(() => removeScratch(dir), 45_000);

type Reply = { at: string; session: string; id: string; who: string; role: string; card: string | null; how: string; model: string; cost: number | null; ctx: number; side?: true };
const T0 = Date.now() - 3 * 3600_000;
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const usage = { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 90 };
let n = 0;
/** A prompt that starts a turn. */
const prompt = (s: number, content: string) => ({ type: "user", isSidechain: false, promptId: `p${n++}`, timestamp: at(s), message: { role: "user", content } });
/** One reply as Claude Code writes it: a line per content block, each with the reply's usage, then the tool results. */
const reply = (s: number, id: string, blocks: unknown[] = [{ type: "text", text: "ok" }], side = false) => [
  ...blocks.map(b => ({ type: "assistant", isSidechain: side, timestamp: at(s), message: { id, model: "claude-opus-5-5", role: "assistant", content: [b], usage } })),
  ...blocks.filter((b: any) => b.type === "tool_use").map((b: any) => ({ type: "user", isSidechain: side, timestamp: at(s), message: { role: "user", content: [{ type: "tool_result", tool_use_id: b.id, content: "T1 T2 T3" }] } })),
];
const bash = (id: string, command: string) => ({ type: "tool_use", id, name: "Bash", input: { command } });
const agent = (id: string, description: string) => ({ type: "tool_use", id, name: "Agent", input: { description, prompt: "T1 T2" } });
const write = (file: string, ls: unknown[]) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, ls.map(l => JSON.stringify(l)).join("\n") + "\n"); };
const jsonl = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
const known = new Set(["T7", "T8", "T9"]);

/** A PM folder with a turn for each rule, a two-card reply and two sub-agents. */
function pmFolder(pm: string) {
  write(`${pm}/s1.jsonl`, [
    { type: "custom-title", customTitle: "pm-proj" },
    prompt(0, "Another Claude session sent a message:\n<cross-session-message from=\"x\" from-name=\"proj-eng1\">\nabc1234 t9-thing: T9 round 1, report: T8"),
    ...reply(1, "r1", [{ type: "thinking", thinking: "T8?" }, bash("tu1", "cd /p && ringmaster reply eng1 \"T7: go on\" | tail -1")]), // command: T7
    ...reply(2, "r2"), // carried: T7
    prompt(10, "The designer answered D-T8x (\"T9 or T7?\"; your rec: T9) on the board: \"T9\""),
    ...reply(11, "r3"), // woke: T8
    ...reply(12, "r4", [agent("tu4", "Draft the brief")]), // carried T8; the agent's parent
    prompt(20, "Check-in, new: nothing"),
    ...reply(21, "r5"), // none
    prompt(30, "look at T7 and T8"),
    ...reply(31, "r6", [bash("tu6", "ringmaster merge t7-a D-T7m"), bash("tu6b", "ringmaster show T8")]), // many
    ...reply(32, "r7"), // the prompt names two: none
    prompt(40, "Another Claude session sent a message:\n<agent-message from=\"a2\">\n[Subagent hand-back] done"),
    ...reply(41, "r8", [agent("tu8", "Review T9 round 1")]), // command: T9 (an Agent call's description)
    ...reply(42, "r9", [{ type: "text", text: "a" }, { type: "text", text: "b" }]), // carried T9, one reply over two lines
    prompt(50, "Another Claude session sent a message:\n<agent-message from=\"a2\">\n[Subagent hand-back] more"),
    ...reply(51, "r10"), // woke: a2's card, by its parent (T8)
  ]);
  write(`${pm}/s1/subagents/agent-a1.jsonl`, [prompt(41, "review"), ...reply(45, "a1r1", undefined, true), ...reply(46, "a1r2", undefined, true)]);
  fs.writeFileSync(`${pm}/s1/subagents/agent-a1.meta.json`, JSON.stringify({ agentType: "reviewer", description: "Review T9 round 1", toolUseId: "tu8" }));
  write(`${pm}/s1/subagents/agent-a2.jsonl`, [prompt(12, "draft"), ...reply(13, "a2r1", [bash("tu9", "ls")], true)]);
  fs.writeFileSync(`${pm}/s1/subagents/agent-a2.meta.json`, JSON.stringify({ agentType: "Plan", description: "Draft the brief", toolUseId: "tu4" }));
}

describe("the PM's replies (step 1)", () => {
  it("tags each reply by the rules, once per message.id, with cost and context; sub-agents by description and by parent", () => {
    pmFolder(dir + "/pm");
    const r: Reply[] = pmReplies(dir + "/pm", { known });
    const tag = Object.fromEntries(r.map(x => [x.id, [x.card, x.how]]));
    expect(tag).toEqual({
      r1: ["T7", "command"], r2: ["T7", "carried"], r3: ["T8", "woke"], r4: ["T8", "carried"], r5: [null, "none"],
      r6: [null, "many"], r7: [null, "none"], r8: ["T9", "command"], r9: ["T9", "carried"], r10: ["T8", "woke"],
      a1r1: ["T9", "agent"], a1r2: ["T9", "agent"], a2r1: ["T8", "parent"],
    });
    const r1 = r.find(x => x.id === "r1")!;
    expect(r1).toMatchObject({ session: "s1", who: "pm", role: "pm", model: "claude-opus-5-5", ctx: 1100, at: at(1) });
    expect(r1.cost).toBeCloseTo((10 * 4 + 100 * 20 + 90 * 5 + 1000 * 0.2) / 1e6, 9);
    expect(r1.side).toBeUndefined();
    expect(r.filter(x => x.role === "reviewer").map(x => [x.session, x.who, x.side])).toEqual([["s1/agent-a1", "reviewer", true], ["s1/agent-a1", "reviewer", true]]);
    expect(r.find(x => x.id === "a2r1")).toMatchObject({ role: "agent", who: "Plan", side: true });
  });

  it("without `known`, any ID counts; a skipped file is left unread", () => {
    pmFolder(dir + "/pm");
    expect(pmReplies(dir + "/pm", { skip: (f: string) => f.endsWith("s1.jsonl") }).map((x: Reply) => x.id)).toEqual(["a1r1", "a1r2", "a2r1"]);
    expect(pmReplies(dir + "/pm").find((x: Reply) => x.id === "r1").card).toBe("T7");
  });
});

/** Member transcript lines: ringmaster team's opening prompt for `brief`, then replies (one by a sub-agent). */
const member = (brief: string) => [
  { type: "user", timestamp: at(0), message: { role: "user", content: `You are proj-eng1 (eng1 on the board) on the proj team. You are in your own git worktree on branch x. Read /h/MEMBER.md (your role), then /p/private/tasks/${brief} (your task).` } },
  ...reply(60, "m1"), ...reply(120, "m2", [{ type: "text", text: "a" }, { type: "text", text: "b" }]), ...reply(130, "m3", undefined, true),
];

describe("the members' replies (step 2)", () => {
  it("one entry per reply with its session's card; a misnamed brief goes to the card its done lines name", () => {
    const root = dir + "/projects";
    write(transcriptDir("/p/team/eng1", root) + "/a.jsonl", member("T46-member-pool.md"));
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", JSON.stringify({ at: at(125), kind: "done", text: "MP1: the pool" }) + "\n");
    const all = byDoneLines(teamSessions({ team: "/p/team", root }), readInbox(dir + "/inbox").filter((l: { kind: string }) => l.kind === "done")).all;
    const r: Reply[] = memberReplies(all);
    expect(r.map(x => [x.id, x.who, x.role, x.card, x.how, x.side ?? false, x.ctx])).toEqual([
      ["m1", "eng1", "member", "MP1", "session", false, 1100], ["m2", "eng1", "member", "MP1", "session", false, 1100], ["m3", "eng1", "member", "MP1", "session", true, 1100],
    ]);
  });
});

const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function cleanEnv(extra: Record<string, string>) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, ...extra };
}

describe("ringmaster stats replies (step 3)", () => {
  let repo: string, env: Record<string, string>, ledger: string;
  beforeEach(() => {
    repo = dir + "/proj";
    fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
    fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", teamDir: dir + "/team" }));
    fs.writeFileSync(repo + "/.ringmaster/team-status.json", JSON.stringify({ people: [], done: [] }));
    fs.writeFileSync(repo + "/.ringmaster/taken.json", JSON.stringify([{ id: "T7" }, { id: "T8" }, { id: "T9" }]));
    gitIn(repo, "init", "-q", "-b", "main"); gitIn(repo, "commit", "-q", "--allow-empty", "-m", "x");
    env = cleanEnv({ RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json" });
    pmFolder(transcriptDir(repo, dir + "/projects"));
    write(transcriptDir(dir + "/team/eng1", dir + "/projects") + "/m.jsonl", member("T9-thing.md"));
    write(repo + "/.ringmaster/inbox/eng1.jsonl", [{ at: at(125), kind: "done", text: "T9: the thing" }]);
    ledger = repo + "/.ringmaster/stats/replies.jsonl";
  });
  const stats = (...a: string[]) => spawnSync("node", [CORE + "/stats.mjs", ...a], { cwd: repo, env, encoding: "utf8" });

  it("builds the ledger, each reply once; a second run adds nothing; --dry writes nothing", () => {
    const dry = stats("replies", "--dry");
    expect(dry.status).toBe(0);
    expect(dry.stdout).toMatch(/^Would add 16 replies \(0\.\d MB\)/);
    expect(fs.existsSync(ledger)).toBe(false);
    const one = stats("replies");
    expect(one.status).toBe(0);
    expect(one.stdout).toMatch(/^Added 16 replies .*\(0 there before, 16 now\)/);
    expect(one.stdout).toMatch(/PM: 10 replies, 3 sub-agent replies/);
    expect(one.stdout).toMatch(/members: 3 replies/);
    const l: Reply[] = jsonl(ledger);
    expect(new Set(l.map(x => x.session + x.id)).size).toBe(16);
    expect(l.filter(x => x.role === "member").map(x => x.card)).toEqual(["T9", "T9", "T9"]);
    expect(fs.existsSync(repo + "/.ringmaster/stats/replies.lock")).toBe(false);
    const two = stats("replies");
    expect(two.stdout).toMatch(/^Added 0 replies .*\(16 there before, 16 now\)/);
    expect(jsonl(ledger)).toEqual(l);
  });

  it("a held lock exits 0 with \"already running\"; a stale one is taken over", () => {
    fs.mkdirSync(repo + "/.ringmaster/stats", { recursive: true });
    const lock = repo + "/.ringmaster/stats/replies.lock";
    fs.writeFileSync(lock, "{}");
    const held = stats("replies");
    expect(held.status).toBe(0);
    expect(held.stdout).toContain("already running");
    expect(fs.existsSync(ledger)).toBe(false);
    const old = new Date(Date.now() - 31 * 60_000);
    fs.utimesSync(lock, old, old);
    expect(stats("replies").stdout).toMatch(/^Added 16 replies/);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it("skips files last written over a day before the ledger's newest reply from their folder; a recent reply waits", () => {
    expect(stats("replies").status).toBe(0);
    // the PM's s1 grows by a reply, but was last written two days before a newer reply in the ledger
    const pm = transcriptDir(repo, dir + "/projects");
    fs.appendFileSync(`${pm}/s1.jsonl`, reply(60, "r11").map(l => JSON.stringify(l)).join("\n") + "\n");
    fs.appendFileSync(ledger, JSON.stringify({ at: new Date(Date.now() + 3 * 86_400_000).toISOString(), session: "s0", id: "x", who: "pm", role: "pm", card: null, how: "none", model: "m", cost: 0, ctx: 0 }) + "\n");
    expect(stats("replies").stdout).toMatch(/^Added 0 /);
    // newer than that: read; a reply under 2 minutes old is left for the next run
    const now = new Date(Date.now() + 3 * 86_400_000);
    fs.utimesSync(`${pm}/s1.jsonl`, now, now);
    fs.appendFileSync(`${pm}/s1.jsonl`, [{ type: "assistant", timestamp: new Date().toISOString(), message: { id: "r12", model: "claude-opus-5-5", content: [], usage } }].map(l => JSON.stringify(l)).join("\n") + "\n");
    fs.utimesSync(`${pm}/s1.jsonl`, now, now);
    expect(stats("replies").stdout).toMatch(/^Added 1 /);
    expect(jsonl(ledger).at(-1)).toMatchObject({ id: "r11", card: "T8", how: "carried" });
  });

  it("withLock runs the work once and lets the lock go, even when the work throws", () => {
    const lock = dir + "/l.lock";
    let ran = 0;
    expect(withLock(lock, () => { ran++; expect(withLock(lock, () => { ran += 10; })).toBe(false); })).toBe(true);
    expect(ran).toBe(1);
    expect(() => withLock(lock, () => { throw new Error("x"); })).toThrow("x");
    expect(fs.existsSync(lock)).toBe(false);
  });
});

/** A rounds line: from the first handover at 100 s, to `to`, the members' cost so far. */
const line = (to: number, cost: number | null, source = "done") => ({ id: "T9", from: at(100), to: at(to), cost, source });
const r = (s: number, role: string, cost: number | null, extra: Partial<Reply> = {}): Reply => ({ at: at(s), session: "s", id: `x${s}${role}`, who: role, role, card: "T9", how: "command", model: "m", cost, ctx: 1000, ...extra });

describe("the price of each round (step 4)", () => {
  it("three rounds give three prices plus round 0; the parts sum to the card's total", () => {
    const lines = [line(1000, 2), line(2000, 3.5), line(3000, 4, "merge")];
    const replies = [r(50, "pm", 0.1), r(100, "pm", 0.2), r(500, "pm", 0.3), r(600, "reviewer", 0.4), r(1500, "agent", 0.05), r(2500, "reviewer", 0.6), r(3500, "pm", 0.7), r(700, "member", 9)];
    const c = roundCosts(lines, replies);
    expect(c.before).toEqual({ pm: 0.3, reviewer: 0, total: 0.3 });
    expect(c.rounds.map((x: any) => [x.source, x.member, x.pm, x.reviewer, x.total])).toEqual([["done", 2, 0.3, 0.4, 2.7], ["done", 1.5, 0.05, 0, 1.55], ["merge", 0.5, 0, 0.6, 1.1]]);
    expect(c.after).toEqual({ pm: 0.7, reviewer: 0, total: 0.7 });
    expect([c.member, c.pm, c.reviewer]).toEqual([4, 1.35, 1]);
    expect(c.total).toBe(6.35);
    expect(c.before.total + c.after.total + c.rounds.reduce((a: number, x: any) => a + x.total, 0)).toBeCloseTo(c.total, 9);
  });

  it("an unknown cost leaves that round's members' cost and the next one's null; no rounds puts all of it before", () => {
    const c = roundCosts([line(1000, 2), line(2000, null), line(3000, 4)], []);
    expect(c.rounds.map((x: any) => x.member)).toEqual([2, null, null]);
    expect(c.total).toBe(4);
    const none = roundCosts([], [r(500, "pm", 0.3), r(600, "reviewer", 0.4)]);
    expect(none).toMatchObject({ rounds: [], before: { pm: 0.3, reviewer: 0.4 }, member: 0, total: 0.7 });
  });
});

describe("stats cost (step 5)", () => {
  it("per card, median and p90, per day, context per reply and the PM's untagged share, on a fixture ledger", () => {
    const now = T0 + 86_400_000;
    const cards = Array.from({ length: 11 }, (_, i) => ({ id: `T${i + 1}`, finished: at(5000), lines: [{ id: `T${i + 1}`, from: at(100), to: at(1000), cost: i + 1 }] }));
    cards.push({ id: "T50", finished: new Date(now - 40 * 86_400_000).toISOString(), lines: [{ id: "T50", from: at(100), to: at(1000), cost: 100 }] });
    const ledger = [
      ...cards.slice(0, 11).map((c, i) => r(500, "pm", 0.1 * (i + 1), { card: c.id, ctx: 100_000 + i })),
      r(600, "reviewer", 1, { card: "T1", side: true, ctx: 9 }),
      r(700, "pm", 2, { card: null, how: "none", ctx: 200_000 }),
      r(800, "member", 3, { card: "T1", ctx: 50_000 }), r(810, "member", 3, { card: "T1", ctx: 70_000, side: true }),
    ];
    const rep = costReport({ cards, ledger, days: 30, now });
    const totals = cards.slice(0, 11).map((c, i) => i + 1 + 0.1 * (i + 1) + (i === 0 ? 1 : 0));
    expect(rep.perCard.total).toEqual({ n: 11, median: 6.6, p90: Math.round(percentile(totals, 90) * 1e6) / 1e6 });
    expect(rep.perCard.total.p90).toBe(11);
    expect(rep.perCard.member).toMatchObject({ n: 11, median: 6, p90: 10 });
    expect(rep.perCard.pm).toMatchObject({ median: 0.6, p90: 1 });
    expect(rep.cards.find((c: { id: string }) => c.id === "T1")).toMatchObject({ member: 1, pm: 0.1, reviewer: 1, total: 2.1 });
    // the replies are minutes apart: one day, or two across a midnight
    expect(rep.perDay.reduce((a: number, d: { pm: number }) => a + d.pm, 0)).toBeCloseTo(9.6, 6);
    expect(rep.perDay.reduce((a: number, d: { member: number }) => a + d.member, 0)).toBeCloseTo(6, 6);
    expect(rep.ctx.pm).toEqual({ n: 12, median: 100_005.5, p90: 100_010 });
    expect(rep.ctx.member).toEqual({ n: 1, median: 50_000, p90: 50_000 });
    expect(rep.untagged).toEqual({ cost: 2, share: Math.round((2 / 9.6) * 1e6) / 1e6 });
  });

  it("the command prints each card's rounds and the window's numbers; --card one card", () => {
    const repo = dir + "/proj";
    fs.mkdirSync(repo + "/.ringmaster/stats", { recursive: true });
    fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", teamDir: dir + "/team" }));
    fs.writeFileSync(repo + "/.ringmaster/team-status.json", JSON.stringify({ people: [], done: [] }));
    fs.writeFileSync(repo + "/.ringmaster/taken.json", JSON.stringify([{ id: "T9", finished: { by: "merge", at: at(5000) } }]));
    fs.writeFileSync(repo + "/.ringmaster/stats/T9.rounds.jsonl", [line(1000, 2), line(2000, 3.5)].map(x => JSON.stringify(x) + "\n").join(""));
    fs.writeFileSync(repo + "/.ringmaster/stats/replies.jsonl", [r(500, "pm", 0.3), r(1500, "reviewer", 0.4)].map(x => JSON.stringify(x) + "\n").join(""));
    gitIn(repo, "init", "-q", "-b", "main");
    const env = cleanEnv({ RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json" });
    const run = (...a: string[]) => spawnSync("node", [CORE + "/stats.mjs", "cost", ...a], { cwd: repo, env, encoding: "utf8" });
    const all = run();
    expect(all.status).toBe(0);
    expect(all.stdout).toContain("T9 finished");
    expect(all.stdout).toContain("$4.20 (members $3.50, PM $0.30, reviewers $0.40)");
    expect(all.stdout).toContain("1 done to");
    expect(all.stdout).toMatch(/1 cards finished in the last 30 days/);
    expect(all.stdout).toMatch(/PM, no card: \$0\.00 \(0% of the PM's cost\)/);
    const one = JSON.parse(run("--card", "T9", "--json").stdout);
    expect(one.cards).toHaveLength(1);
    expect(one.cards[0].rounds.map((x: { total: number }) => x.total)).toEqual([2.3, 1.9]);
    expect(run("--card", "nope").status).toBe(2);
  });
});

describe("the merge adds new replies (step 6)", () => {
  let repo: string;
  const env = () => cleanEnv({ RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks",
    RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PM: "1",
    RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const put = (file: string, v: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
  /** A scratch project (as T472's merge test) with eng1's T65 branch, an answered merge decide and the PM's transcript; merged. */
  function merge(withLedger: boolean) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t475m-"));
    repo = dir + "/proj";
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    put(dir + "/machine.json", {});
    put(path.join(repo, ".gitignore"), ".ringmaster/\n");
    put(data("config.json"), { name: "proj", suite: "true" });
    put(path.join(repo, "app.txt"), "one\n");
    gitIn(repo, "add", "-A"); gitIn(repo, "commit", "-qm", "start");
    const tree = path.join(dir, "proj-team", "eng1");
    gitIn(repo, "worktree", "add", "-q", "-b", "feature/t65-merge", tree, "main");
    put(path.join(tree, "app.txt"), "ONE\n"); gitIn(tree, "add", "app.txt"); gitIn(tree, "commit", "-qm", "T65: the change");
    const head = gitIn(tree, "rev-parse", "--short=10", "HEAD");
    put(data("team-status.json"), { updated: "t", people: [{ who: "PM" }, { who: "eng1", tree, now: "T65: the merge" }], done: [] });
    put(data("taken.json"), [{ id: "T65", text: "the merge", at: "t" }]);
    put(data("decisions.json"), { decide: [{ id: "D346", title: "Merge: the merge (T65)", q: "Merge T65?", rec: "Merge", kind: "feature", branch: "feature/t65-merge", head }], look: [], run: [] });
    put(data("decisions-answers.json"), { D346: "Merge" });
    write(transcriptDir(repo, dir + "/projects") + "/s1.jsonl", [prompt(0, "The designer answered D346"), ...reply(1, "r1", [bash("tu1", "ringmaster merge feature/t65-merge D346")])]);
    if (withLedger) put(data("stats/replies.jsonl"), JSON.stringify({ at: at(0), session: "s0", id: "old", who: "pm", role: "pm", card: null, how: "none", model: "m", cost: 0, ctx: 0 }) + "\n");
    const t = Date.now();
    const r = spawnSync("node", [`${CORE}/merge.mjs`, "feature/t65-merge", "D346"], { env: env(), encoding: "utf8", cwd: repo });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), ms: Date.now() - t };
  }
  const norm = (s: string) => s.replace(/\b[0-9a-f]{7,40}\b/g, "<sha>").replace(/\/tmp\/ringmaster-t475m-[^/\s]+/g, "<dir>");
  async function waitLines(file: string, n: number, ms = 15_000) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise(ok => setTimeout(ok, 100))) if (fs.existsSync(file) && jsonl(file).length >= n) return true;
    return false;
  }

  it("with a ledger, the PM's reply lands in it soon after; without one, none is started; the merge says the same", async () => {
    const outer = dir;
    const no = merge(false);
    expect(no.code).toBe(0);
    await new Promise(ok => setTimeout(ok, 1500));
    expect(fs.existsSync(data("stats/replies.jsonl"))).toBe(false);
    const noDir = dir;
    const yes = merge(true);
    expect(yes.code).toBe(0);
    expect(yes.err).toBe(no.err);
    expect(norm(yes.out)).toBe(norm(no.out));
    expect(await waitLines(data("stats/replies.jsonl"), 2)).toBe(true);
    expect(jsonl(data("stats/replies.jsonl")).map((x: Reply) => [x.id, x.card, x.how])).toEqual([["old", null, "none"], ["r1", "T65", "command"]]);
    removeScratch(noDir); removeScratch(dir);
    dir = outer;
  }, 60_000);
});

describe("review round 1", () => {
  it("(1) a reply is settled by its last line: one still writing blocks waits, and `last` never reaches the ledger", () => {
    const pm = dir + "/pm", ledgerFile = dir + "/stats/replies.jsonl";
    const fresh = new Date().toISOString();
    write(`${pm}/s1.jsonl`, [
      prompt(0, "go on T7"), ...reply(1, "r1"),
      ...reply(2, "r2", [{ type: "text", text: "a" }]), { ...reply(2, "r2", [{ type: "text", text: "b" }])[0], timestamp: fresh },
    ]);
    const collect = ({ skip }: any) => pmReplies(pm, { known, skip });
    const { add } = newReplies({ ledgerFile, collect });
    expect(add.map((x: Reply) => x.id)).toEqual(["r1"]);
    appendReplies(ledgerFile, add);
    expect(Object.keys(jsonl(ledgerFile)[0])).not.toContain("last");
    expect(newReplies({ ledgerFile, collect, now: Date.now() + 3 * 60_000 }).add.map((x: Reply) => [x.id, x.at])).toEqual([["r2", at(2)]]);
  });

  it("(2) a message id is one reply, whichever session holds it: a resumed or forked session's copies count once", () => {
    const pm = dir + "/pm", ledgerFile = dir + "/stats/replies.jsonl";
    write(`${pm}/s1.jsonl`, [prompt(0, "go on T7"), ...reply(1, "r1"), ...reply(2, "r2")]);
    write(`${pm}/s2.jsonl`, [prompt(0, "go on T7"), ...reply(1, "r1"), ...reply(3, "r3")]);
    const collect = ({ skip }: any) => pmReplies(pm, { known, skip });
    const { add } = newReplies({ ledgerFile, collect });
    expect(add.map((x: Reply) => x.id).sort()).toEqual(["r1", "r2", "r3"]);
    appendReplies(ledgerFile, add);
    write(`${pm}/s3.jsonl`, [prompt(0, "go on T7"), ...reply(1, "r1"), ...reply(2, "r2")]);
    expect(newReplies({ ledgerFile, collect }).add).toEqual([]);
  });

  it("(3) a member session with no done line yet is left out, then ledgered with the card its done names", () => {
    const root = dir + "/projects";
    write(transcriptDir("/p/team/eng1", root) + "/a.jsonl", member("T46-member-pool.md"));
    const all = teamSessions({ team: "/p/team", root });
    expect(memberReplies(byDoneLines(all, []).all, { dones: [] })).toEqual([]);
    // another member's done, or one outside the session, doesn't count
    const off = [{ at: at(125), kind: "done", who: "eng2", text: "MP1: x" }, { at: at(500), kind: "done", who: "eng1", text: "MP1: x" }];
    expect(memberReplies(byDoneLines(all, off).all, { dones: off })).toEqual([]);
    const dones = [{ at: at(125), kind: "done", who: "eng1", text: "MP1: the pool" }];
    expect(memberReplies(byDoneLines(all, dones).all, { dones }).map((x: Reply) => [x.id, x.card])).toEqual([["m1", "MP1"], ["m2", "MP1"], ["m3", "MP1"]]);
  });

  it("(4) `ringmaster looks add` works on the card its look names (rule 1)", () => {
    expect(commandCards(`cp a b && ringmaster looks add '{"id":"L-T185","title":"Startup page"}'`, new Set(["T185", "T181"]))).toEqual(["T185"]);
  });
});

describe("review round 2 (CodeRabbit on PR #123)", () => {
  it("(1) a branch's card keeps its lowercase suffix: t7a-work is T7a", () => {
    expect(cardsIn("on t7a-work, then t12-x and T7a again")).toEqual(["T7a", "T12"]);
    expect(cardsIn("t7a-work", new Set(["T7a"]))).toEqual(["T7a"]);
  });

  it("(2) a sub-agent's transcript growing under an old main transcript counts as the session's last write", () => {
    const main = dir + "/pm/s1.jsonl", kid = dir + "/pm/s1/subagents/agent-a1.jsonl";
    write(main, [prompt(0, "x")]); write(kid, [prompt(0, "y")]);
    const old = new Date(Date.now() - 5 * 86_400_000);
    for (const f of [main, kid, path.dirname(kid)]) fs.utimesSync(f, old, old);
    expect(lastWritten(main)).toBeLessThan(Date.now() - 4 * 86_400_000);
    fs.appendFileSync(kid, JSON.stringify(prompt(1, "z")) + "\n");
    fs.utimesSync(path.dirname(kid), old, old);
    expect(lastWritten(main)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("(3) an unknown reply cost keeps its round, card and day unknown; such a card is left out of median/p90 and counted", () => {
    const c = roundCosts([line(1000, 2)], [r(500, "pm", null), r(600, "reviewer", 0.4)]);
    expect(c.rounds[0]).toMatchObject({ pm: null, reviewer: 0.4, total: null });
    expect([c.pm, c.total]).toEqual([null, null]);
    const now = T0 + 86_400_000;
    const cards = [1, 2, 3].map(i => ({ id: `T${i}`, finished: at(5000), lines: [{ id: `T${i}`, from: at(100), to: at(1000), cost: i }] }));
    const rep = costReport({ cards, ledger: [r(500, "pm", 0.5, { card: "T1" }), r(500, "pm", null, { card: "T3", id: "u" })], days: 30, now });
    expect(rep.perCard.total).toEqual({ n: 2, median: 1.75, p90: 2 }); // T1 1.5, T2 2; T3 unknown
    expect(rep.perCard.member.n).toBe(2);
    expect(rep.perCard.unknown).toBe(1);
    expect(rep.perDay.some((d: { pm: number | null }) => d.pm === null)).toBe(true);
  });

  it("(4) stats cost --json with no ledger prints valid JSON; the notice goes to stderr", () => {
    const repo = dir + "/proj";
    fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
    fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", teamDir: dir + "/team" }));
    fs.writeFileSync(repo + "/.ringmaster/team-status.json", JSON.stringify({ people: [], done: [] }));
    fs.writeFileSync(repo + "/.ringmaster/taken.json", "[]");
    gitIn(repo, "init", "-q", "-b", "main");
    const env = cleanEnv({ RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json" });
    const out = spawnSync("node", [CORE + "/stats.mjs", "cost", "--json"], { cwd: repo, env, encoding: "utf8" });
    expect(out.status).toBe(0);
    expect(JSON.parse(out.stdout).cards).toEqual([]);
    expect(out.stderr).toContain("no ledger yet");
  });
});
