// T438: a Watch line new-task takes without a warning is one merge keeps whole. Both read it through readWatch
// (core/metrics-events.mjs): merge keeps its signals, new-task warns on the words that name none. A bracketed word
// ("back [designer]", copied from the old signal list) is the word, and a note after a signal ("aim: none", a dash, an
// ellipsis, a parenthesis) ends it instead of spoiling it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readWatch, signalNames } from "../core/metrics-events.mjs";

const CORE = path.resolve(__dirname, "..", "core");
const brief = (line: string) => `# T1: x\n\nTarget: x\n\nWatch: ${line}\n\nSettled:\n- y\n`;

/** Each step-1 variant and the signals merge keeps from it; none of them warns in new-task. */
const VARIANTS: [string, string[]][] = [
  ["back [designer] … aim: none", ["back designer"]],
  ["back [designer]", ["back designer"]],
  ["back designer, aim: none", ["back designer"]],
  ["refused [asker-tools]", ["refused asker-tools"]],
  ["back designer — aim: none", ["back designer"]],
  ["back designer - aim: none", ["back designer"]],
  ["back designer ... aim: none", ["back designer"]],
  ["back designer (aim: none, a Good on the first look); check minutes", ["back designer", "check minutes"]],
  ["back <designer>", ["back designer"]],
  ["back designer, Aim: none", ["back designer"]],
  ["back designer AIM: none", ["back designer"]],
  ["back designer (aim: none, a Good on the first look", ["back designer"]],
  ["check minutes (aim: none", ["check minutes"]],
];

describe("readWatch: what merge keeps", () => {
  it("reads each variant's signals, with nothing left out", () => {
    for (const [line, signals] of VARIANTS) expect(readWatch(brief(line)), line).toEqual({ signals, bad: [] });
  });

  it("the T251 line yields back designer", () => {
    expect(readWatch(brief("back [designer] … aim: none"))?.signals).toEqual(["back designer"]);
  });

  it("a placeholder line yields no signal and nothing to warn on", () => {
    for (const line of ["<signal>", "back <why>", "refused <rule>, back <why>"]) expect(readWatch(brief(line)), line).toEqual({ signals: [], bad: [] });
  });

  it("a word after the signal that is no note still names no signal", () => {
    expect(readWatch(brief("back sideways, back [designer]"))).toEqual({ signals: ["back designer"], bad: ["back sideways"] });
    expect(readWatch(brief("back [why]"))).toEqual({ signals: [], bad: ["back [why]"] });
  });

  it("a note that held the signal's word leaves a bare signal: said, never kept wider", () => {
    expect(readWatch(brief("back (designer)"))).toEqual({ signals: [], bad: ["back (designer)"] });
    expect(readWatch(brief("incident (main-red), refused (gate-chain)"))).toEqual({ signals: [], bad: ["incident (main-red)", "refused (gate-chain)"] });
    expect(readWatch(brief("back (designer, a pick"))).toEqual({ signals: [], bad: ["back (designer, a pick"] });
    expect(readWatch(brief("back, incident"))).toEqual({ signals: ["back", "incident"], bad: [] });
  });

  it("an unclosed ( note runs to the end of the line", () => {
    expect(readWatch(brief("back designer (aim: none; check minutes"))).toEqual({ signals: ["back designer"], bad: [] });
  });

  it("signalNames prints its placeholders in <…>, never brackets", () => {
    expect(signalNames()).toContain("refused <rule>, back <why>");
    expect(signalNames()).not.toMatch(/\[/);
  });
});

describe("new-task's check agrees with merge's read", () => {
  let dir: string, repo: string;
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json" };
  };
  const body = (line: string) => `Target: x\n\nTouches: core/next.mjs\n\nWatch: ${line}\n\nDone = y\n\nStop if: z\n`;
  const run = (id: string, line: string) => spawnSync("node", [`${CORE}/new-task.mjs`, id, "x", "X", "--body", "-"], { env: env(), encoding: "utf8", input: body(line) });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t438-"));
    repo = dir + "/proj";
    fs.mkdirSync(path.join(repo, ".ringmaster"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".ringmaster", "config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
    fs.writeFileSync(path.join(repo, "tsconfig.json"), "{}");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("takes every variant merge keeps whole without a warning", () => {
    VARIANTS.forEach(([line], i) => {
      const r = run(`T${i + 1}`, line);
      expect(r.status, line).toBe(0);
      expect(r.stderr, line).toBe("");
    });
  });

  it("says plainly that merge leaves out a word that names no signal", () => {
    const r = run("T20", "back designer, faster merges");
    expect(r.stderr).toContain(`names no signal in "faster merges", left out by ringmaster merge, which keeps only back designer:`);
    expect(run("T21", "back [why]").stderr).toContain(`names no signal in "back [why]", left out by ringmaster merge, which keeps no signal, so nothing is compared:`);
  });

  it("warns on a placeholder line only that the brief has no Watch signal, never that a word names none", () => {
    const r = run("T22", "back <why>");
    expect(r.stderr).not.toContain("names no signal");
    expect(r.stderr).toContain("no Watch line");
  });
});
