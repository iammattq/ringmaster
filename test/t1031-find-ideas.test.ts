// @vitest-environment jsdom
// T1031: finding chats. One unread list by one rule (core/board/unread.mjs), the designer's own titles, search through
// messages, ideas joined and taken apart again, and where-is questions answered with a link.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { apply } from "../board/src/apply.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { More } from "../board/src/ly1/shape/IdeaChat";
import { opensAt } from "../board/src/ly1/shape/Highlights";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";
import { cardChats, cardRead, cardsSaying, readsFile } from "../core/card-chat.mjs";
import { find, holds, searchable, snippet, tokensOf } from "../core/board/find.mjs";
import { addFollowUp, questionRead, questionsFor } from "../core/board/questions.mjs";
import { ideasOf } from "../core/board/ideas.mjs";
import { workItems } from "../core/board/notify.mjs";
import { RENAME_ON_BOARD, apply as press, setAskerStarter } from "../core/board/actions.mjs";
import { dropVerdict, giveTitle, giveVerdict, markOf, adoptMark } from "../core/board/idea-extras.mjs";
import { readState } from "../core/board/state.mjs";
import { projectPaths, stateFor } from "../core/paths.mjs";
import { joinPress, unjoinPress, workersPage, JOIN_ON_BOARD } from "../core/board/actions.mjs";
import { splitIdeas } from "../core/board/idea-join.mjs";
import { runsFile, setWorkStarter, startWork } from "../core/discovery.mjs";
import { askDrop, dropWords } from "../core/board/idea-drop.mjs";
import { sweepDrops } from "../core/board/idea-delete.mjs";
import { JoinLine, JoinPicker, joinable } from "../board/src/ly1/shape/JoinPicker";
import { movesOf } from "../board/src/ly1/shape/ideaMoves";
import { pickedIdea } from "../board/src/ly1/shape/Shape";
import { messagesOf } from "../board/src/ly1/QuestionThread";
import { answer, closingOf, summarize, KIND_ASK } from "../core/asker.mjs";
import { whereOn } from "../core/board/where.mjs";
import { FoundLink } from "../board/src/ly1/shape/IdeaChat";
import { UNREAD_FROM, chatUnread, unreadChats } from "../core/board/unread.mjs";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const from = Date.parse(UNREAD_FROM), at = (min: number) => new Date(from + min * 60_000).toISOString(), NOW = from + 600 * 60_000;
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** A project's data folder with `files` in it (by name, JSON or JSON lines), and the paths the code asks for. */
function project(files: Record<string, Any> = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "t1031-"));
  dirs.push(data);
  const p: Any = { name: "t1031", data, project: data, questions: `${data}/questions.json`, questionAnswers: `${data}/question-answers.json`, ids: `${data}/board-ids.json`,
    todo: `${data}/todo.json`, next: `${data}/next.json`, taken: `${data}/taken.json`, queue: `${data}/decisions.json`, answers: `${data}/decisions-answers.json`, watch: `${data}/watch.json`, dismissed: `${data}/dismissed.json`, bell: `${data}/bell.jsonl`, config: `${data}/config.json` };
  for (const [name, v] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(`${data}/${name}`), { recursive: true });
    fs.writeFileSync(`${data}/${name}`, name.endsWith(".jsonl") ? v.map((l: Any) => JSON.stringify(l) + "\n").join("") : JSON.stringify(v));
  }
  return p;
}
const json = (p: Any, name: string) => JSON.parse(fs.readFileSync(`${p.data}/${name}`, "utf8"));
const put = (p: Any, name: string, v: Any) => fs.writeFileSync(`${p.data}/${name}`, JSON.stringify(v));
const talk = (id: string, text: string, more: Any = {}) => ({ id, at: at(-600), text, brainstorm: true, ...more });
/** The state's parts the unread list is made from, as the board reads them. */
const stateOf = (p: Any): Any => {
  const questions = questionsFor(p, NOW), { ideas } = ideasOf({ questions, todo: [], next: [], taken: [], queue: {}, answers: {}, progress: {}, completed: { lines: [], releases: [] }, marks: fs.existsSync(`${p.data}/ideas.json`) ? json(p, "ideas.json") : {}, questionsFrom: at(-10_000) } as Any, NOW);
  return { questions, ideas, cardChats: cardChats(p), project: { name: "t1031" } };
};
const unread = (p: Any) => unreadChats(stateOf(p)).map((n: Any) => `${n.kind} ${n.id}`).sort();

const four = () => project({
  "questions.json": [talk("Q1", "A lamp that folds"), talk("Q2", "A quieter fan"), { id: "Q3", at: at(1), text: "How wide is the shelf?" }],
  "question-answers.json": { Q1: { at: at(5), text: "It folds twice." }, Q2: { at: at(6), text: "Slower blades." }, Q3: { at: at(7), text: "60 cm." } },
  "ideas.json": { Q2: { parked: { at: at(2) } } },
  "taken.json": [{ id: "T12", text: "Paint the shelf\nmore", at: at(0) }],
  "card-chats/T12.jsonl": [{ at: at(3), from: "you", text: "Which paint?" }, { at: at(8), from: "host", text: "Matt white.\nTwo coats." }],
});

describe("one unread rule", () => {
  it("an answer in an Active idea, a Parked one, a question and a card's chat are each unread, and each goes once read", () => {
    const p = four();
    expect(unread(p)).toEqual(["card T12", "idea Q1", "idea Q2", "question Q3"]);
    for (const id of ["Q1", "Q2", "Q3"]) expect(questionRead(p, id, at(20))).toBe("");
    expect(cardRead(p, "T12", at(20))).toBe("");
    expect(unread(p)).toEqual([]);
    // a second device reads the same files
    expect(json(p, "card-reads.json")).toEqual({ T12: at(20) });
  });
  it("the notifications ask the same rule: what is listed is what they announce, each new answer once", () => {
    const p = four(), keys = () => workItems(p).filter((i: Any) => i.kind === "Answer").map((i: Any) => i.key);
    expect(keys()).toEqual(["Answer:Q1", "Answer:Q2", "Answer:Q3", `Answer:T12@${at(8)}`]);
    cardRead(p, "T12", at(20)); for (const id of ["Q2", "Q3"]) questionRead(p, id, at(20));
    expect(keys()).toEqual(["Answer:Q1", "Answer:Q3"]); // (a question's answer still waits in For you once opened: T1048)
  });
  it("what was there before the rule stays read: a Parked idea's and a card's older answers", () => {
    const p = project({ "questions.json": [talk("Q2", "A quieter fan")], "question-answers.json": { Q2: { at: at(-60), text: "Slower." } }, "ideas.json": { Q2: { parked: { at: at(-30) } } }, "card-chats/T12.jsonl": [{ at: at(-60), from: "host", text: "Done." }] });
    expect(unread(p)).toEqual([]);
    // an Active one had its dot before, and keeps it
    put(p, "ideas.json", {});
    expect(unread(p)).toEqual(["idea Q2"]);
  });
  it("a worker's page is new until the chat is opened, one the designer stopped isn't", () => {
    const run = (more: Any) => ({ id: "W1", state: "done", endedAt: at(9), ...more }), q = (more: Any) => ({ id: "Q1", at: at(0), text: "x", answer: { at: at(1), text: "On it." }, read: at(2), work: [run({})], ...more });
    expect(chatUnread(q({}))).toBe(true);
    expect(chatUnread(q({ read: at(10) }))).toBe(false);
    expect(chatUnread(q({ work: [run({ state: "stopped", pressed: true })] }))).toBe(false);
    expect(chatUnread(q({ work: [run({ state: "stopped" })] }))).toBe(true);
  });
  it("what was seen stays seen when the designer writes on, and the answer to that is new", () => {
    const p = four(), page = (q: Any) => ({ ...q, work: [{ id: "W1", state: "done", endedAt: at(9) }] }), q1 = () => page(questionsFor(p, NOW).find((q: Any) => q.id === "Q1"));
    expect(chatUnread(q1())).toBe(true);
    questionRead(p, "Q1", at(20));
    expect(addFollowUp(p, { last: { Q: 3 } }, "Q1", "And three times?", at(21))).toMatchObject({ q: { followUp: "Q1" } });
    expect(chatUnread(q1())).toBe(false);
    const id = json(p, "questions.json").at(-1).id;
    put(p, "question-answers.json", { ...json(p, "question-answers.json"), [id]: { at: at(25), text: "No." } });
    expect(chatUnread(q1())).toBe(true);
  });
  it("a card renamed since shows its old chat's answer under the number it has, once, until that is opened", () => {
    const p = four();
    put(p, "taken.json", [{ id: "T40", was: "T12", text: "Paint the shelf", at: at(0) }]);
    expect(unread(p).filter(x => x.startsWith("card"))).toEqual(["card T40"]);
    expect(workItems(p).filter((i: Any) => i.key.startsWith("Answer:T")).map((i: Any) => i.key)).toEqual([`Answer:T40@${at(8)}`]);
    cardRead(p, "T40", at(20));
    expect(unread(p).filter(x => x.startsWith("card"))).toEqual([]);
  });
  it("the designer's own message after an answer has read it; the next answer is unread again", () => {
    const p = four(), line = (l: Any) => fs.appendFileSync(`${p.data}/card-chats/T12.jsonl`, JSON.stringify(l) + "\n");
    line({ at: at(9), from: "you", text: "Thanks" });
    expect(cardChats(p).T12.unread).toBeUndefined();
    line({ at: at(10), from: "host", text: "Any time." });
    expect(cardChats(p).T12).toMatchObject({ unread: true, title: "Paint the shelf", said: "Any time." });
    expect(fs.existsSync(readsFile(p))).toBe(false);
  });
});

/** Pages discovery workers made in chats, as their record keeps them. */
const pages = (p: Any, ...runs: Any[]) => put(p, path.basename(runsFile(p)), { runs: runs.map((r, i) => ({ id: `W${i + 1}`, ask: `Q1#${i}`, kind: "research", title: "Hinges", name: `h${i}`, round: 1, state: "done", at: at(1), startedAt: at(1), ...r })) });
describe("a worker's page in a chat that was put away", () => {
  const told = (p: Any) => workItems(p).filter((i: Any) => i.key.includes("@W")).map((i: Any) => i.id);
  const asked = (more: Any) => project({ "questions.json": [{ id: "Q1", at: at(1), text: "How wide is the shelf?", read: at(6), ...more }], "question-answers.json": { Q1: { at: at(5), text: "60 cm." } } });

  it("Study, then Task, then the page: it is unread in the list, the dot and the notification, and opening the chat reads it", () => {
    for (const made of [{ task: "T5" }, { idea: "T5" }, { study: "T5" }]) {
      const p = asked({ archived: at(10), ...made });
      pages(p, { idea: "Q1", endedAt: at(20) });
      expect(unread(p)).toEqual(["idea Q1"]);
      expect(stateOf(p).ideas.find((i: Any) => i.id === "Q1").unread).toBe(true);
      expect(told(p)).toEqual(["Q1"]);
      const page = apply(stateOf(p), { kind: "question-read", id: "Q1" } as Any, at(30)) as Any;
      expect(unreadChats(page.state)).toEqual([]);
      expect(questionRead(p, "Q1", at(30))).toBe("");
      expect([unread(p), told(p)]).toEqual([[], []]);
    }
  });
  it("one the designer put away had seen what came before that, not what comes after; a dismissed one says nothing", () => {
    for (const how of ["archived", "done", "unarchived"]) {
      const p = asked({ [how]: at(10) });
      pages(p, { idea: "Q1", endedAt: at(8) });
      expect([how, told(p)]).toEqual([how, []]);
      pages(p, { idea: "Q1", endedAt: at(20) });
      expect([how, told(p)]).toEqual([how, ["Q1"]]);
    }
    const p = asked({ dismissed: at(10) });
    pages(p, { idea: "Q1", endedAt: at(20) });
    expect(told(p)).toEqual([]);
  });
});

describe("the unread list on the page", () => {
  let host: HTMLDivElement, root: Root;
  const calls: unknown[][] = [];
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
  const draw = (state: Any, over: Any = {}) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m, view: "idea", idea: undefined, pickIdea: (id: string) => calls.push(["pickIdea", id]), open: (t: Any) => calls.push(["open", t]), ...over } as unknown as ShapeValue }, createElement(IdeasList))));
  const $ = (sel: string) => host.querySelector<HTMLElement>(sel);
  const ids = () => [...host.querySelectorAll("[data-ideas=unread] [data-id]")].map(x => x.getAttribute("data-id"));

  it("the button counts them; pressed, every one is in one list, newest first, and a card opens its sheet", async () => {
    const s = stateOf(four());
    await draw(s);
    expect($("[data-unread-only]")!.textContent).toBe("Unread · 4");
    await act(async () => $("[data-unread-only]")!.click());
    expect(ids()).toEqual(["T12", "Q3", "Q2", "Q1"]);
    expect($("[data-id=T12]")!.textContent).toContain("Paint the shelf");
    expect($("[data-id=T12]")!.textContent).toContain("Matt white.");
    await act(async () => ($("[data-id=T12] [role=button], [data-id=T12] button") ?? $("[data-id=T12]"))!.click());
    expect(calls).toContainEqual(["open", { kind: "card", id: "T12" }]);
  });
  it("read, a row leaves it at once; the last one gone says so", async () => {
    let s = stateOf(four());
    await draw(s);
    await act(async () => $("[data-unread-only]")!.click());
    for (const id of ["Q1", "Q2", "Q3"]) s = (apply(s, { kind: "question-read", id } as Any, at(30)) as Any).state;
    await draw(s);
    expect(ids()).toEqual(["T12"]);
    s = (apply(s, { kind: "question-read", id: "T12" } as Any, at(30)) as Any).state;
    await draw(s);
    expect(ids()).toEqual([]);
    expect($("[data-unread-none]")!.textContent).toBe("Nothing new to read.");
  });
});

describe("Rename in the chat's menu", () => {
  let host: HTMLDivElement, root: Root;
  const sent: unknown[][] = [];
  let told: Any = { ok: true };
  beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); sent.length = 0; told = { ok: true }; });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { sent.push([name, ...a]); return Promise.resolve(told); } });
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
  const click = (sel: string) => act(async () => $(sel)!.click());
  const type = (v: string) => act(async () => { const i = $<HTMLInputElement>("[data-renaming] input")!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true })); });
  const draw = (idea: Any) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state: {}, m } as unknown as ShapeValue }, createElement(More, { idea }))));
  const idea = { id: "Q1", title: "Could the lamp fold?", name: "Folding lamp", state: "active", from: "brainstorm", cards: [] };

  it("asks for the title in the menu's place with the one it has, sends it, and closes", async () => {
    await draw(idea);
    await click("[data-chat-more]");
    await click("[data-rename]");
    expect($<HTMLInputElement>("[data-renaming] input")!.value).toBe("Folding lamp");
    expect($("[data-rename-back]")).toBeNull(); // the agent's name: nothing to give back
    await type("The travel lamp");
    await click("[data-renaming] [type=submit]");
    expect(sent).toEqual([["renameIdea", "Q1", "The travel lamp"]]);
    for (let i = 0; i < 50 && $("[data-renaming]"); i++) await act(async () => { await new Promise(r => setTimeout(r, 20)); }); // it fades out
    expect($("[data-renaming]")).toBeNull();
  });
  it("one of theirs can go back to the agent; a refusal is said, and the words stay", async () => {
    told = { ok: false, error: "The board can't be reached" };
    await draw({ ...idea, name: "The travel lamp", renamed: true });
    await click("[data-chat-more]");
    await click("[data-rename]");
    await click("[data-rename-back]");
    expect(sent).toEqual([["renameIdea", "Q1", ""]]);
    expect($("[data-renaming] [role=alert]")!.textContent).toBe("The board can't be reached");
    expect($<HTMLInputElement>("[data-renaming] input")!.value).toBe("The travel lamp");
  });
});

/** A real project the board's presses go to: `say` a message, `reply` the agent's answer to the newest. */
function board() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1031-b-")), root = path.join(dir, "find-project"), jobs: Any[] = [];
  dirs.push(dir);
  fs.mkdirSync(path.join(root, ".ringmaster"), { recursive: true });
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
  vi.stubEnv("RINGMASTER_ASKER", "");
  vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
  vi.stubEnv("CLAUDE_BIN", process.execPath);
  setAskerStarter((_p: unknown, job: Any) => jobs.push(job));
  const p = projectPaths(root), as = (designer: boolean) => (a: Any) => press(root, a as Any, { designer });
  return {
    root, p, jobs, press: as(true), byPm: as(false),
    say: (text: string, more: Any = {}) => as(true)({ kind: "question", text, brainstorm: true, ...more }),
    reply: (text: string) => answer(p, jobs.at(-1), { sleep: async () => {}, call: async (a: Any) => ({ ok: true, text, session: a.resume ?? "s1", cost: 0 }) } as Any),
    idea: (id: string): Any => (readState(root, { readOnly: true }).ideas ?? []).find((i: Any) => i.id === id),
  };
}
afterEach(() => vi.unstubAllEnvs());

describe("the designer's titles", () => {
  it("one they wrote stays over the agent's next names; where it stands is still the agent's; emptied, the agent names it again", async () => {
    const b = board();
    b.say("Could the lamp fold?");
    await b.reply("It could.\nIdea name: Folding lamp | one hinge\nKind: other");
    expect(b.idea("Q1")).toMatchObject({ name: "Folding lamp", stand: "one hinge" });
    expect(b.press({ kind: "idea-rename", id: "Q1", title: "  The travel\n lamp " })).toBe("");
    expect(b.idea("Q1")).toMatchObject({ name: "The travel lamp", renamed: true, stand: "one hinge" });
    b.press({ kind: "question", text: "And two hinges?", followUp: "Q1" });
    await b.reply("Also.\nIdea name: Two-hinge lamp | two hinges\nKind: other");
    expect(b.idea("Q1")).toMatchObject({ name: "The travel lamp", renamed: true, stand: "two hinges" });
    expect(b.press({ kind: "idea-rename", id: "Q1", title: " " })).toBe("");
    expect(b.idea("Q1")).toMatchObject({ name: "Two-hinge lamp" });
    expect(b.idea("Q1").renamed).toBeUndefined();
  });
  it("a parked idea and a plain question take one too, and keep it as they move", async () => {
    const b = board();
    b.say("Could the lamp fold?");
    await b.reply("It could.\nKind: other");
    b.say("How wide is the shelf?", { brainstorm: undefined });
    for (const id of ["Q1", "Q2"]) expect(b.press({ kind: "idea-rename", id, title: `Mine ${id}` })).toBe("");
    b.press({ kind: "idea-park", id: "Q1", how: "later" });
    expect(b.idea("Q1")).toMatchObject({ state: "parked", name: "Mine Q1" });
    b.press({ kind: "idea-pickup", id: "Q1" });
    b.press({ kind: "idea-done", id: "Q1" });
    expect(b.idea("Q1")).toMatchObject({ state: "done", name: "Mine Q1" });
    expect(b.idea("Q2").name).toBe("Mine Q2");
  });
  it("is the designer's alone, a line of 60 characters at most, on a chat there is", async () => {
    const b = board();
    b.say("Could the lamp fold?");
    expect(b.byPm({ kind: "idea-rename", id: "Q1", title: "The PM's" })).toBe(RENAME_ON_BOARD);
    expect(b.press({ kind: "idea-rename", id: "Q1", title: "x".repeat(61) })).toMatch(/at most 60 characters/);
    expect(b.press({ kind: "idea-rename", id: "Q9", title: "None" })).toMatch(/no chat Q9/);
    expect(b.idea("Q1").name).toBeUndefined();
  });
  it("a verdict and its Change keep the title; a study that joins doesn't bring its own", () => {
    const named = (giveTitle({}, "Mine", at(1)) as Any).mark, v = (how: string, n: number): Any => ({ how, at: at(n), study: "lamp", cards: [] });
    for (const how of ["approve", "proceed", "refine", "park"]) {
      const given: Any = giveVerdict(named, v(how, 2)), again: Any = (giveTitle(given, "Newer", at(3)) as Any).mark;
      expect(given.title.text).toBe("Mine");
      expect(given.verdict.before.title).toBeUndefined();
      expect((dropVerdict(again) as Any).title.text).toBe("Newer");
    }
    const marks: Any = { Q1: named, "study:lamp": giveVerdict((giveTitle({}, "The study's", at(1)) as Any).mark, v("proceed", 5)) };
    expect((markOf(marks, "Q1", ["lamp"]) as Any).mark.title.text).toBe("Mine");
    expect((adoptMark(marks, "Q1", "study:lamp") as Any).Q1.title.text).toBe("Mine");
  });
  it("the page shows it at once, as the board will", () => {
    const s = stateOf(four()), go = (title: string) => (apply(s, { kind: "idea-rename", id: "Q1", title } as Any) as Any);
    expect(go("The lamp").state.ideas.find((i: Any) => i.id === "Q1")).toMatchObject({ name: "The lamp", renamed: true });
    expect(go("x".repeat(61)).error).toMatch(/at most 60/);
  });
});

/** A lamp idea with everything a search can match, and three more. */
const searched = (): Any => ({
  project: { name: "t1031" },
  ideas: [
    { id: "Q1", title: "Could the lamp fold?", name: "Folding lamp", state: "active", from: "brainstorm", cards: ["T12"], badge: "Talking" },
    { id: "Q3", title: "A quieter fan", state: "parked", from: "brainstorm", cards: [], reason: "after the lamp" },
    { id: "Q5", title: "How wide is the shelf?", state: "done", aside: "question", from: "brainstorm", cards: [] },
    { id: "Q12", title: "Paint", state: "done", from: "brainstorm", cards: [] },
  ],
  questions: [
    { id: "Q1", text: "Could the lamp fold?", at: at(0), answer: { at: at(1), text: "With a **brass** hinge." },
      thread: [{ id: "Q2", text: "Is brass heavy?", at: at(2), answer: { at: at(3), text: "Not a small one." } }],
      sides: [{ id: "Q9", on: "Q1", by: "answer", line: "With a brass hinge.", at: at(4), turns: [{ id: "Q9", text: "Or walnut?", at: at(4), answer: { at: at(5), text: "Walnut cracks." } }] },
        { id: "Q10", on: "Q1", by: "answer", line: "x", at: at(4), removed: true, turns: [{ id: "Q10", text: "zinc", at: at(4) }] }] },
    { id: "Q3", text: "A quieter fan", at: at(0) },
    { id: "Q5", text: "How wide is the shelf?", at: at(0), answer: { at: at(1), text: "60 cm of oak." } },
    { id: "Q12", text: "Paint", at: at(0) },
  ],
  studies: [{ name: "hinges", title: "Three hinges", note: "steel is quietest", card: "T12" }],
});
const hits = (q: string, tasks: Any[] = []) => Object.fromEntries(find(searchable(searched(), (x: string) => x.replaceAll("*", "")), q, tasks));

describe("what a search finds", () => {
  it("a word said only in a message finds its chat, at the newest message with it", () => {
    expect(hits("with")).toEqual({ Q1: { kind: "message", key: "Q1-answer", who: "agent", before: "", match: "With", after: " a brass hinge." } });
    expect(hits("BRASS").Q1).toMatchObject({ key: "Q2", who: "you", match: "brass" });
    expect(hits("oak").Q5).toMatchObject({ key: "Q5-answer" });
    expect(hits("zinc")).toEqual({}); // a side thread that was taken away
    expect(hits("nowhere")).toEqual({});
    expect(hits("  ")).toEqual({});
  });
  it("a side thread's words open at the line it is on", () => {
    expect(hits("walnut").Q1).toMatchObject({ kind: "message", key: "Q1-answer", near: "With a brass hinge.", side: "Q9", match: "Walnut" });
  });
  it("its own title needs no line; then a task, a study, a message", () => {
    expect(hits("lamp")).toEqual({ Q1: null, Q3: null });
    expect(hits("t12")).toEqual({ Q1: { kind: "task", id: "T12" } });
    expect(hits("T12", [{ id: "T12", title: "Cut the hinge" }]).Q1).toEqual({ kind: "task", id: "T12", title: "Cut the hinge" });
    expect(hits("cut", [{ id: "T12", title: "Cut the hinge" }])).toEqual({ Q1: { kind: "task", id: "T12", title: "Cut the hinge" } });
    expect(hits("steel")).toEqual({ Q1: { kind: "study", title: "Three hinges" } });
  });
  it("a number is that number alone", () => {
    expect(Object.keys(hits("Q1"))).toEqual(["Q1"]);
    expect(Object.keys(hits("12"))).toEqual(["Q1", "Q12"]);
    expect(hits("T1")).toEqual({});
    expect(hits("q2").Q1).toMatchObject({ key: "Q2" });
    expect(hits("q9").Q1).toMatchObject({ side: "Q9", who: "you" });
    expect(holds("study 60 cm", ["6"])).toBe(false);
  });
  it("words spread over one chat find it; over two chats, neither", () => {
    expect(hits("folding heavy brass").Q1).toMatchObject({ kind: "message", key: "Q2" });
    expect(hits("oak brass")).toEqual({});
  });
  it("a snippet is one line round the first match, whole words before it", () => {
    const s = snippet("The first of many words that come long before it\nand then the hinge, which is followed by quite a lot more that nobody needs to read here at all", tokensOf("hinge"));
    expect(s.before).toMatch(/^…\S.* then the $/);
    expect(s.before.length).toBeLessThan(34);
    expect(s.match).toBe("hinge");
    expect(s.after.endsWith("…")).toBe(true);
  });
});

describe("the cards' words and chats", () => {
  const cards = () => project({
    "taken.json": [{ id: "T12", text: "Paint the shelf\nin matt", at: at(0) }, { id: "T50", was: "T49", text: "Oil it", at: at(0) }],
    "card-chats/T49.jsonl": [{ at: at(1), from: "you", text: "Linseed?" }],
    "todo.json": [{ id: "T121", text: "A second shelf", at: at(0) }],
    "card-chats/T12.jsonl": [{ at: at(3), from: "you", text: "Which `paint`?" }, { at: at(8), from: "host", text: "Matt white.\nTwo coats." }, { at: at(9), from: "pm", text: "Agreed." }],
    "card-chats/T99.jsonl": [{ at: at(3), from: "you", text: "Which paint?" }],
  });
  it("finds a card by its words and its number, and a chat by its newest line; a chat with no card isn't listed", () => {
    const p = cards();
    expect(cardsSaying(p, "matt")).toEqual({ tasks: [{ id: "T12", title: "Paint the shelf" }], chats: [{ id: "T12", title: "Paint the shelf", n: 1, who: "host", before: "", match: "Matt", after: " white. Two coats." }] });
    expect(cardsSaying(p, "paint").chats).toMatchObject([{ id: "T12", n: 0, who: "you", before: "Which " }]);
    expect(cardsSaying(p, "shelf").tasks.map((t: Any) => t.id)).toEqual(["T121", "T12"]);
    expect(cardsSaying(p, "t12").tasks.map((t: Any) => t.id)).toEqual(["T12"]);
    expect(cardsSaying(p, "linseed").chats).toMatchObject([{ id: "T50", n: 0 }]); // said under its old number
    expect(cardsSaying(p, " ")).toEqual({ tasks: [], chats: [] });
  });
});

describe("the search on the page", () => {
  let host: HTMLDivElement, root: Root;
  const calls: unknown[][] = [], real = globalThis.fetch;
  let said: Any = {};
  beforeEach(() => {
    host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; said = { ok: true, tasks: [], chats: [] };
    globalThis.fetch = (async (url: string) => { calls.push(["fetch", decodeURIComponent(String(url).split("q=")[1] ?? "")]); return { ok: true, status: 200, json: async () => said }; }) as Any;
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); globalThis.fetch = real; });
  const m = new Proxy({}, { get: () => () => Promise.resolve(true) }), $ = (sel: string) => host.querySelector<HTMLElement>(sel);
  const draw = () => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state: searched(), m, view: "idea", idea: undefined, pickIdea: (id: string) => calls.push(["pickIdea", id]), open: (t: Any) => calls.push(["open", t]) } as unknown as ShapeValue }, createElement(IdeasList))));
  const type = (v: string) => act(async () => {
    const i = $("[data-ideas-search] input") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(i, v); i.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
  });
  const open = (id: string) => act(async () => ($(`[data-id=${id}] [role=button], [data-id=${id}] button`) ?? $(`[data-id=${id}]`))!.click());

  it("says what matched, and opens the chat at that message", async () => {
    await draw();
    await type("brass heavy");
    expect($("[data-id=Q1] [data-matched=message]")!.textContent).toBe("You: Is brass heavy?");
    expect($("[data-id=Q1] mark")!.textContent).toBe("brass");
    await open("Q1");
    expect(calls).toContainEqual(["pickIdea", "Q1"]);
    expect(opensAt("Q1")).toEqual({ key: "Q2", text: "brass", whole: true });
    expect(opensAt("Q3")).toBeNull();
  });
  it("a card's chat is a row of its own; nothing found says so once the cards have answered", async () => {
    said = { ok: true, tasks: [], chats: [{ id: "T40", title: "Sand it", n: 2, who: "host", before: "with ", match: "teak", after: " oil" }] };
    await draw();
    await type("teak");
    expect($("[data-ideas=tasks] [data-id=T40]")!.textContent).toContain("Answer: with teak oil");
    expect($("[data-ideas-nomatch]")).toBeNull();
    await open("T40");
    expect(calls).toContainEqual(["open", { kind: "card", id: "T40" }]);
    said = { ok: true, tasks: [], chats: [] };
    await type("teaks");
    expect($("[data-ideas-nomatch]")!.textContent).toContain("teaks");
  });
  it("the cards' search failing is said, and the page's own rows stay", async () => {
    said = { ok: false, error: "no" };
    await draw();
    await type("hinge");
    expect($("[data-id=Q1] [data-matched]")).toBeTruthy();
    expect($("[data-search-failed]")).toBeTruthy();
  });
});

describe("two ideas joined", () => {
  /** Two chats, each with an answer, a response and its answer, a kept line and a side thread; Q1 with a card in Queued. */
  const two = async () => {
    const b = board();
    b.say("Could the lamp fold?");
    await b.reply("It could, on one hinge.\nIdea name: Folding lamp | one hinge\nKind: other");
    b.say("A light for the tent");
    await b.reply("A small one.\nIdea name: Tent light | small\nKind: other");
    b.press({ kind: "question", text: "And two hinges?", followUp: "Q1" });
    await b.reply("Also.\nKind: other");
    b.press({ kind: "question", text: "How bright?", followUp: "Q2" });
    await b.reply("As a candle.\nKind: other");
    expect(b.press({ kind: "idea-keep", id: "Q1", on: "Q1", text: "on one hinge", by: "answer" })).toBe("");
    expect(b.press({ kind: "idea-keep", id: "Q2", on: "Q2", text: "A small one", by: "answer" })).toBe("");
    b.press({ kind: "idea-rename", id: "Q1", title: "The folding one" });
    return b;
  };
  const chat = (b: Any, id: string): Any => readState(b.root, { readOnly: true }).questions!.find((q: Any) => q.id === id);
  const words = (q: Any) => messagesOf(q).filter(m => m.text).map(m => m.text.split("\n")[0]);
  const files = (b: Any) => ({ questions: json(b.p, "questions.json"), answers: json(b.p, "question-answers.json"), ideas: json(b.p, "ideas.json") });
  const bells = (b: Any) => fs.readFileSync((fs.existsSync(b.p.bell) ? b.p.bell : `${stateFor(b.p.name)}/bell.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l));

  it("both chats are in the one that stays, in time order; undone and joined again, nothing is lost or doubled", async () => {
    const b = await two(), before = files(b);
    expect(b.press({ kind: "idea-join", id: "Q1", into: "Q2" })).toBe("");
    const all = ["Could the lamp fold?", "It could, on one hinge.", "A light for the tent", "A small one.", "And two hinges?", "Also.", "How bright?", "As a candle."];
    expect(b.idea("Q1")).toBeUndefined();
    expect(words(chat(b, "Q2"))).toEqual(all);
    expect(b.idea("Q2").kept.map((k: Any) => k.text).sort()).toEqual(["A small one", "on one hinge"]);
    expect(b.idea("Q2").joins).toMatchObject([{ id: "Q1", kind: "chat", by: "designer", name: "The folding one", undo: true }]);
    expect(b.idea("Q2").events.at(-1)).toMatchObject({ text: "You joined “The folding one” (Q1) to this", join: "Q1" });
    expect(readState(b.root, { readOnly: true }).joined).toEqual({ Q1: "Q2" });
    expect(bells(b).at(-1)).toMatchObject({ kind: "idea", how: "join", id: "Q2", from: "Q1" });

    expect(b.press({ kind: "idea-unjoin", id: "Q2" })).toBe("");
    expect(files(b)).toEqual(before);
    expect(json(b.p, "idea-joins.json")).toEqual([]);
    expect(b.idea("Q1").name).toBe("The folding one");

    expect(b.press({ kind: "idea-join", id: "Q1", into: "Q2" })).toBe("");
    expect(words(chat(b, "Q2"))).toEqual(all);
    const ids = json(b.p, "questions.json").map((q: Any) => q.id);
    expect(ids.sort()).toEqual(["Q1", "Q2", "Q3", "Q4"]);
  });

  it("the other way round too, where the one that stays is the older", async () => {
    const b = await two(), before = files(b);
    expect(b.press({ kind: "idea-join", id: "Q2", into: "Q1" })).toBe("");
    expect(words(chat(b, "Q1"))).toEqual(["Could the lamp fold?", "It could, on one hinge.", "A light for the tent", "A small one.", "And two hinges?", "Also.", "How bright?", "As a candle."]);
    expect(b.idea("Q1").name).toBe("The folding one");
    expect(b.press({ kind: "idea-unjoin", id: "Q1" })).toBe("");
    expect(files(b)).toEqual(before);
  });

  it("the one that stays keeps its name, though the other was named later, until its next answer", async () => {
    const b = await two(), named = json(b.p, "question-answers.json");
    put(b.p, "question-answers.json", { ...named, Q3: { ...named.Q3, name: "Two hinges", stand: "Named after the tent light was" } });
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    expect(b.idea("Q2").name).toBe("Tent light");
    await new Promise(r => setTimeout(r, 5));
    b.press({ kind: "question", text: "So one lamp?", followUp: "Q2" });
    await b.reply("One lamp.\nKind: other\nIdea name: One lamp for all | Settled");
    expect(b.idea("Q2").name).toBe("One lamp for all");
  });

  it("the next message goes on in the one that stays, and then there is no undo", async () => {
    const b = await two();
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    await new Promise(r => setTimeout(r, 5));
    expect(b.press({ kind: "question", text: "So one lamp?", followUp: "Q2" })).toBe("");
    expect(b.press({ kind: "idea-join", id: "Q2", into: "Q1" })).toMatch(/one idea already/);
    await b.reply("One lamp.\nKind: other");
    expect(words(chat(b, "Q2")).slice(-2)).toEqual(["So one lamp?", "One lamp."]);
    expect(b.idea("Q2").joins.at(-1).undo).toBeUndefined();
    expect(b.press({ kind: "idea-unjoin", id: "Q2" })).toMatch(/something new was said/);
  });

  it("the other's id leads to the one that stays, in a press, a pick and a list that lost its row", async () => {
    const b = await two(), was = readState(b.root, { readOnly: true }).ideas!;
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    const s = readState(b.root, { readOnly: true });
    expect(b.press({ kind: "idea-rename", id: "Q1", title: "One lamp" })).toBe("");
    expect(b.idea("Q2").name).toBe("One lamp");
    expect(pickedIdea("Q1", s.ideas, s.joined)?.id).toBe("Q2");
    expect(movesOf(was, s.ideas!, [], [], s.joined)).toMatchObject([{ id: "Q1", words: "joined to “Tent light”", to: "Q2" }]);
  });

  it("isn't done while one waits on its answer, with itself, or with one that isn't there; and by the board's page alone", async () => {
    const b = await two();
    expect(b.byPm({ kind: "idea-join", id: "Q1", into: "Q2" })).toBe(JOIN_ON_BOARD);
    expect(b.byPm({ kind: "idea-unjoin", id: "Q2" })).toBe(JOIN_ON_BOARD);
    expect(b.press({ kind: "idea-join", id: "Q1", into: "Q1" })).toMatch(/same idea/);
    expect(b.press({ kind: "idea-join", id: "Q1", into: "Q99" })).toMatch(/no idea Q99/);
    expect(b.press({ kind: "idea-unjoin", id: "Q1" })).toMatch(/nothing was joined/);
    b.press({ kind: "question", text: "Which colour?", followUp: "Q1" });
    expect(b.press({ kind: "idea-join", id: "Q1", into: "Q2" })).toMatch(/waiting on an answer/);
    expect(json(b.p, "questions.json").every((q: Any) => q.followUp !== "Q2" || q.id === "Q4")).toBe(true);
  });

  it("a parked one joined to an Active one is Active; an Active one brings a Done one back, and its undo ends it again", async () => {
    const b = await two();
    b.press({ kind: "idea-park", id: "Q1", how: "later" });
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    expect(b.idea("Q2").state).toBe("active");
    b.press({ kind: "idea-unjoin", id: "Q2" });
    expect([b.idea("Q1").state, b.idea("Q2").state]).toEqual(["parked", "active"]);
    b.press({ kind: "idea-pickup", id: "Q1" });
    b.press({ kind: "idea-done", id: "Q2" });
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    expect(b.idea("Q2").state).toBe("active");
    b.press({ kind: "idea-unjoin", id: "Q2" });
    expect([b.idea("Q1").state, b.idea("Q2").state]).toEqual(["active", "done"]);
  });

  it("the PM's command joins, says so in the chat, and takes a To do note and its row along", async () => {
    const b = await two();
    fs.writeFileSync(b.p.todo, JSON.stringify([{ id: "T7", text: "A hook for the lamp", at: new Date().toISOString() }]));
    expect(b.idea("T7").state).toBe("parked");
    expect(joinPress(b.p, "Q2", "T7", "pm")).toMatchObject({ turned: true, join: { from: "T7", into: "Q2", kind: "note", by: "pm" } });
    expect(b.idea("T7")).toBeUndefined();
    expect(b.idea("Q2").cards).toEqual(["T7"]);
    expect(b.idea("Q2").events.at(-1).text).toBe("The PM joined “A hook for the lamp” (T7) to this, as you asked");
    expect(unjoinPress(b.p, "Q2")).toMatchObject({ join: { from: "T7" } });
    expect(b.idea("T7").state).toBe("parked");
    expect(b.idea("Q2").cards).toEqual([]);
  });

  it("a decide goes on the idea and comes off it again", async () => {
    const b = await two();
    fs.writeFileSync(b.p.queue, JSON.stringify({ decide: [{ id: "D-shade", title: "Which shade?", what: "Pick one", options: ["Paper", "Glass"], at: new Date().toISOString() }], look: [], run: [] }));
    const on = () => readState(b.root, { readOnly: true }).itemIdea?.["D-shade"];
    expect(on()).toBeUndefined();
    expect(joinPress(b.p, "D-shade", "Q1", "pm")).toMatchObject({ join: { kind: "decide", into: "Q1" } });
    expect(on()).toBe("Q1");
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    expect(on()).toBe("Q2");
    expect(b.idea("Q2").joins.map((j: Any) => j.id)).toEqual(["D-shade", "Q1"]);
    b.press({ kind: "idea-unjoin", id: "Q2" });
    expect(on()).toBe("Q1");
    b.press({ kind: "idea-unjoin", id: "Q1" });
    expect(on()).toBeUndefined();
  });

  it("three joined come apart newest first", async () => {
    const b = await two();
    b.say("A lamp for the desk");
    await b.reply("A clamp.\nKind: other");
    const before = files(b);
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    const between = files(b);
    b.press({ kind: "idea-join", id: "Q2", into: "Q5" });
    expect(readState(b.root, { readOnly: true }).joined).toEqual({ Q1: "Q5", Q2: "Q5" });
    expect(words(chat(b, "Q5")).length).toBe(10);
    b.press({ kind: "idea-unjoin", id: "Q1" });
    expect(files(b)).toEqual(between);
    b.press({ kind: "idea-unjoin", id: "Q2" });
    expect(files(b)).toEqual(before);
  });

  it("a side thread, a guide's queue and a study go along, and come back to the chat they were on", async () => {
    const b = await two();
    put(b.p, "ideas.json", { ...json(b.p, "ideas.json"), Q1: { ...json(b.p, "ideas.json").Q1, sides: [{ id: "S1", on: "Q3", at: new Date().toISOString(), line: "Also.", by: "answer", turns: [] }], guides: [{ on: "Q3", at: new Date().toISOString(), how: "queued" }], cards: [{ id: "T3", text: "Fold it", at: new Date().toISOString() }] } });
    put(b.p, "questions.json", json(b.p, "questions.json").map((q: Any) => (q.id === "Q3" ? { ...q, task: "T3", studies: ["hinge-study"] } : q)));
    const before = files(b);
    await new Promise(r => setTimeout(r, 5));
    expect(b.press({ kind: "idea-join", id: "Q1", into: "Q2" })).toBe("");
    const m = json(b.p, "ideas.json");
    expect(m.Q1).toBeUndefined();
    expect([m.Q2.sides.map((s: Any) => s.id), m.Q2.guides.map((g: Any) => g.on), m.Q2.cards.map((c: Any) => c.id)]).toEqual([["S1"], ["Q3"], ["T3"]]);
    expect(b.idea("Q2").cards).toContain("T3");
    const joined = files(b), record = json(b.p, "idea-joins.json");
    expect(b.press({ kind: "idea-unjoin", id: "Q2" })).toBe("");
    expect(files(b)).toEqual(before);

    // stopped before its record was taken away, an undo is there to do again; so is one of a join stopped halfway
    const half = (over: Any) => { for (const [n, v] of Object.entries({ "idea-joins.json": record, "questions.json": before.questions, "ideas.json": before.ideas, ...over })) put(b.p, n, v); };
    for (const over of [{}, { "questions.json": joined.questions }]) {
      half(over);
      splitIdeas(b.p, record[0]);
      expect(files(b)).toEqual(before);
      expect(json(b.p, "idea-joins.json")).toEqual([]);
    }
  });

  it("a To do note a chat made stays on that chat", async () => {
    const b = await two();
    put(b.p, "todo.json", [{ id: "T7", text: "A hook for the lamp", at: new Date().toISOString() }]);
    put(b.p, "questions.json", json(b.p, "questions.json").map((q: Any) => (q.id === "Q1" ? { ...q, idea: "T7" } : q)));
    expect(joinPress(b.p, "T7", "Q2", "pm").error).toBe("T7 is on Q1 already: join that idea");
    expect(joinPress(b.p, "T7", "Q1", "pm").error).toBe("T7 is on Q1 already");
  });

  it("a page a worker made in the one joined takes a Refine from the one that stays", async () => {
    const b = await two(), at = new Date().toISOString();
    fs.writeFileSync(runsFile(b.p), JSON.stringify({ n: 1, runs: [{ id: "W1", idea: "Q1", ask: "Q1", kind: "research", title: "Hinges", words: "x", piece: "hinges", name: "t1031-q1-hinges", round: 1, state: "done", url: "/x", at, endedAt: at }] }));
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    setWorkStarter({ spawn: () => ({ on() {}, once() {}, unref() {} }), problem: () => "" } as never);
    try { expect(startWork(b.p, { idea: "Q2", ask: "R-1", kind: "research", title: "Hinges", words: "Wider", name: workersPage(b.p, { kind: "study-needs-work", name: "t1031-q1-hinges" })!.name })).toMatchObject({ run: { round: 2 } }); } finally { setWorkStarter(null as never); }
    expect(workersPage(b.p, { kind: "study-needs-work", name: "t1031-q1-hinges" })).toMatchObject({ idea: "Q2" });
  });

  it("a summary being written when the two are joined or taken apart isn't kept: it is of other messages", async () => {
    const b = await two(), at = (n: number) => new Date(Date.now() + n).toISOString();
    put(b.p, "questions.json", [...json(b.p, "questions.json"), ...["Q5", "Q6", "Q7"].map((id, n) => ({ id, at: at(n), text: "More", followUp: "Q2" }))]);
    put(b.p, "question-answers.json", { ...json(b.p, "question-answers.json"), ...Object.fromEntries(["Q5", "Q6", "Q7"].map((id, n) => [id, { at: at(10 + n), text: "Yes." }])) });
    const during = (what: () => void) => summarize(b.p, { id: "Q2-S", thread: "Q2", kind: "summary" } as Any, { call: async () => { what(); return { ok: true, text: JSON.stringify({ summary: "A lamp.", decisions: [], topics: [] }), cost: 0 }; } } as Any);
    const file = path.join(b.p.data, "idea-summaries.json"), had = () => (fs.existsSync(file) ? json(b.p, "idea-summaries.json").Q2 : undefined);
    await new Promise(r => setTimeout(r, 30));
    expect(await during(() => expect(b.press({ kind: "idea-join", id: "Q1", into: "Q2" })).toBe(""))).toBeNull();
    expect(had()).toBeUndefined();
    expect(await during(() => expect(b.press({ kind: "idea-unjoin", id: "Q2" })).toBe(""))).toBeNull();
    expect(had()).toBeUndefined();
    expect(await during(() => {})).toMatchObject({ summary: "A lamp." });
    expect(had()).toMatchObject({ summary: "A lamp." });
  });

  it("the page shows a join and its undo at once, as the board then does", async () => {
    const b = await two(), st = () => readState(b.root, { readOnly: true }) as Any, before = st();
    const on = (apply(before, { kind: "idea-join", id: "Q1", into: "Q2" } as never) as Any).state;
    expect(on.ideas.map((i: Any) => i.id)).not.toContain("Q1");
    expect(on.joined).toEqual({ Q1: "Q2" });
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    expect(words(on.questions.find((q: Any) => q.id === "Q2"))).toEqual(words(chat(b, "Q2")));
    expect(on.ideas.find((i: Any) => i.id === "Q2").state).toBe(b.idea("Q2").state);
    const off = (apply(st(), { kind: "idea-unjoin", id: "Q2" } as never) as Any).state;
    expect(off.ideas.find((i: Any) => i.id === "Q2").joins?.at(-1)?.undo).toBeFalsy();
  });

  const mount = async (el: Any, value: Any) => {
    const box = document.createElement("div"); document.body.append(box);
    const root = createRoot(box);
    await act(async () => root.render(createElement(ShapeContext.Provider, { value } as never, el)));
    return { box, off: async () => { await act(async () => root.unmount()); box.remove(); } };
  };
  it("the picker finds by a word or a number, one press joins, and a refusal is said in it", async () => {
    const i = (id: string, name: string, more = {}) => ({ id, name, title: name, state: "active", cards: [], events: [], ...more });
    const ideas = [i("Q1", "Folding lamp"), i("Q2", "Tent light"), i("Q3", "Desk lamp"), i("Q4", "Gone lamp", { dropped: { at: at(1) } })] as Any[];
    let told: Any = { ok: false, error: "Q2 is waiting on an answer" };
    const joinIdea = vi.fn(async () => told), done = vi.fn();
    const { box, off } = await mount(createElement(JoinPicker, { idea: ideas[0], done } as never), { state: { ideas }, m: { joinIdea } });
    const rows = () => [...box.querySelectorAll("[data-join-to]")].map(x => x.getAttribute("data-join-to"));
    expect(rows()).toEqual(["Q2", "Q3"]);
    expect([joinable(ideas[0], ideas, "desk").map((x: Any) => x.id), joinable(ideas[0], ideas, "Q2").map((x: Any) => x.id)]).toEqual([["Q3"], ["Q2"]]);
    const go = () => act(async () => { box.querySelector<HTMLButtonElement>('[data-join-to="Q2"]')!.click(); });
    await go();
    expect(joinIdea).toHaveBeenCalledWith("Q1", "Q2");
    expect(box.querySelector('[role="alert"]')!.textContent).toBe("Q2 is waiting on an answer");
    expect(done).not.toHaveBeenCalled();
    told = { ok: true };
    await go();
    expect(done).toHaveBeenCalled();
    await off();
  });

  it("the join's line has Undo while it can be taken back, and only the newest", async () => {
    const unjoinIdea = vi.fn(async () => ({ ok: true })), join = { id: "Q1", kind: "chat", at: at(1), by: "designer", undo: true };
    const line = (id: string) => ({ text: `You joined “X” (${id}) to this`, event: { at: at(1), text: "", join: id } });
    const show = (joins: Any[], id: string) => mount(createElement(JoinLine, { idea: { id: "Q2", joins }, m: line(id) } as never, "plain"), { state: {}, m: { unjoinIdea } });
    const a = await show([join], "Q1");
    await act(async () => { a.box.querySelector<HTMLButtonElement>("[data-join-undo]")!.click(); });
    expect(unjoinIdea).toHaveBeenCalledWith("Q2");
    await a.off();
    for (const [joins, id] of [[[{ ...join, undo: undefined }], "Q1"], [[{ ...join, id: "Q5", undo: undefined }, join], "Q5"]] as [Any[], string][]) {
      const b = await show(joins, id);
      expect(b.box.textContent).toBe("plain");
      await b.off();
    }
  });

  it("Drop of the one that stays names both, and deletes both", async () => {
    const b = await two();
    b.press({ kind: "idea-join", id: "Q1", into: "Q2" });
    // a decide the PM named by the joined one's number is this idea's
    put(b.p, path.basename(b.p.queue), { decide: [{ id: "D-Q1hinge", title: "One hinge?", what: "Pick", options: ["One", "Two"], at: new Date().toISOString() }], look: [], run: [] });
    expect((askDrop(b.p, readState(b.root, { readOnly: true }).ideas as never, { id: "Q2" }) as Any).list.items).toEqual(["D-Q1hinge"]);
    const { list } = askDrop(b.p, readState(b.root, { readOnly: true }).ideas as never, { id: "Q2" }) as Any;
    expect(JSON.stringify(dropWords(list))).toMatch(/“Tent light” \(Q2\) and “The folding one” \(Q1\), joined into one: both go/);
    expect(b.press({ kind: "idea-drop", id: "Q2", confirm: list.key })).toBe("");
    expect(sweepDrops(b.p)).toEqual({ waiting: false });
    const left = fs.readdirSync(b.p.data, { recursive: true }).filter((n: Any) => fs.statSync(path.join(b.p.data, n)).isFile()).map((n: Any) => fs.readFileSync(path.join(b.p.data, n), "utf8")).join("\n");
    expect(left).not.toMatch(/hinge|folding one|tent|candle/i);
    expect(readState(b.root, { readOnly: true }).ideas).toEqual([]);
  });
});

describe("a join by the command and a press on the board, at once", () => {
  /** Runs `fn` while the queue's lock can't be had: a `flock` that says so at once. */
  const held = (b: Any, fn: () => void) => {
    const bin = path.join(path.dirname(b.root), "bin"), was = process.env.PATH;
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "flock"), "#!/bin/sh\nexit 75\n", { mode: 0o755 });
    process.env.PATH = `${bin}:${was}`;
    try { fn(); } finally { process.env.PATH = was; }
  };
  const FILES = ["questions.json", "ideas.json"];

  it("each press that writes a chat or an idea's mark waits for the join, and is refused with nothing written when it can't have its turn", async () => {
    const b = board();
    b.say("Could the lamp fold?");
    await b.reply("It could. Twice.\nKind: other");
    b.press({ kind: "question", text: "How wide is the shelf?" });
    await b.reply("60 cm.\nKind: other");
    b.press({ kind: "idea-side", id: "Q1", on: "Q1", line: "Twice.", text: "How?" });
    await b.reply("With two hinges.");
    b.press({ kind: "idea-keep", id: "Q1", on: "Q1", text: "It could." });
    const mark = json(b.p, "ideas.json").Q1, side = mark.sides[0].id, line = mark.kept[0].id;
    const read = () => FILES.map(f => fs.readFileSync(path.join(b.p.data, f), "utf8"));
    const presses = [
      { kind: "question", text: "And three hinges?", followUp: "Q1" }, { kind: "question", text: "A quieter fan", brainstorm: true }, { kind: "question", makeTask: "Q2" }, { kind: "question", makeConcept: "Q1" },
      { kind: "question-read", id: "Q1" }, { kind: "question-done", id: "Q2" }, { kind: "question-archive", id: "Q2" }, { kind: "question-unarchive", id: "Q2" }, { kind: "question-dismiss", id: "Q2" },
      { kind: "brainstorm-review", id: "Q1" }, { kind: "idea-keep", id: "Q1", on: "Q1", text: "Twice." }, { kind: "idea-unkeep", id: "Q1", line },
      { kind: "idea-side", id: "Q1", on: "Q1", line: "It could.", text: "When?" }, { kind: "idea-side-say", id: "Q1", side, text: "Which hinges?" }, { kind: "idea-side-back", id: "Q1", side }, { kind: "idea-side-remove", id: "Q1", side },
    ];
    const before = read();
    held(b, () => { for (const a of presses) expect([a.kind, b.press(a), read()]).toEqual([a.kind, "The queue is busy, try again", before]); });
    // and the lock was all that stood in the way
    expect(b.press(presses[0])).toBe("");
  });

  it("a message, a kept line and a read mark sent while the command joins are all there after", async () => {
    const b = board();
    b.say("Could the lamp fold?");
    await b.reply(`It could: ${Array.from({ length: 12 }, (_, i) => `way${i}`).join(" ")}.\nKind: other`);
    b.say("A tent light");
    await b.reply("A candle.\nKind: other");
    const cmd = spawn(process.execPath, [path.resolve(import.meta.dirname, "../core/idea-cmd.mjs"), "join", "Q2", "Q1"], { cwd: b.root, env: { ...process.env, RINGMASTER_PM: "1", RINGMASTER_PROJECT: b.root }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    cmd.stdout.on("data", d => (out += d)); cmd.stderr.on("data", d => (out += d));
    const over = new Promise<number | null>(r => cmd.once("exit", r)), sent: string[] = [];
    for (let i = 0; i < 12; i++) {
      if (b.press({ kind: "idea-keep", id: "Q1", on: "Q1", text: `way${i}` }) === "") sent.push(`way${i}`);
      b.press({ kind: "question-read", id: "Q1" });
      await new Promise(r => setTimeout(r, 20));
    }
    expect([await over, out]).toEqual([0, expect.stringContaining("Q2")]);
    expect(readState(b.root, { readOnly: true }).joined).toMatchObject({ Q2: "Q1" });
    expect(sent.length).toBeGreaterThan(0);
    expect(json(b.p, "ideas.json").Q1.kept.map((k: Any) => k.text)).toEqual(sent);
    expect(json(b.p, "questions.json").find((q: Any) => q.id === "Q1").opened).toBeTruthy();
  }, 60_000);
});

describe("a where-is question", () => {
  const some = async () => {
    const b = board();
    b.say("Could the lamp fold?");
    await b.reply("It could.\nIdea name: Folding lamp | one hinge\nKind: other");
    return b;
  };
  const rows = (b: Any) => readState(b.root, { readOnly: true }).ideas!.filter((i: Any) => i.state === "active" && !i.aside).map((i: Any) => i.id);

  it("is answered with a link to the idea it is on, and keeps its row as any other; search finds it", async () => {
    const b = await some();
    b.say("Where is the lamp chat?");
    await b.reply("It is on Folding lamp.\nWhere it is: Q1\nIdea name: Where the lamp is | on Folding lamp\nKind: status");
    const s = readState(b.root, { readOnly: true }), q = s.questions!.find((x: Any) => x.id === "Q2") as Any;
    expect(q.answer).toMatchObject({ text: "It is on Folding lamp.", found: "Q1", name: "Where the lamp is" });
    expect(rows(b).sort()).toEqual(["Q1", "Q2"]);
    expect(Object.fromEntries(find(searchable(s as never, (x: string) => x), "where lamp", []))).toHaveProperty("Q2");
  });

  it("one that asks for something new as well is never hidden, however it is worded: it keeps its row, and has its link", async () => {
    const b = await some(), ids = ["Q1"];
    for (const t of ["Where is the lamp. Rotate left", "Where is the lamp... fold twice", "Where's the lamp fold twice", "Where is the lamp remove shadows", "Where is the lamp study open new chat", "Where is the lamp study delete kettle card", "Where is the lamp study, and can it fold twice?"]) {
      ids.push(`Q${ids.length + 1}`);
      b.say(t);
      await b.reply("On Folding lamp.\nWhere it is: Q1\nKind: status");
      expect([t, (readState(b.root, { readOnly: true }).questions!.find((x: Any) => x.id === ids.at(-1)) as Any).answer.found, rows(b).sort()]).toEqual([t, "Q1", ids]);
    }
  });

  it("has no link when nothing was found, or when it names itself", async () => {
    const b = await some();
    for (const [n, id] of [["Q2", "Q99"], ["Q3", "Q3"]]) {
      b.say("Where is the kettle chat?");
      await b.reply(`I looked.\nWhere it is: ${id}\nKind: status`);
      expect((readState(b.root, { readOnly: true }).questions!.find((x: Any) => x.id === n) as Any).answer.found).toBeUndefined();
      expect(rows(b)).toContain(n);
    }
  });

  it("an idea is found by a message in it, its card, its study, an ask on it, or an id joined to it", () => {
    const state = { ideas: [{ id: "Q1", studies: [{ name: "T9-lamp" }] }, { id: "study:kettle" }, { id: "Q8", dropped: { at: "t" } }], questions: [{ id: "Q1", thread: [{ id: "Q3" }] }], cardIdea: { T4: "Q1" }, itemIdea: { "D-hinge": "Q1" }, joined: { Q2: "Q1" } } as Any;
    for (const id of ["Q1", "q3", "T4", "D-hinge", "Q2", "T9-lamp", "study:t9-lamp"]) expect([id, whereOn(state, id)]).toEqual([id, "Q1"]);
    expect([whereOn(state, "kettle"), whereOn(state, "Q8"), whereOn(state, "T99"), whereOn(state, "Q3", "Q1")]).toEqual(["study:kettle", "", "", ""]);
  });

  it("the line comes off in any order with the others, and only when it is one id", () => {
    for (const s of ["Here.\nWhere it is: `Q1`\nIdea name: A | b\nKind: status", "Here.\nKind: status\nIdea name: A | b\n**Where it is:** Q1."]) expect(closingOf(s)).toMatchObject({ text: "Here.", kind: "status", where: "Q1", named: { name: "A", stand: "b" } });
    expect(closingOf("Here.\nWhere it is: in the shed\nKind: other")).toEqual({ text: "Here.\nWhere it is: in the shed", kind: "other", named: null });
    expect(KIND_ASK).toContain("Where it is: <id>");
  });

  it("the link opens that idea, or the one it was joined to since, and is gone with it", async () => {
    const pickIdea = vi.fn(), host = document.createElement("div"), root = createRoot(host);
    document.body.append(host);
    const show = (state: Any) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, pickIdea } } as never, createElement(FoundLink, { id: "Q1" }))));
    await show({ ideas: [{ id: "Q1", name: "Folding lamp", title: "x" }] });
    expect(host.textContent).toBe("Open “Folding lamp”");
    expect(host.querySelector("a")!.getAttribute("href")).toBe("?idea=Q1");
    await show({ ideas: [{ id: "Q2", title: "Tent light" }], joined: { Q1: "Q2" } });
    await act(async () => host.querySelector("a")!.click());
    expect(pickIdea).toHaveBeenCalledWith("Q2", true);
    await show({ ideas: [] });
    expect(host.textContent).toBe("");
    await act(async () => root.unmount());
    host.remove();
  });
});
