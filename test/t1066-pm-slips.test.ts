// T1066: what the PM should be told at once (another project taking the whole PC), and what it shouldn't be told again (a
// member's question it has answered).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { describe, expect, it } from "vitest";
import { queueAlerts, rings } from "../core/checkin.mjs";
import { askOf, latestLine } from "../core/board/asks.mjs";
import { runEnd } from "../core/flow-watch.mjs";
import { localIso } from "../core/queue-lib.mjs";
import { CORE, dir, env, repo, state, write } from "./helpers/harness";

const now = Date.now();
const since = (min: number) => new Date(now - min * 60_000).toISOString();
const clock = (min: number) => localIso(new Date(now - min * 60_000)).slice(11, 16);

describe("another project's bench holding the whole PC", () => {
  const bench = (over = {}) => ({ pid: 1, own: false, project: "kites", kind: "bench", label: "wind-bench", branch: "feature/t7-wind", state: "running", since: since(2), ...over });
  const tests = { pid: 2, own: true, kind: "suite", label: "tests", branch: "feature/t13-x", state: "waiting", since: since(1) };
  const shots = { ...tests, pid: 3, label: "shots", branch: "feature/t14-x" };
  const ran = (secs: number, over = {}) => ({ machine: "pc", kind: "bench", label: "wind-bench", code: 0, secs, ...over });
  const alerts = (jobs: object[], previous = {}, more = {}) => queueAlerts({ now, list: [], jobs, ...more }, previous);

  it("rings at once when one of ours waits, with whose it is, since when, what follows and which of ours wait", () => {
    const next = bench({ pid: 4, state: "waiting" }), night = bench({ pid: 5, state: "waiting", later: "T8" });
    const other = bench({ pid: 6, state: "waiting", project: "boats" });
    const { lines } = alerts([bench(), next, night, other, tests, shots]);
    expect(lines).toEqual([`alarm: kites has the whole PC: wind-bench (T7), since ${clock(2)}; no end time known. 1 more of its whole-PC runs waits to start. Ours waiting: tests (T13), shots (T14)`]);
    expect(rings(lines)).toBe(true);
    expect(alerts([bench({ project: undefined, branch: "" }), tests]).lines[0]).toMatch(/^alarm: another project has the whole PC: wind-bench, since .* No more of its/);
  });

  it("stays quiet while none of ours waits, then rings when one does", () => {
    const quiet = alerts([bench({ since: since(90) }), bench({ pid: 4, state: "waiting" })]);
    expect(quiet).toMatchObject({ lines: [], seen: {} });
    expect(alerts([bench(), { ...tests, later: "T13", kind: "bench" }]).lines).toEqual([]);
    expect(alerts([bench(), tests], quiet.seen).lines).toHaveLength(1);
  });

  it("rings once for runs back to back, and between two of them", () => {
    let seen = alerts([bench(), tests]).seen;
    for (const jobs of [[bench({ since: since(60) }), tests], [bench({ pid: 8 }), tests], [tests], [bench({ pid: 9, state: "waiting" })], [bench({ pid: 9 }), tests], [bench({ pid: 9 })], [bench({ pid: 10, project: "boats" }), tests]]) {
      const next = alerts(jobs, seen);
      expect(next.lines.filter(l => l.includes("has the whole PC"))).toEqual([]);
      expect(next.seen).toHaveProperty("taken");
      seen = next.seen;
    }
  });

  it("rings again once the PC was open to us and is taken again", () => {
    const { seen } = alerts([bench(), tests]);
    for (const open of [[], [{ ...tests, state: "running" }, shots]]) {
      const free = alerts(open, seen);
      expect(free.seen).not.toHaveProperty("taken");
      expect(alerts([bench({ pid: 8 }), tests], free.seen).lines).toHaveLength(1);
    }
    // one of ours ran between two samples; not before the ring, nor after a sample that still shows the old bench
    const later = (ranAt: number) => alerts([bench({ pid: 8 }), tests], seen, { now: now + 300_000, ranAt }).lines;
    expect(later(now + 60_000)).toHaveLength(1);
    expect(later(now - 60_000)).toEqual([]);
    expect(later(now + 360_000)).toEqual([]);
  });

  it("leaves our own bench at 30 minutes", () => {
    const mine = bench({ own: true, branch: "feature/t12-x", since: since(29) });
    expect(alerts([mine, tests]).lines).toEqual([]);
    expect(alerts([{ ...mine, since: since(31) }, tests]).lines).toEqual(["alarm: wind-bench (T12) holding the whole PC over 30 min. Behind it: tests (T13)"]);
  });

  it("says an end only from finished PC runs of the same label", () => {
    const end = (runs: object[], job = bench()) => runEnd(job, runs, now);
    expect(end([])).toBeNull();
    expect(end([ran(600, { label: "other" }), ran(600, { code: 1 }), ran(600, { machine: "laptop" }), ran(600, { kind: "suite" })])).toBeNull();
    expect(end([ran(60)])).toBeNull(); // past it already
    // the last 5 only, by their median
    const runs = [ran(9000), ran(9000), ran(9000), ran(600), ran(660), ran(600), ran(3000), ran(300)];
    expect(end(runs)).toEqual({ at: Date.parse(since(2)) + 600_000, runs: 5 });
    const asked: string[] = [];
    const past = (p: string) => { asked.push(p); return runs; };
    expect(alerts([bench(), tests], {}, { past }).lines[0]).toContain(`; ends about ${clock(-8)}, from its last 5 runs. No more`);
    expect(alerts([bench(), tests], {}, { past: () => [ran(600)] }).lines[0]).toContain("from its last run.");
    alerts([bench()], {}, { past });
    expect(asked).toEqual(["kites"]);
  });

  it("reads whose it is and its runs from disk, and forgets nothing on a stale or blind sample", () => {
    const other = `${dir}/kites`, extra = { HEAVY_LOCK_DIR: dir + "/locks" };
    write(`${other}/.ringmaster/config.json`, { name: "kites" });
    write(`${dir}/state-root/kites/heavy-times.jsonl`, JSON.stringify(ran(1200)) + "\n");
    write(`${dir}/locks/heavy-jobs/1.json`, { tree: other, label: "wind-bench", kind: "bench" });
    const pcJobs = [{ ...bench(), project: undefined }, tests];
    const sample = (over = {}) => write(state + "/queue-watch.json", { idleSince: {}, pcJobs, at: Date.now(), blind: false, ...over });
    const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { cwd: repo, env: env(extra), encoding: "utf8" });
    sample({ blind: true });
    expect(ring()).not.toContain("whole PC");
    sample();
    expect(ring()).toMatch(new RegExp(`alarm: kites has the whole PC: wind-bench \\(T7\\), since ${clock(2)}; ends about ${clock(-18)}, from its last run\\.`));
    for (const over of [{ blind: true, pcJobs: [] }, { at: Date.now() - 3_600_000, pcJobs: [] }, {}]) { sample(over); expect(ring()).not.toContain("whole PC"); }
    expect(fs.existsSync(`${dir}/locks/heavy-jobs/1.json`)).toBe(true);
    // a times file with broken lines keeps its good ones; with none, or one that can't be read, no end is said
    const times = `${dir}/state-root/kites/heavy-times.jsonl`;
    for (const [text, end] of [[`{"machine":"pc",\nnull\n7\n${JSON.stringify(ran(1200))}\n`, `ends about ${clock(-18)}, from its last run.`], ["not json\n{}\n", "no end time known."], [null, "no end time known."]] as const) {
      fs.rmSync(state + "/checkin.json", { force: true });
      if (text) write(times, text); else { fs.rmSync(times); fs.mkdirSync(times); }
      expect(ring()).toContain(`alarm: kites has the whole PC: wind-bench (T7), since ${clock(2)}; ${end}`);
    }
    // a card that is gone, or another job's now, names no one; one of this project's own is no other's
    for (const card of [null, { tree: other, label: "else" }]) {
      fs.rmSync(state + "/checkin.json", { force: true });
      if (card) write(`${dir}/locks/heavy-jobs/1.json`, card); else fs.rmSync(`${dir}/locks/heavy-jobs/1.json`);
      sample();
      expect(ring()).toContain("alarm: another project has the whole PC");
    }
    fs.rmSync(state + "/checkin.json", { force: true });
    write(`${dir}/locks/heavy-jobs/1.json`, { tree: repo, label: "wind-bench" });
    expect(ring()).not.toContain("has the whole PC");
  });
});

describe("the doorbell's answered", () => {
  // the plugin's hooks can't be imported by the board's tests: the one function is read out of the file
  const src = fs.readFileSync(path.resolve(__dirname, "../doorbell/hooks/bell.ts"), "utf8");
  const fn = /^export function answered\([\s\S]*?^}/m.exec(src)![0].replace("export ", "");
  const answered = new Function(`${stripTypeScriptTypes(fn)}; return answered`)() as (text: string, b: object) => boolean;

  it("never calls an ask answered that the board still shows as open", () => {
    const at = (n: number) => new Date(now + n * 1000).toISOString();
    const kinds = [{ kind: "question", text: "a" }, { kind: "blocked", text: "b" }, { kind: "answer" }, { kind: "answer", notice: true }, { kind: "answer", cardNote: true }, { kind: "progress" }];
    let closed = 0;
    // every run of up to 4 lines after a first question
    const walk = (lines: Record<string, unknown>[]) => {
      const says = answered(lines.map(l => JSON.stringify(l)).join("\n"), { kind: "member", who: "eng1", said: "question", text: "q", at: at(0.5) });
      const shown = lines.findIndex((_, i) => i > 0 && latestLine(lines.slice(0, i + 1))?.kind === "answer");
      if (says) { closed++; expect(shown).toBeGreaterThan(0); expect(askOf(latestLine(lines.slice(0, shown + 1)))).toBeNull(); }
      else expect(shown < 0 || lines.slice(1, shown).some(l => l.kind === "question" || l.kind === "blocked")).toBe(true);
      if (lines.length < 5) for (const k of kinds) walk([...lines, { ...k, at: at(lines.length) }]);
    };
    walk([{ kind: "question", text: "q", at: at(0) }]);
    expect(closed).toBeGreaterThan(100);
  });
});
