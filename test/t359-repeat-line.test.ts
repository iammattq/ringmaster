// T359: a repeat check (a test file run 20 times to prove it steady) waits in a PC line of its own (`--kind repeat`,
// cap 1), counted in the PC's slots but never in the suite places, so the merge checks keep theirs (T356: on Nov 30
// the 20-times loops crowded the PC and 5 merge checks went red in a row). The tool guard refuses one booked as a suite.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, KINDS, parseArgs, pcLimits, pcShare, remoteScript } from "../core/heavy.mjs";
import { laptopRefusal, repeatCheck } from "../core/tool-guard.mjs";
import { CORE, env } from "./helpers/harness";
import { slotLocks } from "./helpers/heavy-slots";

describe("the repeat kind and its cap", () => {
  it("is a kind heavy takes, with a cap of 1 by default that a machine config may override", () => {
    expect(KINDS).toContain("repeat");
    expect(parseArgs(["t", "--kind", "repeat", "--on", "pc", "sh", "-c", "x"]).kind).toBe("repeat");
    expect(DEFAULT_LIMITS.repeat).toBe(1);
    expect(pcLimits({ pcLimits: { suite: 3, capture: 3, build: 2 } })).toEqual({ suite: 3, files: 2, repeat: 1, capture: 3, build: 2 });
    expect(pcLimits({ pcLimits: { repeat: 2 } }).repeat).toBe(2);
  });

  it("books a repeat with its own cap, and gives it a suite's workers (threads over the suite cap)", () => {
    const limits = { suite: 3, repeat: 1, capture: 3, build: 2 };
    expect(pcShare({ kind: "repeat", slots: 10, project: "p", limits })).toEqual({ locks: { kind: "repeat", slots: 10, cap: 1, project: "p" }, shareThreads: 3 });
    expect(pcShare({ kind: "suite", slots: 10, project: "p", limits })).toEqual({ locks: { kind: "suite", slots: 10, cap: 3, project: "p" }, shareThreads: 3 });
    // a caller's TEST_WORKERS stands; other kinds get none; a cap is at most the PC's slots
    expect(pcShare({ kind: "repeat", slots: 10, project: "p", env: { TEST_WORKERS: "4" }, limits }).shareThreads).toBe(0);
    expect(pcShare({ kind: "capture", slots: 10, project: "p", limits }).shareThreads).toBe(0);
    expect(pcShare({ kind: "job", slots: 4, project: "p", limits }).locks.cap).toBe(4);
    expect(pcShare({ kind: "repeat", slots: 2, project: "p", limits: { suite: 5, repeat: 1 } }).shareThreads).toBe(2);
    const s = remoteScript({ cwdRel: "", cmd: ["sh", "-c", "x"], env: { HEAVY_MACHINE: "pc" }, out: null, r: "p", ...pcShare({ kind: "repeat", slots: 10, project: "p", limits }) });
    expect(s).toContain("div=${active_suites:-3};");
    expect(s).toContain("export TEST_WORKERS=");
    expect(s).toMatch(/echo '?repeat'? > "\$d\/\$slot\.kind"/);
  });
});

describe("the PC's repeat line, run in bash under a fake home", () => {
  const s = slotLocks();
  let d: string;
  beforeEach(() => ({ d } = s.paths()));
  const { job, started, stop, until, wait } = s;

  it("runs one repeat at a time, beside the suites, and never in a suite place", { timeout: 15_000 }, async () => {
    const r1 = job("r1", { kind: "repeat", slots: 4, cap: 1 });
    await until(() => started().includes("r1"));
    const r2 = job("r2", { kind: "repeat", slots: 4, cap: 1 });
    // both suite places are free though a repeat runs
    const s1 = job("s1", { kind: "suite", slots: 4, cap: 2 });
    const s2 = job("s2", { kind: "suite", slots: 4, cap: 2 });
    await until(() => started().includes("s1") && started().includes("s2"));
    await wait(1200);
    expect(started()).not.toContain("r2");
    expect(r2.err).toContain("1 repeat jobs already run on the pc (its cap)");
    expect(fs.readFileSync(`${d}/0.kind`, "utf8")).toBe("repeat\n");
    // the next repeat goes when the first ends
    stop("r1"); await until(() => started().includes("r2"), 3000);
    for (const n of ["r2", "s1", "s2"]) stop(n);
    await Promise.all([r1.done, r2.done, s1.done, s2.done]);
  });
});

describe("the tool guard and a repeat check", () => {
  const bash = (command: string, extra: Record<string, string> = {}) => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: "/x" }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };
  // the loops members ran on Nov 30 (heavy-times.jsonl), and the other spellings spotted
  const loops = [
    "sh -c 'for i in $(seq 20); do npx vitest run test/t207-merge-no-tree.test.ts || exit 1; done; echo ALL20'",
    `sh -c 'p=0; for i in $(seq 20); do if pnpm exec vitest run test/board.test.ts >/tmp/r.log 2>&1; then p=$((p+1)); fi; done; [ $p = 20 ]'`,
    "bash -c 'for i in {1..20}; do pnpm test test/x.test.ts || exit 1; done'",
    "bash -c 'for n in $(seq 1 20); do node --test test/x.test.mjs; done'",
    // review 1's dry run: literal-number loops and an escaped seq inside double quotes, as members typed them
    `bash -c 'for i in 1 2 3 4 5; do pnpm vitest run test/t239-words-links-unqueue.test.ts 2>&1 | grep -E "Tests "; done'`,
    `sh -c "p=0; for i in \\$(seq 20); do pnpm exec vitest run test/x.test.ts || exit 1; done"`,
  ];

  it("spots a for-seq or brace loop around a test run, and nothing else", () => {
    for (const c of loops) expect(repeatCheck(c), c).toBe(true);
    for (const c of ["npx vitest run test/x.test.ts", "sh -c 'for f in a b; do npx vitest run $f; done'", "sh -c 'for i in $(seq 20); do curl -s x; done'", "bash board/e2e/suite.sh out",
      // a shard loop is one whole suite in parts (review 1); numbers that aren't a count; a loop with no test
      "bash -c 'for s in {1..3}; do npx vitest run --shard=$s/3; done'", "sh -c 'for s in 1 2 3; do pnpm exec vitest run --shard $s/3; done'",
      "sh -c 'for v in 16.0.04 16.0.03; do npx vitest run test/x.test.ts; done'", "sh -c 'for n in 150 600; do node tools/perf/simprof.mjs $n; done'"])
      expect(repeatCheck(c), c).toBe(false);
  });

  it("refuses one booked as a suite, printing the same line as --kind repeat", () => {
    for (const c of loops) {
      const why = bash(`ringmaster heavy t359-20x --kind suite --on pc ${c}`);
      expect(why, c).toContain("goes to the PC's repeat line");
      expect(why, c).toContain(`run ringmaster heavy t359-20x --kind repeat --on pc ${c} instead.`);
      expect(why, c).toContain("holds one of the PC's suite places");
    }
  });

  it("refuses one with no --kind, and with the PC down books it as a repeat on the laptop", () => {
    const c = loops[0];
    expect(bash(`ringmaster heavy t --on pc ${c}`)).toContain("outside the repeat line");
    expect(laptopRefusal(`ringmaster heavy t ${c}`, "/x", {}, false, false)).toEqual({ kind: "repeat", fix: `ringmaster heavy t --kind repeat ${c}`, booked: "", pcUp: false });
  });

  it("lets a shard loop go as a suite", () => {
    expect(bash("ringmaster heavy t --kind suite --on pc bash -c 'for s in {1..3}; do npx vitest run --shard=$s/3; done'")).toBe("");
  });

  it("lets it go as --kind repeat, and a plain touched-files run as a suite", () => {
    for (const c of loops) expect(bash(`ringmaster heavy t --kind repeat --on pc ${c}`), c).toBe("");
    expect(bash("ringmaster heavy t --kind suite --on pc npx vitest run test/x.test.ts")).toBe("");
  });
});
