// T467: card stamps. Each `ringmaster team` start or resume of a task puts a `launched` event on the metrics log with
// the model and effort it was opened with and where each came from (core/stamps.mjs); stats/<ID>.json's `stamp` adds
// what the replies ran on (core/stats.mjs); `ringmaster stats looks` joins each answered look to them.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { launchEvent, lookVerdicts, stampFor } from "../core/stamps.mjs";
import { ranOn, stampOf, taskStats } from "../core/stats.mjs";
import { CORE, dir, env, data, write, read, state, lines } from "./helpers/agy-member";

describe("launchEvent", () => {
  const base = { codes: ["T1"], member: "eng1", branch: "t1-x", agent: "claude" };
  it("keeps each source; an unknown one reads default", () => {
    for (const f of ["tier", "card", "pm", "recorded", "default-opus", "default"]) {
      const e = launchEvent({ ...base, model: "opus", modelFrom: f, effort: "high", effortFrom: f, why: "x" }, () => {});
      expect(e).toMatchObject({ kind: "launched", codes: ["T1"], model: "opus", modelFrom: f, effort: "high", effortFrom: f });
    }
    expect(launchEvent({ ...base, modelFrom: "env" }, () => {}).modelFrom).toBe("default");
    expect(launchEvent({ ...base }, () => {})).toMatchObject({ model: null, modelFrom: "default", effort: null, effortFrom: "default", resume: false });
  });
  it("keeps why only for a pm source; a pm source with none warns and records null", () => {
    const warn: string[] = [];
    expect(launchEvent({ ...base, modelFrom: "card", why: "x" }, m => warn.push(m))).not.toHaveProperty("why");
    expect(launchEvent({ ...base, effortFrom: "pm", why: "a hard one" }, m => warn.push(m)).why).toBe("a hard one");
    expect(warn).toEqual([]);
    expect(launchEvent({ ...base, modelFrom: "pm" }, m => warn.push(m)).why).toBeNull();
    expect(warn).toHaveLength(1);
    expect(warn[0]).toContain("PICK_WHY");
  });
  it("keeps experiment and side only when given and well formed; a bad one is dropped with a warning", () => {
    const warn: string[] = [];
    const none = launchEvent({ ...base, experiment: "", side: undefined }, m => warn.push(m));
    expect(none).not.toHaveProperty("experiment");
    expect(none).not.toHaveProperty("side");
    expect(launchEvent({ ...base, experiment: "E1", side: "a" }, m => warn.push(m))).toMatchObject({ experiment: "E1", side: "a" });
    expect(warn).toEqual([]);
    const bad = launchEvent({ ...base, experiment: "E1", side: "a b; rm" }, m => warn.push(m));
    expect(bad.experiment).toBe("E1");
    expect(bad).not.toHaveProperty("side");
    expect(warn).toHaveLength(1);
  });
  it("stampFor finds a batch's launch under each of its codes, oldest first", () => {
    const ev = [
      { at: "2026-12-02T00:00:00Z", kind: "launched", codes: ["T110", "T111"], model: "sonnet" },
      { at: "2026-12-01T00:00:00Z", kind: "launched", codes: ["T110"], model: "opus" },
      { at: "2026-12-03T00:00:00Z", kind: "back", code: "T110" },
    ];
    expect(stampFor(ev, "T110").map(e => e.model)).toEqual(["opus", "sonnet"]);
    expect(stampFor(ev, "T111").map(e => e.model)).toEqual(["sonnet"]);
    expect(stampFor(ev, "T112")).toEqual([]);
  });
});

// ringmaster team, with the t408 harness (a slot member whose loop is this process)
function team(extra: Record<string, string> = {}, { tier = "", brief = "", name = "eng1" } = {}) {
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
  write(data("tasks/T467-x.md"), brief || "# T467: x\n\nTarget: x\nDone = x\nStop if: x\nSettled: x\n");
  fs.rmSync(`${state}/slots/${name}.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", name, "feature/t467-x", "tasks/T467-x.md"], { env: env(extra), encoding: "utf8" });
}
const card = (pick: Record<string, string> = {}) => write(data("taken.json"), [{ id: "T467", text: "x", at: "2026-12-01T10:00:00Z", category: "feature", ...pick }]);
const launches = () => lines(data("metrics/events.jsonl")).filter((e: { kind: string }) => e.kind === "launched");

describe("ringmaster team stamps each launch", () => {
  it("a card's pick is stamped card; no pick is Opus, stamped default-opus (T562)", () => {
    card({ model: "opus", effort: "high" });
    const r = team();
    expect(r.status, r.stderr).toBe(0);
    expect(launches()).toEqual([expect.objectContaining({ codes: ["T467"], member: "eng1", branch: "feature/t467-x", agent: "claude", model: "opus", modelFrom: "card", effort: "high", effortFrom: "card", resume: false })]);
    expect(launches()[0]).not.toHaveProperty("why");
    card({});
    expect(team().status).toBe(0);
    expect(launches()[1]).toMatchObject({ model: "opus", modelFrom: "default-opus", effort: null, effortFrom: "default" });
  });
  it("an S card opens on Sonnet, stamped tier", () => {
    card({ tier: "S" });
    const r = team({}, { brief: "# T467: x\n\nWhat: x\n\nDone = x\n\nTouches: core/x.mjs\n" });
    expect(r.status, r.stderr).toBe(0);
    expect(launches()).toEqual([expect.objectContaining({ model: "sonnet", modelFrom: "tier", effortFrom: "default", tier: "S" })]);
  });
  it("MODEL= with PICK_WHY is pm with its reason; without it, one warning and why null; the launch opens either way", () => {
    card({ model: "sonnet" });
    const r = team({ MODEL: "opus", PICK_WHY: "x" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).not.toContain("PICK_WHY");
    expect(launches()[0]).toMatchObject({ model: "opus", modelFrom: "pm", why: "x" });
    const r2 = team({ EFFORT: "max" });
    expect(r2.status, r2.stderr).toBe(0);
    expect(r2.stderr.split("\n").filter(l => l.includes("PICK_WHY"))).toHaveLength(1);
    expect(launches()[1]).toMatchObject({ model: "sonnet", modelFrom: "card", effort: "max", effortFrom: "pm", why: null });
  });
  it("a resume is stamped resume: true", () => {
    card({});
    const r = team({ RESUME: "11111111-2222-3333-4444-555555555555" });
    expect(r.status, r.stderr).toBe(0);
    expect(launches()).toEqual([expect.objectContaining({ codes: ["T467"], resume: true, modelFrom: "default-opus" })]);
  });
  it("WAIT=1 stamps nothing", () => {
    card({});
    expect(team({ WAIT: "1" }).status).toBe(0);
    expect(launches()).toEqual([]);
  });
  it("records EXPERIMENT and SIDE when given, nothing when absent", () => {
    card({});
    expect(team({ EXPERIMENT: "E1", SIDE: "a" }).status).toBe(0);
    expect(team().status).toBe(0);
    const [a, b] = launches();
    expect(a).toMatchObject({ experiment: "E1", side: "a" });
    expect(b).not.toHaveProperty("experiment");
    expect(b).not.toHaveProperty("side");
  });
  it("still opens the member when events.jsonl can't be written", () => {
    card({});
    write(data("metrics"), "not a folder");
    const r = team();
    expect(r.status, r.stderr).toBe(0);
    expect(read(`${state}/slots/eng1.json`).cmd[0]).toBe("claude");
  });
  it("the CLI never exits non-zero, even on bad input", () => {
    const r = spawnSync("node", [CORE + "/stamps.mjs", "launch", "{not json"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("wasn't stamped");
  });
});

describe("the stats stamp", () => {
  const at = (s: number) => new Date(Date.parse("2026-12-01T10:00:00Z") + s * 1000).toISOString();
  const reply = (s: number, id: string, model: string, effort: string | undefined, side = false) => ({ type: "assistant", timestamp: at(s), uuid: id, isSidechain: side, effort, message: { id, model, usage: { input_tokens: 1, output_tokens: 1 } } });
  const ls = [
    { type: "user", timestamp: at(0) },
    reply(1, "a", "claude-opus-5-5", "medium"), reply(1, "a", "claude-opus-5-5", "medium"), // one reply, two lines
    reply(2, "b", "claude-opus-5-5", "medium"),
    reply(3, "c", "claude-haiku-5-5", undefined, true), // a sub-agent's
    reply(4, "d", "claude-opus-5-5", "high"),
  ];
  it("ranOn counts main-thread replies once by model and effort", () => {
    expect(ranOn(ls, { from: at(0), to: at(10) })).toEqual({ models: { "claude-opus-5-5": 3 }, efforts: { medium: 2, high: 1 } });
  });
  it("stampOf takes the most-used model and effort and the launches' experiment and side", () => {
    const events = [
      { at: at(0), kind: "launched", codes: ["T9"], model: "opus", modelFrom: "card" },
      { at: at(5), kind: "launched", codes: ["T9"], model: null, resume: true, experiment: "E1", side: "b" },
    ];
    const s = stampOf("T9", events, ranOn(ls, { from: at(0), to: at(10) }));
    expect(s).toMatchObject({ model: "claude-opus-5-5", effort: "medium", experiment: "E1", side: "b" });
    expect(s.launches).toHaveLength(2);
    expect(stampOf("T10", events, { models: {}, efforts: {} })).toEqual({ launches: [], ran: { models: {}, efforts: {} }, model: null, effort: null, experiment: null, side: null });
  });
  it("taskStats adds the stamp when given the events, and not otherwise", () => {
    const all = [{ who: "eng1", task: "T9", taskAt: at(0), lines: ls }];
    expect(taskStats("T9", all, { until: at(10), events: [] }).stamp).toMatchObject({ launches: [], model: "claude-opus-5-5", effort: "medium" });
    expect(taskStats("T9", all, { until: at(10) })).not.toHaveProperty("stamp");
  });
  it("stats done writes the stamp from the transcript and the events log", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "t467-projects-"));
    const proj = path.join(dir, "proj");
    const tree = path.join(dir, "proj-team", "eng9");
    const tdir = `${root}/${tree.replace(/[^A-Za-z0-9]/g, "-")}`;
    fs.mkdirSync(tdir, { recursive: true });
    const now = Date.now();
    const t = (s: number) => new Date(now - 60_000 + s * 1000).toISOString();
    const handover = { type: "user", timestamp: t(0), message: { content: "You are proj-eng9 (eng9 on the board) on the proj team. Read /x/tasks/T9-x.md (your task)." } };
    const r1 = { ...reply(0, "a", "claude-opus-5-5", "medium"), timestamp: t(1) };
    const r2 = { ...reply(0, "b", "claude-opus-5-5", "medium"), timestamp: t(2) };
    fs.writeFileSync(`${tdir}/s1.jsonl`, [handover, r1, r2].map(l => JSON.stringify(l)).join("\n") + "\n");
    write(data("metrics/events.jsonl"), JSON.stringify({ at: t(0), kind: "launched", codes: ["T9"], member: "eng9", model: "opus", modelFrom: "card" }) + "\n");
    const r = spawnSync("node", [CORE + "/stats.mjs", "done", "eng9", "T9: done"], { env: env({ RINGMASTER_CLAUDE_PROJECTS: root }), encoding: "utf8", cwd: proj });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const s = read(data("stats/T9.json"));
    expect(s.stamp).toMatchObject({ model: "claude-opus-5-5", effort: "medium", ran: { models: { "claude-opus-5-5": 2 }, efforts: { medium: 2 } } });
    expect(s.stamp.launches).toEqual([expect.objectContaining({ modelFrom: "card", model: "opus" })]);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("look verdicts", () => {
  const events = [
    { at: "2026-12-01T09:00:00Z", kind: "launched", codes: ["T1"], model: "opus", effort: "high" },
    { at: "2026-12-01T09:00:00Z", kind: "launched", codes: ["T2"], model: "sonnet", effort: null, experiment: "E1", side: "a" },
    { at: "2026-12-01T10:00:00Z", kind: "answered", id: "L-T1", code: "T1", answered: "2026-12-01T10:00:00Z", approved: false },
    { at: "2026-12-01T12:00:00Z", kind: "answered", id: "L-T1b", code: "T1", answered: "2026-12-01T12:00:00Z", approved: true },
    { at: "2026-12-01T13:00:00Z", kind: "answered", id: "L-T2", code: "T2", answered: "2026-12-01T13:00:00Z", approved: true },
    { at: "2026-12-01T14:00:00Z", kind: "answered", id: "L-T2r", code: "T2", answered: "2026-12-01T14:00:00Z", approved: false, sendBack: true },
    { at: "2026-12-01T14:00:00Z", kind: "answered", id: "D-T2m", code: "T2", answered: "2026-12-01T14:00:00Z", approved: true },
    { at: "2026-12-01T14:00:00Z", kind: "answered", id: "L-x", code: null, answered: "2026-12-01T14:00:00Z", approved: true },
  ];
  it("one row per answered look with a card: verdict, and the stats stamp's model else the latest launch's", () => {
    const rows = lookVerdicts(events, { T1: { stamp: { model: "claude-opus-5-5", effort: "high", experiment: null, side: null } } });
    expect(rows.map(r => [r.id, r.verdict, r.model, r.effort, r.experiment, r.side])).toEqual([
      ["L-T1", "Needs work", "claude-opus-5-5", "high", null, null],
      ["L-T1b", "Good", "claude-opus-5-5", "high", null, null],
      ["L-T2", "Good", "sonnet", null, "E1", "a"],
    ]);
  });
  it("ringmaster stats looks lists them", () => {
    const recent = events.map(e => ({ ...e, at: new Date().toISOString(), answered: new Date().toISOString() }));
    write(data("metrics/events.jsonl"), recent.map(e => JSON.stringify(e)).join("\n") + "\n");
    const r = spawnSync("node", [CORE + "/stats.mjs", "looks", "--days", "7"], { env: env(), encoding: "utf8", cwd: path.join(dir, "proj") });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("3 looks answered in the last 7 days");
    expect(r.stdout).toMatch(/T1 {2}L-T1 {2}Needs work {2}opus · high/);
    expect(r.stdout).toMatch(/T2 {2}L-T2 {2}Good {2}sonnet · effort \? {2}E1\/a/);
    const j = spawnSync("node", [CORE + "/stats.mjs", "looks", "--json"], { env: env(), encoding: "utf8", cwd: path.join(dir, "proj") });
    expect(JSON.parse(j.stdout)).toHaveLength(3);
  });
});

// events from experiment E1 (T474, ended) carry sideRan: the reader stays
describe("launchEvent's sideRan", () => {
  const base = { codes: ["T1"], member: "eng1", branch: "t1-x", agent: "claude", experiment: "E1", side: "check" };
  it("is kept with its why", () => {
    expect(launchEvent({ ...base, sideRan: "plain", why: "x" }, () => {})).toMatchObject({ side: "check", sideRan: "plain", why: "x" });
    expect(launchEvent({ ...base }, () => {})).not.toHaveProperty("sideRan");
    expect(launchEvent({ ...base }, () => {})).not.toHaveProperty("why");
  });
  it("a bad one is dropped with a warning", () => {
    const warn: string[] = [];
    expect(launchEvent({ ...base, sideRan: "a b" }, m => warn.push(m))).not.toHaveProperty("sideRan");
    expect(warn).toHaveLength(1);
  });
});
