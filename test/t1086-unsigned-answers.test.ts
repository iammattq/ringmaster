// T1086: a designer's answer is one plain press, and what acts on it looks for no signature: a worker's pick, a named
// reviewer, a go past a worker's allowance, Allow on a permission prompt, `ringmaster answer` and the review gate. A key is
// saved here, in a file that still has this project's old cut-over in it. What each refuses for another reason it still
// refuses. The scripts run in processes of their own, the key list the test's own.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, ROOT, config, data, dir, env, git, read, repo, state, write } from "./helpers/harness";
import { keyFile, passkey } from "./helpers/passkey";
import { apply, setAskerStarter } from "../core/board/actions.mjs";
import { letsThrough } from "../core/board/press-touch.mjs";
import { cardDigest } from "../core/pm-config.mjs";

const BRANCH = "feature/t50-dock";
const keyed = (extra: Record<string, string> = {}) => env({ NODE_OPTIONS: `--import ${ROOT}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: `${dir}/etc-ringmaster/press-keys.json`, ...extra });
const run = (script: string, args: string[]) => {
  const r = spawnSync("node", [path.resolve(CORE, script), ...args], { cwd: repo, encoding: "utf8", env: keyed(PM) });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const call = (module: string, name: string, ...args: unknown[]) => {
  const r = spawnSync("node", [`${ROOT}/test/helpers/call.mjs`, `${CORE}/${module}.mjs`, name, JSON.stringify(args)], { env: keyed(), encoding: "utf8", cwd: repo });
  return r.status === 0 ? JSON.parse(r.stdout) : { threw: r.stderr };
};
const onQueue = (q: Record<string, unknown>) => write(data("decisions.json"), { decide: [], look: [], run: [], ...q });
const answers = (given: Record<string, string>) => write(data("decisions-answers.json"), given);
const bell = (line: object) => fs.writeFileSync(data("bell.jsonl"), JSON.stringify({ at: "2026-12-24T10:00:00Z", kind: "answer", designer: true, ...line }) + "\n");

beforeEach(() => {
  config(); write(dir + "/machine.json", {}); onQueue({});
  keyFile(dir, { keys: [passkey().entry], cutover: { [repo]: "2026-01-01T00:00:00Z" } });
});
afterEach(() => { expect(fs.existsSync(`${state}/press-misses.jsonl`)).toBe(false); });

describe("a card's worker at its start (heldPick)", () => {
  const card = { id: "T50", text: "Move the dock", agent: "codex", agentBy: "designer", model: "gpt-6.3-astra", modelBy: "designer", effort: "high" };
  it("one the designer picked in New task or in a thread holds as it is", () => {
    for (const c of [card, { ...card, question: "Q-7", text: "Words written later" }, { id: "T50", text: "Move the dock", agent: "codex" }]) expect(call("pm-config", "heldPick", c)).toEqual({ card: c });
  });
  it("ringmaster team's reader takes it", () => {
    write(data("taken.json"), [card]); write(data("tasks/T50-dock.md"), "# T50: dock\n\nDone = y\n");
    const r = spawnSync("node", [CORE + "/tiers.mjs", "pick", "feature/t50-dock", "tasks/T50-dock.md"], { env: keyed(), encoding: "utf8", cwd: repo });
    expect(r.stdout).toContain("codex");
    expect(r.stderr).not.toContain("doesn't count");
  });
  it("one from a decide that isn't in the ledger drops to the default", () => {
    write(data("decided.md"), "# Decided\n"); fs.writeFileSync(data("bell.jsonl"), "");
    const held = call("pm-config", "heldPick", { ...card, agentBy: undefined, modelBy: undefined, pickDecide: "D-T50worker" });
    expect(held.card).toEqual({ id: "T50", text: "Move the dock" });
    expect(held.why).toContain("isn't answered in the ledger");
  });
});

it("a thread's Make that names a worker goes with one press, and leaves no row of its own (T1085)", () => {
  setAskerStarter(() => {});
  try {
    write(data("questions.json"), [{ id: "Q1", text: "Which map?", at: "2026-12-24T10:00:00Z" }]);
    write(data("question-answers.json"), { Q1: { at: "2026-12-24T10:01:00Z", text: "The subway one." } });
    expect(apply(repo, { kind: "question", makeTask: "Q1", agent: "codex" }, { designer: true })).toBe("");
    expect(JSON.stringify(read(data("questions.json")))).toContain("codex");
    expect(fs.existsSync(data("answer-presses.jsonl"))).toBe(false);
  } finally { setAskerStarter(null); }
});

describe("a worker picked on a decide (workerDecide)", () => {
  const OPT = "Start it on Codex [worker: codex]", card = { id: "T50", text: "Move the dock" };
  const press = () => ({ kind: "answer", id: "D-T50worker", text: OPT, designer: true, option: OPT, project: repo, card: "T50", cardDigest: cardDigest(card) });
  const ask = (line: object = {}, c = card) => call("pm-config", "workerDecide", {
    sections: [{ feature: "Dock", entries: [{ id: "D-T50worker", date: "2026-12-24", title: "Who builds T50?", answer: OPT }] }],
    bells: [{ ...press(), ...line }], id: "D-T50worker", agent: "codex", codes: ["T50"], card: c, project: repo });
  it("one press picks it", () => { expect(ask().worker).toEqual({ agent: "codex", words: "Start it on Codex" }); });
  it("a line with no designer stamp, another project's press and a card changed since are refused", () => {
    expect(ask({ designer: undefined }).error).toContain("no designer stamp");
    expect(ask({ project: "/made/up" }).error).toContain("has no answer from the designer");
    expect(ask({}, { ...card, text: "Remove the dock" }).error).toContain("changed since the designer saw it");
  });
});

describe("a reviewer the designer named (designerDecide)", () => {
  const decide = () => call("security-review", "designerDecide", "D-T50rev", { codes: ["T50"], provider: "claude" });
  beforeEach(() => {
    write(data("decided.md"), "# Decided\n\n## Dock\n- D-T50rev · 2026-12-24 · Who reviews T50? — Claude reviews it\n");
    bell({ id: "D-T50rev", text: "Claude reviews it" });
  });
  it("one press names them", () => { expect(decide()).toMatchObject({ words: "Claude reviews it" }); });
  it("a line with no designer stamp names none", () => {
    bell({ id: "D-T50rev", text: "Claude reviews it", designer: undefined });
    expect(decide().threw).toContain("no designer stamp on its bell line");
  });
  it("an attached picture's name names no reviewer", () => {
    bell({ id: "D-T50rev", text: "Yes\nImages: /tmp/claude.png" });
    expect(decide().threw).toContain("doesn't name claude as the reviewer");
  });
});

describe("a go past a worker's allowance (answeredDecide)", () => {
  const resets = new Date(Date.now() + 86_400_000).toISOString(), go = () => call("agy-member", "answeredDecide", "D-floor", { resets });
  const q = { id: "D-floor", title: "Go past the floor?", options: ["Yes, this once", "Not now"] };
  const cleared = (title: string, answer: string, day = new Date().toISOString().slice(0, 10)) => { onQueue({}); write(data("decided.md"), `# Decided\n\n## General\n- D-floor · ${day} · ${title} — ${answer}\n`); };
  it("one press is the go, on the queue and once recorded", () => {
    onQueue({ decide: [q] });
    expect(go().why).toContain("the designer hasn't answered it");
    answers({ "D-floor": "Yes, this once" });
    expect(go()).toEqual({ answer: "Yes, this once" });
    cleared(q.title, "Yes, this once");
    expect(go()).toEqual({ answer: "Yes, this once" });
  });
  it("a no, last week's yes and a picture's file name are none", () => {
    cleared(q.title, "Not now"); expect(go().why).toContain("turns the go down");
    cleared(q.title, "Yes, this once", "2026-11-02"); expect(go().why).toContain("before this allowance week began");
    cleared("Which rug?", "Yes · Images: /tmp/allowance.png"); expect(go().why).toContain("doesn't name the allowance or its floor");
  });
});

it("a question asked with the old `touch` field reads as one without it, and is answered as any other (T1011)", () => {
  const old = { id: "D-floor", title: "Go past the floor?", touch: "allowance", options: ["Yes, this once", "Not now"] };
  onQueue({ decide: [old] }); answers({ "D-floor": "Yes, this once" });
  for (const item of [old, { ...old, touch: undefined }]) for (const [words, lets] of [["Yes, this once", true], ["Not now", false]] as const) expect(letsThrough(repo, { decide: [item] }, { id: "D-floor", words })).toBe(lets);
  expect(call("agy-member", "answeredDecide", "D-floor", { resets: new Date(Date.now() + 86_400_000).toISOString() })).toEqual({ answer: "Yes, this once" });
  const r = run("answer.mjs", ["D-floor"]);
  expect(r.code, r.err).toBe(0);
  expect(read(data("decisions.json")).decide).toEqual([]);
  expect(fs.readFileSync(data("decided.md"), "utf8")).toContain("Go past the floor? — Yes, this once");
});

describe("Allow on a permission prompt", () => {
  /** Runs the hook, answers its item, and gives what it printed. */
  async function prompt(answer: string) {
    const child = spawn("node", [CORE + "/permission.mjs"], { cwd: repo, env: keyed({ RINGMASTER_PERMISSION_POLL_MS: "50", RINGMASTER_PERMISSION_TIMEOUT_S: "20" }), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", d => out += d);
    const done = new Promise(r => child.on("exit", r));
    child.stdin.end(JSON.stringify({ cwd: repo, tool_name: "Bash", tool_input: { command: "git push" } }));
    let row: any;
    for (let i = 0; i < 400 && !(row = read(data("decisions.json")).run[0]); i++) await new Promise(r => setTimeout(r, 25));
    answers({ [row.id]: answer });
    await done;
    expect(read(data("decisions.json")).run).toEqual([]);
    return JSON.parse(out).hookSpecificOutput.decision;
  }
  it("one press allows; a Deny, and words that aren't the button, don't", async () => {
    expect(await prompt("Allow")).toEqual({ behavior: "allow" });
    expect((await prompt("Deny: not now")).behavior).toBe("deny");
    expect((await prompt("What is it for?")).behavior).toBe("deny");
  });
});

describe("a question on a branch", () => {
  const back = { id: "D-T50sb1", title: "Send the dock back (T50)?", options: ["Send it back", "Merge as is"], branch: BRANCH, sendBack: true };
  beforeEach(() => {
    config({ suite: "true", reviewApproval: true });
    git("init", "-q", "-b", "main");
    write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    git("add", ".gitignore"); git("commit", "-qm", "start"); git("branch", BRANCH);
    onQueue({ decide: [back] });
  });
  const event = () => JSON.parse(fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").at(-1)!);
  it("ringmaster answer logs an approving press as approved, and a no as none", () => {
    answers({ "D-T50sb1": "Merge as is" });
    const r = run("answer.mjs", ["D-T50sb1"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).not.toContain("words only");
    expect(event()).toMatchObject({ id: "D-T50sb1", approved: true });
    onQueue({ decide: [{ ...back, id: "D-T50m", sendBack: undefined, options: ["Merge", "Hold"] }] }); answers({ "D-T50m": "Hold" });
    expect(run("answer.mjs", ["D-T50m"]).code).toBe(0);
    expect(event()).toMatchObject({ id: "D-T50m", approved: false });
  });
  it("the review gate goes on one press, on the board and once in the ledger, and on nothing else", () => {
    const gate = () => call("review-gate", "approvalHere", "T50", "review");
    expect(gate().ok).toBe(false);
    answers({ "D-T50sb1": "Merge as is" }); expect(gate().ok).toBe(false);
    answers({ "D-T50sb1": "Send it back" }); expect(gate()).toEqual({ ok: true, id: "D-T50sb1" });
    expect(run("answer.mjs", ["D-T50sb1"]).code).toBe(0);
    expect(gate()).toEqual({ ok: true, id: "D-T50sb1" });
  });
});
