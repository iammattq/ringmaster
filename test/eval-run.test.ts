// T183: `ringmaster eval` end to end with a fake runner: every card run twice, scored, the medians and regressions
// against the last eval (or the baseline when there is none), and eval-<version>.json written.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { doneFor, evaluate, loadCards, runCard } from "../core/eval/run.mjs";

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
  it("loads the three frozen cards, or the ones asked for", () => {
    expect(loadCards().map(c => c.id)).toEqual(["T154", "T164", "T165"]);
    expect(loadCards(["T165"])[0]).toMatchObject({ id: "T165", tier: "H" });
    expect(() => loadCards(["T999"])).toThrow(/no frozen card T999/);
  });

  it("knows the card is merged when a done line names it", () => {
    expect(doneFor({ done: ["Fix: the stack keeps its card (T154, D3, eng1)"] }, "T154")).toBe(true);
    expect(doneFor({ done: ["Fix: other (T155, D-T154, eng1)"] }, "T154")).toBe(false);
    expect(doneFor({}, "T154")).toBe(false);
  });

  it("runs each card twice, writes the medians as the baseline, then flags the next eval's regressions", async () => {
    const cards = loadCards(["T154", "T165"]);
    const first = fake({ T154: [{ usd: 8, interventions: 1 }, { usd: 12, interventions: 1, backs: 1 }], T165: [{ usd: 4 }, { usd: 6, minutes: 50 }] });
    const lines: string[] = [];
    const a = await evaluate({ cards, runs: 2, version: "v0.17.0", metricsDir: dir, runCard: first.runCard, harness: "abc", say: l => lines.push(l) });
    expect(first.calls).toEqual(["T154#1", "T154#2", "T165#1", "T165#2"]);
    expect(a.file).toBe(path.join(dir, "eval-v0.17.0.json"));
    const written = JSON.parse(fs.readFileSync(a.file, "utf8"));
    expect(written).toMatchObject({ version: "v0.17.0", harness: "abc", baseline: true, against: null, regressions: [] });
    expect(written.cards.T154.median).toEqual({ backs: 0.5, refusals: 0, interventions: 1, usd: 10, minutes: 30 });
    expect(written.cards.T165.median).toMatchObject({ usd: 5, minutes: 40 });
    expect(lines.some(l => l.includes("T154 run 2: hidden test passed, $12, 30 min, PC off, heavy jobs not counted"))).toBe(true);

    const second = fake({ T154: [{ usd: 14, interventions: 2 }, { usd: 14, interventions: 2 }], T165: [{ pass: false, ended: "timeout", usd: 5 }, { usd: 5 }] });
    const b = await evaluate({ cards, runs: 2, version: "v0.18.0", metricsDir: dir, runCard: second.runCard });
    expect(b.record).toMatchObject({ baseline: false, against: "v0.17.0" });
    expect(b.record.regressions.map((r: { card: string; what: string }) => `${r.card} ${r.what}`)).toEqual(["T154 interventions", "T154 cost", "T165 hidden test"]);
    expect(fs.existsSync(path.join(dir, "eval-v0.18.0.json"))).toBe(true);
  });

  describe("records whether the run's team had the PC, from the probe before set-up", () => {
    // a set-up that succeeds; the PM's window only marks its doorbell as listening, and the run times out at once
    const go = async (pcOn: () => boolean) => {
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
        pcOn, install: false, timeout: 0, pmCommand: 'touch "$RINGMASTER_STATE/bell-offset.json"; sleep 30',
      });
    };
    it("a probe that says on: pc on", async () => {
      const r = await go(() => true);
      expect(r).toMatchObject({ ended: "timeout", pc: "on", heavy: { pc: 0, laptop: 0 } });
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
