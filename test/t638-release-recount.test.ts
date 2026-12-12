// T638 (D-T631recount): `ringmaster release redate <v> --recount` rebuilds the named versions' PM-cost windows and
// snapshots even when they already match their windows (the PM's agy lines, T631, added to a window banked before
// them), and prints each one's PM turns, tokens and $ before → after. Without the flag a matching window is left alone.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { recountLine } from "../core/release.mjs";

describe("recountLine", () => {
  it("turns, tokens (in + out) and $ before → after; what an entry doesn't hold reads unknown", () => {
    expect(recountLine("v0.2.0", { turns: 1, in: 100000, out: 10000, usd: 0.6 }, { turns: 1200, in: 100500, out: 10050, usd: null }))
      .toBe("v0.2.0: PM turns 1 → 1,200, tokens 110,000 → 110,550, $0.60 → $ unknown");
    expect(recountLine("v0.1.0", undefined, { turns: null, in: 5, out: 1, usd: 2 }))
      .toBe("v0.1.0: PM turns unknown → unknown, tokens unknown → 6, $ unknown → $2.00");
  });
});

describe("ringmaster release redate --recount", () => {
  const ROOT = path.resolve(__dirname, "..");
  let dir: string, repo: string;
  const data = (f: string) => path.join(repo, ".ringmaster", f);
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const text = (f: string) => fs.readFileSync(data(f), "utf8");
  const gitAt = (when: string | null, ...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], {
    encoding: "utf8", env: { ...process.env, ...(when ? { GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } : {}) },
  });
  const commit = (subject: string, when: string) => gitAt(when, "commit", "-q", "--allow-empty", "-m", subject);
  const tag = (v: string, when: string) => gitAt(when, "tag", "-a", v, "-m", v);
  const run = (...a: string[]) => {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    return spawnSync("node", [ROOT + "/core/release.mjs", ...a], { cwd: repo, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_CLAUDE_PROJECTS: dir + "/claude", RINGMASTER_AGY_BRAIN: dir + "/brain" } });
  };
  const jsonl = (f: string, rows: unknown[]) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.map(r => JSON.stringify(r)).join("\n") + "\n"); };
  // a PM reply on Claude: $0.60 each (claude-opus-5-5: $4 in, $20 out a million)
  const reply = (at: string, id: string) => ({ type: "assistant", timestamp: at, message: { id, model: "claude-opus-5-5", usage: { input_tokens: 100000, output_tokens: 10000 } } });
  // the PM on agy (Gemini): typed into, its SessionStart message, a call in v0.2.0's window and one in v0.3.0's
  const agyPm = () => {
    const step = (i: number, at: string, over: object) => ({ step_index: i, status: "DONE", created_at: at, ...over });
    const call = (i: number, at: string) => step(i, at, { source: "MODEL", type: "PLANNER_RESPONSE", model: "gemini-4-neon-medium", input_tokens: 500, cache_read_tokens: 0, output_tokens: 50, tool_calls: [{ name: "run_command", args: { CommandLine: `cd ${repo} && ringmaster show` } }] });
    jsonl(path.join(dir, "brain", "pm1", ".system_generated", "logs", "transcript_full.jsonl"), [
      step(0, "2026-12-01T11:30:00Z", { source: "USER_EXPLICIT", type: "USER_INPUT", content: "<USER_REQUEST>\nCheck-in\n</USER_REQUEST>" }),
      step(1, "2026-12-01T11:30:01Z", { source: "SYSTEM_SDK", type: "SYSTEM_MESSAGE", content: "The following system message was injected by a SessionStart hook:\n# The PM\n\nYou turn the designer's instructions into work" }),
      call(2, "2026-12-01T11:31:00Z"),
      call(3, "2026-12-02T11:31:00Z"),
    ]);
  };
  const FILES = ["releases.json", "metrics/pm-cost.json", "metrics/v0.1.0.json", "metrics/v0.2.0.json", "metrics/v0.3.0.json"];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t638-"));
    repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    gitAt(null, "init", "-q", "-b", "main");
    commit("start", "2026-12-01T08:00:00Z");
    commit("Merge t1: one (T1)", "2026-12-01T09:00:00Z");
    tag("v0.1.0", "2026-12-01T10:00:00Z");
    commit("Merge t2: two (T2)", "2026-12-02T09:00:00Z");
    tag("v0.2.0", "2026-12-02T10:00:00Z");
    commit("Merge t3: three (T3)", "2026-12-03T09:00:00Z");
    tag("v0.3.0", "2026-12-03T10:00:00Z");
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    put(data("team-status.json"), { people: [], done: ["Three (T3)", "v0.2.0 released: 1 feature or fix", "Two (T2)", "v0.1.0 released: 1 feature or fix", "One (T1)"] });
    put(data("releases.json"), [
      { version: "v0.1.0", items: ["T1"], status: "tagged", at: "2026-12-01T10:00:00.000Z" },
      { version: "v0.2.0", items: ["T2"], status: "tagged", at: "2026-12-02T10:00:00.000Z" },
      { version: "v0.3.0", items: ["T3"], status: "tagged", at: "2026-12-03T10:00:00.000Z" },
      { version: "v0.4.0", items: [], status: "planned" },
    ]);
    // the PM on Claude: one reply before the project began (so no window lost transcripts), one in v0.2.0, one in v0.3.0
    jsonl(`${dir}/claude/${repo.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`, [reply("2026-12-01T07:00:00Z", "a"), reply("2026-12-01T11:00:00Z", "b"), reply("2026-12-02T11:00:00Z", "c")]);
    // each window banked and its snapshot written with no agy transcripts yet: every window matches
    for (const v of ["v0.1.0", "v0.2.0", "v0.3.0"]) expect(run("redate", v).status).toBe(0);
    expect(run("redate", "v0.2.0", "--with-next").stdout).toContain("nothing changed");
    // then the PM's Gemini work turns up
    agyPm();
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("without --recount a matching window is left alone, agy lines or not", () => {
    const before = FILES.map(text);
    const r = run("redate", "v0.2.0", "--with-next");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.2.0 and v0.3.0: already at the tag's date, window and snapshot matching; nothing changed");
    expect(FILES.map(text)).toEqual(before);
  });

  it("--recount: the matching window banked again with the agy line, its snapshot rewritten, before → after printed; no other window touched", () => {
    const bank0 = read(data("metrics/pm-cost.json"));
    const snap0 = read(data("metrics/v0.2.0.json"));
    expect(bank0.windows["v0.2.0"]).toMatchObject({ turns: 1, replies: 1, usd: 0.6, partial: false });
    expect(snap0.perCard.pmTurns).toBe(1);
    const others = ["releases.json", "metrics/v0.1.0.json", "metrics/v0.3.0.json"].map(text);
    const r = run("redate", "v0.2.0", "--recount");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/nothing changed/);
    expect(r.stdout).toContain("v0.2.0: PM-cost window banked again (2026-12-01T10:00:00.000Z → 2026-12-02T10:00:00.000Z); metrics/v0.2.0.json rewritten");
    expect(r.stdout).toContain("v0.2.0: PM turns 1 → 2, tokens 110,000 → 110,550, $0.60 → $ unknown");
    const bank = read(data("metrics/pm-cost.json"));
    expect(bank.windows["v0.2.0"]).toMatchObject({ turns: 2, replies: 2, usd: null, partial: false });
    expect(bank.windows["v0.1.0"]).toEqual(bank0.windows["v0.1.0"]);
    expect(bank.windows["v0.3.0"]).toEqual(bank0.windows["v0.3.0"]);
    // the agy turn shows in the new snapshot; its $ is unknown now (Gemini isn't priced)
    const snap = read(data("metrics/v0.2.0.json"));
    expect(snap.perCard.pmTurns).toBe(2);
    expect(snap.cost.pm).toBeNull();
    expect(["releases.json", "metrics/v0.1.0.json", "metrics/v0.3.0.json"].map(text)).toEqual(others);
  });

  it("--with-next --recount: both rebuilt, each with its own agy line; the one before untouched", () => {
    const bank0 = read(data("metrics/pm-cost.json"));
    const v1 = text("metrics/v0.1.0.json");
    const r = run("redate", "v0.2.0", "--with-next", "--recount");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("v0.2.0: PM turns 1 → 2, tokens 110,000 → 110,550, $0.60 → $ unknown");
    expect(r.stdout).toContain("v0.3.0: PM turns 1 → 2, tokens 110,000 → 110,550, $0.60 → $ unknown");
    const bank = read(data("metrics/pm-cost.json"));
    expect(bank.windows["v0.3.0"]).toMatchObject({ turns: 2, usd: null });
    expect(bank.windows["v0.1.0"]).toEqual(bank0.windows["v0.1.0"]);
    expect(read(data("metrics/v0.3.0.json")).perCard.pmTurns).toBe(2);
    expect(text("metrics/v0.1.0.json")).toBe(v1);
  });
});
