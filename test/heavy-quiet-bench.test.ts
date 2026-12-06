// T493: the heavy-times line carries the quiet-PC wait (T478) as quietSecs, out of runSecs; a card's 7th bench of the
// day gets a warning line (nothing refused). Unit tests, then end to end with ssh stubbed (test/helpers/heavy-e2e.ts).
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { benchWarning, JOB_START_MARK, loadWaitLines, markWatcher, QUIET_END_MARKS, QUIET_WAIT_MARK, remoteScript, timesFields } from "../core/heavy.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";

describe("quietSecs on a times line (T493)", () => {
  it("takes the quiet wait out of runSecs; waitSecs is unchanged", () => {
    // asked 0, laptop slot 2 s, ssh 5 s, PC slot 10 s, quiet wait 20..50 s, done 70 s
    const f = timesFields({ asked: 0, t0: 2000, linkAt: 5000, slotAt: 10_000, quietAt: 20_000, quietEnd: 50_000, end: 70_000 });
    expect(f).toMatchObject({ waitSecs: 7, quietSecs: 30, runSecs: 33 });
    // quietSecs + runSecs is the old runSecs
    expect(f.quietSecs + f.runSecs).toBe(timesFields({ asked: 0, t0: 2000, linkAt: 5000, slotAt: 10_000, end: 70_000 }).runSecs);
  });
  it("is 0 with no wait (a laptop run, a bench, a quiet PC)", () => {
    expect(timesFields({ asked: 0, t0: 2000, slotAt: 10_000, end: 70_000 })).toMatchObject({ quietSecs: 0, runSecs: 60 });
    expect(timesFields({ asked: 0, t0: 0, end: 5000 })).toMatchObject({ quietSecs: 0, runSecs: 5 });
  });
  it("a wait whose end line never came runs to the end; one outside the run counts only its part inside", () => {
    expect(timesFields({ asked: 0, t0: 0, slotAt: 1000, quietAt: 4000, end: 9000 })).toMatchObject({ quietSecs: 5, runSecs: 3 });
    // an end before its start, or a start before the PC slot, never goes negative or into the slot's wait
    expect(timesFields({ asked: 0, t0: 0, slotAt: 1000, quietAt: 4000, quietEnd: 3000, end: 9000 })).toMatchObject({ quietSecs: 0, runSecs: 8 });
    expect(timesFields({ asked: 0, t0: 0, slotAt: 3000, quietAt: 1000, quietEnd: 5000, end: 9000 })).toMatchObject({ waitSecs: 3, quietSecs: 2, runSecs: 4 });
  });
  it("the PC script's wait lines carry the marks, and the quiet line comes whenever the ceiling didn't", () => {
    const s = loadWaitLines("suite").join("\n");
    expect(s).toContain(`echo "${QUIET_WAIT_MARK} (load`);
    for (const m of QUIET_END_MARKS) expect(s).toContain(`echo "${m}`);
    // no second load check before the quiet line: the laptop always sees the wait end
    expect(s).toContain(`[ -n "$capped" ] || echo "${QUIET_END_MARKS[0]}`);
  });
});

describe("markWatcher (T493)", () => {
  it("fires each mark once, at the first whole line holding it, across chunks", () => {
    const seen: string[] = [];
    const feed = markWatcher([["got a slot", () => seen.push("slot")], ["busy", () => seen.push("busy")], ["quiet", () => seen.push("quiet")]]);
    feed("ringmaster heavy: got a sl");
    expect(seen).toEqual([]);
    feed("ot; running\nringmaster heavy: waiting: the PC is bu");
    expect(seen).toEqual(["slot"]);
    feed("sy (load 9)\nbusy again\nquiet\n");
    expect(seen).toEqual(["slot", "busy", "quiet"]);
    feed("got a slot\nbusy\nquiet\n");
    expect(seen).toEqual(["slot", "busy", "quiet"]);
  });
  it("stops for good at the job's start: the job's own lines never fire a mark (round 2)", () => {
    const seen: string[] = [];
    const feed = markWatcher([["got a slot", () => seen.push("slot")], ["busy", () => seen.push("busy")]], "starting the job");
    feed("got a slot\nstarting the");
    feed(" job\nbusy\n");
    expect(seen).toEqual(["slot"]);
  });
  it("a long line with no newline keeps only its tail, and still finds a mark at its end", () => {
    const seen: string[] = [];
    const feed = markWatcher([["busy", () => seen.push("busy")]]);
    for (let i = 0; i < 100; i++) feed("x".repeat(10_000));
    feed("busy\n");
    expect(seen).toEqual(["busy"]);
  });
  it("the PC script prints the job's start after the quiet wait, right before the command (a bench too)", () => {
    for (const kind of ["suite", "bench"]) {
      const lines = remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, r: "p", locks: { kind, slots: 2 } }).split("\n");
      const start = lines.findIndex((l) => l.includes(JOB_START_MARK));
      expect(start).toBeGreaterThan(lines.findIndex((l) => l.startsWith("export ")));
      expect(lines[start + 1]).toMatch(/exec setsid x \)/);
    }
  });
});

describe("benchWarning (T493)", () => {
  const now = new Date();
  const bench = (card: string, o: Record<string, unknown> = {}) => ({ at: now.toISOString(), kind: "bench", card, ...o });
  const six = Array.from({ length: 6 }, () => bench("T9"));
  it("warns on the card's 7th bench today, not its 6th, naming the card and the count", () => {
    expect(benchWarning(six.slice(1), { kind: "bench", card: "T9" }, now)).toBeNull();
    expect(benchWarning(six, { kind: "bench", card: "T9" }, now)).toBe("ringmaster heavy: warning: this is T9's 7th bench today (a bench has the PC to itself; nothing is refused)");
    expect(benchWarning([...six, bench("T9"), bench("T9"), bench("T9"), bench("T9"), bench("T9")], { kind: "bench", card: "T9" }, now)).toContain("T9's 12th bench today");
  });
  it("counts by the local day, not the UTC one", () => {
    const tz = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      const runs = (at: string) => Array.from({ length: 6 }, () => bench("T9", { at }));
      // 20:00 on the 5th in LA is 04:00 on the 6th UTC; benches at 09:00 on the 5th LA (17:00Z) are today's
      const evening = new Date("2026-12-06T04:00:00Z");
      expect(benchWarning(runs("2026-12-05T17:00:00Z"), { kind: "bench", card: "T9" }, evening)).toContain("T9's 7th bench today");
      // 10:00 on the 5th in LA (18:00Z); benches at 23:00 on the 4th LA (07:00Z on the 5th) were yesterday's
      const morning = new Date("2026-12-05T18:00:00Z");
      expect(benchWarning(runs("2026-12-05T07:00:00Z"), { kind: "bench", card: "T9" }, morning)).toBeNull();
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });
  it("counts only that card's benches from today", () => {
    const yesterday = new Date(now.getTime() - 86_400_000).toISOString();
    const others = [bench("T10"), bench("T9", { kind: "suite" }), bench("T9", { at: yesterday }), bench("T9", { card: undefined })];
    expect(benchWarning([...six.slice(1), ...others], { kind: "bench", card: "T9" }, now)).toBeNull();
    expect(benchWarning(six, { kind: "bench", card: "T10" }, now)).toBeNull();
  });
  it("a job with no card, or not a bench, gets none", () => {
    expect(benchWarning(six, { kind: "bench", card: null }, now)).toBeNull();
    expect(benchWarning(six, { kind: "suite", card: "T9" }, now)).toBeNull();
  });
});

describe("end to end (T493)", () => {
  const h = heavyE2E();
  let dir: string, laptop: string;
  beforeEach(() => ({ dir, laptop } = h.paths()));
  const times = () => fs.readFileSync(dir + "/state/heavy-times.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));

  it("a PC job that waits for a quiet PC records the wait as quietSecs, out of runSecs", { timeout: 30_000 }, async () => {
    const load = dir + "/loadavg";
    fs.writeFileSync(load, "90.00 90.00 90.00 1/100 1\n");
    const job = h.heavyAsync(["t493", "--kind", "suite", "--on", "pc", "bash", "job.sh"], { HEAVY_LOADAVG: load, HEAVY_THREADS: "8", HEAVY_LOAD_POLL: "0.1" });
    // let it wait about 2 s, then let it start
    await h.wait(2000);
    fs.writeFileSync(load, "1.00 1.00 1.00 1/100 1\n");
    const r = await job;
    expect(r.code).toBe(3);
    expect(r.err).toContain("the PC is quiet again");
    const t = times().at(-1);
    expect(t.quietSecs).toBeGreaterThanOrEqual(1.5);
    expect(t.quietSecs).toBeLessThan(t.secs);
    expect(t.runSecs).toBeLessThan(t.secs - t.quietSecs + 0.2);
    // secs = the PC slot's wait + quietSecs + runSecs (waitSecs is that wait plus a laptop slot taken at once, and
    // each field is rounded to 0.1 s)
    expect(Math.abs(t.secs - (t.waitSecs + t.quietSecs + t.runSecs))).toBeLessThan(0.3);
  });

  it("the job's own output with the wait's lines leaves quietSecs 0 (round 2)", { timeout: 30_000 }, () => {
    const load = dir + "/loadavg";
    fs.writeFileSync(load, "1.00 1.00 1.00 1/100 1\n");
    fs.writeFileSync(laptop + "/noisy.sh", `echo "${QUIET_WAIT_MARK} (load 99 on 8 threads)" >&2; sleep 1; echo "${QUIET_END_MARKS[0]} (load 1)" >&2\n`);
    const r = h.heavy(["t493", "--kind", "suite", "--on", "pc", "bash", "noisy.sh"], { HEAVY_LOADAVG: load, HEAVY_THREADS: "8" });
    expect(r.code).toBe(0);
    expect(r.err).toContain(QUIET_WAIT_MARK);
    const t = times().at(-1);
    expect(t.quietSecs).toBe(0);
    expect(t.runSecs).toBeGreaterThanOrEqual(1);
  });

  it("a quiet PC: quietSecs 0", { timeout: 30_000 }, () => {
    const load = dir + "/loadavg";
    fs.writeFileSync(load, "1.00 1.00 1.00 1/100 1\n");
    expect(h.heavy(["t493", "--kind", "suite", "--on", "pc", "bash", "job.sh"], { HEAVY_LOADAVG: load, HEAVY_THREADS: "8" }).code).toBe(3);
    expect(times().at(-1)).toMatchObject({ quietSecs: 0 });
  });

  it("the card's 7th bench today prints the warning and still runs; its 6th doesn't", { timeout: 30_000 }, () => {
    h.sh(laptop, "git", "checkout", "-q", "-b", "t9-bench");
    const line = (card: string) => JSON.stringify({ at: new Date().toISOString(), machine: "laptop", kind: "bench", label: "b", cmd: "x", secs: 1, code: 0, card }) + "\n";
    fs.mkdirSync(dir + "/state", { recursive: true });
    // 5 of T9's and one of another card's: this bench is T9's 6th
    fs.writeFileSync(dir + "/state/heavy-times.jsonl", line("T9").repeat(5) + line("T10"));
    const sixth = h.heavy(["t493", "--kind", "bench", "--on", "laptop", "bash", "job.sh"]);
    expect(sixth.code).toBe(3);
    expect(sixth.err).not.toContain("warning");
    const seventh = h.heavy(["t493", "--kind", "bench", "--on", "laptop", "bash", "job.sh"]);
    expect(seventh.code).toBe(3);
    expect(seventh.err).toContain("ringmaster heavy: warning: this is T9's 7th bench today");
    expect(seventh.out).toContain("ran on laptop");
  });
});
