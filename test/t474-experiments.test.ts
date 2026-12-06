// T474: experiment sides. The launcher puts each fresh V or L card on a side of E1 (core/experiments.mjs), adds the
// self-check block to a check card's opening prompt, keeps the side for every later launch, and stamps it; the readout
// pools every registered project.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EXPERIMENTS, assign, emptyState, hashSide, readout } from "../core/experiments.mjs";
import { launchEvent } from "../core/stamps.mjs";
import { CORE, ROOT, dir, env, data, write, read, state, lines } from "./helpers/agy-member";

const E1 = EXPERIMENTS.E1;
const BLOCK = "Self-check before you report done";

describe("assign", () => {
  const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `T${i + from}`);
  it("hashSide is sha256's first byte mod 2", () => {
    expect(["T1", "T2", "T10", "T474"].map(id => hashSide("E1", id))).toEqual(["check", "plain", "plain", "plain"]);
  });
  it("8 V cards split 4 and 4, at most 2 a side per block; the hash side is kept while it has room", () => {
    const s = emptyState();
    const got = ids(8).map(id => assign(s, { id, tier: "V" }));
    expect(got.filter(e => e.side === "check")).toHaveLength(4);
    for (const b of [0, 1]) for (const side of E1.sides) expect(got.filter(e => e.block === b && e.side === side)).toHaveLength(2);
    // T1..T9 mostly hash to check: the first two of each block keep it, the block's last two go plain
    expect(got.map(e => e.preferred)).toEqual(ids(8).map(id => hashSide("E1", id)));
    expect(got.slice(0, 4).map(e => e.side)).toEqual(["check", "plain", "check", "plain"]);
    got.forEach((e, i) => { if (e.side !== e.preferred) expect(got.slice(0, i).filter(x => x.block === e.block && x.side === e.preferred)).toHaveLength(2); });
  });
  it("the same order gives the same sides", () => {
    const a = emptyState(), b = emptyState();
    expect(ids(10).map(id => assign(a, { id, tier: "L" })!.side)).toEqual(ids(10).map(id => assign(b, { id, tier: "L" })!.side));
  });
  it("V and L are balanced apart; halves per tier differ by at most 2", () => {
    const s = emptyState();
    ids(13).forEach((id, i) => assign(s, { id, tier: i % 3 ? "V" : "L" }));
    for (const t of ["V", "L"]) {
      const mine = s.cards.filter(c => c.tier === t);
      expect(mine.map(c => c.block)).toEqual(mine.map((_, i) => Math.floor(i / 4)));
      const check = mine.filter(c => c.side === "check").length;
      expect(Math.abs(check - (mine.length - check))).toBeLessThanOrEqual(2);
    }
  });
  it("S, H and untiered cards get none; a second assign adds nothing; none after a stop", () => {
    const s = emptyState();
    for (const tier of ["S", "H", "", "-"]) expect(assign(s, { id: "T1", tier })).toBeNull();
    const e = assign(s, { id: "T1", tier: "V" });
    expect(assign(s, { id: "T1", tier: "L" })).toBe(e);
    expect(s.cards).toHaveLength(1);
    s.stopped = { at: "x", rule: "r" };
    expect(assign(s, { id: "T2", tier: "V" })).toBeNull();
    expect(assign(s, { id: "T1", tier: "V" })).toBe(e);
  });
});

const exp = (args: string[], extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/experiments.mjs", ...args], { env: env({ RINGMASTER_CONFIG: dir + "/machine.json", ...extra }), encoding: "utf8" });
const e1File = () => data("experiments/E1.json");

describe("experiments.mjs launch", () => {
  it("a fresh V card is assigned; a lookup writes nothing and prints the same side", () => {
    const r = exp(["launch", "--code", "T1", "--tier", "V", "--fresh"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.split("\n").slice(0, 3)).toEqual(["E1", "check", "check"]);
    expect(r.stdout).toContain(BLOCK);
    expect(r.stdout).toContain("each frame you changed");
    const before = fs.readFileSync(e1File(), "utf8");
    const r2 = exp(["launch", "--code", "T1", "--tier", "-"]);
    expect(r2.stdout).toBe("E1\ncheck\ncheck\n");
    expect(fs.readFileSync(e1File(), "utf8")).toBe(before);
  });
  it("an L check block has no frame line; plain prints no block", () => {
    expect(exp(["launch", "--code", "T1", "--tier", "L", "--fresh"]).stdout).not.toContain("each frame");
    expect(exp(["launch", "--code", "T2", "--tier", "L", "--fresh"]).stdout).toBe("E1\nplain\nplain\n");
  });
  it("S, H, untiered and an unknown card print nothing and write nothing", () => {
    for (const tier of ["S", "H", "-"]) expect(exp(["launch", "--code", "T1", "--tier", tier, "--fresh"]).stdout).toBe("");
    expect(exp(["launch", "--code", "T9", "--tier", "-"]).stdout).toBe("");
    expect(fs.existsSync(e1File())).toBe(false);
  });
  it("--side plain --why x on a check card records the override; no block; the side stays check", () => {
    exp(["launch", "--code", "T1", "--tier", "V", "--fresh"]);
    const r = exp(["launch", "--code", "T1", "--tier", "V", "--fresh", "--side", "plain", "--why", "x"]);
    expect(r.stdout).toBe("E1\ncheck\nplain\n");
    expect(read(e1File()).overrides).toEqual([expect.objectContaining({ id: "T1", side: "check", sideRan: "plain", why: "x" })]);
    expect(read(e1File()).cards).toEqual([expect.objectContaining({ id: "T1", side: "check" })]);
  });
  it("two launches at once, under team.sh's flock, put at most 2 of a side in a block", () => {
    // block 0 holds T1 (check) and T2 (plain); T3 and T4 both hash to check, so only one may take it
    exp(["launch", "--code", "T1", "--tier", "V", "--fresh"]);
    exp(["launch", "--code", "T2", "--tier", "V", "--fresh"]);
    expect(["T3", "T4"].map(id => hashSide("E1", id))).toEqual(["check", "check"]);
    const call = (id: string) => `flock -w 10 "$LOCK" node "$CORE/experiments.mjs" launch --code ${id} --tier V --fresh >/dev/null & `;
    const r = spawnSync("bash", ["-c", `${call("T3")}${call("T4")}wait`], { env: env({ RINGMASTER_CONFIG: dir + "/machine.json", LOCK: data("experiments/E1.lock"), CORE }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const cards = read(e1File()).cards;
    expect(cards.map((c: { id: string }) => c.id).sort()).toEqual(["T1", "T2", "T3", "T4"]);
    for (const side of E1.sides) expect(cards.filter((c: { side: string }) => c.side === side)).toHaveLength(2);
  });
  it("a bad --side or a bad E1.json warns once, exit 0", () => {
    const r = exp(["launch", "--code", "T1", "--tier", "V", "--fresh", "--side", "maybe"]);
    expect(r.status).toBe(0);
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    expect(r.stdout.split("\n")[2]).toBe("check");
    write(e1File(), "garbage{");
    const r2 = exp(["launch", "--code", "T2", "--tier", "V", "--fresh"]);
    expect(r2.status).toBe(0);
    expect(r2.stdout).toBe("");
    expect(r2.stderr.trim().split("\n")).toHaveLength(1);
    expect(fs.readFileSync(e1File(), "utf8")).toBe("garbage{");
  });
});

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

// ringmaster team, as t467's harness (a slot member whose loop is this process), on card `id`
function team(id: string, extra: Record<string, string> = {}, tier = "V") {
  const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  write(`${state}/slots/eng1.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
  write(dir + "/machine.json", { terminal: "/bin/false" });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
  const reg = read(state + "/sessions.json");
  write(state + "/sessions.json", { ...reg, members: [{ name: "eng1", unit: "u", tree: path.join(dir, "proj-team", "eng1"), slot: true, started: 1 }] });
  const brief = tier === "S" ? `# ${id}: x\n\nWhat: x\n\nDone = x\n\nTouches: core/x.mjs\n` : `# ${id}: x\n\nTarget: x\nDone = x\nStop if: x\nSettled: x\n`;
  write(data(`tasks/${id}-x.md`), brief);
  const taken = (() => { try { return read(data("taken.json")); } catch { return []; } })().filter((c: { id: string }) => c.id !== id);
  write(data("taken.json"), [...taken, { id, text: "x", at: "2026-12-01T10:00:00Z", category: "feature", ...(tier ? { tier } : {}) }]);
  fs.rmSync(`${state}/slots/eng1.json`, { force: true });
  return spawnSync("bash", [CORE + "/team.sh", "eng1", `feature/${id.toLowerCase()}-x`, `tasks/${id}-x.md`], { env: env(extra), encoding: "utf8" });
}
const launches = () => lines(data("metrics/events.jsonl")).filter((e: { kind: string }) => e.kind === "launched");
const prompt = () => { const c = read(`${state}/slots/eng1.json`).cmd; return c[c.length - 1] as string; };

describe("ringmaster team puts V and L cards on a side", () => {
  it("a fresh check card is stamped E1 check and its prompt carries the block; a plain one doesn't", () => {
    let r = team("T1");
    expect(r.status, r.stderr).toBe(0);
    expect(launches().at(-1)).toMatchObject({ codes: ["T1"], experiment: "E1", side: "check" });
    expect(launches().at(-1)).not.toHaveProperty("sideRan");
    expect(prompt()).toContain(BLOCK);
    expect(fs.readFileSync(data("tasks/T1-x.md"), "utf8")).not.toContain(BLOCK);
    r = team("T2", {}, "L");
    expect(r.status, r.stderr).toBe(0);
    expect(launches().at(-1)).toMatchObject({ codes: ["T2"], experiment: "E1", side: "plain" });
    expect(prompt()).not.toContain(BLOCK);
  });
  it("a resume keeps the side and adds no assignment", () => {
    expect(team("T1").status).toBe(0);
    const before = fs.readFileSync(data("experiments/E1.json"), "utf8");
    const r = team("T1", { RESUME: "11111111-2222-3333-4444-555555555555" });
    expect(r.status, r.stderr).toBe(0);
    expect(launches().at(-1)).toMatchObject({ resume: true, experiment: "E1", side: "check" });
    expect(fs.readFileSync(data("experiments/E1.json"), "utf8")).toBe(before);
    // a new conversation on the same card: the same side, the block again
    expect(team("T1").status).toBe(0);
    expect(read(data("experiments/E1.json")).cards).toHaveLength(1);
    expect(prompt()).toContain(BLOCK);
  });
  it("S, H and untiered cards get no side and no block", () => {
    for (const [id, tier] of [["T1", "S"], ["T3", "H"], ["T4", ""]]) {
      const r = team(id, {}, tier);
      expect(r.status, r.stderr).toBe(0);
      expect(launches().at(-1)).not.toHaveProperty("experiment");
      expect(prompt()).not.toContain(BLOCK);
    }
    expect(fs.existsSync(data("experiments/E1.json"))).toBe(false);
  });
  it("SIDE=plain PICK_WHY=x on a check card: side check, sideRan plain, why x, no block", () => {
    const r = team("T1", { SIDE: "plain", PICK_WHY: "x" });
    expect(r.status, r.stderr).toBe(0);
    expect(launches().at(-1)).toMatchObject({ experiment: "E1", side: "check", sideRan: "plain", why: "x" });
    expect(prompt()).not.toContain(BLOCK);
    expect(read(data("experiments/E1.json")).overrides).toEqual([expect.objectContaining({ id: "T1", sideRan: "plain", why: "x" })]);
  });
  it("a broken E1.json still opens the member, with no side", () => {
    write(data("experiments/E1.json"), "garbage{");
    const r = team("T1");
    expect(r.status, r.stderr).toBe(0);
    expect(read(`${state}/slots/eng1.json`).cmd[0]).toBe("claude");
    expect(launches().at(-1)).not.toHaveProperty("experiment");
    expect(r.stderr).toContain("E1.json");
  });
  it("a card with no E1 side keeps T467's EXPERIMENT= and SIDE=", () => {
    const r = team("T3", { EXPERIMENT: "E9", SIDE: "a" }, "H");
    expect(r.status, r.stderr).toBe(0);
    expect(launches().at(-1)).toMatchObject({ experiment: "E9", side: "a" });
  });
});

// the readout: one project's inputs, as loadProject gives them
type Card = { id: string; tier: string; side: string; at?: string; backs?: number; cost?: number | null; finished?: boolean };
function project(name: string, cards: Card[], overrides: { id: string }[] = []) {
  const at0 = "2026-11-01T00:00:00.000Z";
  return {
    name,
    state: { v: 1, cards: cards.map((c, i) => ({ id: c.id, tier: c.tier, side: c.side, preferred: c.side, block: Math.floor(i / 4), at: c.at ?? at0 })), overrides: overrides.map(o => ({ side: "check", sideRan: "plain", why: "x", at: at0, ...o })) },
    taken: cards.map(c => ({ id: c.id, ...(c.finished === false ? {} : { finished: { by: "merge", at: at0 } }) })),
    events: cards.flatMap(c => Array.from({ length: c.backs ?? 0 }, () => ({ kind: "back", code: c.id }))).concat([{ kind: "back", code: cards[0]?.id, notice: "rebase" } as never]),
    stats: Object.fromEntries(cards.map(c => [c.id, { cost: c.cost === undefined ? 10 : c.cost }])),
  };
}
const many = (n: number, side: string, more: Partial<Card> = {}, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `T${side === "check" ? 1000 + from + i : 5000 + from + i}`, tier: i % 2 ? "L" : "V", side, ...more }));
const now = new Date("2026-12-01T00:00:00Z");

describe("readout", () => {
  it("below the minimum: only counts, the override rate and the stop state", () => {
    const r = readout(E1, [project("a", [...many(10, "check"), ...many(10, "plain")], [{ id: "T1000" }])], now);
    expect(r).not.toHaveProperty("measures");
    expect(r).not.toHaveProperty("verdict");
    expect(r.counts.V.check).toEqual({ assigned: 5, finished: 5, overrides: 1 });
    expect(r.overrideRate).toBe(0.05);
    expect(r.stop).toMatchObject({ fired: false });
    expect(r.sample.met).toBe(false);
  });
  it("an unfinished card is assigned, not measured; a notice is not a send-back", () => {
    const r = readout(E1, [project("a", [{ id: "T1", tier: "V", side: "check", finished: false, backs: 2 }, ...many(60, "check", { backs: 1 }), ...many(60, "plain", { backs: 1 })])], now);
    expect(r.counts.V.check.assigned).toBe(31);
    expect(r.finished).toEqual({ check: 60, plain: 60 });
    expect(r.measures!.check.sendBacksPerCard).toBe(1);
  });
  it("the stop rule fires at 30 a side with check's cost 30% over, and shows the numbers", () => {
    const r = readout(E1, [project("a", [...many(30, "check", { cost: 13 }), ...many(30, "plain", { cost: 10 })])], now);
    expect(r.stop.fired).toBe(true);
    expect(r.verdict).toBe("stopped");
    expect(r.measures!.check.costPerCard).toBe(13);
    expect(readout(E1, [project("a", [...many(29, "check", { cost: 13 }), ...many(30, "plain", { cost: 10 })])], now).stop.fired).toBe(false);
    expect(readout(E1, [project("a", [...many(30, "check", { cost: 12 }), ...many(30, "plain", { cost: 10 })])], now).stop.fired).toBe(false);
  });
  it("a stored stop holds", () => {
    const p = project("a", many(4, "check"));
    (p.state as { stopped?: unknown }).stopped = { at: "2026-11-20T00:00:00Z", rule: "r" };
    expect(readout(E1, [p], now)).toMatchObject({ stop: { fired: true }, verdict: "stopped" });
  });
  it("the full sample: pass, fail, not decided", () => {
    // 60 a side, 30 days in; check at 1.0 send-backs per card (pass) or 1.5 (fail) or 1.3 (not decided)
    const run = (checkBacks: (i: number) => number, checkCost = 10.5) => readout(E1, [project("a", [
      ...many(60, "check", { cost: checkCost }).map((c, i) => ({ ...c, backs: checkBacks(i) })),
      ...many(60, "plain", { cost: 10, backs: 2 }),
    ])], now);
    const pass = run(() => 1);
    expect(pass.sample.met).toBe(true);
    expect(pass.verdict).toBe("pass");
    expect(pass.measures!.check).toMatchObject({ cards: 60, sendBacksPerCard: 1, firstPass: 0, costPerCard: 10.5, costUnknown: 0 });
    expect(pass.measures!.plain.sendBacksPerCard).toBe(2);
    expect(run(i => (i % 2 ? 2 : 1)).verdict).toBe("fail");
    expect(run(i => (i % 10 < 3 ? 2 : 1)).verdict).toBe("not decided");
    // 1 send-back a card but cost 12% up: not a pass
    expect(run(() => 1, 11.2).verdict).toBe("not decided");
  });
  it("not before 14 days, however many cards", () => {
    const r = readout(E1, [project("a", [...many(60, "check", { at: "2026-11-25T00:00:00Z" }), ...many(60, "plain", { at: "2026-11-25T00:00:00Z" })])], now);
    expect(r.days).toBe(6);
    expect(r).not.toHaveProperty("measures");
  });
  it("unknown cost is counted unknown, not as 0", () => {
    const r = readout(E1, [project("a", [...many(60, "check", { cost: null }), ...many(60, "plain")])], now);
    expect(r.measures!.check).toMatchObject({ costPerCard: null, costUnknown: 60 });
    expect(r.verdict).toBe("not decided");
  });
});

describe("ringmaster experiment", () => {
  const BIN = ROOT + "/bin/ringmaster";
  function other(name: string) {
    const root = path.join(dir, name);
    write(path.join(root, ".ringmaster/config.json"), { name, dataDir: ".ringmaster" });
    return root;
  }
  it("pools every registered project", () => {
    const b = other("b");
    write(dir + "/machine.json", { projects: [b] });
    write(data("experiments/E1.json"), project("proj", many(3, "check")).state);
    write(path.join(b, ".ringmaster/experiments/E1.json"), project("b", many(2, "plain")).state);
    const r = spawnSync(BIN, ["experiment", "E1", "--json"], { env: env({ RINGMASTER_CONFIG: dir + "/machine.json" }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const o = JSON.parse(r.stdout);
    expect(o.projects.sort()).toEqual(["b", "proj"]);
    expect(o.counts.V.check.assigned + o.counts.L.check.assigned).toBe(3);
    expect(o.counts.V.plain.assigned + o.counts.L.plain.assigned).toBe(2);
    const t = spawnSync(BIN, ["experiment"], { env: env({ RINGMASTER_CONFIG: dir + "/machine.json" }), encoding: "utf8" });
    expect(t.status, t.stderr).toBe(0);
    expect(t.stdout).toContain("minimum sample not met");
  });
  it("an unknown experiment prints the usage, exit 2", () => {
    const r = spawnSync(BIN, ["experiment", "E7"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("usage: ringmaster experiment");
  });
});
