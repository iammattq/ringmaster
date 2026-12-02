// T336: a browser script through `ringmaster heavy` is booked as a capture (the captures line, cap 4), never a suite or
// no kind (the suites line, cap 5, where a short test run would queue behind it). T332 found 36 PC hours a week of them.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { heavyRuns, laptopRefusal } from "../core/tool-guard.mjs";
import { CORE, PM, env, state, write } from "./helpers/harness";

/** The guard's deny reason for a Bash call ("" if it goes ahead), a PC set up. */
const bash = (command: string, extra: Record<string, string> = {}) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: "/x" }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const browsers = [
  "sh board/e2e/sample.sh out/t336",
  "bash board/e2e/t58.sh out/t58",
  "board/e2e/sample.sh out/t336",
  "node board/e2e/capture.mjs out",
  'sh -c "cd board && node e2e/capture.mjs out"',
  "env T75_QUICK=1 sh board/e2e/t75.sh out",
  'sh -c "pnpm install --silent; npx vitest run; cd board && node e2e/demo-check.mjs"',
  "npx playwright test",
  "node -e \"require('puppeteer')\"",
];

describe("a browser script through ringmaster heavy", () => {
  it("is refused as --kind suite, printing the same line as --kind capture", () => {
    for (const c of browsers) {
      const why = bash(`ringmaster heavy t336 --kind suite --on pc ${c}`);
      expect(why, c).toContain("goes to the PC's captures line");
      expect(why, c).toContain(`run ringmaster heavy t336 --kind capture --on pc ${c} instead.`);
      expect(why, c).toContain("short test runs queue behind it");
    }
  });
  it("keeps the label, --out and what comes before it as typed", () => {
    const c = 'sh -c "cd board && node e2e/capture.mjs out"';
    expect(bash(`cd /x && HEAVY_COMMIT=main bin/ringmaster heavy "t 336" --out 'my out' --kind suite --on pc ${c} | tail -3`))
      .toContain(`run HEAVY_COMMIT=main bin/ringmaster heavy "t 336" --kind capture --on pc --out 'my out' ${c} instead.`);
  });
  it("is refused with no --kind, saying it isn't in the captures line (a plain job has no cap: no queue talk)", () => {
    for (const c of browsers) {
      const why = bash(`ringmaster heavy t336 --on pc ${c}`);
      expect(why, c).toContain(`run ringmaster heavy t336 --kind capture --on pc ${c} instead.`);
      expect(why, c).toContain("outside the captures line");
      expect(why, c).not.toContain("queue behind");
      expect(laptopRefusal(`ringmaster heavy t336 ${c}`, "/x", {}, false, true)?.kind, c).toBe("booking");
      expect(laptopRefusal(`ringmaster heavy t336 --kind suite ${c}`, "/x", {}, false, false)?.kind, c).toBe("booking");
    }
  });
  it("goes through as --kind capture, a quoted script included", () => {
    for (const c of browsers) expect(bash(`ringmaster heavy t336 --kind capture --on pc ${c}`), c).toBe("");
    expect(bash("cd /x && ringmaster heavy t336 --kind capture --on pc --out out sh board/e2e/sample.sh out | tail -5")).toBe("");
  });
  it("still refuses a bare browser beside it on the laptop", () => {
    expect(bash("ringmaster heavy t336 --kind capture --on pc sh board/e2e/sample.sh out && node board/e2e/capture.mjs")).toContain("No headless browsers on the laptop");
    expect(bash("board/e2e/sample.sh out")).toContain("No headless browsers on the laptop");
  });
  it("lets board/e2e/suite.sh (the vitest suite, no browser) go as a suite; bare on the laptop it is a whole suite", () => {
    for (const c of ["sh board/e2e/suite.sh out", "board/e2e/suite.sh out", 'sh -c "pnpm install --silent; sh board/e2e/suite.sh out"']) {
      expect(bash(`ringmaster heavy t --kind suite --on pc ${c}`), c).toBe("");
      expect(bash(c), c).toContain("No whole-suite test runs on the laptop");
    }
    // preview.sh builds the sample: a build, as its header books it
    expect(bash("ringmaster heavy t --kind build --on pc --out o sh board/e2e/preview.sh o")).toBe("");
    expect(bash("sh board/e2e/preview.sh o")).toContain("No builds on the laptop");
    // a t##-pc.sh-style job: the suite step and a browser after it is still a browser
    expect(bash('ringmaster heavy t --kind suite --on pc sh -c "sh board/e2e/suite.sh out; node board/e2e/capture.mjs out"')).toContain("--kind capture");
  });
  it("leaves fixture-server.mjs (it only serves) and other kinds alone", () => {
    expect(bash("ringmaster heavy t336 --kind suite --on pc node board/e2e/fixture-server.mjs")).toBe("");
    expect(bash("ringmaster heavy t336 --kind build --on pc sh board/e2e/sample.sh out")).toBe("");
  });
});

describe("a test run under --kind suite", () => {
  it("is untouched: vitest, jest, a package test script", () => {
    for (const c of ["pnpm vitest run test/a.test.ts", "npx vitest run", "pnpm exec vitest", "npx jest src/a.test.ts", "pnpm test", "pnpm test:doorbell", 'sh -c "pnpm install && pnpm test"']) {
      expect(bash(`ringmaster heavy t336 --kind suite --on pc ${c}`), c).toBe("");
      expect(bash(`ringmaster heavy t336 --on pc ${c}`), c).toBe("");
    }
  });
});

describe("the PM", () => {
  it("still gets its own refusal for a suite through heavy, and the booking one with no kind", () => {
    expect(bash("ringmaster heavy t336 --kind suite --on pc sh board/e2e/sample.sh out", PM)).toContain("The PM runs no tests");
    expect(bash("ringmaster heavy t336 --on pc sh board/e2e/sample.sh out", PM)).toContain("--kind capture");
    expect(bash("ringmaster heavy t336 --kind capture --on pc sh board/e2e/sample.sh out", PM)).toBe("");
  });
});

describe("heavyRuns", () => {
  it("reads the kind, the machine and the command from the raw line, quotes kept", () => {
    expect(heavyRuns('cd /x && ringmaster heavy "a b" --kind capture --on pc --out o sh -c "x && y" | tail')).toMatchObject([{ kind: "capture", on: "pc", cmd: 'sh -c "x && y"', head: 'ringmaster heavy "a b"', out: "o" }]);
    expect(heavyRuns("bin/ringmaster heavy t pnpm test")).toMatchObject([{ kind: null, on: null, cmd: "pnpm test" }]);
    expect(heavyRuns("ringmaster heavy t --kind suite --limit 30 --on pc pnpm test")).toMatchObject([{ kind: "suite", on: "pc", limit: "30", cmd: "pnpm test" }]);
  });
  it("skips one inside ringmaster laptop, one with a heredoc and other commands", () => {
    expect(heavyRuns("ringmaster laptop ringmaster heavy t sh board/e2e/x.sh")).toEqual([]);
    expect(heavyRuns("ringmaster heavy t --on pc bash <<'EOF'\nnode e2e/x.mjs\nEOF")).toEqual([]);
    expect(heavyRuns("grep heavy x; ringmaster status")).toEqual([]);
  });
  it("a heavy wrapper inside ringmaster laptop is still refused as nested", () => {
    expect(laptopRefusal("ringmaster laptop ringmaster heavy t sh board/e2e/x.sh", "/x", {}, false, true)?.kind).toBe("nested");
  });
});

// the PC down: a member's heavy job (any kind) is let through; only the booking check refuses
describe("with the PC down", () => {
  it("lets a capture through and refuses the suite booking", () => {
    write(state + "/pc-down.json", { since: "2026-11-28T09:00:00" });
    expect(bash("ringmaster heavy t336 --kind capture sh board/e2e/sample.sh out")).toBe("");
    for (const c of ["ringmaster heavy t336 --kind suite sh board/e2e/sample.sh out", "ringmaster heavy t336 --kind suite --on pc sh board/e2e/sample.sh out"]) {
      const why = bash(c);
      // heavy refuses --on pc with the PC down ("asked for the pc, but …"): the line it names has none
      expect(why, c).toContain("run ringmaster heavy t336 --kind capture sh board/e2e/sample.sh out instead.");
      expect(why, c).not.toContain("--on pc");
      expect(why, c).toContain("The PC is down");
    }
    expect(bash("ringmaster heavy t336 --on laptop sh board/e2e/sample.sh out")).toContain("run ringmaster heavy t336 --kind capture --on laptop sh board/e2e/sample.sh out instead.");
  });
});
