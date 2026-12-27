// T646: an answer's option says what it does ("Task:", "Study:", "Idea:") and picking it makes that card in one press,
// through the thread's own Make (the option's words go to the asker's Make prompt); a plain option stays a reply. The
// pick rides on the Make turn (`option`, `on`): a follow-up would leave the thread waiting, and Make refuses a waiting
// thread. The row shows the card being written, then "Made into task T…", never pressable twice.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { actionOf } from "../core/board/options.mjs";
import { coveredBy } from "../core/choices.mjs";
import { apply as applyTo } from "../board/src/apply.mjs";
import { AnswerLetters, AnswerOptions, OptionList, optionAct } from "../board/src/options";
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import { QuestionThread, ReplyBox, actsOf } from "../board/src/ly1/QuestionThread";

/** Every element under a node, components called (the reply box, which holds hooks, left out), depth first. */
function walk(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) { node.forEach(n => walk(n, out)); return out; }
  if (!isValidElement(node)) return out;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === ReplyBox) return out;
  if (typeof el.type === "function") return walk((el.type as (p: unknown) => ReactNode)(el.props), out);
  out.push(el);
  walk(el.props.children, out);
  return out;
}
const pressables = (node: ReactNode) => walk(node).filter(e => typeof (e.props as { onClick?: unknown }).onClick === "function") as ReactElement<{ onClick: () => void; "aria-label"?: string; disabled?: boolean }>[];

const OPTS = ["Task: Rewrite T370 to match the spec's step 7; leave T371 as is", "Study: Compare the two layouts on a phone", "Idea: A dark map theme", "Keep both as they are"];
const ANSWER = "Two ways.\n\nOptions:\na. " + OPTS[0] + "\nb. " + OPTS[1] + "\nc. " + OPTS[2] + "\nd. " + OPTS[3];

describe("an option's action (actionOf)", () => {
  it("reads Task:, Study: and Idea: in any case, bold or not; the words follow", () => {
    expect(actionOf(OPTS[0])).toEqual({ kind: "task", words: "Rewrite T370 to match the spec's step 7; leave T371 as is" });
    expect(actionOf("study:  what the PC costs")).toEqual({ kind: "study", words: "what the PC costs" });
    expect(actionOf("**Idea:** a dark map")).toEqual({ kind: "idea", words: "a dark map" });
    expect(actionOf("IDEA: x")).toEqual({ kind: "idea", words: "x" });
  });
  it("anything else is a reply: no prefix, a prefix with nothing after it, a word that only starts with one", () => {
    for (const o of ["Keep both as they are", "Task:", "Tasks: two of them", "Make the task", "A task: maybe", "Taskbar: bigger"])
      expect(actionOf(o).kind, o).toBeNull();
  });
  it("the board's optionAct keeps the old Make the task option (T429) as a task with no picked words", () => {
    expect(optionAct("Make the task now.")).toEqual({ kind: "task", words: "Make the task now." });
    expect(optionAct(OPTS[1])).toEqual({ kind: "study", words: "Compare the two layouts on a phone", option: OPTS[1] });
  });
});

describe("the answer's rows (T646)", () => {
  const mk = () => ({ task: vi.fn(), study: vi.fn(), idea: vi.fn() });
  it("an action row says its action before its words and presses its kind's Make with the option, in one press", () => {
    const make = mk(), respond = vi.fn();
    const el = createElement(AnswerOptions, { options: OPTS, respond, acts: { make } });
    const h = renderToStaticMarkup(el);
    expect(h).toMatch(/data-option-row="a"[^>]*data-makes="task"/);
    expect(h).toMatch(/data-option-row="b"[^>]*data-makes="study"/);
    expect(h).toMatch(/data-option-row="c"[^>]*data-makes="idea"/);
    expect(h).toContain('aria-label="Make a task (option a): Rewrite T370 to match the spec&#x27;s step 7; leave T371 as is"');
    expect(h).toContain('aria-label="Make a study (option b): Compare the two layouts on a phone"');
    expect(h).toContain('aria-label="Save for later (option c): A dark map theme"');
    // the prefix is the label, not repeated in the words
    expect(h).not.toContain(">Task: Rewrite");
    expect(h).toMatch(/Make a task<\/span><span[^>]*>Rewrite T370/);
    // the plain one is under Reply with, after the actions
    expect(h.indexOf('data-option-row="c"')).toBeLessThan(h.indexOf("data-reply-options"));
    expect(h.indexOf("data-reply-options")).toBeLessThan(h.indexOf('data-option-row="d"'));
    const rows = pressables(el);
    rows[0].props.onClick(); rows[1].props.onClick(); rows[2].props.onClick(); rows[3].props.onClick();
    expect(make.task).toHaveBeenCalledWith(OPTS[0]);
    expect(make.study).toHaveBeenCalledWith(OPTS[1]);
    expect(make.idea).toHaveBeenCalledWith(OPTS[2]);
    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith("d. " + OPTS[3]);
  });
  it("picked: being written, then made; never a button again (no second card on a double press)", () => {
    const make = mk();
    const writing = createElement(AnswerOptions, { options: OPTS, respond: () => {}, acts: { make }, picks: [{ on: "Q1", option: OPTS[0], make: "task", at: "t", writing: true }] });
    expect(renderToStaticMarkup(writing)).toMatch(/data-option-row="a"[^>]*data-pick="writing"/);
    expect(renderToStaticMarkup(writing)).toContain("Writing the task…");
    expect(pressables(writing).some(b => /option a/.test(b.props["aria-label"] ?? ""))).toBe(false);
    const made = createElement(AnswerOptions, { options: OPTS, respond: () => {}, acts: { make }, picks: [{ on: "Q1", option: OPTS[0], make: "task", at: "t", card: "T12" }] });
    const h = renderToStaticMarkup(made);
    expect(h).toMatch(/data-option-row="a"[^>]*data-picked="true"[^>]*data-pick="T12"/);
    expect(h).toContain("Made into task T12");
    expect(pressables(made).some(b => /option a/.test(b.props["aria-label"] ?? ""))).toBe(false);
    expect(make.task).not.toHaveBeenCalled();
  });
  it("while its kind is written (any kind, in a brainstorm) the row is off", () => {
    const h = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, respond: () => {}, acts: { make: mk(), writing: "task" } }));
    expect(h).toMatch(/aria-label="Make a task \(option a\)[^"]*" disabled=""/);
    expect(h).not.toMatch(/aria-label="Make a study \(option b\)[^"]*" disabled=""/);
    const b = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, respond: () => {}, acts: { make: mk(), writing: "task", one: true } }));
    expect(b).toMatch(/aria-label="Make a study \(option b\)[^"]*" disabled=""/);
  });
  it("an older answer's list is read only: each action's noun muted, a made one says what it made", () => {
    const h = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, picks: [{ on: "Q1", option: OPTS[1], make: "study", at: "t", card: "T13" }] }));
    expect(h).not.toContain("<button");
    expect(h).toMatch(/data-option-makes="task"[^>]*>.*Task<\/span>/);
    expect(h).toContain("Made into study T13");
  });
  it("the foot's letters: an action's chip presses its Make with the option, named for it; the plain one replies", () => {
    const make = mk(), respond = vi.fn();
    const el = createElement(AnswerLetters, { options: OPTS, respond, acts: { make } });
    const h = renderToStaticMarkup(el);
    expect(h).toMatch(/data-letter="b" data-letter-makes="study"/);
    expect(h).toContain('aria-label="Make a study (option b): Compare the two layouts on a phone"');
    const chips = pressables(el);
    chips[1].props.onClick();
    expect(make.study).toHaveBeenCalledWith(OPTS[1]);
    chips[3].props.onClick();
    expect(respond).toHaveBeenCalledWith("d. " + OPTS[3]);
  });
  it("a decide's list (no acts) is untouched: its options are its whole text", () => {
    const h = renderToStaticMarkup(createElement(OptionList, { options: ["Task: x y", "Keep"], onPick: () => {} }));
    expect(h).toContain('aria-label="Option a: Task: x y"');
    // the row shows the whole text, prefix and all, with no action label
    expect(h).toMatch(/<span class="type-body-sm[^"]*">Task: x y<\/span>/);
    expect(h).not.toContain("data-option-makes");
    expect(h).not.toMatch(/Make a task|Writing the/);
  });
});

describe("routing to the thread's Makes (T646)", () => {
  const noop = () => {};
  it("an Ask's foot: Task:, Study: and Idea: press Make a task, Make a study and Save for later with the option", () => {
    const makeTask = vi.fn(), makeStudy = vi.fn(), makeIdea = vi.fn();
    const q = { id: "Q65", at: "t", text: "T370?", answer: { at: "t", text: ANSWER } } as never;
    const el = createElement(QuestionActions, { q, onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea, makeTask, makeStudy, respond: async () => true });
    const chips = pressables(el).filter(b => (b.props as Record<string, unknown>)["data-letter-makes"]);
    chips.forEach(c => c.props.onClick());
    expect(makeTask).toHaveBeenCalledWith(OPTS[0]);
    expect(makeStudy).toHaveBeenCalledWith(OPTS[1]);
    expect(makeIdea).toHaveBeenCalledWith(OPTS[2]);
  });
  it("the thread: a brainstorm makes from its last answer, given the option; its picks show on the answer they were picked on", () => {
    const task = vi.fn();
    const q = { id: "Q60", brainstorm: true, at: "t", text: "hunt?", answer: { at: "t", text: "x" }, thread: [{ id: "Q61", followUp: "Q60", at: "t", text: "y", answer: { at: "t", text: ANSWER } }] } as never;
    actsOf(q, { task })!.make.task!(OPTS[0]);
    expect(task).toHaveBeenCalledWith("Q61", OPTS[0]);
    const made = { ...(q as object), picks: [{ on: "Q61", option: OPTS[0], make: "task", at: "t", card: "T9" }] } as never;
    const h = renderToStaticMarkup(createElement(QuestionThread, { q: made, respond: noop, make: { task } }));
    expect(h).toContain("Made into task T9");
  });
  it("the optimistic state: the pick shows being written at once, and a second press is refused", () => {
    const s = { questions: [{ id: "Q1", at: "t", text: "T370?", answer: { at: "t", text: ANSWER } }], ids: { last: { Q: 1 } } };
    const r = applyTo(s, { kind: "question", makeTask: "Q1", option: OPTS[0] }, "2026-12-12T12:00:00Z") as { state: { questions: Array<Record<string, unknown>> } };
    expect(r.state.questions[0].picks).toEqual([{ on: "Q1", option: OPTS[0], make: "task", at: "2026-12-12T12:00:00Z", writing: true }]);
    expect(applyTo(r.state, { kind: "question", makeTask: "Q1", option: OPTS[0] })).toEqual({ error: "Q1's task is being written" });
  });
});

describe("the server's Make from a picked option (T646)", () => {
  let dir: string, root: string, data: string;
  let mod: typeof import("../core/board/actions.mjs");
  let qmod: typeof import("../core/board/questions.mjs");
  let jobs: Array<{ text: string; full?: string }>;
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const answer = (id: string, text: string) => { const f = path.join(data, "question-answers.json"); put(f, { ...(fs.existsSync(f) ? read(f) : {}), [id]: { at: new Date().toISOString(), text } }); };
  const questions = () => read(path.join(data, "questions.json")) as Array<Record<string, unknown>>;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t646-"));
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    mod = await import("../core/board/actions.mjs");
    qmod = await import("../core/board/questions.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(dir, "proj-"));
    data = path.join(root, ".ringmaster");
    put(path.join(data, "config.json"), { name: "proj" });
    jobs = [];
    mod.setAskerStarter((_p: unknown, job: { text: string }) => { jobs.push(job); });
    vi.stubEnv("RINGMASTER_ASKER", "");
  });
  afterEach(() => mod.setAskerStarter(null));

  it("makes exactly one task from the option's words, linked, shown on the answer; a second press is refused", async () => {
    mod.apply(root, { kind: "question", text: "T370 or T371?" });
    answer("Q1", ANSWER);
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: OPTS[0] })).toBe("");
    const turn = questions().at(-1)!;
    expect(turn).toMatchObject({ makeTask: "Q1", option: OPTS[0], on: "Q1" });
    expect(jobs.at(-1)!.text).toContain(`write one task from option a of your last answer, which the designer picked ("Rewrite T370 to match the spec's step 7; leave T371 as is")`);
    // the double press
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: OPTS[0] })).toBe("Q1's task is being written");
    const { projectPaths } = await import("../core/paths.mjs");
    const p = projectPaths(root);
    expect(qmod.questionsFor(p)[0].picks).toEqual([{ on: "Q1", option: OPTS[0], make: "task", at: turn.at, writing: true }]);
    answer(String(turn.id), "Rewrite T370 to match the spec's step 7; leave T371 as is.");
    qmod.settleIdeas(p);
    expect(read(path.join(data, "next.json")).map((t: { text: string }) => t.text)).toEqual(["Rewrite T370 to match the spec's step 7; leave T371 as is."]);
    const q1 = qmod.questionsFor(p)[0];
    expect(q1.task).toMatch(/^T\d+$/);
    expect(q1.picks).toEqual([{ on: "Q1", option: OPTS[0], make: "task", at: turn.at, card: q1.task }]);
  });
  it("a study from a Study: option, and an option not in the answer is refused", async () => {
    mod.apply(root, { kind: "question", text: "layouts?" });
    answer("Q1", ANSWER);
    // with the chat's agent off a study is a card, as before T1042 (test/t1042-discovery.test.ts has the worker's)
    vi.stubEnv("RINGMASTER_ASKER", "off");
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1", option: "Study: something else" })).toBe("That option isn't one of Q1's");
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1", option: OPTS[1] })).toBe("");
    const { projectPaths } = await import("../core/paths.mjs");
    expect(fs.readFileSync(mod.bellFile(projectPaths(root)), "utf8")).toContain('write one study from option b of your last answer, which the designer picked (\\"Compare the two layouts on a phone\\")');
  });
  it("a brainstorm's option is picked on the answer it came from", () => {
    mod.apply(root, { kind: "question", text: "the hunt", brainstorm: true });
    answer("Q1", "First thoughts.");
    mod.apply(root, { kind: "question", text: "and?", followUp: "Q1" });
    answer("Q2", ANSWER);
    expect(mod.apply(root, { kind: "question", makeIdea: "Q2", option: OPTS[2] })).toBe("");
    expect(questions().at(-1)).toMatchObject({ makeIdea: "Q1", from: "Q2", option: OPTS[2], on: "Q2" });
    expect(jobs.at(-1)!.text).toContain('option c of your answer that begins "Two ways.');
  });
  it("an option already made on that answer is refused by the server (a second tab, a stale page); another option still makes", async () => {
    mod.apply(root, { kind: "question", text: "the hunt", brainstorm: true });
    answer("Q1", ANSWER);
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: OPTS[0] })).toBe("");
    answer(String(questions().at(-1)!.id), "Rewrite T370 to match the spec's step 7; leave T371 as is.");
    const { projectPaths } = await import("../core/paths.mjs");
    const p = projectPaths(root);
    qmod.settleIdeas(p);
    const card = qmod.questionsFor(p)[0].picks?.[0]?.card;
    expect(card).toMatch(/^T\d+$/);
    const n = questions().length;
    // a brainstorm makes any number of cards, but never the same option twice
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: OPTS[0] })).toBe(`Option a of Q1 is already made into task ${card}`);
    expect(questions()).toHaveLength(n);
    vi.stubEnv("RINGMASTER_ASKER", "off");
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1", option: OPTS[1] })).toBe("");
  });
  it("the Stop guard counts the pick as the designer's answer to the choice", () => {
    const choice = { id: "Q1", refs: ["Q1"], at: "2026-12-12T10:00:00Z", options: OPTS };
    expect(coveredBy(choice, {}, [{ id: "Q2", at: "2026-12-12T10:05:00Z", text: "Make a task from Q1", makeTask: "Q1", option: OPTS[0], on: "Q1" }])).toEqual({ by: "designer", item: "Q2" });
    expect(coveredBy(choice, {}, [{ id: "Q2", at: "2026-12-12T10:05:00Z", text: "Make a task from Q1", makeTask: "Q1" }])).toBeNull();
  });
});
