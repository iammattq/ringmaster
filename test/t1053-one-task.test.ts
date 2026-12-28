// T1053: an Ideas chat makes one card of a kind for each thing the designer says. The server's rule (core/board/questions.mjs
// addMake, through the board's action), over a scratch project of made-up ideas; the buttons' markup is in
// board-question-actions.test.ts, two real tabs in a browser, on the PC.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Any = any;
const TWO = "Two ways.\n\nOptions:\na. Study: how fast the kites climb\nb. Study: which colours read at dusk\nc. Task: kites land on the pier";
const ONE = "One thing is open.\n\nOptions:\na. Study: how fast the kites climb\nb. Leave it";

describe("a chat makes one of each kind until the designer's next message (T1053)", () => {
  let dir: string, root: string, mod: typeof import("../core/board/actions.mjs"), qmod: typeof import("../core/board/questions.mjs"), p: Any;
  const file = (f: string) => path.join(root, ".ringmaster", f);
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(file(f)), { recursive: true }); fs.writeFileSync(file(f), JSON.stringify(v)); };
  const have = (f: string): Any[] => (fs.existsSync(file(f)) ? JSON.parse(fs.readFileSync(file(f), "utf8")) : []);
  const answer = (id: string, text: string) => put("question-answers.json", { ...(fs.existsSync(file("question-answers.json")) ? have("question-answers.json") : {}), [id]: { at: new Date().toISOString(), text } });
  const press = (a: object) => mod.apply(root, { kind: "question", ...a } as Any);
  const make = (kind: string, option?: string, from = "Q1") => press({ [`make${kind}`]: from, ...(option ? { option } : {}) });
  /** The newest turn's answer: a card's words, or the chat's reply. Then the board looks, as it does before each state. */
  const settle = (text: string) => { answer(have("questions.json").at(-1)!.id, text); qmod.settleIdeas(p); };
  const chat = () => qmod.questionsFor(p)[0] as Any;
  const say = (text: string, reply = "All right.") => { expect(press({ followUp: "Q1", text })).toBe(""); settle(reply); };
  const start = (reply = "They could.") => { press({ text: "Could the kites land?", brainstorm: true }); answer("Q1", reply); };
  const ids = (f: string) => have(f).map(c => c.id);

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1053-"));
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    mod = await import("../core/board/actions.mjs");
    qmod = await import("../core/board/questions.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(dir, "proj-"));
    put("config.json", { name: "proj" });
    mod.setAskerStarter(() => {});
    vi.stubEnv("RINGMASTER_ASKER", "");
    p = (await import("../core/paths.mjs")).projectPaths(root);
  });
  afterEach(() => mod.setAskerStarter(null));

  it("two presses with no message between make one card, the second is told which; after a new message a second is made", () => {
    start();
    expect(make("Task")).toBe("");
    expect(chat().writingTask).toBeTruthy();
    expect(make("Task")).toBe("Q1's task is being written"); // another tab, while it's written
    settle("Kites land on the pier.");
    const [first] = ids("next.json"), turns = have("questions.json").length;
    expect(chat()).toMatchObject({ madeSince: { task: first }, tasks: [first] });
    expect(chat().writingTask).toBeUndefined();
    for (let i = 0; i < 2; i++) expect(make("Task")).toBe(`Q1 already made task ${first}: write a new message in the chat to make another`);
    expect(have("questions.json")).toHaveLength(turns);
    expect(ids("next.json")).toEqual([first]);
    say("And at night?");
    expect(chat().madeSince).toBeUndefined();
    expect(make("Task")).toBe("");
    settle("Kites glow at night.");
    expect(ids("next.json")).toHaveLength(2);
    expect(chat().madeSince).toEqual({ task: ids("next.json")[1] });
  });
  it("the other kinds stay, each once", () => {
    vi.stubEnv("RINGMASTER_ASKER", "off"); // a study is a card with the chat's agent off alone (T1042)
    start();
    make("Task"); settle("Kites land on the pier.");
    expect(make("Study")).toBe(""); settle("Study: how they land.");
    expect(make("Idea")).toBe(""); settle("Kites with tails.");
    const [task, study] = ids("next.json"), [idea] = ids("todo.json");
    expect(chat().madeSince).toEqual({ task, study, idea });
    expect(make("Study")).toMatch(new RegExp(`^Q1 already made study ${study}:`));
    expect(make("Idea")).toMatch(new RegExp(`^Q1 already made idea ${idea}:`));
  });
  it("one answered whose card isn't on the board yet is still being written", () => {
    vi.stubEnv("RINGMASTER_ASKER", "off"); // a study is a card with the chat's agent off alone (T1042)
    start(TWO);
    make("Task"); answer(have("questions.json").at(-1)!.id, "Kites land on the pier."); // (the board hasn't looked since)
    expect(make("Task")).toBe("Q1's task is being written");
    make("Study", "Study: how fast the kites climb"); answer(have("questions.json").at(-1)!.id, "Study: how fast.");
    expect(make("Study", "Study: how fast the kites climb")).toBe("Option a of Q1 is being made");
    qmod.settleIdeas(p);
    expect(ids("next.json")).toHaveLength(2);
  });
  it("two different options of one answer each make their card once; the button then makes no third", () => {
    vi.stubEnv("RINGMASTER_ASKER", "off"); // a study is a card with the chat's agent off alone (T1042)
    start(TWO);
    const [a, b] = ["Study: how fast the kites climb", "Study: which colours read at dusk"];
    expect(make("Study", a)).toBe(""); settle(a);
    expect(make("Study", b)).toBe(""); settle(b);
    const [one, two] = ids("next.json");
    expect(chat().madeSince).toEqual({ study: two });
    expect(make("Study", a)).toBe(`Option a of Q1 is already made into study ${one}`);
    expect(make("Study", b)).toBe(`Option b of Q1 is already made into study ${two}`);
    expect(make("Study")).toMatch(new RegExp(`^Q1 already made study ${two}:`));
    expect(ids("next.json")).toEqual([one, two]);
  });
  it("an answer's only option of a kind is what its button made; one of several isn't", () => {
    vi.stubEnv("RINGMASTER_ASKER", "off"); // a study is a card with the chat's agent off alone (T1042)
    start(ONE);
    make("Study");
    expect(chat().picks).toMatchObject([{ on: "Q1", option: "Study: how fast the kites climb", make: "study", writing: true }]);
    settle("Study: how fast the kites climb");
    const [study] = ids("next.json");
    expect(chat().picks).toMatchObject([{ on: "Q1", option: "Study: how fast the kites climb", make: "study", card: study }]);
    expect(make("Study", "Study: how fast the kites climb")).toBe(`Option a of Q1 is already made into study ${study}`);
    say("And the colours?", TWO);
    const last = have("questions.json").at(-1)!.id;
    expect(make("Study", undefined, last)).toBe(""); settle("Study: kites");
    expect(chat().picks).toHaveLength(1); // the first answer's alone
    expect(make("Study", "Study: which colours read at dusk", last)).toBe("");
  });
  it("a failed Make can be pressed again", () => {
    start();
    make("Task"); settle("");
    expect(have("questions.json").at(-1)).toHaveProperty("failed");
    expect(chat().madeSince).toBeUndefined();
    expect(make("Task")).toBe("");
  });
  const OPTION = "Study: how fast the kites climb";
  it.each<[string, "Task" | "Study" | "Idea", (id: string) => unknown, string?]>([
    ["a task the designer moved back to To do", "Task", id => mod.apply(root, { kind: "unqueue", id } as Any)],
    ["a task moved back and dropped", "Task", id => mod.apply(root, { kind: "unqueue", id } as Any) || mod.apply(root, { kind: "drop", id } as Any)],
    ["a task the PM took off the queue", "Task", id => { put("unqueued.json", have("next.json").filter(c => c.id === id).map(c => ({ ...c, unqueued: { why: "a copy", at: "t" } }))); put("next.json", have("next.json").filter(c => c.id !== id)); return ""; }],
    ["an idea dropped", "Idea", id => mod.apply(root, { kind: "drop", id } as Any)],
    ["an option's study taken off", "Study", id => mod.apply(root, { kind: "unqueue", id } as Any), OPTION],
  ])("one whose card is gone can be pressed again: %s", (_, kind, off, option) => {
    if (kind === "Study") vi.stubEnv("RINGMASTER_ASKER", "off"); // a study is a card with the chat's agent off alone (T1042)
    start(ONE);
    expect(make(kind, option)).toBe(""); settle("Study: kites land on the pier.");
    const id = chat().madeSince[kind.toLowerCase()];
    expect(make(kind, option)).not.toBe("");
    expect(off(id)).toBe("");
    expect(chat().madeSince).toBeUndefined();
    expect(chat().picks).toBeUndefined();
    expect(make(kind, option)).toBe("");
  });
  it("a card taken, under its own number or another, finished or closed still stands, by the number it has now", () => {
    start();
    make("Task"); settle("Kites land on the pier.");
    const [id] = ids("next.json"), [card] = have("next.json");
    put("next.json", []);
    for (const taken of [card, { ...card, id: "T900", was: id }, { ...card, finished: { by: "merge", at: "t" } }, { ...card, closed: { why: "done by the PM", at: "t" } }]) {
      put("taken.json", [taken]);
      expect(chat().madeSince).toEqual({ task: taken.id });
      expect(make("Task")).toContain(`already made task ${taken.id}`);
    }
  });
  it("an idea started has left To do, but wasn't dropped: it still stands", () => {
    fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({ projects: [root] })); // (its bell is its own, as a project with a PM has it)
    start();
    make("Idea"); settle("Kites land on the pier.");
    const id = chat().madeSince.idea;
    expect(mod.apply(root, { kind: "start", id } as Any)).toBe("");
    expect(ids("todo.json")).not.toContain(id);
    expect(chat().madeSince).toEqual({ idea: id });
    expect(make("Idea")).toContain(`Q1 already made idea ${id}`);
  });
  it("a plain question that became a chat makes another after that message, and then no copy", () => {
    press({ text: "Could the kites land?" }); answer("Q1", "They could.");
    make("Task"); settle("Kites land on the pier.");
    const [first] = ids("next.json");
    expect(make("Task")).toBe(`Q1 is already task ${first}`);
    expect(chat().madeSince).toBeUndefined();
    say("And at night?");
    expect(chat()).toMatchObject({ brainstorm: true, task: first });
    expect(make("Task")).toBe(""); settle("Kites glow at night.");
    expect(make("Task")).toContain(`already made task ${ids("next.json")[1]}`);
    expect(ids("next.json")).toHaveLength(2);
  });
});
