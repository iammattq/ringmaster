// T468: the daily rows (core/board/usage-days.mjs): one row per agent session, per local day and per model, kept in
// <state>/usage-days/<day>.json from Claude Code's, Codex's and agy's logs, read incrementally through cursor.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { lastContext } from "../core/transcript.mjs";
import { codexEvent, codexLine, codexRoots, dayScanner, machine, usageDaysDir } from "../core/board/usage-collect.mjs";
import { CTX_EDGES, ctxBucket, rowsScanner, slotOf } from "../core/board/usage-days.mjs";
import { PRICES_AT, replyCost } from "../core/stats.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-days-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const jsonl = (lines: unknown[]) => lines.map(l => JSON.stringify(l)).join("\n") + "\n";
const append = (f: string, lines: unknown[]) => fs.appendFileSync(f, jsonl(lines));

const at = (d: number, h = 12, min = 0) => new Date(2026, 11, d, h, min).toISOString(); // a local time in December 2026
const NOW = new Date(2026, 11, 5, 15).getTime(); // local 2026-12-05 15:00
const PROJECTS = [{ name: "proj", root: "/work/proj" }];
const SID = "aaaaaaaa-0000-4000-8000-000000000001", SID2 = "aaaaaaaa-0000-4000-8000-000000000002";

type Row = { day: string; agent: string; session: string; project: string | null; member: string | null; card: string | null; model: string | null;
  tokens: Record<string, number>; cost: number | null; pricesAt: string; slots: number[]; replies: number; ctx: Record<string, number> };

/** A fresh machine: its home (with .claude, .codex, .gemini under it), its state folder and its day files' folder. */
function world() {
  const root = fs.mkdtempSync(path.join(dir, "w-"));
  const home = root + "/home", state = root + "/state", days = root + "/state/usage-days";
  const scanner = (o: Record<string, unknown> = {}) => rowsScanner({ projects: PROJECTS, m: machine({ platform: "linux", env: {}, home }), dir: days,
    stateOf: (name: string) => `${state}/${name}`, tmp: "/tmpx", claudeTmp: "/tmpx/claude-1000", ...o });
  const claude = (folder: string, rel: string) => `${home}/.claude/projects/${folder}/${rel}`;
  const rows = (day: string): Row[] => JSON.parse(fs.readFileSync(`${days}/${day}.json`, "utf8")).rows;
  const registry = (history: Record<string, unknown[]>) => put(`${state}/proj/sessions.json`, JSON.stringify({ members: [], history }));
  return { root, home, state, days, scanner, claude, rows, registry };
}

const usage = (o: Record<string, unknown> = {}) => ({ input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 100, cache_creation_input_tokens: 0, ...o });
const reply = (id: string, ts: string, u: Record<string, unknown> = usage(), model = "claude-opus-5-5") =>
  ({ type: "assistant", timestamp: ts, uuid: id + "-u", message: { id, role: "assistant", model, usage: u, content: [{ type: "text", text: "ok" }] } });
const user = (text: string, ts: string, o: Record<string, unknown> = {}) => ({ type: "user", timestamp: ts, message: { role: "user", content: text }, ...o });
const handover = (card: string) => `You are proj-eng1 (eng1 on the board) on the proj team. Read /work/proj/private/tasks/${card}-thing.md (your task).`;

describe("step 1: buckets, slots, the folder", () => {
  it("buckets a context by its lower edge; a reply at exactly 20k is in the 20k bucket", () => {
    expect(CTX_EDGES).toEqual([0, 10_000, 20_000, 40_000, 60_000, 80_000, 100_000, 150_000, 185_000, 200_000, 300_000, 500_000, 1_000_000]);
    expect([0, 9_999, 10_000, 19_999, 20_000, 20_001, 149_999, 150_000, 184_999, 185_000, 999_999, 1_000_000, 3_000_000].map(ctxBucket))
      .toEqual([0, 0, 10_000, 10_000, 20_000, 20_000, 100_000, 150_000, 150_000, 185_000, 500_000, 1_000_000, 1_000_000]);
  });

  it("slots a time into its local day's 10-minute slot: 23:55 is 143, midnight 0", () => {
    expect(slotOf(new Date(2026, 11, 5, 23, 55).getTime())).toBe(143);
    expect(slotOf(new Date(2026, 11, 5, 0, 0).getTime())).toBe(0);
    expect(slotOf(new Date(2026, 11, 5, 10, 19).getTime())).toBe(61);
  });

  it("keeps its folder in the machine's state root, next to the usage history", () => {
    expect(usageDaysDir({ RINGMASTER_STATE_ROOT: "/s" })).toBe("/s/usage-days");
  });

  it("with no logs, a scan writes today's file with no rows and reads nothing", async () => {
    const w = world();
    expect(await w.scanner().scan(NOW)).toEqual({ read: 0, wrote: 1 });
    expect(JSON.parse(fs.readFileSync(`${w.days}/2026-12-05.json`, "utf8"))).toEqual({ v: 1, rows: [] });
  });
});

describe("step 2: Claude's rows", () => {
  it("one row per session per day: a session crossing midnight gives two, each with its slots, tokens, ctx and cost", async () => {
    const w = world();
    const u = usage({ input_tokens: 5, cache_read_input_tokens: 19_995, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } });
    put(w.claude("-work-proj-team-eng1", `${SID}.jsonl`), jsonl([
      user(handover("T12"), at(4, 23, 50)),
      reply("m1", at(4, 23, 55), u),
      reply("m1", at(4, 23, 55), u), // the same reply's next content block
      reply("m2", at(5, 0, 5)),
    ]));
    await w.scanner().scan(NOW);
    const [a] = w.rows("2026-12-04"), [b] = w.rows("2026-12-05");
    expect(a).toEqual({
      day: "2026-12-04", agent: "claude", session: SID, project: "proj", member: "eng1", card: "T12", model: "claude-opus-5-5",
      tokens: { input: 5, output: 20, cacheRead: 19_995, cacheWrite5m: 100, cacheWrite1h: 200 },
      cost: Math.round(replyCost("claude-opus-5-5", u) * 1e6) / 1e6, pricesAt: PRICES_AT, slots: [143], replies: 1, ctx: { 20000: 1 },
    });
    expect(b).toMatchObject({ day: "2026-12-05", session: SID, card: "T12", slots: [0], replies: 1, ctx: { 0: 1 } });
  });

  it("a grown file adds only its new replies, even one whose lines span two scans", async () => {
    const w = world();
    const f = w.claude("-work-proj-team-eng1", `${SID}.jsonl`);
    put(f, jsonl([reply("m1", at(5, 9)), reply("m2", at(5, 9, 30))]));
    const s = w.scanner();
    await s.scan(NOW);
    expect(w.rows("2026-12-05")[0]).toMatchObject({ replies: 2, slots: [54, 57] });
    append(f, [reply("m2", at(5, 9, 30)), reply("m3", at(5, 10))]); // m2's second block, then a new reply
    expect(await s.scan(NOW)).toMatchObject({ read: 1 });
    expect(w.rows("2026-12-05")[0]).toMatchObject({ replies: 3, slots: [54, 57, 60], tokens: { input: 30, output: 60, cacheRead: 300 } });
  });

  it("sub-agents' lines join their session's row; a Haiku reply gets its own row; an unpriced model's cost is null", async () => {
    const w = world();
    put(w.claude("-work-proj", `${SID}.jsonl`), jsonl([reply("m1", at(5, 9)), reply("m9", at(5, 9, 1), usage(), "claude-mystery-1")]));
    put(w.claude("-work-proj", `${SID}/subagents/agent-a1.jsonl`), jsonl([
      reply("s1", at(5, 9, 10), usage(), "claude-opus-5-5"),
      reply("s2", at(5, 9, 11), usage(), "claude-haiku-5-5"),
    ]));
    await w.scanner().scan(NOW);
    const rows = w.rows("2026-12-05");
    expect(rows.map(r => [r.session, r.model, r.replies, r.member])).toEqual([
      [SID, "claude-haiku-5-5", 1, "pm"],
      [SID, "claude-mystery-1", 1, "pm"],
      [SID, "claude-opus-5-5", 2, "pm"],
    ]);
    expect(rows.find(r => r.model === "claude-mystery-1")!.cost).toBeNull();
    expect(rows.find(r => r.model === "claude-opus-5-5")!.cost).toBeGreaterThan(0);
  });

  it("the card: a handover's, else the registry's brief for the session; a folder of no project has no owner", async () => {
    const w = world();
    w.registry({ eng2: [{ session: SID2, branch: "t7", task: "private/tasks/T7-seven.md", at: 1 }] });
    put(w.claude("-work-proj-team-eng2", `${SID2}.jsonl`), jsonl([user("PROMPT= something else", at(5, 8)), reply("m1", at(5, 9))]));
    put(w.claude("-somewhere-else", `${SID}.jsonl`), jsonl([reply("m2", at(5, 9))]));
    await w.scanner().scan(NOW);
    const rows = w.rows("2026-12-05");
    expect(rows.find(r => r.session === SID2)).toMatchObject({ project: "proj", member: "eng2", card: "T7" });
    expect(rows.find(r => r.session === SID)).toMatchObject({ project: null, member: null, card: null });
  });

  it("the first run reads only files touched in the last 30 days", async () => {
    const w = world();
    const f = w.claude("-work-proj", `${SID}.jsonl`);
    put(f, jsonl([reply("m1", at(5, 9))]));
    const old = (NOW - 31 * 86_400_000) / 1000;
    fs.utimesSync(f, old, old);
    expect(await w.scanner().scan(NOW)).toEqual({ read: 0, wrote: 1 });
    expect(w.rows("2026-12-05")).toEqual([]);
  });
});

describe("step 3: Codex's rows", () => {
  const meta = (id: string, cwd: string) => ({ timestamp: at(5, 9), type: "session_meta", payload: { id, cwd, base_instructions: { text: "…" } } });
  const turn = (model: string) => ({ timestamp: at(5, 9), type: "turn_context", payload: { cwd: "/x", model } });
  const tokens = (ts: string, last: Record<string, number>, total: Record<string, number> = last) =>
    ({ timestamp: ts, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: total, last_token_usage: last } } });
  const codex = (w: ReturnType<typeof world>, name: string, lines: unknown[]) => put(`${w.home}/.codex/sessions/2026/12/05/${name}.jsonl`, jsonl(lines));

  it("agrees with live context and last-turn totals on the T671 eng1 rollout", () => {
    const file = world().root + "/real.jsonl";
    const event = tokens("2026-12-12T22:10:32.147Z",
      { input_tokens: 16286, cached_input_tokens: 9728, cache_write_input_tokens: 0, output_tokens: 122, reasoning_output_tokens: 0, total_tokens: 16408 },
      { input_tokens: 26015, cached_input_tokens: 9728, cache_write_input_tokens: 0, output_tokens: 224, reasoning_output_tokens: 0, total_tokens: 26239 });
    const line = JSON.stringify(event);
    put(file, jsonl([event]));
    expect(lastContext(file)).toBe(16286);
    expect(codexEvent(line, NOW)?.reply).toMatchObject({ ctx: lastContext(file), tokens: { input: 6558, cacheRead: 9728, output: 122 } });
    expect(codexLine(line, NOW)?.[1]).toBe(16408);
    const cached = tokens(at(5), { input_tokens: 100_000, cached_input_tokens: 90_000 });
    put(file, jsonl([cached]));
    expect(lastContext(file)).toBe(100_000);
    expect(codexEvent(JSON.stringify(cached), NOW)?.reply.ctx).toBe(lastContext(file));
  });

  it("discovers new worker homes and counts each session event once across resume, archive and restart", async () => {
    const w = world();
    const m = machine({ home: w.home, env: { RINGMASTER_STATE_ROOT: w.state } });
    const ring = dayScanner("codex", () => codexRoots(m));
    const rows = w.scanner({ m });
    await rows.scan(NOW);
    await ring.scan(NOW);
    const home = w.state + "/proj/codex/home/eng2";
    const active = home + "/sessions/a.jsonl";
    const header = [meta("worker", "/work/proj-team/eng2"), turn("gpt-a")];
    const last = { input_tokens: 185_000, cached_input_tokens: 90_000, output_tokens: 10 };
    const first = tokens(at(5, 9), last);
    put(active, jsonl([...header, first, first]));
    await rows.scan(NOW);
    expect(w.rows("2026-12-05")).toMatchObject([{ member: "eng2", replies: 1, ctx: { 185000: 1 } }]);
    expect((await ring.scan(NOW)).at(-1)?.messageCount).toBe(185_010);

    const next = tokens(at(5, 10), last, { input_tokens: 370_000, output_tokens: 20 });
    append(active, [next, first]);
    put(home + "/archived_sessions/copy.jsonl", jsonl([...header, first, next]));
    const replay = tokens(at(5, 11), last, { output_tokens: 20, input_tokens: 370_000 });
    codex(w, "resume", [...header, replay, tokens(at(5, 12), last, { input_tokens: 555_000, output_tokens: 30 })]);
    put(w.state + "/other/codex/home/eng3/sessions/b.jsonl", jsonl([meta("other", "/other"), first]));
    const restarted = w.scanner({ m });
    await restarted.scan(NOW);
    expect(w.rows("2026-12-05")).toMatchObject([
      { session: "other", replies: 1 },
      { session: "worker", replies: 3, tokens: { input: 285_000, cacheRead: 270_000, output: 30 }, slots: [54, 60, 72] },
    ]);
    expect((await ring.scan(NOW)).at(-1)?.messageCount).toBe(4 * 185_010);
    fs.unlinkSync(active);
    expect(await restarted.scan(NOW)).toEqual({ read: 0, wrote: 0 });
    expect((await ring.scan(NOW)).at(-1)?.messageCount).toBe(4 * 185_010);
    expect(await w.scanner({ m }).scan(NOW)).toEqual({ read: 0, wrote: 0 });
  });

  it("upgrades a saved pre-event cursor once even when the file did not grow", async () => {
    const w = world();
    const event = tokens(at(5), { input_tokens: 10 });
    codex(w, "legacy", [meta("old", "/work/proj"), event]);
    await w.scanner().scan(NOW);
    const file = w.days + "/cursor.json";
    const cursor = JSON.parse(fs.readFileSync(file, "utf8"));
    delete cursor.files[Object.keys(cursor.files)[0]].events;
    put(file, JSON.stringify(cursor));
    expect(await w.scanner().scan(NOW)).toEqual({ read: 1, wrote: 0 });
    expect(await w.scanner().scan(NOW)).toEqual({ read: 0, wrote: 0 });
  });

  it("owns a session by its cwd: a team worktree, a member's /tmp/ringmaster scratch, a Claude session's scratchpad", async () => {
    const w = world();
    put(w.claude("-work-proj-team-eng1", `${SID}.jsonl`), jsonl([user(handover("T12"), at(5, 8)), reply("m1", at(5, 8, 30))]));
    codex(w, "rollout-a", [meta("cx-a", "/work/proj-team/eng2/sub"), turn("gpt-a"), tokens(at(5, 9), { input_tokens: 100, cached_input_tokens: 60, output_tokens: 5 })]);
    codex(w, "rollout-b", [meta("cx-b", "/tmpx/ringmaster/proj/eng3/codex-t1"), turn("gpt-a"), tokens(at(5, 9), { input_tokens: 10, output_tokens: 5 })]);
    codex(w, "rollout-c", [meta("cx-c", `/tmpx/claude-1000/-work-proj-team-eng1/${SID}/scratchpad`), turn("gpt-a"), tokens(at(5, 9), { input_tokens: 10, output_tokens: 5 })]);
    codex(w, "rollout-d", [meta("cx-d", "/work/proj"), turn("gpt-a"), tokens(at(5, 9), { input_tokens: 10, output_tokens: 5 })]);
    await w.scanner().scan(NOW);
    const of = (s: string) => w.rows("2026-12-05").find(r => r.session === s)!;
    expect(of("cx-a")).toEqual({
      day: "2026-12-05", agent: "codex", session: "cx-a", project: "proj", member: "eng2", card: null, model: "gpt-a",
      tokens: { input: 40, output: 5, cacheRead: 60, cacheWrite5m: 0, cacheWrite1h: 0 }, cost: null, pricesAt: PRICES_AT, slots: [54], replies: 1, ctx: { 0: 1 },
    });
    expect(of("cx-b")).toMatchObject({ project: "proj", member: "eng3", card: null });
    expect(of("cx-c")).toMatchObject({ project: "proj", member: "eng1", card: "T12" });
    expect(of("cx-d")).toMatchObject({ project: "proj", member: "pm" });
  });

  it("a model change mid-file gives a row per model; a repeated token_count counts once; ctx is the turn's input", async () => {
    const w = world();
    const t1 = { input_tokens: 25_000, output_tokens: 5 }, t2 = { input_tokens: 50_000, output_tokens: 7 };
    codex(w, "rollout-m", [
      meta("cx-m", "/work/proj"), turn("gpt-a"),
      tokens(at(5, 9), t1, { input_tokens: 25_000, output_tokens: 5 }),
      tokens(at(5, 9), t1, { input_tokens: 25_000, output_tokens: 5 }), // the same turn's event again
      turn("gpt-b"),
      tokens(at(5, 10), t2, { input_tokens: 75_000, output_tokens: 12 }),
    ]);
    await w.scanner().scan(NOW);
    expect(w.rows("2026-12-05").map(r => [r.model, r.replies, r.tokens.input, r.ctx])).toEqual([
      ["gpt-a", 1, 25_000, { 20000: 1 }],
      ["gpt-b", 1, 50_000, { 40000: 1 }],
    ]);
  });
});

describe("step 4: Gemini's rows", () => {
  it("reads transcript_full.jsonl's PLANNER_RESPONSEs; member and card from the registry's agy entry", async () => {
    const w = world();
    const conv = "c0ffee00-0000-4000-8000-000000000003";
    w.registry({ eng2: [{ session: conv, branch: "t9", task: "private/tasks/T9-nine.md", at: 1, agent: "agy", model: "gemini-x" }] });
    const logs = `${w.home}/.gemini/antigravity-cli/brain/${conv}/.system_generated/logs`;
    const lines = [
      { step_index: 1, type: "USER_INPUT", created_at: at(5, 9) },
      { step_index: 2, source: "MODEL", type: "PLANNER_RESPONSE", created_at: at(5, 9, 1), model: "gemini-x", input_tokens: 1000, cache_read_tokens: 9000, output_tokens: 40 },
      { step_index: 4, source: "MODEL", type: "PLANNER_RESPONSE", created_at: at(5, 9, 12), model: "gemini-x", input_tokens: 500, cache_read_tokens: 9500, output_tokens: 10 },
    ];
    put(`${logs}/transcript_full.jsonl`, jsonl(lines));
    put(`${logs}/transcript.jsonl`, jsonl(lines)); // agy's other copy: not read
    await w.scanner().scan(NOW);
    expect(w.rows("2026-12-05")).toEqual([{
      day: "2026-12-05", agent: "gemini", session: conv, project: "proj", member: "eng2", card: "T9", model: "gemini-x",
      tokens: { input: 1500, output: 50, cacheRead: 18_500, cacheWrite5m: 0, cacheWrite1h: 0 }, cost: null, pricesAt: PRICES_AT, slots: [54, 55], replies: 2, ctx: { 10000: 2 },
    }]);
  });
});

describe("step 6: restarts and rewrites", () => {
  const snapshot = (d: string) => Object.fromEntries(fs.readdirSync(d).map(f => [f, [fs.readFileSync(`${d}/${f}`, "utf8"), fs.statSync(`${d}/${f}`).mtimeMs]]));

  it("a second scanner from the same cursor.json adds nothing and changes no byte", async () => {
    const w = world();
    put(w.claude("-work-proj-team-eng1", `${SID}.jsonl`), jsonl([user(handover("T12"), at(4, 8)), reply("m1", at(4, 9)), reply("m2", at(5, 9))]));
    await w.scanner().scan(NOW);
    const before = snapshot(w.days);
    expect(Object.keys(before).sort()).toEqual(["2026-12-04.json", "2026-12-05.json", "cursor.json"]);
    expect(await w.scanner().scan(NOW)).toEqual({ read: 0, wrote: 0 });
    expect(snapshot(w.days)).toEqual(before);
  });

  it("a shrunk file is read again from 0, its old counts taken out of its rows first", async () => {
    const w = world();
    const f = w.claude("-work-proj", `${SID}.jsonl`);
    put(f, jsonl([reply("m1", at(4, 9)), reply("m2", at(5, 9)), reply("m3", at(5, 9, 30))]));
    await w.scanner().scan(NOW);
    expect(w.rows("2026-12-05")[0].replies).toBe(2);
    put(f, jsonl([reply("n1", at(5, 11))])); // rewritten, shorter
    await w.scanner().scan(NOW);
    expect(w.rows("2026-12-04")).toEqual([]);
    expect(w.rows("2026-12-05")).toMatchObject([{ replies: 1, slots: [66] }]);
  });

  it("a day file no new reply falls in keeps its mtime", async () => {
    const w = world();
    const f = w.claude("-work-proj", `${SID}.jsonl`);
    put(f, jsonl([reply("m1", at(4, 9)), reply("m2", at(5, 9))]));
    const s = w.scanner();
    await s.scan(NOW);
    const old = new Date(2026, 0, 1);
    fs.utimesSync(`${w.days}/2026-12-04.json`, old, old);
    append(f, [reply("m3", at(5, 10))]);
    await s.scan(NOW);
    expect(fs.statSync(`${w.days}/2026-12-04.json`).mtimeMs).toBe(old.getTime());
    expect(w.rows("2026-12-05")[0].replies).toBe(2);
  });
});

describe("round 2: edges", () => {
  it("a partial last line waits for its newline, then counts once", async () => {
    const w = world();
    const f = w.claude("-work-proj", `${SID}.jsonl`);
    const line = JSON.stringify(reply("m2", at(5, 10)));
    put(f, jsonl([reply("m1", at(5, 9))]) + line.slice(0, 40));
    const s = w.scanner();
    await s.scan(NOW);
    expect(w.rows("2026-12-05")[0].replies).toBe(1);
    fs.appendFileSync(f, line.slice(40) + "\n");
    await s.scan(NOW);
    expect(w.rows("2026-12-05")[0]).toMatchObject({ replies: 2, slots: [54, 60] });
  });

  it("the cursor keeps the last 64 reply ids", async () => {
    const w = world();
    put(w.claude("-work-proj", `${SID}.jsonl`), jsonl(Array.from({ length: 70 }, (_, i) => reply(`m${i}`, at(5, 9)))));
    await w.scanner().scan(NOW);
    const cur = JSON.parse(fs.readFileSync(`${w.days}/cursor.json`, "utf8")).files;
    const recent = (Object.values(cur)[0] as { recent: string[] }).recent;
    expect(recent).toHaveLength(64);
    expect(recent[0]).toBe("m6");
    expect(recent.at(-1)).toBe("m69");
    expect(w.rows("2026-12-05")[0].replies).toBe(70);
  });

  it("a recomputed row equal to the file's leaves the file untouched", async () => {
    const w = world();
    const f = w.claude("-work-proj", `${SID}.jsonl`);
    put(f, jsonl([user("hello", at(5, 8)), reply("m1", at(5, 9))]));
    const s = w.scanner();
    await s.scan(NOW);
    const file = `${w.days}/2026-12-05.json`, old = new Date(2026, 0, 1);
    fs.utimesSync(file, old, old);
    put(f, jsonl([reply("m1", at(5, 9))])); // shorter: read again from 0, its row recomputed the same
    expect(await s.scan(NOW)).toMatchObject({ read: 1, wrote: 0 });
    expect(fs.statSync(file).mtimeMs).toBe(old.getTime());
  });

  it("a shrunk Codex file forgets its last total: the same total read again counts", async () => {
    const w = world();
    const f = `${w.home}/.codex/sessions/2026/12/05/rollout-s.jsonl`;
    const tc = { timestamp: at(5, 9), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 10, output_tokens: 5 }, last_token_usage: { input_tokens: 10, output_tokens: 5 } } } };
    put(f, jsonl([{ timestamp: at(5, 9), type: "session_meta", payload: { id: "cx-s", cwd: "/work/proj" } }, { timestamp: at(5, 9), type: "turn_context", payload: { model: "gpt-a" } }, tc]));
    const s = w.scanner();
    await s.scan(NOW);
    put(f, jsonl([tc]));
    await s.scan(NOW);
    expect(w.rows("2026-12-05")).toMatchObject([{ session: "cx-s", replies: 1, tokens: { input: 10, output: 5 } }]);
  });

  it("a day file that can't be parsed is logged and left as it is", async () => {
    const w = world();
    const f = w.claude("-work-proj", `${SID}.jsonl`);
    put(f, jsonl([reply("m1", at(5, 9))]));
    put(`${w.days}/2026-12-05.json`, "{ not json");
    const log = vi.fn();
    await w.scanner({ log }).scan(NOW);
    expect(fs.readFileSync(`${w.days}/2026-12-05.json`, "utf8")).toBe("{ not json");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("2026-12-05.json can't be read; left as it is"));
  });

  it("a card found later is written into every day the file counted in", async () => {
    const w = world();
    const f = w.claude("-work-proj-team-eng2", `${SID2}.jsonl`);
    put(f, jsonl([reply("m1", at(4, 9))]));
    const s = w.scanner();
    await s.scan(NOW);
    expect(w.rows("2026-12-04")[0].card).toBeNull();
    w.registry({ eng2: [{ session: SID2, task: "private/tasks/T7-seven.md", at: 1 }] });
    append(f, [reply("m2", at(5, 9))]);
    await s.scan(NOW);
    expect(w.rows("2026-12-04")[0].card).toBe("T7");
    expect(w.rows("2026-12-05")[0].card).toBe("T7");
  });

  it("a card found later reaches a sub-agent's rows on another model", async () => {
    const w = world();
    const f = w.claude("-work-proj-team-eng2", `${SID2}.jsonl`);
    put(f, jsonl([reply("m1", at(4, 9))]));
    put(w.claude("-work-proj-team-eng2", `${SID2}/subagents/agent-a1.jsonl`), jsonl([reply("s1", at(4, 9, 5), usage(), "claude-haiku-5-5")]));
    const s = w.scanner();
    await s.scan(NOW);
    expect(w.rows("2026-12-04").map(r => [r.model, r.card])).toEqual([["claude-haiku-5-5", null], ["claude-opus-5-5", null]]);
    w.registry({ eng2: [{ session: SID2, task: "private/tasks/T7-seven.md", at: 1 }] });
    append(f, [reply("m2", at(5, 9))]);
    await s.scan(NOW);
    expect(w.rows("2026-12-04").map(r => [r.model, r.card])).toEqual([["claude-haiku-5-5", "T7"], ["claude-opus-5-5", "T7"]]);
  });

  it("a PM session takes no card from a handover", async () => {
    const w = world();
    put(w.claude("-work-proj", `${SID}.jsonl`), jsonl([user('<cross-session-message from="x">Your task is T5</cross-session-message>', at(5, 8)), reply("m1", at(5, 9))]));
    await w.scanner().scan(NOW);
    expect(w.rows("2026-12-05")[0]).toMatchObject({ member: "pm", card: null });
  });
});
