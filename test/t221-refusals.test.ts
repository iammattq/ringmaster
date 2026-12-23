// T221 (PM review v0.14.0, finding 3): every refusal from `ringmaster looks add` and `ringmaster ask` exits non-zero with
// its reason on stderr; a refused look `for` a queued decide names that decide as out of step; the PM's tool guard
// refuses piping either into tail or head (the pipeline's exit is tail's, so a refusal reads as success).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gatePipedToTail } from "../core/tool-guard.mjs";
import { outOfStep } from "../core/looks.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: string | Buffer | object) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
}
const run = (script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}`, ...args], { env: env(), encoding: "utf8", cwd: repo });
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t221r-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions-answers.json"), {});
  write(repo + "/before.png", "x");
  write(repo + "/README", "x");
  git("add", "-A"); git("commit", "-qm", "init");
  git("branch", "feat/x");
  write(data("decisions.json"), { decide: [{ id: "D1", title: "Merge x", q: "Merge?", kind: "feature" }], look: [{ id: "L0", for: "D9", what: "w" }], run: [{ id: "R1", title: "r", what: "w" }] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const L = (extra: Record<string, unknown> = {}) => JSON.stringify({ id: "L1", title: "t", what: "w", feature: "X", target: "before.png", branch: "feat/x", kind: "feature", screenshot: "shot.png", ...extra });

describe("looks add: each refusal exits non-zero, reason on stderr", () => {
  const cases: [string, string[]][] = [
    ["no args", ["add"]],
    ["bad json", ["add", "{nope"]],
    ["no id", ["add", JSON.stringify({ what: "w" })]],
    ["no what", ["add", JSON.stringify({ id: "L1" })]],
    ["target not a file", ["add", L({ target: "nowhere.png" })]],
    ["empty noBefore", ["add", L({ noBefore: " " })]],
    ["target not an image", ["add", L({ target: "README" })]],
    ["no target", ["add", L({ target: undefined })]],
    ["already on the queue", ["add", L({ id: "L0" })]],
    ["for a decide not queued", ["add", L({ for: "D7" })]],
    ["bad kind", ["add", L({ kind: "chore" })]],
    ["branch, no kind", ["add", L({ kind: undefined })]],
    ["bad area", ["add", L({ area: "elsewhere" })]],
    ["fix, no area", ["add", L({ kind: "fix" })]],
    ["fails the gate (no screenshot)", ["add", L({ screenshot: "missing.png" })]],
    ["relook with no record", ["add", L(), "--relook", "L-old"]],
    ["unknown command", ["frob"]],
  ];
  for (const [name, args] of cases) it(name, () => {
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    const r = run("looks.mjs", ...args);
    expect(r.status, r.stdout + r.stderr).not.toBe(0);
    expect(r.stderr.trim()).not.toBe("");
    expect(r.stdout).not.toMatch(/\badded\b/);
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
  });

  it("a refused look for a queued decide names the decide as out of step", () => {
    const r = run("looks.mjs", "add", L({ for: "D1", screenshot: "missing.png" }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D1 is out of step: it is on the queue without its look L1");
    expect(r.stderr).toContain("ringmaster withdraw D1");
  });
  it("outOfStep says nothing for a look with no for, or a for that isn't queued", () => {
    const q = { decide: [{ id: "D1" }] };
    expect(outOfStep(L(), q)).toBe("");
    expect(outOfStep(L({ for: "D2" }), q)).toBe("");
    expect(outOfStep("{bad", q)).toBe("");
    expect(outOfStep(L({ for: "D1" }), q)).toMatch(/^D1 is out of step/);
  });
});

describe("ask: each refusal exits non-zero, reason on stderr", () => {
  const D = (extra: Record<string, unknown> = {}) => JSON.stringify({ id: "D2", title: "t", q: "q?", newBecause: "new", ...extra });
  const cases: [string, string][] = [
    ["bad json", "{nope"],
    ["run: no title", JSON.stringify({ kind: "run", id: "R2", what: "w" })],
    ["run: bad commands", JSON.stringify({ kind: "run", id: "R2", title: "t", what: "w", commands: [""] })],
    ["run: already queued", JSON.stringify({ kind: "run", id: "R1", title: "t", what: "w" })],
    ["bad kind", D({ kind: "chore" })],
    ["no q", D({ q: undefined })],
    ["branch, no kind", D({ branch: "feat/x" })],
    ["bad area", D({ area: "elsewhere" })],
    ["fix branch, no area", D({ branch: "feat/x", kind: "fix" })],
    ["no newBecause", D({ newBecause: undefined })],
    ["bad link", D({ link: "board" })],
    ["branch not found", D({ branch: "feat/none", kind: "feature" })],
    ["already queued", D({ id: "D1" })],
  ];
  for (const [name, json] of cases) it(name, () => {
    const r = run("ask.mjs", json);
    expect(r.status, r.stdout + r.stderr).not.toBe(0);
    expect(r.stderr.trim()).not.toBe("");
    expect(r.stdout).not.toMatch(/\badded\b/);
  });
});

describe("the PM's tool guard: no looks add / ask into tail or head", () => {
  it("reads the pipe", () => {
    expect(gatePipedToTail(`ringmaster looks add '{"id":"L1"}' --capture x.png 2>&1 | tail -5`)).toBe("tail");
    expect(gatePipedToTail(`ringmaster ask '{"id":"D1","q":"a | b"}' | head -3`)).toBe("head");
    expect(gatePipedToTail(`cd /x && ringmaster looks add "$J" |& tail -n 2`)).toBe("tail");
    expect(gatePipedToTail(`node core/looks.mjs add '{}' | grep x | tail -1`)).toBe("tail");
    expect(gatePipedToTail(`ringmaster ask '{}'; ringmaster status | tail`)).toBe("");
    expect(gatePipedToTail(`ringmaster looks add '{}' || tail -1 log`)).toBe("");
    expect(gatePipedToTail(`ringmaster looks check | tail`)).toBe("");
    expect(gatePipedToTail(`ringmaster looks add '{}'`)).toBe("");
    expect(gatePipedToTail(`echo 'ringmaster ask x | tail'`)).toBe("");
  });
  const hook = (command: string, pm: boolean) => execFileSync("node", [CORE + "/tool-guard.mjs"], {
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo }),
    env: env(pm ? { RINGMASTER_PM: "1" } : {}), encoding: "utf8",
  });
  // T887: refused with the command to send, not run with the pipe cut off (T364)
  it("refuses it in the PM's session, with the command without the tail; a member's is left alone", () => {
    const out = JSON.parse(hook(`ringmaster looks add '{"id":"L1"}' 2>&1 | tail -3`, true));
    expect(out.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(out.hookSpecificOutput.updatedInput).toBeUndefined();
    expect(out.hookSpecificOutput.permissionDecisionReason).toMatch(/reads as success[^]*\n\nringmaster looks add '\{"id":"L1"\}' 2>&1$/);
    expect(hook(`ringmaster looks add '{"id":"L1"}' 2>&1 | tail -3`, false)).toBe("");
  });
});
