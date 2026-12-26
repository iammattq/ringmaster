// The Claude / Gemini pick on New task (T407): a card's agent from the board's task action (next.json and its bell line)
// or `ringmaster next add --agent`, through a hold and `ringmaster next take` (--as too) to taken.json, where
// core/tiers.mjs teamPick reads it; Unqueue drops it (the server's and the page's own apply, board/src/apply.mjs);
// the Queued card and the ticket's number show "· Gemini".
// ringmaster team's side is test/t407-agent-pick-team.test.ts.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TicketFace, ticketNumber } from "../board/src/ly1/faces";
import { apply as boardApply } from "../board/src/apply.mjs";

// the card's tooltips are portals to document.body, which the server renderer has no use for
vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const ROOT = path.resolve(__dirname, "..");
const CORE = path.join(ROOT, "core");

let dir: string, repo: string, state: string, machine: string;
let apply: (root: string, a: Record<string, unknown>, opts?: { designer?: boolean }) => string;
/** The board page's own action (T566: the server saw its socket's key): the one place a task's model is taken. */
const BOARD = { designer: true };
let bellFile: (p: unknown) => string;
let projectPaths: (root: string) => { bell: string };

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_CONFIG: machine, RINGMASTER_PM: "1", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const brief = (id: string) => { fs.mkdirSync(data("tasks"), { recursive: true }); fs.writeFileSync(data(`tasks/${id}-x.md`), `# ${id}: x\n`); };

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rm-agent-sel-"));
  repo = path.join(dir, "proj");
  state = path.join(dir, "state");
  machine = path.join(dir, "machine.json");
  process.env.RINGMASTER_STATE = state;
  process.env.RINGMASTER_CONFIG = machine;
  ({ apply, bellFile } = await import("../core/board/actions.mjs"));
  ({ projectPaths } = await import("../core/paths.mjs"));
});

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

beforeEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.mkdirSync(path.join(repo, ".ringmaster"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".ringmaster/config.json"), JSON.stringify({ name: "proj" }));
  fs.writeFileSync(machine, JSON.stringify({ projects: [repo] }));
  fs.writeFileSync(data("next.json"), "[]");
  fs.writeFileSync(data("taken.json"), "[]");
  fs.writeFileSync(data("todo.json"), "[]");
  fs.writeFileSync(data("team-status.json"), JSON.stringify({ people: [], done: [] }));
  fs.writeFileSync(data("decisions.json"), JSON.stringify({ decide: [], look: [], run: [] }));
  fs.writeFileSync(data("categories.json"), JSON.stringify([{ name: "feature", meaning: "new behavior" }]));
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "init"]);
});

describe("task agent selector data flow", () => {
  it("persists explicit agent (agy or claude) on task action, omits when unspecified, rings bell with agent, rejects unknown agents", () => {
    const p = projectPaths(repo);
    const bf = bellFile(p);
    expect(apply(repo, { kind: "task", text: "Build on Gemini", agent: "agy" })).toBe("");
    expect(apply(repo, { kind: "task", text: "Build on Claude", agent: "claude" })).toBe("");
    expect(apply(repo, { kind: "task", text: "Build on default" })).toBe("");
    expect(apply(repo, { kind: "task", text: "Bad agent", agent: "bogus" })).toMatch(/unknown agent/);

    const next = read(data("next.json"));
    expect(next).toHaveLength(3);
    expect(next[0]).toMatchObject({ id: "T1", text: "Build on Gemini", agent: "agy" });
    expect(next[1]).toMatchObject({ id: "T2", text: "Build on Claude", agent: "claude" });
    expect(next[2]).toMatchObject({ id: "T3", text: "Build on default" });
    expect(next[2].agent).toBeUndefined();

    const bells = fs.readFileSync(bf, "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(bells[0]).toMatchObject({ kind: "next", id: "T1", agent: "agy" });
    expect(bells[1]).toMatchObject({ kind: "next", id: "T2", agent: "claude" });
    expect(bells[2].agent).toBeUndefined();
  });

  it("next list shows [Gemini], next take copies agent to taken.json, and tiers.mjs pick resolves it", () => {
    expect(apply(repo, { kind: "task", text: "Gemini card", agent: "agy" })).toBe("");
    expect(apply(repo, { kind: "task", text: "Claude card" })).toBe("");

    const listed = spawnSync("node", [`${CORE}/next.mjs`], { env: env(), encoding: "utf8", cwd: repo });
    expect(listed.status).toBe(0);
    // a New task card carries the board's category guess (T465)
    expect(listed.stdout).toContain("T1 [feature, the board's guess] [Gemini] Gemini card");
    expect(listed.stdout).not.toContain("T2 [Gemini]");

    spawnSync("node", [`${CORE}/next.mjs`, "category", "T1", "feature"], { env: env(), encoding: "utf8", cwd: repo });
    spawnSync("node", [`${CORE}/next.mjs`, "category", "T2", "feature"], { env: env(), encoding: "utf8", cwd: repo });
    expect(spawnSync("node", [`${CORE}/next.mjs`, "take", "T1", "--tier", "S"], { env: env(), encoding: "utf8", cwd: repo }).status).toBe(0);
    expect(spawnSync("node", [`${CORE}/next.mjs`, "take", "T2", "--tier", "S"], { env: env(), encoding: "utf8", cwd: repo }).status).toBe(0);

    const taken = read(data("taken.json"));
    expect(taken.find((t: { id: string }) => t.id === "T1")?.agent).toBe("agy");
    expect(taken.find((t: { id: string }) => t.id === "T2")?.agent).toBeUndefined();

    const r1 = spawnSync("node", [`${CORE}/tiers.mjs`, "pick", "feature/t1-gemini", "T1: do thing"], { env: env(), encoding: "utf8", cwd: repo });
    expect(r1.status).toBe(0);
    expect(r1.stdout.split("\n").slice(0, 3)).toEqual(["agy", "", ""]);

    const r2 = spawnSync("node", [`${CORE}/tiers.mjs`, "pick", "feature/t2-claude", "T2: do thing"], { env: env(), encoding: "utf8", cwd: repo });
    expect(r2.status).toBe(0);
    expect(r2.stdout.split("\n").slice(0, 3)).toEqual(["", "", ""]);

    // mixing Gemini and Claude cards in one batch is refused
    const mixed = spawnSync("node", [`${CORE}/tiers.mjs`, "pick", "feature/t1-t2-mix", "T1: a", "T2: b"], { env: env(), encoding: "utf8", cwd: repo });
    expect(mixed.status).toBe(1);
    expect(mixed.stderr).toMatch(/different agents/);
  });

  const next = (...a: string[]) => spawnSync("node", [`${CORE}/next.mjs`, ...a], { env: env(), encoding: "utf8", cwd: repo });

  it("next add --agent agy or claude preserves explicit agent; omitted records none; anything else is refused", () => {
    fs.writeFileSync(data("settings.json"), JSON.stringify({ workerHarness: "agy" }));
    const g = next("add", "Gemini by the PM", "--agent", "agy", "--category", "feature");
    expect(g.status, g.stderr).toBe(0);
    expect(g.stdout).toContain("Queued: T1 [feature] [Gemini] Gemini by the PM");
    fs.writeFileSync(data("settings.json"), JSON.stringify({ workerHarness: "claude" }));
    const c = next("add", "Claude by the PM", "--agent", "claude");
    expect(c.status, c.stderr).toBe(0);
    expect(c.stdout).toContain("Queued: T2 [Claude] Claude by the PM");
    expect(next("add", "Default by the PM").status).toBe(0);
    const bad = next("add", "x", "--agent", "gpt");
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/--agent is agy \(Gemini\), codex or claude, not "gpt"/);
    fs.writeFileSync(data("settings.json"), JSON.stringify({ workerHarness: "codex" }));
    const x = next("add", "Codex by the PM", "--agent", "codex");
    expect(x.status, x.stderr).toBe(0);
    expect(x.stdout).toContain("Queued: T4 [Codex] Codex by the PM");
    const q = read(data("next.json"));
    expect(q).toHaveLength(4);
    expect(q[3]).toMatchObject({ id: "T4", agent: "codex" });
    expect(q[0]).toMatchObject({ id: "T1", agent: "agy" });
    expect(q[1]).toMatchObject({ id: "T2", agent: "claude" });
    expect(q[2].agent).toBeUndefined();
  });

  it("a held card keeps its agent, and take --as carries it to taken.json under the new ID", () => {
    expect(apply(repo, { kind: "task", text: "Gemini card", agent: "agy" })).toBe("");
    expect(next("hold", "T1", "waiting on the designer").status).toBe(0);
    expect(next("unhold", "T1").status).toBe(0);
    expect(read(data("next.json"))[0]).toMatchObject({ id: "T1", agent: "agy" });
    expect(next("hold", "T1", "waiting on the designer").status).toBe(0);
    expect(read(data("next.json"))[0]).toMatchObject({ agent: "agy", hold: { reason: "waiting on the designer" } });
    expect(next("category", "T1", "feature").status).toBe(0);
    brief("T1");
    const t = next("take", "T1", "--as", "T50", "--tier", "V");
    expect(t.status, t.stderr).toBe(0);
    expect(read(data("taken.json")).find((x: { id: string }) => x.id === "T50")).toMatchObject({ agent: "agy", tier: "V" });
    const r = spawnSync("node", [`${CORE}/tiers.mjs`, "pick", "feature/t50-x", "T50: do thing"], { env: env(), encoding: "utf8", cwd: repo });
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n").slice(0, 3)).toEqual(["agy", "", ""]);
  });

  it("Unqueue drops the agent (To do doesn't show one): queued again, the card is Claude's and its bell says so", () => {
    expect(apply(repo, { kind: "task", text: "Gemini card", agent: "agy" })).toBe("");
    expect(apply(repo, { kind: "unqueue", id: "T1" })).toBe("");
    const todo = read(data("todo.json"));
    expect(todo[0]).toMatchObject({ id: "T1", text: "Gemini card" });
    expect(todo[0].agent).toBeUndefined();
    expect(apply(repo, { kind: "queue", id: "T1" })).toBe("");
    expect(read(data("next.json"))[0].agent).toBeUndefined();
    const bells = fs.readFileSync(bellFile(projectPaths(repo)), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(bells.at(-1)).toMatchObject({ kind: "next", id: "T1" });
    expect(bells.at(-1).agent).toBeUndefined();
  });

  it("the Queued card and the ticket's number show \"· Gemini\" on a Gemini card only", () => {
    const gem = { id: "T7", text: "On Gemini", at: new Date().toISOString(), agent: "agy" as const };
    const cla = { id: "T8", text: "On Claude", at: new Date().toISOString() };
    const g = renderToStaticMarkup(createElement(TicketFace, { t: gem }));
    expect(g).toMatch(/T7<span data-card-agent="agy"> · Gemini<\/span>/);
    expect(renderToStaticMarkup(createElement(TicketFace, { t: cla }))).not.toContain("Gemini");
    expect(ticketNumber(gem)).toBe("T7 · Gemini");
    expect(ticketNumber(cla)).toBe("T8");
  });

  it("T408: TicketFace and ticketNumber show a quiet tag only for non-default model or effort picks", () => {
    const at = new Date().toISOString();
    const def = { id: "T8", text: "Default", at };
    const gemMed = { id: "T9", text: "Gemini med", at, agent: "agy" as const, model: "gemini-4-neon", effort: "medium" as const };
    const opusHigh = { id: "T10", text: "Opus high", at, model: "opus", effort: "high" as const };
    const carbHigh = { id: "T11", text: "Carbon high", at, agent: "agy" as const, model: "gemini-4-carbon", effort: "high" as const };
    const claudeHigh = { id: "T12", text: "Claude high", at, effort: "high" as const };

    const defHtml = renderToStaticMarkup(createElement(TicketFace, { t: def }));
    expect(defHtml).not.toContain("data-card-agent");
    expect(defHtml).not.toContain("data-card-pick");
    expect(ticketNumber(def)).toBe("T8");

    expect(renderToStaticMarkup(createElement(TicketFace, { t: gemMed }))).toMatch(/T9<span data-card-agent="agy"> · Gemini · Medium<\/span>/);
    expect(ticketNumber(gemMed)).toBe("T9 · Gemini · Medium");

    expect(renderToStaticMarkup(createElement(TicketFace, { t: opusHigh }))).toMatch(/T10<span data-card-pick=""> · Opus · High<\/span>/);
    expect(ticketNumber(opusHigh)).toBe("T10 · Opus · High");

    expect(renderToStaticMarkup(createElement(TicketFace, { t: carbHigh }))).toMatch(/T11<span data-card-agent="agy"> · Gemini 4 Carbon · High<\/span>/);
    expect(ticketNumber(carbHigh)).toBe("T11 · Gemini 4 Carbon · High");

    expect(renderToStaticMarkup(createElement(TicketFace, { t: claudeHigh }))).toMatch(/T12<span data-card-pick=""> · Claude · High<\/span>/);
    expect(ticketNumber(claudeHigh)).toBe("T12 · Claude · High");

    // T645: a Codex card always says so, with Astra 6.3 and its effort
    const codexMed = { id: "T13", text: "Codex med", at, agent: "codex" as const, model: "gpt-6.3-astra", effort: "medium" as const };
    expect(renderToStaticMarkup(createElement(TicketFace, { t: codexMed }))).toMatch(/T13<span data-card-agent="codex"> · Codex · Astra 6.3 · Medium<\/span>/);
    expect(ticketNumber(codexMed)).toBe("T13 · Codex · Astra 6.3 · Medium");
  });

  it("the page's own apply (board/src/apply.mjs) keeps a New task's agent, model and effort until the server answers, and Unqueue drops them", () => {
    const run = boardApply as (s: unknown, a: unknown) => { state?: { next: { id: string; agent?: string; model?: string; effort?: string }[]; todo: { id: string; agent?: string; model?: string; effort?: string }[] }; error?: string };
    const base = { todo: [], next: [], ids: { last: { T: 1, Q: 0, F: 0 }, queued: {}, done: {} }, answers: {}, watch: null };
    let s = run(base, { kind: "task", text: "on Gemini", agent: "agy", model: "gemini-4-neon", effort: "medium" }).state!;
    expect(s.next.at(-1)).toMatchObject({ id: "T2", agent: "agy", model: "gemini-4-neon", effort: "medium" });
    expect(run(base, { kind: "task", text: "on Claude" }).state!.next.at(-1)).not.toHaveProperty("agent");
    expect(run(base, { kind: "task", text: "on Opus", model: "opus", effort: "high" }).state!.next.at(-1)).toMatchObject({ model: "opus", effort: "high" });
    expect(run(base, { kind: "task", text: "bad", agent: "agy", effort: "max" }).error).toMatch(/max/i);
    s = run(s, { kind: "unqueue", id: "T2" }).state!;
    expect(s.todo.at(-1)).toMatchObject({ id: "T2" });
    expect(s.todo.at(-1)).not.toHaveProperty("agent");
    expect(s.todo.at(-1)).not.toHaveProperty("model");
    expect(s.todo.at(-1)).not.toHaveProperty("effort");
  });

  it("T408: task action persists model and effort, rings bell with them, rejects invalid combinations, and Unqueue drops them", () => {
    const bf = bellFile(projectPaths(repo));
    expect(apply(repo, { kind: "task", text: "Opus High", model: "opus", effort: "high" }, BOARD)).toBe("");
    expect(apply(repo, { kind: "task", text: "Gemini Medium", agent: "agy", model: "gemini-4-neon", effort: "medium" }, BOARD)).toBe("");
    expect(apply(repo, { kind: "task", text: "Claude Max", effort: "max" })).toBe("");
    expect(apply(repo, { kind: "task", text: "Default values", model: "default", effort: "" })).toBe("");
    expect(apply(repo, { kind: "task", text: "Bad effort", effort: "turbo" })).toMatch(/unknown effort/i);
    expect(apply(repo, { kind: "task", text: "Gemini Max", agent: "agy", effort: "max" })).toMatch(/max.*not offered|isn't offered for Gemini/i);
    expect(apply(repo, { kind: "task", text: "Claude on Gemini", agent: "agy", model: "opus" })).toMatch(/Claude model/i);
    expect(apply(repo, { kind: "task", text: "Gemini on Claude", model: "gemini-4-neon" })).toMatch(/Gemini model/i);
    expect(apply(repo, { kind: "task", text: "Codex Max", agent: "codex", effort: "max" })).toMatch(/isn't offered for Codex/i);
    expect(apply(repo, { kind: "task", text: "Claude on Codex", agent: "codex", model: "opus" })).toMatch(/isn't a Codex model/i);

    const nextItems = read(data("next.json"));
    expect(nextItems).toHaveLength(4);
    expect(nextItems[0]).toMatchObject({ id: "T1", model: "opus", effort: "high" });
    expect(nextItems[0].agent).toBeUndefined();
    expect(nextItems[1]).toMatchObject({ id: "T2", agent: "agy", model: "gemini-4-neon", effort: "medium" });
    expect(nextItems[2]).toMatchObject({ id: "T3", effort: "max" });
    expect(nextItems[3].model).toBeUndefined();
    expect(nextItems[3].effort).toBeUndefined();

    const bells = fs.readFileSync(bf, "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(bells[0]).toMatchObject({ kind: "next", id: "T1", model: "opus", effort: "high" });
    expect(bells[1]).toMatchObject({ kind: "next", id: "T2", agent: "agy", model: "gemini-4-neon", effort: "medium" });

    // Unqueue drops agent, model, and effort
    expect(apply(repo, { kind: "unqueue", id: "T1" })).toBe("");
    expect(apply(repo, { kind: "unqueue", id: "T2" })).toBe("");
    const todo = read(data("todo.json"));
    expect(todo[0]).not.toHaveProperty("model");
    expect(todo[0]).not.toHaveProperty("effort");
    expect(todo[1]).not.toHaveProperty("agent");
    expect(todo[1]).not.toHaveProperty("model");
    expect(todo[1]).not.toHaveProperty("effort");
  });

  it("T408: next add --model/--effort validates and records; next list formats them; next take carries them to taken.json", () => {
    const a1 = next("add", "Claude Opus High", "--model", "opus", "--effort", "high", "--category", "feature");
    expect(a1.status, a1.stderr).toBe(0);
    expect(a1.stdout).toContain("Queued: T1 [feature] [Opus · High] Claude Opus High");

    fs.writeFileSync(data("settings.json"), JSON.stringify({ workerHarness: "agy" }));
    const a2 = next("add", "Gemini Carbon High", "--agent", "agy", "--model", "gemini-4-carbon", "--effort", "high", "--category", "feature");
    expect(a2.status, a2.stderr).toBe(0);
    expect(a2.stdout).toContain("Queued: T2 [feature] [Gemini 4 Carbon · High] Gemini Carbon High");

    const badEffort = next("add", "Bad", "--effort", "ultra");
    expect(badEffort.status).toBe(2);
    expect(badEffort.stderr).toMatch(/unknown effort/i);

    const gemMax = next("add", "No max on Gemini", "--agent", "agy", "--effort", "max");
    expect(gemMax.status).toBe(2);
    expect(gemMax.stderr).toMatch(/isn't offered for Gemini/i);

    const claudeOnGem = next("add", "Wrong model", "--agent", "agy", "--model", "sonnet");
    expect(claudeOnGem.status).toBe(2);
    expect(claudeOnGem.stderr).toMatch(/Claude model/i);

    const listed = next();
    expect(listed.stdout).toContain("T1 [feature] [Opus · High] Claude Opus High");
    expect(listed.stdout).toContain("T2 [feature] [Gemini 4 Carbon · High] Gemini Carbon High");

    for (const id of ["T1", "T2"]) brief(id);
    expect(next("take", "T1", "--tier", "L").status).toBe(0);
    expect(next("take", "T2", "--as", "T60", "--tier", "V").status).toBe(0);
    const taken = read(data("taken.json"));
    expect(taken.find((t: { id: string }) => t.id === "T1")).toMatchObject({ model: "opus", effort: "high", tier: "L" });
    expect(taken.find((t: { id: string }) => t.id === "T60")).toMatchObject({ agent: "agy", model: "gemini-4-carbon", effort: "high", tier: "V" });
  });
});

describe("Fable is the designer's pick on the board only (T562, D-T562fable)", () => {
  const next = (...a: string[]) => spawnSync("node", [`${CORE}/next.mjs`, ...a], { env: env(), encoding: "utf8", cwd: repo });
  it("parsePick refuses Fable unless the pick is the designer's", async () => {
    const { parsePick } = await import("../core/board/actions.mjs");
    for (const m of ["fable", "claude-fable-5-2", "Fable"]) {
      expect(parsePick({ model: m }).error).toMatch(/Fable is picked on the board only/);
      expect(parsePick({ model: m }, { designer: true })).toEqual({ model: m.toLowerCase() });
    }
    expect(parsePick({ model: "opus" })).toEqual({ model: "opus" });
  });

  it("parsePick takes Claude models only (opus, sonnet, haiku, fable, claude-*): best and other aliases are refused, the designer's too", async () => {
    const { parsePick } = await import("../core/board/actions.mjs");
    for (const m of ["best", "gpt-5", "o3"]) {
      expect(parsePick({ model: m }).error, m).toBeTruthy();
      expect(parsePick({ model: m }, { designer: true }).error, m).toBeTruthy();
    }
    expect(parsePick({ model: "best" }).error).toMatch(/isn't a Claude model/);
    for (const m of ["opus", "sonnet", "haiku", "claude-opus-5-5"]) expect(parsePick({ model: m })).toEqual({ model: m });
    expect(parsePick({ model: "default" })).toEqual({});
    expect(parsePick({ agent: "agy", model: "gemini-4-neon" })).toEqual({ agent: "agy", model: "gemini-4-neon" });
  });

  it("the board's New task takes Fable and records it as the designer's; next take carries the model to taken.json", () => {
    expect(apply(repo, { kind: "task", text: "Deep review on Fable", model: "fable", effort: "high" }, BOARD)).toBe("");
    expect(read(data("next.json"))[0]).toMatchObject({ model: "fable", effort: "high", modelBy: "designer" });
    expect(apply(repo, { kind: "task", text: "No model" })).toBe("");
    expect(read(data("next.json"))[1]).not.toHaveProperty("modelBy");
    expect(apply(repo, { kind: "category", id: "T1", category: "feature" })).toBe("");
    for (const id of ["T1", "T2"]) brief(id);
    const t = next("take", "T1", "--tier", "L");
    expect(t.status, t.stderr).toBe(0);
    expect(read(data("taken.json"))[0]).toMatchObject({ id: "T1", model: "fable", effort: "high", modelBy: "designer" });
    // a card with no designer's pick carries no modelBy, and tiers.mjs pick reports who picked the model
    expect(apply(repo, { kind: "category", id: "T2", category: "feature" })).toBe("");
    expect(next("take", "T2", "--tier", "L").status).toBe(0);
    expect(read(data("taken.json")).find((x: { id: string }) => x.id === "T2")).not.toHaveProperty("modelBy");
    const p = spawnSync("node", [`${CORE}/tiers.mjs`, "pick", "feature/t1-fable", "T1: do thing"], { env: env(), encoding: "utf8", cwd: repo });
    expect(p.stdout.split("\n").slice(0, 4)).toEqual(["", "fable", "high", "designer"]);
  });

  it("ringmaster next add --model fable is refused, saying Fable is picked on the board", () => {
    for (const m of ["fable", "claude-fable-5-2"]) {
      const r = next("add", "Try Fable", "--model", m, "--category", "feature");
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/ringmaster next: Fable is picked on the board only/);
    }
    expect(read(data("next.json"))).toEqual([]);
  });

  it("ringmaster next add --model best is refused: it can resolve to Fable", () => {
    const r = next("add", "Try best", "--model", "best", "--category", "feature");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/isn't a Claude model/);
    expect(read(data("next.json"))).toEqual([]);
  });
});
