// T1008 (D-R2card): every asker turn's prompt has a live landing block, the text `ringmaster suite status` prints
// (suite.mjs statusText), read just before the call: a question, a Respond, a card chat, a Feature on Codex, a review.
// The prompts are read from real worker processes, started as the board starts them (startAsker), with a fake claude and
// a fake codex that record what they were sent. Fixtures only: a scratch repo and state folder.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1008-"));
const repo = dir + "/proj", root = dir + "/state", state = root + "/proj", data = repo + "/.ringmaster";
for (const k of Object.keys(process.env)) if (/^(RINGMASTER_|INVOCATION_ID$)/.test(k)) delete process.env[k];
Object.assign(process.env, { RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_STATE_ROOT: root, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h",
  RINGMASTER_CLAUDE: dir + "/claude", CLAUDE_BIN: dir + "/claude", CODEX_BIN: dir + "/codex", CODEX_HOME: dir });
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const config = (c: object = {}) => put(data + "/config.json", { name: "proj", dataDir: ".ringmaster", suite: "true", landing: true, ...c });
config();
put(dir + "/machine.json", {});
execFileSync("git", ["init", "-q", "-b", "main", repo]);
execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "start"]);
for (const agent of ["claude", "codex"]) fs.writeFileSync(`${dir}/${agent}`, `#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(2);
const prompt = "${agent}" === "codex" ? fs.readFileSync(0, "utf8") : args.at(-1);
fs.appendFileSync(${JSON.stringify(dir)} + "/calls", JSON.stringify({ agent: "${agent}", resumed: args.includes("--resume") || args.includes("resume"), prompt }) + "\\n");
const reply = fs.existsSync(${JSON.stringify(dir)} + "/reply") ? fs.readFileSync(${JSON.stringify(dir)} + "/reply", "utf8") : "Because.";
if ("${agent}" === "claude") console.log(JSON.stringify({ type: "result", result: reply, session_id: "claude-1", total_cost_usd: 1 }));
else for (const e of [{ type: "thread.started", thread_id: "codex-1" }, { type: "item.completed", item: { type: "agent_message", text: reply } }, { type: "turn.completed" }]) console.log(JSON.stringify(e));
`, { mode: 0o755 });

const S = await import("../core/suite.mjs");
const A = await import("../core/asker.mjs");
const { projectPaths } = await import("../core/paths.mjs");
const p = projectPaths(repo);

const entry = (code: string, more: object = {}) => ({ branch: `feature/${code.toLowerCase()}-x`, id: `L-${code}`, args: [`feature/${code.toLowerCase()}-x`, `L-${code}`, "--expect", "Good"], answers: { [`L-${code}`]: "Good: SECRET-ANSWER" }, codes: [code], on: "landing", at: "2026-12-25T09:00:00.000Z", ...more });
const queue = (...cards: object[]) => put(state + "/held-merges.json", cards);
const landing = (l: object) => put(state + "/landing.json", l);
const waits = (on: string, more: object = {}) => ({ waiting: { on, since: "2026-12-25T09:01:00.000Z", ...more } });
const block = () => A.landingContext(p) as Promise<string>;
const calls = () => (fs.existsSync(dir + "/calls") ? fs.readFileSync(dir + "/calls", "utf8").trim().split("\n").map(l => JSON.parse(l) as { agent: string; resumed: boolean; prompt: string }) : []);
/** One job through a real worker, with the launch the board uses; its call(s). */
async function turn(job: object) {
  const n = calls().length;
  await new Promise<void>((done, fail) => {
    A.startAsker(p, job, { spawn: (bin: string, args: string[], opts: object) => {
      const child = spawn(bin, args, { ...opts, detached: false });
      child.on("close", () => done()); child.on("error", fail);
      return child;
    } });
  });
  return calls().slice(n);
}
const blocks = (prompt: string) => prompt.split("The landing queue, read just now").length - 1;

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  config();
  for (const f of [root, dir + "/calls", dir + "/reply", data + "/asker-sessions.json", data + "/question-answers.json", data + "/card-chats"]) fs.rmSync(f, { recursive: true, force: true });
});

describe("the block's words", () => {
  it("lists each queued card with its look and what it waits on, sent back with why; one an old version held for a release takes the next round (T1072)", async () => {
    queue(entry("T1", waits("pc")), entry("T2", { back: { at: "2026-12-25T09:02:00.000Z", why: "2 tests failed (test/a.test.ts)", head: "abc" }, ...waits("member") }),
      entry("T3", waits("release", { versions: ["v0.76.0"] })), entry("T4", waits("checks")), entry("T5", waits("card", { card: "T2" })), entry("T6"));
    landing({ state: "idle" });
    const t = await block();
    expect(t).toMatch(/^The landing queue, read just now /);
    for (const s of ["T1 (L-T1) (ready)", "T2 (L-T2) (sent back: 2 tests failed (test/a.test.ts))", "T3 (L-T3) (waiting for the next round)",
      "T4 (L-T4) (waiting for its PR's checks)", "T5 (L-T5) (waiting for T2)", "T6 (L-T6) (waiting for the next round)"]) expect(t).toContain(s);
    expect(t).toContain("the runner is not going");
  });
  it("says what a card tested green but not landed waits on", async () => {
    queue(entry("T1", waits("checkout")), entry("T2", waits("landing")));
    const t = await block();
    expect(t).toContain("T1 (L-T1) (waiting for the main checkout (it tested green");
    expect(t).toContain("T2 (L-T2) (waiting for the landing itself, which failed");
  });
  it("names the cards landing now, the step and since when", async () => {
    queue(entry("T1", waits("pc")), entry("T2", waits("pc")));
    landing({ state: "running", cards: ["T1", "T2"], step: "whole suite", at: "2026-12-25T09:05:00.000Z" });
    expect(await block()).toContain("Landing now: T1, T2 (whole suite, since 2026-12-25T09:05:00.000Z)");
  });
  it("a pause with its reason, with cards waiting and with none", async () => {
    landing({ state: "idle", paused: { why: "nothing lands until T648", at: "2026-12-25T09:06:00.000Z", by: "pm-proj" } });
    queue(entry("T1", waits("paused")));
    const t = await block();
    expect(t).toContain("Landing paused: nothing lands until T648 · 1 card waits: paused by pm-proj at 2026-12-25T09:06:00.000Z");
    expect(t).toContain("T1 (L-T1) (waiting for the pause");
    queue();
    expect(await block()).toContain("Landing paused: nothing lands until T648");
    landing({ state: "idle", mainRed: { files: ["test/b.test.ts"], at: "2026-12-25T09:07:00.000Z" } });
    expect(await block()).toContain("Landing paused: main fails test/b.test.ts");
  });
  it("an empty queue, landing off and an unreadable one are one line each", async () => {
    landing({ state: "idle", last: { at: "2026-12-25T08:00:00.000Z", landed: ["T9"], back: [] } });
    const empty = await block();
    expect(empty).toBe("The landing queue, read just now: it is empty; no card waits to land.");
    const off = await A.landingContext(p, async () => ({ ...S, landingOn: () => false }));
    expect(off).toBe("The landing queue, read just now: landing is off in this project, so there is no queue (a go merges at once).");
    const broken = await A.landingContext(p, async () => { throw new Error("x"); });
    expect(broken).toMatch(/^The landing queue, read just now: it couldn't be read\. Say so/);
    for (const t of [empty, off, broken]) expect(t).not.toContain("\n");
  });
  it("a queue file or landing.json that can't be parsed says so, never empty", async () => {
    for (const f of ["held-merges.json", "landing.json"]) {
      queue(); landing({ state: "idle" });
      put(`${state}/${f}`, '[{"branch":');
      expect(await block(), f).toMatch(/: it couldn't be read\. Say so/);
    }
  });
  it("a wait that is over is never shown: a new go after a send-back, a resumed pause, a release (T1072)", async () => {
    queue(entry("T1", waits("member")), entry("T2", waits("paused")), entry("T3", waits("release", { versions: ["v0.76.0"], card: "T4" })));
    const t = await block();
    expect(t).toContain("T1 (L-T1) (waiting for the next round); T2 (L-T2) (waiting for the next round)");
    expect(t).toContain("T3 (L-T3) (waiting for the next round)");
    expect(t).not.toContain("v0.76.0");
  });
  it("a send-back over failed PR checks keeps its reason and loses the PR's link", async () => {
    const why = "feature/t1-x's PR #7 failed tests (https://github.com/o/private/pull/7): fix it, ringmaster pr open feature/t1-x again";
    queue(entry("T1", { back: { at: "x", why, head: "abc" }, ...waits("member") }));
    landing({ state: "idle", last: { at: "2026-12-25T08:00:00.000Z", landed: [], back: [{ code: "T1", why }] } });
    const t = await block();
    expect(t.match(/PR #7 failed tests: fix it/g)).toHaveLength(2);
    expect(t).not.toMatch(/https?:|github/);
  });
  it("never this project's queue for another project", async () => {
    queue(entry("T1", waits("pc")));
    const t = await A.landingContext({ ...p, project: dir + "/other" });
    expect(t).toContain("couldn't be read");
    expect(t).not.toContain("T1");
  });
  it("is what `ringmaster suite status` prints and nothing else from the state: no answers, branches, heads, PRs or members", async () => {
    queue(entry("T1", { sha: "SECRET-SHA", ...waits("pc") }), entry("T2", { back: { at: "x", why: "a conflict", head: "SECRET-HEAD" } }));
    landing({ state: "running", cards: ["T1"], at: "2026-12-25T09:05:00.000Z", secret: "SECRET-FIELD" });
    put(state + "/prs.json", { "feature/t1-x": { url: "https://github.com/o/r/pull/7", head: "SECRET-SHA" } });
    put(data + "/team-status.json", { people: [{ id: "eng2", now: "SECRET-MEMBER" }] });
    const t = await block();
    const r = spawnSync("node", [CORE + "/suite.mjs", "status"], { encoding: "utf8", cwd: repo, env: process.env });
    expect(r.status, r.stderr).toBe(0);
    expect(t.split("\n").slice(1).join("\n")).toBe(r.stdout.trimEnd());
    expect(t).not.toMatch(/SECRET|github\.com|pull\/|eng2|feature\/|held-merges|landing\.json/);
    expect(t).not.toContain(dir);
  });
});

describe("every turn carries the block as it is now", { timeout: 60_000 }, () => {
  const first = () => { queue(entry("T1", waits("pc"))); landing({ state: "idle" }); };
  const paused = () => { queue(entry("T1", waits("paused"))); landing({ state: "idle", paused: { why: "the PC is being moved", at: "2026-12-25T10:00:00.000Z", by: "pm-proj" } }); };

  it("a question and its Respond", async () => {
    first();
    const [a] = await turn({ id: "Q1", thread: "Q1", text: "why does T1 wait?" });
    expect(a.resumed).toBe(false);
    expect(a.prompt).toContain("T1 (L-T1) (ready)");
    expect(a.prompt.indexOf("T1 (L-T1)")).toBeLessThan(a.prompt.indexOf("why does T1 wait?"));
    paused();
    const [b] = await turn({ id: "Q2", thread: "Q1", text: "and now?" });
    expect(b.resumed).toBe(true);
    expect(b.prompt).toContain("Landing paused: the PC is being moved");
    expect(b.prompt).not.toContain("T1 (L-T1) (ready)");
    expect([blocks(a.prompt), blocks(b.prompt)]).toEqual([1, 1]);
  });
  it("a card chat: a fresh turn, a resumed one with a change, and one where nothing changed", async () => {
    put(data + "/next.json", [{ id: "T1", text: "the dock", at: "2026-12-25T08:00:00.000Z" }]);
    first();
    const job = { id: "T1", thread: "T1", card: "T1", text: "why does it wait?" };
    const [a] = await turn(job);
    expect(a.resumed).toBe(false);
    expect(a.prompt).toContain("T1 (L-T1) (ready)");
    paused();
    const [b] = await turn(job), [c] = await turn(job);
    for (const x of [b, c]) {
      expect(x.resumed).toBe(true);
      expect(x.prompt).toContain("Landing paused: the PC is being moved");
      expect(blocks(x.prompt)).toBe(1);
    }
  });
  it("a Feature on Codex, fresh and resumed", async () => {
    first();
    put(data + "/PM-HANDOFF.md", "an older note: landing is paused");
    const featurePick = { agent: "codex", model: "gpt-6.3-astra", effort: "low" };
    const [a] = await turn({ id: "Q1", thread: "Q1", text: "an idea", brainstorm: true, featurePick });
    expect(a).toMatchObject({ agent: "codex", resumed: false });
    // after the files, right before the words
    expect(a.prompt.indexOf("an older note")).toBeGreaterThan(-1);
    expect(a.prompt.indexOf("an older note")).toBeLessThan(a.prompt.indexOf("The landing queue, read just now"));
    expect(a.prompt).toContain("T1 (L-T1) (ready)");
    paused();
    const [b] = await turn({ id: "Q2", thread: "Q1", text: "and now?", brainstorm: true, featurePick });
    expect(b).toMatchObject({ agent: "codex", resumed: true });
    expect(b.prompt).toContain("Landing paused: the PC is being moved");
    expect([blocks(a.prompt), blocks(b.prompt)]).toEqual([1, 1]);
  });
  it("a review job", async () => {
    first();
    const [a] = await turn({ id: "Q1-R1", thread: "Q1", kind: "review", text: "review it", cap: 1 });
    expect(a.prompt).toContain("T1 (L-T1) (ready)");
  });
  it("landing off by the config, in a real worker", async () => {
    config({ landing: false });
    first();
    const [a] = await turn({ id: "Q1", thread: "Q1", text: "why?" });
    expect(a.prompt).toContain("landing is off in this project");
    expect(a.prompt).not.toContain("L-T1");
  });
});
