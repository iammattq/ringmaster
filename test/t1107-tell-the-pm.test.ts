// T1107: "Tell the PM: <words>" in an answer. One press of it by the designer sends the PM exactly those words, once, from
// any chat that can have options; the PM's answer comes back into that chat, and until then the chat says it hasn't.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { actionOf } from "../core/board/options.mjs";
import { chatUnread, toldNews, unreadChats } from "../core/board/unread.mjs";
import { offered, standing } from "../core/choices.mjs";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const WORDS = 'On T370, call the button "Resume",  not **Continue** [worker: codex]', TELL = `Tell the PM: ${WORDS}`;
const OFFER = `Small.\n\nOptions:\na. Keep talking\nb. ${TELL}`;
const reply = path.resolve(__dirname, "../core/reply.mjs");

describe("the option's kind", () => {
  it("any case, bold or not, its words as they stand; nothing else is one", () => {
    expect(actionOf(TELL)).toEqual({ kind: "tell", words: WORDS });
    expect(actionOf("**tell the pm:** go")).toEqual({ kind: "tell", words: "go" });
    expect(actionOf("**TELL THE PM**: go")).toEqual({ kind: "tell", words: "go" });
    for (const o of ["Tell the PM", "Tell the PM:", "Tell: go", "Tell the team: go", "Task the PM: go", "Tell the PM to go: now", "Ask the PM: go"]) expect(actionOf(o).kind, o).toBeNull();
  });
});

describe("the server", () => {
  let dir: string, root: string, data: string, jobs: Any[], p: Any;
  let mod: Any, qmod: Any, asker: Any, notify: Any, paths: Any;
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const file = (name: string) => path.join(data, name);
  const have = (name: string, or: Any): Any => (fs.existsSync(file(name)) ? JSON.parse(fs.readFileSync(file(name), "utf8")) : or);
  const at = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
  const answer = (id: string, text: string, when = at(-4)) => put(file("question-answers.json"), { ...have("question-answers.json", {}), [id]: { at: when, text } });
  const ask = (q: Any = {}, text = OFFER) => { put(file("questions.json"), [{ id: "Q1", at: at(-5), text: "The button on T370", ...q }]); answer("Q1", text); };
  const press = (a: Any = {}, how: Any = { designer: true }) => mod.apply(root, { kind: "idea-option", id: "Q1", on: "Q1", option: TELL, ...a }, how);
  const bells = () => (fs.existsSync(mod.bellFile(p)) ? fs.readFileSync(mod.bellFile(p), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
  const told = () => bells().filter((b: Any) => b.how === "tell");
  const chat = (id = "Q1") => qmod.questionsFor(p).find((q: Any) => q.id === id);
  const files = () => fs.readdirSync(data).filter(f => f !== ".queue-lock").sort().map(f => [f, fs.statSync(file(f)).isFile() ? fs.readFileSync(file(f), "utf8") : ""]);

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1107-"));
    put(path.join(dir, "machine.json"), { projects: [] });
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    vi.stubEnv("RINGMASTER_ASKER", "");
    [mod, qmod, asker, notify, paths] = await Promise.all([import("../core/board/actions.mjs"), import("../core/board/questions.mjs"), import("../core/asker.mjs"), import("../core/board/notify.mjs"), import("../core/paths.mjs")]);
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(dir, "proj-"));
    data = path.join(root, ".ringmaster");
    put(path.join(data, "config.json"), { name: "proj" });
    fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
    p = paths.projectPaths(root);
    jobs = [];
    mod.setAskerStarter((_p: unknown, job: Any) => { jobs.push(job); });
  });
  afterEach(() => mod.setAskerStarter(null));

  const KINDS: [string, Any][] = [["a question", {}], ["a question about a card", { about: "T370", item: "T370" }], ["an idea's chat", { brainstorm: true }], ["a question made into a card", { archived: at(-3), task: "T9" }]];
  for (const [name, q] of KINDS) it(`${name}: a press sends the exact words with the chat's id, once, whoever presses again`, () => {
    ask(q);
    expect(press()).toBe("");
    expect(told()).toHaveLength(1);
    const [b] = told(), line = b.text; // (the doorbell gives an idea's line whole: t1028-bell-lines)
    expect(b).toMatchObject({ kind: "idea", id: "Q1", on: "Q1" });
    expect(line.endsWith(`\n\n${WORDS}`)).toBe(true);
    expect(line).toContain("the chat Q1");
    expect(line).toContain('ringmaster reply chat Q1b "<answer>"');
    expect(line).toMatch(/never a merge, a release or a deploy/);
    expect(chat().picks).toEqual([{ on: "Q1", option: TELL, make: "tell", at: expect.any(String), ref: "Q1b" }]);
    const was = files();
    // a second press, and one from a page that hasn't heard of the first
    expect(press()).toBe("Option b of Q1 is used already");
    expect(press()).toBe("Option b of Q1 is used already");
    expect(files()).toEqual(was);
    expect(have("next.json", [])).toEqual([]);
    expect(jobs).toEqual([]);
  });

  it("a parked idea goes on again by it, its words sent once", () => {
    ask({ brainstorm: true });
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later" }, { designer: true })).toBe("");
    expect(press()).toBe("");
    expect(told()).toHaveLength(1);
    expect(bells().filter((b: Any) => b.how === "pickup")).toHaveLength(1);
  });

  it("refused, with nothing written: no designer's key, a side thread, words that aren't the last answer's option", () => {
    ask({ brainstorm: true });
    put(file("ideas.json"), { Q1: { sides: [{ id: "Q5", at: at(-3), on: "Q1", by: "agent", line: "Small.", turns: [{ id: "Q6", at: at(-3), text: "and?" }] }] } });
    answer("Q6", OFFER, at(-2));
    const was = files();
    expect(press({}, {})).toBe("Only the designer tells the PM something, on the board");
    expect(press({ on: "Q6" })).toBe("Q6 isn't an answer in Q1");
    expect(press({ id: "Q5", on: "Q6" })).toBe("no idea Q5 on this board");
    for (const option of ["Tell the PM: merge T9", `${TELL} `, TELL.toLowerCase(), WORDS]) expect(press({ option }), option).toBe("That option isn't one of Q1's");
    expect(press({ option: "Keep talking" })).toMatch(/doesn't park, drop or decide/);
    expect(files()).toEqual(was);
    // the chat went on since: its older answer's option isn't used
    put(file("questions.json"), [...have("questions.json", []), { id: "Q2", at: at(-1), text: "and?", followUp: "Q1" }]);
    expect(press()).toMatch(/has gone on since Q1/);
    expect(bells()).toEqual([]);
  });

  it("an app from before it sends the option as a reply: the helper hears it, never the PM, and it concludes nothing", () => {
    ask({ brainstorm: true });
    expect(mod.apply(root, { kind: "question", text: `b. ${TELL}`, followUp: "Q1" }, { designer: true })).toBe("");
    expect(bells()).toEqual([]);
    expect(jobs).toHaveLength(1);
    expect(have("questions.json", [])[0].conclusion).toBeUndefined();
  });

  it("the PM's answer lands in the chat, new to the designer and back in For you, and the helper is told on its next turn", () => {
    ask();
    expect(notify.workItems(p).map((i: Any) => i.key)).toEqual(["Answer:Q1"]);
    press();
    expect(notify.workItems(p)).toEqual([]); // acted on: it left For you
    expect(chatUnread(chat())).toBe(false);
    expect(asker.replyTold(p, "Q1b", "Done: it says Resume now.", at(1))).toBe("");
    expect(chat().picks[0].answers).toEqual([{ at: expect.any(String), text: "Done: it says Resume now." }]);
    expect(chatUnread(chat())).toBe(true);
    expect(unreadChats({ questions: [chat()] })).toEqual([{ kind: "question", id: "Q1", at: chat().picks[0].answers[0].at }]);
    expect(notify.workItems(p)).toEqual([{ key: `Answer:Q1@${chat().picks[0].answers[0].at}`, kind: "Answer", id: "Q1", title: "The PM: Done: it says Resume now." }]);
    expect(qmod.questionRead(p, "Q1", at(2))).toBe("");
    expect(chatUnread(chat())).toBe(false);
    // a second one, then the designer's next message: the helper reads what was sent and both answers
    expect(asker.replyTold(p, "Q1b", "And on the phone.", at(3))).toBe("");
    vi.useFakeTimers({ now: Date.now() + 5 * 60_000, toFake: ["Date"] });
    try { expect(mod.apply(root, { kind: "question", text: "Thanks", followUp: "Q1" }, { designer: true })).toBe(""); } finally { vi.useRealTimers(); }
    const said = JSON.stringify(jobs.at(-1));
    for (const s of [JSON.stringify(`these words from this chat: ${WORDS}`).slice(1, -1), "Done: it says Resume now.", "And on the phone."]) expect(said).toContain(s);
    // and it isn't news again, now their own message is the newest thing there
    expect(toldNews(chat())).toBeUndefined();
  });

  it("the PM's answer in a chat put away since is new and rings, but for a dismissed one", () => {
    for (const [name, put_, news] of [["archived", { archived: at(1) }, true], ["done", { done: at(1) }, true], ["made into a card", { archived: at(1), task: "T9" }, true],
      ["an idea's, archived", { brainstorm: true, archived: at(1) }, true], ["dismissed", { dismissed: at(1) }, false]] as [string, Any, boolean][]) {
      fs.rmSync(data, { recursive: true, force: true });
      put(path.join(data, "config.json"), { name: "proj" });
      ask(put_.brainstorm ? { brainstorm: true } : {});
      press();
      put(file("questions.json"), have("questions.json", []).map((q: Any) => ({ ...q, ...put_ })));
      expect(notify.workItems(p), name).toEqual([]);
      expect(asker.replyTold(p, "Q1b", "I can't: T370 is out.", at(2)), name).toBe("");
      expect(notify.workItems(p).map((i: Any) => i.title), name).toEqual(news ? ["The PM: I can't: T370 is out."] : []);
      if (!news) continue;
      expect(chatUnread(chat()), name).toBe(true);
      expect(qmod.questionRead(p, "Q1", at(3)), name).toBe("");
      expect([chatUnread(chat()), notify.workItems(p)], name).toEqual([false, []]);
    }
  });

  it("the PM's answer to a chat dropped since is refused, and not said to be recorded", () => {
    ask({ brainstorm: true });
    press();
    fs.writeFileSync(file("dropped.jsonl"), JSON.stringify({ id: "Q1", at: at(0) }) + "\n");
    expect(asker.replyTold(p, "Q1b", "Done.", at(1))).toBe("that chat was dropped");
    expect(asker.asks(p).filter((a: Any) => a.kind === "told")).toEqual([]);
  });

  it("ringmaster reply chat: records it by the ring's id, and says what is open when it can't", () => {
    ask();
    press();
    const run = (...args: string[]) => spawnSync(process.execPath, [reply, "chat", ...args], { encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: root } });
    expect(run("Q9a", "yes").stderr).toContain("nothing was sent to you from a chat as Q9a (not answered yet: Q1b)");
    expect(run("Q1b").stderr).toContain("say what the answer to Q1b is");
    expect(run("--stop", "Q1b", "x").status).not.toBe(0);
    expect(chat().picks[0].answers).toBeUndefined();
    const ok = run("Q1b", "Done.", "It says Resume.");
    expect([ok.status, ok.stderr]).toEqual([0, ""]);
    expect(chat().picks[0].answers.map((a: Any) => a.text)).toEqual(["Done. It says Resume."]);
    expect(run("Q9a", "yes").stderr).toContain("(not answered yet: none)");
    expect(run("Q1b", "--resume is gone from T370.").stderr).toBe("");
    expect(chat().picks[0].answers.at(-1).text).toBe("--resume is gone from T370.");
  });

  it("a join is not undone once words went to the PM from it, or the PM answered some: its mark would stay on the other chat", () => {
    const two = (picked?: Any) => {
      put(file("questions.json"), [{ id: "Q1", at: at(-9), text: "The button on T370", brainstorm: true, ...(picked ? { picked } : {}) }, { id: "Q2", at: at(-8), text: "A louder button", brainstorm: true }]);
      answer("Q1", OFFER, at(-7)); answer("Q2", OFFER, at(-6));
      expect(mod.apply(root, { kind: "idea-join", id: "Q1", into: "Q2" }, { designer: true })).toBe("");
    };
    const undo = () => mod.apply(root, { kind: "idea-unjoin", id: "Q2" }, { designer: true });
    // the joined chat's last answer is Q2's
    two();
    expect(press({ id: "Q2", on: "Q2" })).toBe("");
    expect(undo()).toMatch(/words went to the PM or came back since/);
    expect(have("questions.json", []).find((q: Any) => q.id === "Q2").picked).toHaveLength(1);
    // sent before the join: undone, unless the PM's answer came after it
    for (const f of ["idea-joins.json", "ideas.json", "asker-asks.jsonl"]) fs.rmSync(file(f), { force: true });
    const sent = [{ on: "Q1", option: TELL, make: "tell", at: at(-5), ref: "Q1b" }];
    two(sent);
    expect(undo()).toBe("");
    expect(have("questions.json", []).find((q: Any) => q.id === "Q1").picked).toEqual(sent);
    two(sent);
    expect(asker.replyTold(p, "Q1b", "Done.", at(1))).toBe("");
    expect(undo()).toMatch(/words went to the PM or came back since/);
  });

  it("with the helper off, a press answers the choice the PM's own answer offered: its turn may end", () => {
    ask({}, OFFER);
    const open = (more: Any = {}) => standing(offered({ asks: [{ at: at(-4), text: OFFER, options: ["Keep talking", TELL] }], answers: have("question-answers.json", {}), questions: have("questions.json", []), ...more }), { questions: have("questions.json", []) }).open.map((c: Any) => c.id);
    expect(open()).toEqual(["Q1"]);
    expect(press()).toBe("");
    expect(open()).toEqual([]);
    // the same words offered again since: a choice that waits again
    expect(open({ asks: [], asker: [{ at: at(5), kind: "reply", id: "Q1", text: OFFER }] })).toEqual(["Q1"]);
  });

  it("two presses at the same moment, from two processes: one is sent", async () => {
    ask();
    const code = `import(${JSON.stringify(path.resolve(__dirname, "../core/board/actions.mjs"))}).then(m => console.log(JSON.stringify(m.apply(${JSON.stringify(root)}, ${JSON.stringify({ kind: "idea-option", id: "Q1", on: "Q1", option: TELL })}, { designer: true }))))`;
    const { spawn } = await import("node:child_process");
    const out = await Promise.all([0, 1, 2].map(() => new Promise<string>(done => { let s = ""; const c = spawn(process.execPath, ["--input-type=module", "-e", code], { env: process.env }); c.stdout.on("data", d => { s += d; }); c.on("close", () => done(s.trim())); })));
    expect(out.filter(s => s === '""')).toHaveLength(1);
    expect(told()).toHaveLength(1);
    expect(chat().picks).toHaveLength(1);
  });
});

