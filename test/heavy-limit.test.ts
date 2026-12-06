// T360: every PC job has a time limit. limitFor sets it from the project's past runs (3× the longest recent run, a
// 20 min floor, 60 min with none); --limit sets or drops it. At the limit the PC side stops the command's whole group,
// frees its slot and exits 124; heavy says so, exits 124, and leaves a card marked "limit". End to end with ssh stubbed
// (test/helpers/heavy-e2e.ts) and a short limit.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { endedCard, JOB_LIMIT, LIMIT, limitFor, parseArgs, runLines } from "../core/heavy.mjs";
import { suiteState } from "../core/suite.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";

const run = (secs: number, o: Record<string, unknown> = {}) => ({ at: "2026-11-29T00:00:00Z", machine: "pc", kind: "suite", label: "t1-suite", cmd: "pnpm test", secs, code: 0, ...o });
const cfg = JOB_LIMIT;

describe("--limit (T360)", () => {
  it("takes minutes or none; anything else is an error", () => {
    expect(parseArgs(["t", "--limit", "15", "pnpm", "test"])).toMatchObject({ limit: 15, cmd: ["pnpm", "test"] });
    expect(parseArgs(["t", "--kind", "suite", "--limit", "none", "pnpm", "test"])).toMatchObject({ limit: "none", kind: "suite" });
    expect(parseArgs(["t", "pnpm", "test"]).limit).toBeNull();
    for (const bad of ["0", "-3", "soon"]) expect(() => parseArgs(["t", "--limit", bad, "x"])).toThrow(/--limit is a number of minutes, or none/);
  });
});

describe("limitFor: a PC job's limit from its project's past runs (T360)", () => {
  it("3× the longest of its label's last 5 runs, at least the 20 min floor", () => {
    const runs = [run(3000), ...[400, 500, 600, 700, 800].map((s) => run(s))];
    // the 3000 s run is the 6th back: out of the 5
    expect(limitFor(runs, { label: "t1-suite", kind: "suite", cmd: "pnpm test" }, null, cfg)).toEqual({ secs: 2400, words: "40 min: 3× the longest of its label's last 5 runs (13 min)" });
    expect(limitFor([run(60)], { label: "t1-suite", kind: "suite", cmd: "pnpm test" }, null, cfg)).toEqual({ secs: 1200, words: "20 min: 3× the longest of its label's last 1 run (1 min), raised to the 20 min floor" });
  });
  it("a new label goes by its command's runs, then its kind's last 20; a kind of its own only", () => {
    const runs = [run(900, { label: "a" }), run(1500, { label: "b", cmd: "pnpm test:all" }), run(100, { label: "c", kind: "capture", cmd: "x" })];
    expect(limitFor(runs, { label: "new", kind: "suite", cmd: "pnpm test" }, null, cfg)?.words).toBe("45 min: 3× the longest of its command's last 1 run (15 min)");
    expect(limitFor(runs, { label: "new", kind: "suite", cmd: "vitest run x.test.ts" }, null, cfg)?.words).toBe("75 min: 3× the longest of the last 2 suite runs (25 min)");
    expect(limitFor(runs, { label: "new", kind: "build", cmd: "pnpm build" }, null, cfg)?.words).toBe("60 min, the default: no build runs to go by");
    // a job with no kind never goes by another kindless job's runs
    expect(limitFor([run(5000, { kind: null, label: "z", cmd: "y" })], { label: "new", kind: null, cmd: "q" }, null, cfg)?.secs).toBe(3600);
  });
  it("counts only runs that ran to their end, on the PC: not lost, stopped at a limit, signalled or on the laptop", () => {
    const runs = [run(300), ...[255, 76, 124, 130, 143].map((code) => run(9000, { code })), run(9000, { machine: "laptop" }), run(400, { code: 1 })];
    expect(limitFor(runs, { label: "t1-suite", kind: "suite", cmd: "pnpm test" }, null, cfg)?.secs).toBe(1200);
    expect(limitFor(runs, { label: "t1-suite", kind: "suite", cmd: "pnpm test" }, null, { ...cfg, floorMin: 1 })?.secs).toBe(1200); // 3 × 400
  });
  it("--limit sets it or drops it; the machine config's pcJobLimit changes the rule", () => {
    expect(limitFor([run(9000)], { label: "t1-suite", kind: "suite" }, 15, cfg)).toEqual({ secs: 900, words: "15 min, from --limit" });
    expect(limitFor([run(9000)], { label: "t1-suite", kind: "suite" }, "none", cfg)).toBeNull();
    expect(limitFor([], { label: "x", kind: "suite" }, null, { times: 4, floorMin: 30, defaultMin: 90 })?.secs).toBe(5400);
    expect(limitFor([run(600)], { label: "t1-suite", kind: "suite" }, null, { times: 4, floorMin: 30, defaultMin: 90 })?.secs).toBe(2400);
  });
});

describe("the PC side's timer (T360)", () => {
  it("starts with the command, closes the locks and stdin, and is ignored once the command has ended", () => {
    const lines = runLines(["pnpm", "test"], 1200);
    expect(lines.join("\n")).toContain(`trap 'echo "ringmaster heavy: the job ran past its limit (20 min); stopping it" >&2; exit ${LIMIT}' USR1`);
    const timer = lines.find((l) => l.includes("sleep 1200"))!;
    expect(timer).toBe(`( for n in $locks \${hin:-}; do eval "exec $n>&-"; done; t=$BASHPID; sleep 1200; [ "$(ps -o ppid= -p "$t" | tr -d " ")" = "$me" ] && kill -USR1 "$me" ) </dev/null >/dev/null 2>&1 & timer=$!`);
    expect(lines.indexOf("trap '' USR1")).toBe(lines.findIndex((l) => l.startsWith("rc=0; wait")) + 1);
    expect(runLines(["pnpm", "test"]).join("\n")).not.toContain("USR1");
  });
  it("signals only its own parent: once the script is gone, a process that took its pid gets nothing", { timeout: 15_000 }, () => {
    // the timer's line as the script runs it, with $me naming another live process (as a reused pid would)
    const timer = runLines(["true"], 1).find((l) => l.includes("sleep 1"))!;
    const other = spawn("bash", ["-c", "trap 'echo got >&2; exit 9' USR1; for i in $(seq 100); do sleep 0.05; done"], { stdio: ["ignore", "ignore", "pipe"] });
    let got = "";
    other.stderr.on("data", (b) => (got += b));
    const r = spawnSync("bash", ["-c", `locks=; me=${other.pid}; ${timer}; wait $timer || :`], { encoding: "utf8" });
    expect(r.status).toBe(0);
    // and its own parent still gets the signal
    const own = spawnSync("bash", ["-c", `locks=; me=$$; trap 'echo own >&2; exit 7' USR1; ${timer}; while :; do sleep 0.05; done`], { encoding: "utf8", timeout: 10_000 });
    try {
      expect(own.status).toBe(7);
      expect(got).toBe("");
      expect(other.exitCode).toBeNull();
    } finally { other.kill("SIGKILL"); }
  });
  it("endedCard: a lost card or a limit's, not a live one", () => {
    expect([{ state: "lost" }, { state: "limit" }, { state: "running" }, null].map(endedCard)).toEqual([true, true, false, false]);
  });
});

describe("a PC job at its limit, end to end (T360)", () => {
  const h = heavyE2E();
  let dir: string, laptop: string, home: string;
  beforeEach(() => ({ dir, laptop, home } = h.paths()));
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const free = (f: string) => spawnSync("flock", ["-n", f, "true"]).status === 0;
  const cards = () => { const d = dir + "/locks/heavy-jobs"; return fs.existsSync(d) ? fs.readdirSync(d).map((f) => JSON.parse(fs.readFileSync(`${d}/${f}`, "utf8"))) : []; };
  const times = () => fs.readFileSync(dir + "/state/heavy-times.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));

  it("is stopped there with its server, its slots freed, exit 124, the lines naming the limit and a limit card", { timeout: 30_000 }, () => {
    // a job that starts a server, then hangs
    fs.writeFileSync(laptop + "/hang.sh", 'sleep 9999 >/dev/null 2>&1 & echo $! > "$HOME/server"\necho started\nwhile :; do sleep 0.05; done\n');
    const t = Date.now();
    const r = h.heavy(["t360", "--kind", "suite", "--on", "pc", "--limit", "0.05", "bash", "hang.sh"]);
    const server = Number(fs.readFileSync(home + "/server", "utf8"));
    try {
      expect(r.code).toBe(124);
      expect(Date.now() - t).toBeLessThan(15_000);
      expect(r.out).toContain("started");
      expect(r.err).toContain("ringmaster heavy: limit 3 s, from --limit (--limit <min> or --limit none to change it)");
      expect(r.err).toContain("ringmaster heavy: the job ran past its limit (3 s); stopping it");
      expect(r.err).toContain("ringmaster heavy: stopped at its limit of 3 s, from --limit. The PC side is stopped and its slot free.");
      expect(r.err).toContain("Exit 124.");
      expect(alive(server)).toBe(false);
      expect(free(home + "/.heavy-slots/0.lock")).toBe(true);
      expect(free(dir + "/locks/heavy-pc.lock")).toBe(true);
      expect(cards()).toEqual([expect.objectContaining({ label: "t360", machine: "pc", state: "limit", limit: "stopped at its 3 s limit" })]);
      expect(times().at(-1)).toMatchObject({ label: "t360", machine: "pc", code: 124 });
      // the next job in the tree takes the card down, and goes by its history: the stopped run doesn't count
      fs.writeFileSync(laptop + "/ok.sh", "echo ok\n");
      const next = h.heavy(["t360", "--kind", "suite", "--on", "pc", "bash", "ok.sh"]);
      expect(next.code).toBe(0);
      expect(next.err).toContain("ringmaster heavy: limit 60 min, the default: no suite runs to go by");
      expect(cards()).toEqual([]);
    } finally { try { process.kill(server, "SIGKILL"); } catch {} }
  });

  it("a job done before its limit keeps its code and leaves no timer behind; its own 124 stays a failure", { timeout: 30_000 }, () => {
    // 37 s: a sleep no other test starts
    expect(h.heavy(["t360", "--kind", "suite", "--on", "pc", "--limit", String(37 / 60), "bash", "job.sh"]).code).toBe(3);
    expect(spawnSync("pgrep", ["-fx", "sleep 37"]).status).toBe(1);
    fs.writeFileSync(laptop + "/x124.sh", "exit 124\n");
    const own = h.heavy(["t360", "--kind", "suite", "--on", "pc", "--limit", "5", "bash", "x124.sh"]);
    expect(own.code).toBe(124);
    expect(own.err).not.toContain("stopped at its limit");
    expect(cards()).toEqual([]);
  });

  it("--limit none: no timer, said so", { timeout: 30_000 }, () => {
    const r = h.heavy(["t360", "--kind", "suite", "--on", "pc", "--limit", "none", "bash", "job.sh"]);
    expect(r.code).toBe(3);
    expect(r.err).toContain("ringmaster heavy: no limit (--limit none)");
  });

  it("a laptop job has no limit", { timeout: 30_000 }, () => {
    const r = h.heavy(["t360", "--on", "laptop", "bash", "job.sh"], { HOME: home });
    expect(r.code).toBe(3);
    expect(r.err).not.toContain("limit");
  });
});

describe("main's suite stopped at its limit (T360)", () => {
  it("is unrun with its own words, not red; a command's own 124 is still red", () => {
    const stop = "ringmaster heavy: stopped at its limit of 93 min: 3× the longest of its kind's last 20 runs (31 min). The PC side is stopped and its slot free.";
    expect(suiteState(124, stop)).toEqual({ state: "unrun", why: "was stopped at its limit of 93 min" });
    expect(suiteState(124, "FAIL x.test.ts")).toEqual({ state: "red" });
    expect(suiteState(1, stop)).toEqual({ state: "red" });
    expect(suiteState(0, "")).toEqual({ state: "green" });
    expect(suiteState(1, "ringmaster heavy: asked for the pc, but pc off")).toEqual({ state: "unrun", why: "the PC didn't take it" });
  });
});
