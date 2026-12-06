// T183: `ringmaster eval` end to end with a fake runner: every card run twice, scored, the medians and regressions
// against the last eval (or the baseline when there is none), and eval-<version>.json written.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { argOf, capOf, closedFor, doneFor, evaluate, loadCards, pinFrom, pinOf, runCard } from "../core/eval/run.mjs";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-run-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A runner that plays back scripted results: per card, one per run. */
const fake = (script: Record<string, object[]>) => {
  const calls: string[] = [];
  const runCard = async (card: { id: string }, n: number) => { calls.push(`${card.id}#${n}`); return { pass: true, backs: 0, refusals: 0, interventions: 0, usd: 10, minutes: 30, ended: "done", ...script[card.id]?.[n - 1] }; };
  return { calls, runCard };
};

describe("ringmaster eval", () => {
  it("loads the five frozen cards, or the ones asked for", () => {
    expect(loadCards().map(c => c.id)).toEqual(["T154", "T164", "T165", "T267", "T344"]);
    expect(loadCards(["T165"])[0]).toMatchObject({ id: "T165", tier: "H" });
    expect(() => loadCards(["T999"])).toThrow(/no frozen card T999/);
  });

  it("knows the card is merged when a done line names it", () => {
    expect(doneFor({ done: ["Fix: the stack keeps its card (T154, D3, eng1)"] }, "T154")).toBe(true);
    expect(doneFor({ done: ["Fix: other (T155, D-T154, eng1)"] }, "T154")).toBe(false);
    expect(closedFor([{ id: "T267", at: "x", closed: { at: "y", why: "report in" } }], "T267")).toBe(true);
    expect(closedFor([{ id: "T267", at: "x" }], "T267")).toBe(false);
    expect(closedFor(null, "T267")).toBe(false);
    expect(doneFor({}, "T154")).toBe(false);
  });

  it("runs round by round, records each run's round, each round's totals and the spread of the rounds' $ (T470)", async () => {
    const cards = loadCards(["T154", "T165"]);
    const f = fake({ T154: [{ usd: 1 }, { usd: 2 }, { usd: 1.5 }], T165: [{ usd: 9 }, { usd: 10, pass: false }, { usd: 8.5 }] });
    const lines: string[] = [];
    const { record } = await evaluate({ cards, runs: 3, version: "v1.0.0", metricsDir: dir, runCard: f.runCard, pin: { model: "sonnet" }, say: l => lines.push(l) });
    expect(f.calls).toEqual(["T154#1", "T165#1", "T154#2", "T165#2", "T154#3", "T165#3"]);
    expect(lines).toContain("eval: round 2 of 3: $12");
    expect(record.cards.T154.runs.map((r: { n: number }) => r.n)).toEqual([1, 2, 3]);
    expect(record.pin).toEqual({ model: "sonnet" });
    expect(record.rounds.map((r: { usd: number; passes: number }) => [r.usd, r.passes])).toEqual([[10, 2], [12, 1], [10, 2]]);
    expect(record.rounds[1].failed).toEqual(["T165"]);
    expect(record.spread).toEqual({ rounds: 3, min: 10, median: 10, max: 12, pct: 20 });
  });

  it("pins the members' model and effort: --model/--effort over the card's own fields, checked before any run (T470)", () => {
    expect(pinOf({ model: "opus", effort: "high" })).toEqual({ model: "opus", effort: "high" });
    expect(pinOf({ model: "opus", effort: "high" }, { model: "sonnet" })).toEqual({ model: "sonnet", effort: "high" });
    expect(pinOf({}, { effort: "low" })).toEqual({ model: null, effort: "low" });
    expect(pinOf({})).toEqual({ model: null, effort: null });
    expect(pinFrom({ model: "claude-sonnet-5-5", effort: "max" })).toEqual({ model: "claude-sonnet-5-5", effort: "max" });
    expect(pinFrom({ model: " Opus ", effort: "HIGH" })).toEqual({ model: "opus", effort: "high" });
    // an explicit default clears the card's pin for the run; an omitted option keeps it
    expect(pinFrom({ model: "default", effort: " Default " })).toEqual({ model: null, effort: null });
    expect(pinOf({ model: "opus", effort: "high" }, pinFrom({ model: "default" }))).toEqual({ model: null, effort: "high" });
    expect(pinOf({ model: "opus", effort: "high" }, pinFrom({}))).toEqual({ model: "opus", effort: "high" });
    // a flag with no value is refused, not run without it
    expect(argOf(["--version", "v1", "--model", "sonnet"], "--model")).toBe("sonnet");
    expect(argOf(["--version", "v1"], "--model", "x")).toBe("x");
    expect(() => argOf(["--version", "v1", "--model"], "--model")).toThrow(/--model needs a value/);
    expect(() => argOf(["--effort", "--keep"], "--effort")).toThrow(/--effort needs a value/);
    expect(pinFrom({})).toEqual({});
    expect(pinFrom({ effort: "huge" }, "--model/--effort").error).toMatch(/^eval: --model\/--effort: unknown effort "huge"/);
    expect(pinFrom({ model: "two words" }).error).toMatch(/invalid model "two words"/);
    expect(pinFrom({ model: "gemini-4-neon" }).error).toMatch(/model "gemini-4-neon" is a Gemini model/);
    fs.mkdirSync(`${dir}/cards/T1`, { recursive: true });
    fs.writeFileSync(`${dir}/cards/T1/card.json`, JSON.stringify({ id: "T1", effort: "extreme" }));
    expect(() => loadCards([], `${dir}/cards`)).toThrow(/card T1: unknown effort "extreme"/);
    fs.writeFileSync(`${dir}/cards/T1/card.json`, JSON.stringify({ id: "T1", model: "gemini-4-neon" }));
    expect(() => loadCards([], `${dir}/cards`)).toThrow(/card T1: model "gemini-4-neon" is a Gemini model/);
    fs.writeFileSync(`${dir}/cards/T1/card.json`, JSON.stringify({ id: "T1", model: "Opus", effort: "medium" }));
    expect(loadCards([], `${dir}/cards`)[0]).toMatchObject({ model: "opus", effort: "medium" });
  });

  it("runs each card twice, writes the medians as the baseline, then flags the next eval's regressions", async () => {
    const cards = loadCards(["T154", "T165"]);
    const first = fake({ T154: [{ usd: 8, interventions: 1 }, { usd: 12, interventions: 1, backs: 1 }], T165: [{ usd: 4 }, { usd: 6, minutes: 50 }] });
    const lines: string[] = [];
    const a = await evaluate({ cards, runs: 2, version: "v0.17.0", metricsDir: dir, runCard: first.runCard, harness: "abc", say: l => lines.push(l) });
    expect(first.calls).toEqual(["T154#1", "T165#1", "T154#2", "T165#2"]);
    expect(a.file).toBe(path.join(dir, "eval-v0.17.0.json"));
    const written = JSON.parse(fs.readFileSync(a.file, "utf8"));
    expect(written).toMatchObject({ version: "v0.17.0", harness: "abc", baseline: true, against: null, regressions: [] });
    expect(written.cards.T154.median).toMatchObject({ backs: 0.5, refusals: 0, interventions: 1, usd: 10, minutes: 30 });
    expect(written.cards.T165.median).toMatchObject({ usd: 5, minutes: 40 });
    expect(lines.some(l => l.includes("T154 run 2: hidden test passed, $12, 30 min, PC off, heavy jobs not counted"))).toBe(true);

    const second = fake({ T154: [{ usd: 14, interventions: 2 }, { usd: 14, interventions: 2 }], T165: [{ pass: false, ended: "timeout", usd: 5 }, { usd: 5 }] });
    const b = await evaluate({ cards, runs: 2, version: "v0.18.0", metricsDir: dir, runCard: second.runCard });
    expect(b.record).toMatchObject({ baseline: false, against: "v0.17.0" });
    expect(b.record.regressions.map((r: { card: string; what: string }) => `${r.card} ${r.what}`)).toEqual(["T154 interventions", "T154 cost", "T165 hidden test"]);
    expect(fs.existsSync(path.join(dir, "eval-v0.18.0.json"))).toBe(true);
  });

  it("--into reruns some cards into the eval already written: the others keep their runs, a baseline stays one (T461)", async () => {
    const cards = loadCards(["T154", "T267"]);
    await evaluate({ cards, runs: 1, version: "v0.34.0-main", metricsDir: dir, runCard: fake({ T154: [{ usd: 1 }], T267: [{ pass: false, usd: 8 }] }).runCard, harness: "abc", baseline: true });
    const again = fake({ T267: [{ usd: 12 }] });
    const b = await evaluate({ cards: loadCards(["T267"]), runs: 1, version: "v0.34.0-main", metricsDir: dir, runCard: again.runCard, harness: "def", into: true });
    expect(again.calls).toEqual(["T267#1"]);
    const written = JSON.parse(fs.readFileSync(b.file, "utf8"));
    expect(written).toMatchObject({ version: "v0.34.0-main", harness: "abc", baseline: true });
    expect(Object.keys(written.cards).sort()).toEqual(["T154", "T267"]);
    expect(written.cards.T154).toMatchObject({ pass: true, median: { usd: 1 } });
    expect(written.cards.T267).toMatchObject({ pass: true, median: { usd: 12 } });
    expect(written.cards.T267.runs[0].harness).toBe("def");
    expect(written.cards.T154.runs[0].harness).toBeUndefined();
    await expect(evaluate({ cards, runs: 1, version: "v9.9.9", metricsDir: dir, runCard: again.runCard, into: true })).rejects.toThrow(/no eval written for v9.9.9/);
  });

  it("a card's own cap beats --cap: the study's is $8 (T461, D-T267c)", () => {
    expect(capOf(loadCards(["T267"])[0], 25)).toBe(8);
    expect(capOf(loadCards(["T154"])[0], 25)).toBe(25);
  });

  describe("records whether the run's team had the PC, from the probe before set-up", () => {
    // a set-up that succeeds; the PM's window only marks its doorbell as listening, and the run times out at once
    const go = async (pcOn: () => boolean, pin = {}) => {
      const src = `${dir}/src`;
      fs.mkdirSync(src);
      const g = (...a: string[]) => execFileSync("git", ["-C", src, ...a], { encoding: "utf8" }).trim();
      g("init", "-q", "-b", "main"); g("config", "user.name", "T"); g("config", "user.email", "t@example.com");
      fs.writeFileSync(`${src}/a.txt`, "base\n"); g("add", "."); g("commit", "-q", "-m", "base");
      fs.writeFileSync(`${dir}/card.json`, "{}");
      // the run's tmux server is named for the card, run and minute only (rmeval-T9-1-<minute>), so two suites on one
      // machine in the same minute shared it and the second's new-session failed (T358): an id of this process's own
      const card = { id: `T9${process.pid}`, idea: "x", images: [], base: g("rev-parse", "HEAD"), file: `${dir}/card.json` };
      return runCard(card, 1, {
        source: src, harnessSource: path.resolve(__dirname, ".."), realMachine: { pc: "the-pc", pcInfo: ".the-pc.json" }, realData: null, root: `${dir}/eval`,
        pcOn, install: false, timeout: 0, pin, pmCommand: 'touch "$RINGMASTER_STATE/bell-offset.json"; sleep 30',
      });
    };
    it("a probe that says on: pc on", async () => {
      const r = await go(() => true, { effort: "high" });
      expect(r).toMatchObject({ ended: "timeout", pc: "on", heavy: { pc: 0, laptop: 0 }, pin: { model: null, effort: "high" } });
      expect(fs.readdirSync(`${dir}/eval`)).toEqual(["logs"]);
    }, 60_000);
    it("a probe that throws: pc off", async () => {
      const r = await go(() => { throw new Error("no ssh"); });
      expect(r).toMatchObject({ ended: "timeout", pc: "off" });
    }, 60_000);
  });

  it("records a set-up that fails as an error run, not passed, and still tears the scratch project down", async () => {
    const src = `${dir}/src`;
    fs.mkdirSync(src);
    execFileSync("git", ["-C", src, "init", "-q", "-b", "main"]);
    const card = { id: "T9", idea: "x", images: [], base: "0123456789abcdef0123456789abcdef01234567", file: `${dir}/card.json` };
    const r = await runCard(card, 1, { source: src, realMachine: {}, realData: null, root: `${dir}/eval`, pcOn: () => { throw new Error("no ssh"); } });
    expect(r.pass).toBe(false);
    expect(r).toMatchObject({ pc: "off", heavy: { pc: 0, laptop: 0 } });
    expect(r.ended).toMatch(/^error: /);
    expect(fs.readdirSync(`${dir}/eval`)).toEqual(["logs"]);
    expect(JSON.parse(fs.readFileSync(`${r.logs}/result.json`, "utf8"))).toMatchObject({ pass: false, ended: r.ended });
  });
});
