// T195: Codex through the harness (core/codex.mjs): a budget per card, the pick gate, the usage limit, and the tool
// guard's refusal of a bare `codex exec`. The CLI runs against a scratch project with a stand-in codex (CODEX_BIN).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { budgetOf, cardRefusal, cardState, limitOf, readGates, readRuns, refusal, resetTime, resetWords, startError, summary } from "../core/codex.mjs";
import { bareCodex, setsPmEnv } from "../core/tool-guard.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, fake: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "REPORT_NAME" && k !== "CODEX_BIN") e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CODEX_BIN: fake, REPORT_NAME: "eng1", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}
/** The runs log as the harness reads it: each started line with its finishing line folded in. */
const runs = () => readRuns(path.join(repo, ".ringmaster"));
/** `ringmaster codex …`, as the dispatcher runs it. */
const codex = (args: string[], extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/codex.mjs", ...args], { env: env(extra), encoding: "utf8", cwd: repo });
/** The stand-in prints `say` (to stderr, as codex exec prints its errors, or to stdout, the model's answer), after
 *  `sleep` seconds, and logs its arguments. */
function codexSays(say: string, exit = 0, { to = "stderr", sleep = 0, silent = false }: { to?: "stderr" | "stdout"; sleep?: number; silent?: boolean } = {}) {
  write(fake, `#!/bin/sh\necho "$@" >> "${dir}/args.log"\n${sleep ? `sleep ${sleep}\n` : ""}${silent ? "" : 'echo "working"\n'}printf '%s\\n' ${JSON.stringify(say)}${to === "stderr" ? " >&2" : ""}\nexit ${exit}\n`);
  fs.chmodSync(fake, 0o755);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t195-"));
  repo = dir + "/proj";
  fake = dir + "/codex";
  fs.mkdirSync(repo, { recursive: true });
  // the member's branch is for T5 and T6: Codex runs only on its own briefed cards
  execFileSync("git", ["init", "-q", "-b", "feature/t5-t6-card", repo]);
  write(data("config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
  write(data("tasks/T5-card.md"), "# T5: A card\n\nTarget: something.\n");
  write(data("tasks/T6-other.md"), "# T6: Another\n\nTarget: something.\n");
  write(data("tasks/T7-theirs.md"), "# T7: Another member's\n\nTarget: something.\n");
  codexSays("done");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster codex: the budget", () => {
  it("runs codex exec at medium in the caller's folder, logs each run, and refuses the 4th", () => {
    const first = codex(["T5", "--", "explore", "three layouts"]);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("working");
    expect(fs.readFileSync(dir + "/args.log", "utf8").trim()).toBe("exec -c model_reasoning_effort=medium explore three layouts");
    expect(first.stderr).toContain("Stop for the designer's pick");
    expect(codex(["go", "T5"], { RINGMASTER_PM: "1" }).status).toBe(0);
    expect(codex(["T5", "--", "refine"]).status).toBe(0);
    expect(codex(["T5", "--", "refine again"]).status).toBe(0);
    const fourth = codex(["T5", "--", "once more"]);
    expect(fourth.status).toBe(3);
    expect(fourth.stderr).toContain("T5 has used its 3 Codex runs");
    expect(fourth.stderr).toContain("report.sh question");
    expect(runs()).toHaveLength(3);
    expect(runs()[0]).toMatchObject({ card: "T5", member: "eng1", effort: "medium", exit: 0, limitHit: false, resetsAt: null });
    expect(typeof runs()[0].at).toBe("string");
  });

  it("a brief's Codex: line overrides the default, and an effort above it is refused", () => {
    write(data("tasks/T5-card.md"), "# T5: A card\n\nCodex: 1 run, low\n");
    expect(budgetOf("T5", data("tasks"))).toEqual({ runs: 1, effort: "low", from: "brief" });
    const high = codex(["T5", "--effort", "medium", "--", "x"]);
    expect(high.status).toBe(3);
    expect(high.stderr).toContain("above it");
    expect(codex(["T5", "--", "x"]).status).toBe(0);
    expect(fs.readFileSync(dir + "/args.log", "utf8")).toContain("model_reasoning_effort=low");
    codex(["go", "T5"], { RINGMASTER_PM: "1" });
    expect(codex(["T5", "--", "y"]).stderr).toContain("T5 has used its 1 Codex run ");
    write(data("tasks/T5-card.md"), "# T5\n\nCodex: 5 runs\n");
    expect(budgetOf("T5", data("tasks"))).toEqual({ runs: 5, effort: "medium", from: "brief" });
    expect(budgetOf("T9", data("tasks"))).toEqual({ runs: 3, effort: "medium", from: "default" });
  });

  it("refuses an effort set inside the codex args", () => {
    const r = codex(["T5", "--", "-c", "model_reasoning_effort=high", "x"]);
    expect(r.status).toBe(2);
    expect(runs()).toHaveLength(0);
  });
});

describe("ringmaster codex: whose card", () => {
  it("refuses a card with no brief, or one that isn't the branch's, before any run", () => {
    const none = codex(["T9999", "--", "x"]);
    expect(none.status).toBe(3);
    expect(none.stderr).toContain("T9999 has no brief in the tasks folder");
    const theirs = codex(["T7", "--", "x"]);
    expect(theirs.status).toBe(3);
    expect(theirs.stderr).toContain("T7 isn't your card: your branch feature/t5-t6-card is for T5, T6");
    expect(runs()).toHaveLength(0);
    expect(fs.existsSync(dir + "/args.log")).toBe(false);
    expect(cardRefusal("T5", { tasks: data("tasks"), branch: "feature/t5-card" })).toBeNull();
    expect(cardRefusal("T5", { tasks: data("tasks"), branch: "main" })).toContain("is for no card");
  });
});

describe("ringmaster codex: runs started at once", () => {
  it("logs each run as it starts, so only one of three started together gets past the gate", async () => {
    codexSays("done", 0, { sleep: 1 });
    const start = () => new Promise<number>(r => spawn("node", [CORE + "/codex.mjs", "T5", "--", "x"], { env: env(), cwd: repo, stdio: "ignore" }).on("close", c => r(c ?? -1)));
    const codes = await Promise.all([start(), start(), start()]);
    expect(codes.sort()).toEqual([0, 3, 3]);
    expect(runs()).toHaveLength(1);
    expect(runs()[0]).toMatchObject({ card: "T5", exit: 0, limitHit: false });
    expect(runs()[0].state).toBeUndefined();
  });

  it("a run that never finished still counts as used", () => {
    write(data("codex/runs.jsonl"), JSON.stringify({ run: "a", card: "T5", at: "2026-11-25T10:00:00+00:00", effort: "medium", state: "started" }) + "\n");
    expect(cardState("T5", { runs: runs(), gates: {}, tasks: data("tasks") })).toMatchObject({ used: 1, gate: "closed" });
  });
});

describe("ringmaster codex: the pick gate", () => {
  it("refuses the 2nd run until the PM's codex go, which only the PM may run", () => {
    codex(["T5", "--", "explore"]);
    const second = codex(["T5", "--", "refine"]);
    expect(second.status).toBe(3);
    expect(second.stderr).toContain("ringmaster codex go T5");
    const member = codex(["go", "T5"]);
    expect(member.status).toBe(2);
    expect(member.stderr).toContain("only the PM");
    const go = codex(["go", "T5"], { RINGMASTER_PM: "1" });
    expect(go.stdout).toContain("2 of 3 Codex runs left");
    expect(codex(["T5", "--", "refine"]).status).toBe(0);
    const status = codex(["status", "T5"]);
    expect(status.stdout).toMatch(/^T5: 2 of 3 runs at medium \(default\); gate open/);
  });

  it("status names a closed gate", () => {
    codex(["T5", "--", "explore"]);
    expect(codex(["status"]).stdout).toContain("T5: 1 of 3 runs at medium (default); gate closed: waits for ringmaster codex go T5");
  });
});

describe("ringmaster codex: the usage limit", () => {
  it("logs the hit with its reset time, tells the member to stop, and refuses every card's run until the reset", () => {
    codexSays("ERROR: You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 1st, 2099 6:15 PM.", 1);
    const r = codex(["T5", "--", "explore"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Codex limit hit: resets Dec 1, 6:15 pm. Stop and report.sh question with what you have");
    const [hit] = runs();
    expect(hit).toMatchObject({ card: "T5", limitHit: true, exit: 1 });
    expect(new Date(hit.resetsAt).getTime()).toBe(new Date(2099, 11, 1, 18, 15).getTime());
    codexSays("done");
    // the limit is the account's: another card is refused too; the hit used no budget
    const other = codex(["T6", "--", "x"]);
    expect(other.status).toBe(3);
    expect(other.stderr).toContain("usage limit holds until Dec 1, 6:15 pm");
    expect(cardState("T5", { runs: runs(), gates: {}, tasks: data("tasks") })).toMatchObject({ used: 0, gate: "none" });
  });

  it("reads the limit only from a failed run's stderr, never the model's answer", () => {
    const text = "You've hit your usage limit. Try again at Dec 1st, 2099 6:15 PM.";
    codexSays(text, 0, { to: "stdout" });
    expect(codex(["T5", "--", "explore"]).status).toBe(0);
    codex(["go", "T5"], { RINGMASTER_PM: "1" });
    codexSays(text, 1, { to: "stdout" });
    expect(codex(["T5", "--", "again"]).stderr).not.toContain("Codex limit hit");
    codexSays(text, 0);
    expect(codex(["T5", "--", "once more"]).stderr).not.toContain("Codex limit hit");
    expect(runs().map(r => r.limitHit)).toEqual([false, false, false]);
    expect(cardState("T5", { runs: runs(), gates: {}, tasks: data("tasks") }).used).toBe(3);
    expect(codex(["T6", "--", "x"]).status).toBe(0);
  });

  it("frees runs once the reset time has passed", () => {
    const hit = [{ card: "T5", at: "2026-11-25T10:00:00+00:00", limitHit: true, resetsAt: "2026-11-25T12:00:00+00:00" }];
    const at = (iso: string) => refusal("T5", "medium", { runs: hit, gates: {}, tasks: data("tasks"), now: Date.parse(iso) });
    expect(at("2026-11-25T11:59:00Z")).toContain("usage limit holds");
    expect(at("2026-11-25T12:01:00Z")).toBeNull();
  });

  it("reads Codex's reset times: today's clock time, a later day's date, or none", () => {
    const now = new Date(2026, 10, 25, 14, 0).getTime();
    expect(resetTime("6:15 PM", now)).toEqual(new Date(2026, 10, 25, 18, 15));
    expect(resetTime("12:05 AM", now)).toEqual(new Date(2026, 10, 26, 0, 5));
    expect(resetTime("Nov 26th, 2026 9:30 AM", now)).toEqual(new Date(2026, 10, 26, 9, 30));
    expect(resetTime("soon", now)).toBeNull();
    const today = limitOf("ERROR: You've hit your usage limit. Try again at 6:15 PM.", now);
    expect(today.limitHit).toBe(true);
    expect(new Date(today.resetsAt!).getTime()).toBe(new Date(2026, 10, 25, 18, 15).getTime());
    expect(limitOf("You've hit your usage limit. To get more access now, send a request to your admin or try again later.", now)).toEqual({ limitHit: true, resetsAt: null });
    expect(limitOf("all fine", now)).toEqual({ limitHit: false, resetsAt: null });
    expect(resetWords(new Date(2026, 10, 25, 18, 15), now)).toBe("6:15 pm");
    expect(resetWords(new Date(2026, 10, 26, 9, 5), now)).toBe("Nov 26, 9:05 am");
  });

  it("summary gives the board each card's runs and the limit while it holds", () => {
    const rows = [
      { card: "T5", limitHit: false }, { card: "T5", limitHit: false },
      { card: "T6", limitHit: true, resetsAt: "2026-11-25T18:15:00+00:00" },
    ];
    const s = summary({ runs: rows, gates: {}, tasks: data("tasks"), now: Date.parse("2026-11-25T17:00:00Z") });
    expect(s).toEqual({ cards: { T5: { used: 2, budget: 3 }, T6: { used: 0, budget: 3 } }, limit: { resetsAt: "2026-11-25T18:15:00+00:00", card: "T6" } });
    expect(summary({ runs: rows, gates: {}, tasks: data("tasks"), now: Date.parse("2026-11-25T19:00:00Z") }).limit).toBeUndefined();
  });
});

describe("ringmaster codex: a failed start (T615)", () => {
  const state = (card = "T5") => cardState(card, { runs: runs(), gates: {}, tasks: data("tasks") });
  const MODEL = "ERROR: unexpected status 400 Bad Request: {\"detail\":\"The 'gpt-9' model is not supported when using Codex with a ChatGPT account.\"}";

  it("a run that exits non-zero with nothing on stdout uses no run and leaves the gate at none", () => {
    codexSays(MODEL, 1, { silent: true });
    const r = codex(["T5", "--", "explore"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Codex failed at start (exit 1, nothing on stdout): " + MODEL);
    expect(r.stderr).toContain("This run wasn't counted: T5 has used 0 of 3 Codex runs");
    expect(r.stderr).not.toContain("Stop for the designer's pick");
    expect(runs()[0]).toMatchObject({ card: "T5", exit: 1, limitHit: false, failedAtStart: true });
    expect(state()).toMatchObject({ used: 0, gate: "none" });
    // the next run starts without a go, and is the card's first
    codexSays("done");
    const again = codex(["T5", "--", "explore"]);
    expect(again.status).toBe(0);
    expect(again.stderr).toContain("T5 run 1 of 3");
    expect(state()).toMatchObject({ used: 1, gate: "closed" });
  });

  it("a run that exits non-zero after printing output still counts: it did work", () => {
    codexSays("ERROR: stream disconnected", 1);
    const r = codex(["T5", "--", "explore"]);
    expect(r.stdout).toContain("working");
    expect(r.stderr).not.toContain("failed at start");
    expect(runs()[0].failedAtStart).toBeUndefined();
    expect(state()).toMatchObject({ used: 1, gate: "closed" });
  });

  it("a run that exits 0 with nothing on stdout still counts", () => {
    codexSays("", 0, { silent: true });
    expect(codex(["T5", "--", "explore"]).status).toBe(0);
    expect(runs()[0].failedAtStart).toBeUndefined();
    expect(state()).toMatchObject({ used: 1, gate: "closed" });
  });

  it("counts only the runs that did work, beside a limit hit and a failed start", () => {
    codexSays("ERROR: You've hit your usage limit. Try again at Dec 1st, 2000 6:15 PM.", 1);
    codex(["T5", "--", "a"]);
    codexSays(MODEL, 1, { silent: true });
    codex(["T5", "--", "b"]);
    codexSays("done");
    codex(["T5", "--", "c"]);
    codex(["go", "T5"], { RINGMASTER_PM: "1" });
    codexSays(MODEL, 2, { silent: true });
    codex(["T5", "--", "d"]);
    expect(runs().map(r => [!!r.limitHit, !!r.failedAtStart])).toEqual([[true, false], [false, true], [false, false], [false, true]]);
    expect(cardState("T5", { runs: runs(), gates: readGates(path.join(repo, ".ringmaster")), tasks: data("tasks") })).toMatchObject({ used: 1, gate: "open" });
    expect(summary({ runs: runs(), gates: {}, tasks: data("tasks"), now: Date.now() }).cards).toEqual({ T5: { used: 1, budget: 3 } });
  });

  it("names the reason from stderr's last line or two", () => {
    expect(startError("OpenAI Codex v0.80\n--------\n\x1b[31mERROR\x1b[0m: model not offered\n\n")).toBe("-------- / ERROR: model not offered");
    expect(startError("")).toBe("");
  });
});

describe("the watchdog passes the runs to the board", () => {
  it("writes each card's runs and the limit into watch.json, and nothing while no card has run Codex", () => {
    const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env(), stdio: "pipe" }); return JSON.parse(fs.readFileSync(data("watch.json"), "utf8")); };
    expect(tick().codex).toBeUndefined();
    write(data("codex/runs.jsonl"), [
      { card: "T5", member: "eng1", at: "2026-11-25T10:00:00+00:00", effort: "medium", exit: 0, limitHit: false, resetsAt: null },
      { card: "T6", member: "eng2", at: "2026-11-25T11:00:00+00:00", effort: "medium", exit: 1, limitHit: true, resetsAt: "2099-12-01T18:15:00+00:00" },
    ].map(r => JSON.stringify(r)).join("\n") + "\n");
    expect(tick().codex).toEqual({ cards: { T5: { used: 1, budget: 3 }, T6: { used: 0, budget: 3 } }, limit: { resetsAt: "2099-12-01T18:15:00+00:00", card: "T6" } });
  });
});

describe("the tool guard and codex", () => {
  const guard = (command: string, extra: Record<string, string> = {}) =>
    execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo }), env: env(extra), encoding: "utf8" });

  it("refuses a bare codex exec in any session, naming ringmaster codex", () => {
    for (const extra of [{}, { RINGMASTER_PM: "1" }]) {
      const out = guard('codex exec "explore the card"', extra);
      expect(JSON.parse(out).hookSpecificOutput.permissionDecision).toBe("deny");
      expect(out).toContain("ringmaster codex <card> -- <codex exec args>");
    }
    expect(guard("cd board && codex e hi")).toContain("deny");
    expect(guard("(codex exec x)")).toContain("deny");
    expect(guard("{ codex exec x; }")).toContain("deny");
    expect(guard("true && (codex exec x)")).toContain("deny");
  });

  it("refuses a member's line that sets RINGMASTER_PM; the PM's session and mere mentions pass", () => {
    for (const line of ["RINGMASTER_PM=1 ringmaster codex go T5", "export RINGMASTER_PM=1; ringmaster reviewed T5", "env RINGMASTER_PM=1 node core/codex.mjs go T5", "bash -c 'RINGMASTER_PM=1 ringmaster codex go T5'"]) {
      const out = guard(line);
      expect(out, line).toContain("deny");
      expect(out).toContain("RINGMASTER_PM marks the PM's session");
    }
    expect(guard("RINGMASTER_PM=1 ringmaster codex go T5", { RINGMASTER_PM: "1" })).toBe("");
    expect(setsPmEnv("grep -rn 'RINGMASTER_PM=1' playbook")).toBe(false);
    expect(setsPmEnv('echo "$RINGMASTER_PM"; [ $RINGMASTER_PM = 1 ] && echo pm')).toBe(false);
  });

  it("allows ringmaster codex and lines that only mention codex", () => {
    expect(guard('ringmaster codex T5 -- "codex exec the thing"')).toBe("");
    expect(guard("codex --version")).toBe("");
    expect(guard("grep -n 'codex exec' notes.md")).toBe("");
  });

  it("reads codex past runners, prefixes and its own flags", () => {
    expect(bareCodex("npx @openai/codex exec hi")).toBe(true);
    expect(bareCodex("timeout 600 codex -m o3 -c a=b exec hi")).toBe(true);
    expect(bareCodex("bash -c 'codex exec hi'")).toBe(true);
    expect(bareCodex("echo codex exec")).toBe(false);
  });
});
