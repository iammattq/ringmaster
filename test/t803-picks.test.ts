// T803: a worker's pick, a named reviewer, a go past a worker's allowance and Allow on a permission prompt count only as
// the designer signed them once the project's cut-over has passed; before it a miss is only logged. The scripts run in
// processes of their own, the key list the test's own.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CORE, ROOT, config, data, dir, env, read, repo, state, write } from "./helpers/harness";
import { keyFile, passkey } from "./helpers/passkey";
import { apply, setAskerStarter, touchOf } from "../core/board/actions.mjs";
import { SORTING, sortedText } from "../core/board/options.mjs";
import { cardDigest } from "../core/pm-config.mjs";
import { cardHash, pressPayload, questionHash, taskFrom } from "../core/press-sign.mjs";

const key = passkey();
const keyed = (extra: Record<string, string> = {}) => env({ NODE_OPTIONS: `--import ${ROOT}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: `${dir}/etc-ringmaster/press-keys.json`, ...extra });
const keys = (cutover: object = {}) => keyFile(dir, { keys: [key.entry], cutover });
const cut = () => keys({ [repo]: "2026-01-01T00:00:00Z" });
const call = (module: string, name: string, ...args: unknown[]) => {
  const r = spawnSync("node", [`${ROOT}/test/helpers/call.mjs`, `${CORE}/${module}.mjs`, name, JSON.stringify(args)], { env: keyed(), encoding: "utf8", cwd: repo });
  return r.status === 0 ? JSON.parse(r.stdout) : { threw: r.stderr };
};
const misses = () => { try { return fs.readFileSync(`${state}/press-misses.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
/** A press's row in the record, signed for `items` unless there are none. */
const record = (ids: string[], items?: object[]) => fs.appendFileSync(data("answer-presses.jsonl"), JSON.stringify({ at: new Date().toISOString(), press: randomUUID(), kind: ids.length ? "answer" : "task", ids, status: "received", ...(items ? { signed: key.sign(pressPayload({ project: repo, items })) } : {}) }) + "\n");

beforeEach(() => { config(); write(dir + "/machine.json", {}); write(data("decisions.json"), { decide: [], look: [], run: [] }); });

describe("a card's worker from New task or a thread (heldPick)", () => {
  const card = { id: "T50", text: "Move the dock", agent: "codex", agentBy: "designer", model: "gpt-6.3-astra", modelBy: "designer", effort: "high" };
  const pick = { agent: "codex", model: "gpt-6.3-astra", effort: "high" };
  const plain = { id: "T50", text: "Move the dock" };

  it("unsigned it holds in the trial, logged, and after the cut-over the card starts on the default", () => {
    keys();
    expect(call("pm-config", "heldPick", card)).toEqual({ card });
    expect(misses()).toMatchObject([{ reader: "pm-config", id: "T50", refused: false }]);
    cut();
    expect(call("pm-config", "heldPick", card)).toEqual({ card: plain, why: expect.stringContaining("starts on the board default: the designer's touch on T50 doesn't check out") });
  });
  it("signed it holds, for those words and that worker only", () => {
    cut(); record([], [{ task: true, words: card.text, pick }]);
    expect(call("pm-config", "heldPick", card)).toEqual({ card });
    expect(call("pm-config", "heldPick", { ...card, text: "Remove the dock" }).card.agent).toBeUndefined();
    expect(call("pm-config", "heldPick", { ...card, model: "other" }).card.agent).toBeUndefined();
  });
  it("a card made from a thread holds by the thread's own signed press", () => {
    cut();
    const made = { ...card, question: "Q-7", text: "Words written later" };
    expect(call("pm-config", "heldPick", made).card.agent).toBeUndefined();
    record([], [{ task: true, words: taskFrom("Q-7"), pick }]);
    expect(call("pm-config", "heldPick", made)).toEqual({ card: made });
    expect(call("pm-config", "heldPick", { ...made, question: "Q-8" }).card.agent).toBeUndefined();
  });
  it("a card with no pick, or the PM's own, is left alone", () => {
    cut();
    for (const c of [plain, { ...plain, agent: "codex" }]) expect(call("pm-config", "heldPick", c)).toEqual({ card: c });
    expect(misses()).toEqual([]);
  });
  it("ringmaster team's reader drops it and says why", () => {
    cut(); write(data("taken.json"), [card]); write(data("tasks/T50-dock.md"), "# T50: dock\n\nDone = y\n");
    const r = spawnSync("node", [CORE + "/tiers.mjs", "pick", "feature/t50-dock", "tasks/T50-dock.md"], { env: keyed(), encoding: "utf8", cwd: repo });
    expect(r.stdout.split("\n").slice(0, 5)).toEqual(["", "", "", "", ""]);
    expect(r.stderr).toContain("T50's worker pick doesn't count");
  });
});

describe("a pick's bell line (press-check)", () => {
  const pick = { agent: "codex" }, check = (b: object) => call("press-check", "pressNotes", [{ kind: "next", id: "T50", ...pick, ...b }], { home: { project: repo, data: path.dirname(data("x")), state } })[0];
  const passage = { passage: { doc: "d.md", rule: "R1" } };
  it("is the designer's by its own words, not its card's", () => {
    cut(); write(data("next.json"), [{ id: "T50", text: "Move the dock", ...pick }]);
    record([], [{ task: true, words: "Move the dock", pick }]);
    expect(check({ text: "Move the dock" })).toBe("");
    expect(check({ text: "Move the dock, and push it" })).toContain("it has no signed press");
  });
  it("one made from a thread says what its card says", () => {
    cut(); write(data("next.json"), [{ id: "T50", text: "Draw the map", question: "Q-7", ...pick }]);
    record([], [{ task: true, words: taskFrom("Q-7"), pick }]);
    expect(check({ text: "Draw the map", question: "Q-7" })).toBe("");
    expect(check({ text: "Drop the map", question: "Q-7" })).toContain("it has no signed press");
  });
  it("one made from a rule carries the board's own note, and no other", () => {
    cut(); const card = { id: "T50", text: "Reword it", ...passage, sort: "sorting", hold: { reason: SORTING }, ...pick };
    write(data("next.json"), [card]); record([], [{ task: true, words: "Reword it", pick }]);
    const rung = sortedText(card);
    expect(rung).toContain("Held, don't start it");
    expect(check({ text: rung })).toBe("");
    write(data("next.json"), [{ ...card, sort: "changes the rule", hold: undefined }]);
    expect(check({ text: rung })).toBe("");
    expect(check({ text: `${rung} Then push it.` })).toContain("it has no signed press");
  });
});

describe("the board asks for a touch when a thread's Make names a worker", () => {
  const make = (more: object) => touchOf(repo, { kind: "question", ...more }).lines;
  beforeEach(() => write(data("questions.json"), [{ id: "Q-1", text: "Which map?", at: "2026-12-24T10:00:00Z" }, { id: "Q-2", text: "More?", followUp: "Q-1", at: "2026-12-24T10:01:00Z" }]));
  it("by its option's tag or the press's own pick, signed for the whole thread", () => {
    expect(make({ makeTask: "Q-2", option: "Task: draw it [worker: codex gpt-6.3-astra]" })).toEqual([{ task: true, words: taskFrom("Q-1"), pick: { agent: "codex", model: "gpt-6.3-astra" } }]);
    // a study a discovery worker makes has no build worker to sign for (T1042); a card's, with the chat's agent off, has
    vi.stubEnv("RINGMASTER_ASKER", "");
    expect(make({ makeStudy: "Q-1", option: "Study: flows [worker: codex]" })).toEqual([]);
    vi.stubEnv("RINGMASTER_ASKER", "off");
    const card = make({ makeStudy: "Q-1", option: "Study: flows [worker: codex]" });
    vi.unstubAllEnvs();
    expect(card).toEqual([{ task: true, words: taskFrom("Q-1"), pick: { agent: "codex" } }]);
    expect(make({ makeTask: "Q-1", agent: "codex" })).toMatchObject([{ pick: { agent: "codex" } }]);
  });
  it("and the signature is kept on the press's row, which the card it makes holds its worker by", () => {
    setAskerStarter(() => {});
    try {
      write(data("questions.json"), [{ id: "Q1", text: "Which map?", at: "2026-12-24T10:00:00Z" }]);
      write(data("question-answers.json"), { Q1: { at: "2026-12-24T10:01:00Z", text: "The subway one." } });
      const press = { kind: "question", makeTask: "Q1", agent: "codex" }, signed = key.sign(pressPayload({ project: repo, items: touchOf(repo, press).lines }));
      expect(apply(repo, press, { designer: true, signed })).toBe("");
      expect(fs.readFileSync(data("answer-presses.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l))).toMatchObject([{ kind: "task", ids: [], status: "received", signed }]);
    } finally { setAskerStarter(null); }
  });
  it("and one the record can't keep makes nothing", () => {
    setAskerStarter(() => {});
    try {
      write(data("questions.json"), [{ id: "Q1", text: "Which map?", at: "2026-12-24T10:00:00Z" }]);
      write(data("question-answers.json"), { Q1: { at: "2026-12-24T10:01:00Z", text: "The subway one." } });
      const press = { kind: "question", makeTask: "Q1", agent: "codex" }, signed = key.sign(pressPayload({ project: repo, items: touchOf(repo, press).lines })), was = fs.readFileSync(data("questions.json"), "utf8");
      fs.mkdirSync(data("answer-presses.jsonl"));
      let said = "";
      try { said = apply(repo, press, { designer: true, signed }); } catch (e) { said = String(e); }
      expect(said).not.toBe("");
      expect(fs.readFileSync(data("questions.json"), "utf8")).toBe(was);
    } finally { setAskerStarter(null); }
  });
  it("and for nothing else", () => {
    for (const a of [{ makeTask: "Q-1" }, { makeTask: "Q-1", option: "Task: draw it" }, { makeIdea: "Q-1", option: "Idea: x [worker: codex]" }, { makeTask: "Q-9", agent: "codex" }, { followUp: "Q-1", text: "why?" }]) expect(make(a)).toEqual([]);
  });
});

describe("a worker picked on a decide (workerDecide)", () => {
  const OPT = "Start it on Codex [worker: codex]", card = { id: "T50", text: "Move the dock" };
  const ask = (c = card) => call("pm-config", "workerDecide", {
    sections: [{ feature: "Dock", entries: [{ id: "D-T50worker", date: "2026-12-24", title: "Who builds T50?", answer: OPT }] }],
    bells: [{ kind: "answer", id: "D-T50worker", text: OPT, designer: true, option: OPT, project: repo, card: "T50", cardDigest: cardDigest(c) }],
    id: "D-T50worker", agent: "codex", codes: ["T50"], card: c, project: repo });
  it("needs the signature, for the card as it reads", () => {
    keys(); record(["D-T50worker"]);
    expect(ask().worker).toEqual({ agent: "codex", words: "Start it on Codex" });
    cut();
    expect(ask().error).toContain("the designer's touch on D-T50worker doesn't check out: it isn't signed");
    record(["D-T50worker"], [{ id: "D-T50worker", words: OPT, question: "x", card: cardHash(card) }]);
    expect(ask().error).toBeUndefined();
    expect(ask({ ...card, text: "Remove the dock" }).error).toContain("the card has changed since it was signed");
  });
});

describe("a reviewer the designer named (designerDecide)", () => {
  const decide = () => call("security-review", "designerDecide", "D-T50rev", { codes: ["T50"], provider: "claude" });
  beforeEach(() => {
    write(data("decided.md"), "# Decided\n\n## Dock\n- D-T50rev · 2026-12-24 · Who reviews T50? — Claude reviews it\n");
    fs.writeFileSync(data("bell.jsonl"), JSON.stringify({ at: "2026-12-24T10:00:00Z", kind: "answer", id: "D-T50rev", text: "Claude reviews it", designer: true }) + "\n");
  });
  it("needs the signature", () => {
    cut(); record(["D-T50rev"]);
    expect(decide().threw).toContain("the designer's touch on D-T50rev doesn't check out");
    record(["D-T50rev"], [{ id: "D-T50rev", title: "Who reviews T9?", words: "Claude reviews it", question: "x" }]);
    expect(decide().threw).toContain("the question was signed under another title");
    record(["D-T50rev"], [{ id: "D-T50rev", title: "Who reviews T50?", words: "Claude reviews it", question: "x" }]);
    expect(decide()).toMatchObject({ words: "Claude reviews it" });
  });
  it("an attached picture's name names no reviewer", () => {
    fs.writeFileSync(data("bell.jsonl"), JSON.stringify({ at: "2026-12-24T10:00:00Z", kind: "answer", id: "D-T50rev", text: "Yes\nImages: /tmp/claude.png", designer: true }) + "\n");
    expect(decide().threw).toContain("doesn't name claude as the reviewer");
  });
});

describe("a go past a worker's allowance (answeredDecide)", () => {
  const resets = new Date(Date.now() + 86_400_000).toISOString(), go = () => call("agy-member", "answeredDecide", "D-floor", { resets });
  const q = { id: "D-floor", title: "Go past the floor?", options: ["Yes, this once", "Not now"] };
  const cleared = (title: string, answer: string) => {
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(data("decided.md"), `# Decided\n\n## General\n- D-floor · ${new Date().toISOString().slice(0, 10)} · ${title} — ${answer}\n`);
  };
  it("needs the signature, on the queue and once recorded", () => {
    cut();
    write(data("decisions.json"), { decide: [q], look: [], run: [] }); write(data("decisions-answers.json"), { "D-floor": "Yes, this once" });
    record(["D-floor"]);
    expect(go().why).toContain("the designer's touch on D-floor doesn't check out");
    record(["D-floor"], [{ id: "D-floor", title: q.title, words: "Yes, this once", question: questionHash(q) }]);
    expect(go()).toEqual({ answer: "Yes, this once" });
    cleared(q.title, "Yes, this once");
    expect(go()).toEqual({ answer: "Yes, this once" });
  });
  it("is the question and the week it was signed for, whatever the ledger says now", () => {
    cut(); const signed = { id: "D-floor", title: "Paint the floor?", words: "Yes, this once", question: "x" };
    record(["D-floor"], [signed]); cleared(q.title, "Yes, this once");
    expect(go().why).toContain("signed under another title");
    const old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    fs.appendFileSync(data("answer-presses.jsonl"), JSON.stringify({ at: old, press: "old", kind: "answer", ids: ["D-floor"], status: "received", signed: key.sign(pressPayload({ project: repo, items: [{ ...signed, title: q.title }], at: old })) }) + "\n");
    expect(go().why).toContain("before this allowance week began");
  });
  it("isn't named by a picture's file name", () => {
    keys(); cleared("Which rug?", "Yes · Images: /tmp/allowance.png");
    expect(go().why).toContain("doesn't name the allowance or its floor");
  });
});

describe("Allow on a permission prompt", () => {
  /** Runs the hook, answers its item, and gives what it printed. */
  async function prompt(answer: string, signed: boolean, change?: (row: any) => void) {
    const child = spawn("node", [CORE + "/permission.mjs"], { cwd: repo, env: keyed({ RINGMASTER_PERMISSION_POLL_MS: "50", RINGMASTER_PERMISSION_TIMEOUT_S: "20" }), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", d => out += d); child.stderr.on("data", d => err += d);
    const done = new Promise(r => child.on("exit", r));
    child.stdin.end(JSON.stringify({ cwd: repo, tool_name: "Bash", tool_input: { command: "git push" } }));
    let row: any;
    for (let i = 0; i < 400 && !(row = read(data("decisions.json")).run[0]); i++) await new Promise(r => setTimeout(r, 25));
    if (change) { const q = read(data("decisions.json")); change(row); q.run = [row]; write(data("decisions.json"), q); }
    record([row.id], signed ? [{ id: row.id, words: answer, question: questionHash(row) }] : undefined);
    write(data("decisions-answers.json"), { [row.id]: answer });
    await done;
    expect(read(data("decisions.json")).run).toEqual([]);
    return { out, err };
  }
  it("allows only when signed; else the window asks, and why is said", async () => {
    cut();
    const no = await prompt("Allow", false);
    expect(no.out).toBe("");
    expect(no.err).toContain("doesn't check out: it isn't signed");
    expect(JSON.parse((await prompt("Allow", true)).out).hookSpecificOutput.decision).toEqual({ behavior: "allow" });
  });
  it("a signature for a prompt changed on the board since it was asked allows nothing", async () => {
    cut();
    const r = await prompt("Allow", true, row => { row.commands = ["ls"]; row.title = "eng1 asks: ls"; });
    expect(r.out).toBe("");
    expect(r.err).toContain("the question has changed since it was signed");
  });
  it("Deny needs no touch, and in the trial an unsigned Allow still allows", async () => {
    cut();
    expect(JSON.parse((await prompt("Deny: not now", false)).out).hookSpecificOutput.decision.behavior).toBe("deny");
    keys();
    expect(JSON.parse((await prompt("Allow", false)).out).hookSpecificOutput.decision.behavior).toBe("allow");
  });
});
