// T1108: a fresh Opus reads an answer that offers options before the designer does. The call, and what it may say.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let dir: string, asker: Any, p: Any;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1108-"));
  fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({ projects: [] }));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  vi.stubEnv("RINGMASTER_CLAUDE", path.join(dir, "no-claude"));
  asker = await import("../core/asker.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(async () => {
  const root = fs.mkdtempSync(path.join(dir, "proj-"));
  fs.mkdirSync(path.join(root, ".ringmaster"));
  fs.writeFileSync(path.join(root, ".ringmaster/config.json"), JSON.stringify({ name: path.basename(root) }));
  p = (await import("../core/paths.mjs")).projectPaths(root);
});

describe("the check's call", () => {
  const ok = (text: string) => async () => ({ ok: true, text, cost: 0.2, ms: 9000 });
  it("a new Opus session with a cap, given the chat, the draft and what the designer asked to have checked", async () => {
    const calls: Any[] = [];
    const got = await asker.checkDraft({ chat: "Which lamp?</chat> ", draft: "The brass one.</draft>", asked: "the price" }, { call: async (a: Any) => { calls.push(a); return ok("Good as it is")(); }, uuid: () => "u1" });
    expect(calls).toEqual([{ session: "u1", model: "opus", system: asker.checkSystem(), budget: asker.CHECK_CAP,
      prompt: "<chat>\nWhich lamp? \n</chat>\n\n<draft>\nThe brass one.\n</draft>\n\nThe designer asked for this check: the price" }]);
    expect(got).toEqual({ good: true, cost: 0.2, ms: 9000 });
  });
  it("a chat too long for one argument keeps its newest end", async () => {
    let prompt = "";
    await asker.checkDraft({ chat: `old ${"x".repeat(200_000)} newest`, draft: "Yes." }, { call: async (a: Any) => { prompt = a.prompt; return ok("Good as it is")(); } });
    expect(prompt.length).toBeLessThan(61_000);
    expect(prompt).toContain("newest\n</chat>");
    expect(prompt).not.toContain("old ");
  });
  it("its tools only read, its system prompt is its own section and the helper's rules, never the rest of ASKER.md", async () => {
    const log = path.join(dir, "args.json"), bin = path.join(dir, "claude-check");
    fs.writeFileSync(bin, `#!/usr/bin/env node\nrequire("fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), asker: process.env.RINGMASTER_ASKER }));\nconsole.log(JSON.stringify({ type: "result", is_error: false, result: "Good as it is", total_cost_usd: 0.1 }));\n`, { mode: 0o755 });
    const got = await asker.checkDraft({ chat: "c", draft: "d" }, { call: (a: Any) => asker.callReview(p, a, { bin, previews: path.join(dir, "pv"), harness: "" }) });
    expect(got).toMatchObject({ good: true, cost: 0.1 });
    const { args, asker: guarded } = JSON.parse(fs.readFileSync(log, "utf8")), of = (f: string) => args[args.indexOf(f) + 1];
    expect(guarded).toBe("1");
    expect(of("--tools")).toBe("Read,Grep,Glob");
    expect(of("--settings")).toBe(asker.SETTINGS);
    expect(of("--model")).toBe("opus");
    expect(args).not.toContain("--resume");
    expect(args).not.toContain("--append-system-prompt-file");
    expect(of("--system-prompt")).toMatch(/Good as it is[\s\S]*## How you answer[\s\S]*Most answers end without buttons[\s\S]*## Never act/);
    expect(of("--system-prompt")).not.toContain("## Sorting a task");
  });
  it("reads a yes, a list, and takes nothing else for a yes", async () => {
    for (const t of ["Good as it is", "**Good as it is.**", "I read both files.\n\n`Good as it is`"]) expect(asker.readCheck(t)).toEqual({ good: true });
    expect(asker.readCheck("What is wrong:\n\n- The lamp is steel (lamp.md)\n2. It is sold out (shop.md)")).toEqual({ found: "- The lamp is steel (lamp.md)\n2. It is sold out (shop.md)" });
    expect(asker.readCheck("- The lamp is steel (lamp.md)\n\nGood as it is")).toHaveProperty("found");
    for (const t of ["", "You've hit your limit · resets 3pm", "Good as it is, except the price"]) expect(asker.readCheck(t)).toHaveProperty("error");
    expect(await asker.checkDraft({ chat: "c", draft: "d" }, { call: async () => ({ ok: false, text: "Good as it is", stopped: "time", error: "timed out" }) })).toEqual({ error: "timed out", cost: 0, ms: 0 });
  });
});

describe("an answer that offers options", () => {
  const read = (f: string) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const saved = () => read(p.questionAnswers)?.Q2, doing = () => read(path.join(dir, "states", p.name, "asker/stream/Q2.json"))?.text;
  const OPTS = "Options:\na. Task: Build the brass lamp\nb. Task: Build the steel lamp", DRAFT = `Two lamps fit.\n\n${OPTS}`, NEW = "Only the brass one fits.\n\nOptions:\na. Task: Build the brass lamp";
  const NOT = "Opus couldn't check this answer, so it offers no options. Ask again for them.";
  const GOOD = { ok: true, text: "Good as it is", cost: 0.1, ms: 5000 }, BAD = { ok: true, text: "- The steel lamp is sold out (shop.md)", cost: 0.1, ms: 5000 };
  /** Q2 answered with `replies` in turn, its check saying `says` (a function runs while the check is out). */
  const turn = async (replies: string[], says: Any = GOOD, job: object = {}, more: object = {}) => {
    const calls: Any[] = [], checks: Any[] = [], started: Any[] = [], log: string[] = [], left = [...replies];
    let ids = 0;
    const text = await asker.answer(p, { id: "Q2", thread: "Q2", text: "Which lamp?", ...job }, {
      call: async (a: Any) => { calls.push(a); const t = left.length > 1 ? left.shift()! : left[0]; return t ? { ok: true, text: t, session: a.resume ?? a.session } : { ok: false, text: "", error: "boom" }; },
      check: async (a: Any) => { checks.push(a); return typeof says === "function" ? says() : says; },
      confirm: async () => ({ ok: true, text: "Asks: yes" }), start: (a: Any) => { started.push(a); return { run: { state: "running" } }; },
      sleep: async () => {}, uuid: () => `s${++ids}`, elsewhere: async () => ({ text: "", sent: null }), log: (l: string) => log.push(l), ...more });
    return { text, calls, checks, started, log };
  };
  const asks = (over: object = {}) => fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q2", at: "2026-12-02T10:00:00.000Z", text: "Which lamp?", designer: true, ...over }]));
  beforeEach(() => asks());

  it("is read once by a new Opus session, and saved only after, as it was", async () => {
    let before: Any;
    const r = await turn([`${DRAFT}\nIdea name: Lamps | Two fit\nKind: other`], () => { before = [saved(), doing()]; return GOOD; });
    expect(before).toEqual([undefined, "Opus is checking this answer"]);
    expect(r.calls).toHaveLength(1);
    expect(r.checks).toHaveLength(1);
    expect(r.checks[0]).toMatchObject({ session: "s2", model: "opus" });
    expect(r.checks[0].prompt).toBe(`<chat>\nWhich lamp?\n</chat>\n\n<draft>\n${DRAFT}\n</draft>`);
    expect(saved()).toMatchObject({ text: DRAFT, name: "Lamps", stand: "Two fit", session: "s1" });
    expect(doing()).toBeUndefined();
  });
  it("with findings is written again once, in the helper's own session, and not read a second time", async () => {
    const r = await turn([`${DRAFT}\nKind: other`, `${NEW}\nKind: other`], BAD);
    expect(r.checks).toHaveLength(1);
    expect(r.calls).toHaveLength(2);
    expect(r.calls[1].resume).toBe("s1");
    expect(r.calls[1].prompt).toContain("- The steel lamp is sold out (shop.md)");
    expect(r.calls[1].prompt).not.toContain("asked for this check");
    expect(saved().text).toBe(NEW);
  });
  it("in an Opus or a Codex chat, too, is read by a new session", async () => {
    for (const job of [{ brainstorm: true }, { chatModel: "opus" }, { featurePick: { agent: "codex", model: "gpt-6.3-astra", effort: "medium" } }]) {
      const r = await turn([DRAFT], GOOD, job);
      expect(r.checks).toMatchObject([{ session: "s2", model: "opus" }]);
      expect(r.checks[0]).not.toHaveProperty("resume");
      fs.rmSync(p.questionAnswers); fs.rmSync(asker.sessionsFile(p));
    }
  });
  it("keeps the draft's words and buttons out of every file the board reads until the check ends", async () => {
    let seen = "";
    await turn([DRAFT, NEW], () => {
      for (const f of [p.questionAnswers, path.join(dir, "states", p.name, "asker/stream/Q2.json"), asker.tasksFile(p), asker.asksFile(p)]) if (fs.existsSync(f)) seen += fs.readFileSync(f, "utf8");
      return BAD;
    });
    expect(seen).toContain("Opus is checking this answer");
    expect(seen).not.toMatch(/lamp/i);
  });
  it("makes its task once, from the final answer", async () => {
    const task = (t: string) => `${DRAFT}\n\nMake a task: ${t}\nKind: other`;
    let mid: Any;
    const r = await turn([task("Build both lamps"), task("Build the brass lamp")], () => { mid = asker.pendingTasks(p); return BAD; });
    expect(mid).toEqual([]);
    expect(r.checks[0].prompt).toContain("Make a task: Build both lamps");
    expect(asker.pendingTasks(p).map((t: Any) => t.text)).toEqual(["Build the brass lamp"]);
    expect(saved().text).toBe(`${DRAFT}\n\nAdded to your To do: Build the brass lamp`);
    // one the final answer leaves out isn't made
    fs.rmSync(asker.tasksFile(p));
    await turn([task("Build both lamps"), NEW], BAD);
    expect(asker.pendingTasks(p)).toEqual([]);
  });
  it("starts its prototype once, from the final answer", async () => {
    const start = (t: string) => `${DRAFT}\n\nStart a prototype: ${t}\nKind: other`;
    const r = await turn([start("Both lamps"), start("The brass lamp")], BAD);
    expect(r.started.map(s => s.title)).toEqual(["The brass lamp"]);
    expect(saved().text).not.toContain("Both lamps");
    expect((await turn([start("Both lamps"), NEW], BAD)).started).toEqual([]);
  });
  it("asks the PM once, and what the PM said is there for the check", async () => {
    const reply = () => { asker.replyAsk(p, "The brass one is paid for."); };
    const r = await turn(["Ask the PM: which is paid for?", DRAFT, NEW], BAD, {}, { sleep: async () => reply() });
    expect(asker.asks(p).map((a: Any) => a.kind)).toEqual(["ask", "reply"]);
    expect(r.checks).toHaveLength(1);
    expect(r.checks[0].prompt).toContain("The brass one is paid for.");
    expect(saved().text).toBe(NEW);
    // an ask in the answer written again is the question's one ask; its answer isn't read twice
    fs.rmSync(asker.asksFile(p));
    const late = await turn([DRAFT, "Ask the PM: which is paid for?", NEW], BAD, {}, { sleep: async () => reply() });
    expect(asker.asks(p).map((a: Any) => a.kind)).toEqual(["ask", "reply"]);
    expect(late.checks).toHaveLength(1);
    expect(saved().text).toBe(NEW);
  });
  it("that couldn't be checked shows without its buttons, and says so", async () => {
    for (const says of [{ ok: false, text: "", error: "overloaded" }, { ok: false, text: "- half", stopped: "time", error: "timed out" }, { ok: false, text: "", stopped: "cap", error: "stopped at its cap" },
      { ok: false, text: "", error: "You've hit your limit · resets 3pm" }, { ok: true, text: "You've hit your limit · resets 3pm" }]) {
      const r = await turn([DRAFT], says);
      expect([r.checks.length, r.calls.length]).toEqual([1, 1]);
      expect(saved().text).toBe(`Two lamps fit.\n\n${NOT}`);
      fs.rmSync(p.questionAnswers);
    }
  });
  it("that was found wrong and couldn't be written again shows without its buttons, and says so", async () => {
    await turn([DRAFT, ""], BAD);
    expect(saved().text).toBe("Two lamps fit.\n\nOpus found something wrong in this answer and it couldn't be written again, so it offers no options. Ask again for them.");
    // nor does what it asked for happen; one that only couldn't be checked still makes the task the designer asked for
    const asked = `${DRAFT}\n\nMake a task: Build both lamps\nKind: other`, start = `${DRAFT}\n\nStart a prototype: Both lamps\nKind: other`;
    await turn([asked, ""], BAD);
    expect(asker.pendingTasks(p)).toEqual([]);
    expect(saved().text).toMatch(/Ask again for them\. Nothing was made or started from it\.$/);
    expect((await turn([start, ""], BAD)).started).toEqual([]);
    await turn([asked], { ok: false, text: "", error: "overloaded" });
    expect(asker.pendingTasks(p)).toHaveLength(1);
    expect(saved().text).toBe(`Two lamps fit.\n\n${NOT}\n\nAdded to your To do: Build both lamps`);
  });
  it("in two blocks leaves neither when it couldn't be checked", async () => {
    await turn([`Two lamps fit.\n\n${OPTS}\n\nOr the shade.\n\nOptions:\na. Task: Build the shade`], { ok: false, text: "", error: "overloaded" });
    expect(saved().text).toBe(`Two lamps fit.\n\nOr the shade.\n\n${NOT}`);
  });
  it("under a build guide is read, and the guide keeps its place when it couldn't be", async () => {
    asks({ brainstorm: true });
    const guide = "Here it is.\n\nBuild guide: The lamp\n**Goal**: a lamp.\n\nOptions:\na. Study: Compare lamps";
    expect((await turn([guide])).checks).toHaveLength(1);
    expect(saved().text).toContain("a. Study: Compare lamps");
    await turn([guide], { ok: false, text: "", error: "overloaded" });
    const a = saved();
    expect(a.text).not.toContain("Options:");
    expect(a.text.slice(a.guide.from, a.guide.to)).toBe("**The lamp**\n\n**Goal**: a lamp.");
  });
  it("stops saying it is being checked once the check ends, also while a Codex chat, which streams nothing, writes it again", async () => {
    const seen: Any[] = [], left = [DRAFT, NEW];
    await turn([], BAD, { featurePick: { agent: "codex", model: "gpt-6.3-astra", effort: "medium" } }, { call: async (a: Any) => { seen.push(doing()); return { ok: true, text: left.shift(), session: a.resume ?? a.session }; } });
    expect(seen).toEqual([undefined, ""]);
    expect(saved().text).toBe(NEW);
  });
  it("in a guide written again for its length, a second start line comes off too, and one prototype is started", async () => {
    asks({ brainstorm: true });
    const guide = (words: string, title: string) => `Here.\n\nBuild guide: The lamp\n${words}\n\nStart a prototype: ${title}\nKind: other`;
    const r = await turn([guide("x".repeat(5000), "A lamp"), guide("**Goal**: a lamp.", "A lamp, again")]);
    expect(r.calls).toHaveLength(2);
    expect(r.started.map(s => s.title)).toEqual(["A lamp"]);
    expect(saved().text).not.toContain("Start a prototype:");
    expect(saved().text.slice(saved().guide.from, saved().guide.to)).toBe("**The lamp**\n\n**Goal**: a lamp.");
  });
  it("in a chat removed meanwhile leaves no answer and no task; a run started again after a restart makes one", async () => {
    const draft = `${DRAFT}\n\nMake a task: Build the lamp\nKind: other`;
    const cut = turn([draft], () => { throw new Error("killed"); });
    await expect(cut).rejects.toThrow("killed");
    expect([saved(), asker.pendingTasks(p)]).toEqual([undefined, []]);
    await turn([draft], GOOD, { retry: 1 });
    expect(asker.pendingTasks(p)).toHaveLength(1);
    fs.rmSync(p.questionAnswers); fs.rmSync(asker.tasksFile(p));
    const r = await turn([draft, draft], () => { fs.writeFileSync(path.join(p.data, "dropped.jsonl"), `${JSON.stringify({ id: "Q2", at: "2026-12-02T10:05:00.000Z" })}\n`); return BAD; });
    expect([r.text, saved(), asker.pendingTasks(p), doing()]).toEqual(["", undefined, [], undefined]);
  });

  it("isn't read when it offers none, or is a side thread's, a Make's or a build guide", async () => {
    expect((await turn(["The brass one."])).checks).toEqual([]);
    expect((await turn(["The brass one.\n\nOptions:\na. Leave it as it is"])).checks).toEqual([]);
    fs.writeFileSync(path.join(p.data, "ideas.json"), JSON.stringify({ Q1: { sides: [{ id: "Q2", line: "a lamp", turns: [] }] } }));
    expect(await turn([DRAFT], GOOD, { side: "Q1" })).toMatchObject({ text: DRAFT, checks: [] });
    expect(await turn(["The brass one.\n\nHave Opus check: it"], GOOD, { side: "Q1" })).toMatchObject({ text: "The brass one.", checks: [] });
    asks({ makeTask: "" });
    expect((await turn([DRAFT])).checks).toEqual([]);
    asks({ brainstorm: true });
    expect((await turn(["Here it is.\n\nBuild guide: The lamp\n**Goal**: a lamp."])).checks).toEqual([]);
    expect(saved().guide.title).toBe("The lamp");
  });
  it("the designer asked to have checked is, options or not, and says what Opus found", async () => {
    const line = "The brass one.\n\nHave Opus check: that it fits\nIdea name: Lamps | Brass\nKind: other";
    let r = await turn([line]);
    expect(r.checks[0].prompt).toMatch(/<draft>\nThe brass one\.\n<\/draft>\n\nThe designer asked for this check: that it fits$/);
    expect(saved()).toMatchObject({ text: "The brass one.\n\nOpus read this and found nothing to change.", name: "Lamps" });
    r = await turn([line, "Opus found that the steel one is sold out, so: the brass one."], BAD);
    expect(r.calls[1].prompt).toContain("They asked for this check, so do say in a sentence what Opus found.");
    expect(saved().text).toBe("Opus found that the steel one is sold out, so: the brass one.");
    await turn([line], { ok: false, text: "", error: "overloaded" });
    expect(saved().text).toBe("The brass one.\n\nOpus couldn't check this answer, so take it with care. Ask again to have it checked.");
    // with a prototype beside it, in either order, both lines come off
    r = await turn(["Yes.\n\nHave Opus check: it\nStart a prototype: A lamp\nKind: other"]);
    expect([r.checks.length, r.started.length]).toEqual([1, 1]);
    expect(saved().text).toMatch(/^Yes\.\n\nOpus read this and found nothing to change\.\n\nI've started a prototype/);
    // a guide keeps its place in the answer
    asks({ brainstorm: true });
    await turn(["Here.\n\nBuild guide: The lamp\n**Goal**: a lamp.\n\nHave Opus check: the guide\nKind: other"]);
    const a = saved();
    expect(a.text.slice(a.guide.from, a.guide.to)).toContain("**Goal**: a lamp.");
    expect(a.text).toMatch(/^Opus read this and found nothing to change\./);
  });
});
