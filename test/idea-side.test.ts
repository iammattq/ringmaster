// T869: a side thread on one line of an idea's chat. It is a short conversation of its own, which the main chat's agent
// is told nothing of until Bring back adds its conclusion there, in one line marked as the agent's; and it can be removed.
// Every check of "what the agent is given" reads the asker's job, or the prompt its call gets.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dropVerdict, giveVerdict } from "../core/board/idea-extras.mjs";
let olderDrop: typeof import("./older-drop").olderDrop;

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const T0 = Date.parse("2026-12-20T10:00:00.000Z"), iso = (min: number) => new Date(T0 + min * 60_000).toISOString();

let dir: string, root: string, data: string, jobs: Any[], now: number;
let mod: typeof import("../core/board/actions.mjs"), qmod: typeof import("../core/board/questions.mjs"), asker: typeof import("../core/asker.mjs"), sums: typeof import("../core/idea-summary.mjs"), paths: typeof import("../core/paths.mjs");
const file = (n: string) => path.join(data, n);
const put = (n: string, v: unknown) => fs.writeFileSync(file(n), JSON.stringify(v));
const have = (n: string, or: Any): Any => (fs.existsSync(file(n)) ? JSON.parse(fs.readFileSync(file(n), "utf8")) : or);
const p = () => paths.projectPaths(root) as Any;
/** One board action, a minute after the last. */
const act = (a: Any): string => { now += 60_000; vi.setSystemTime(now); return mod.apply(root, a); };
const reply = (id: string, text: string, more = {}) => { now += 60_000; vi.setSystemTime(now); put("question-answers.json", { ...have("question-answers.json", {}), [id]: { at: new Date(now).toISOString(), text, ...more } }); };
const idea = (id = "Q1") => qmod.questionsFor(p(), now).find((q: Any) => q.id === id) as Any;
const sides = () => idea().sides ?? [];
const last = () => jobs.at(-1);
/** A thread on "grey dots" with one question, answered. */
function opened(ask = "why grey, not teal?", says = "Teal is the link colour.") {
  expect(act({ kind: "idea-side", id: "Q1", on: "Q1", line: "grey dots", text: ask })).toBe("");
  if (says) reply(last().id, says);
  return sides()[0].id as string;
}
/** That thread brought back, the agent writing `line`. */
function broughtBack(line = "Grey stays: teal is taken by links.") {
  const side = opened();
  expect(act({ kind: "idea-side-back", id: "Q1", side })).toBe("");
  reply(last().id, line);
  return side;
}
const main = (text: string) => { expect(act({ kind: "question", text, followUp: "Q1" })).toBe(""); return last(); };
const given = (job: Any) => `${job.text}\n${job.full ?? ""}`;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t869-"));
  fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({ projects: [] }));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  vi.stubEnv("RINGMASTER_ASKER", "on"); // vitest.config.mjs turns it off; the starter is stubbed below, so no Claude starts
  mod = await import("../core/board/actions.mjs");
  ({ olderDrop } = await import("./older-drop")); qmod = await import("../core/board/questions.mjs"); asker = await import("../core/asker.mjs");
  sums = await import("../core/idea-summary.mjs"); paths = await import("../core/paths.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); now = T0 + 60 * 60_000; vi.setSystemTime(now);
  root = fs.mkdtempSync(path.join(dir, "proj-")); data = path.join(root, ".ringmaster");
  fs.mkdirSync(data); put("config.json", { name: "proj" });
  put("questions.json", [{ id: "Q1", at: iso(0), text: "the dots shout", brainstorm: true }]);
  put("question-answers.json", { Q1: { at: iso(1), text: "Try **grey dots**, six pixels wide." } });
  jobs = []; mod.setAskerStarter(((_p: Any, job: Any) => { jobs.push(job); }) as Any);
});
afterEach(() => { mod.setAskerStarter(null as Any); vi.useRealTimers(); });

describe("a thread on one line", () => {
  it("opens with its first question: a conversation of its own, given the idea, the line and the message it is in", () => {
    const id = opened("why grey, not teal?", "");
    expect(sides()).toEqual([{ id, at: expect.any(String), on: "Q1", by: "answer", line: "grey dots", turns: [{ id: last().id, at: expect.any(String), text: "why grey, not teal?" }] }]);
    expect(last()).toMatchObject({ thread: id, side: "Q1", brainstorm: true });
    expect(id).toMatch(/^Q\d+$/); // the asker's lost-job sweep takes only these
    expect(last().id).toMatch(/^Q\d+$/);
    expect(new Set(["Q1", id, last().id]).size).toBe(3);
    for (const words of ["the dots shout", "six pixels wide", '"grey dots"', "why grey, not teal?"]) expect(last().full).toContain(words);
  });
  it("goes on: the next message resumes it, a fresh session gets the thread so far", () => {
    const side = opened();
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "and on hover?" })).toBe("");
    expect(last()).toMatchObject({ thread: side, side: "Q1" });
    expect(last().text).toContain("and on hover?");
    expect(last().text).not.toContain("Teal is the link colour.");
    for (const words of ["why grey, not teal?", "Teal is the link colour.", "and on hover?"]) expect(last().full).toContain(words);
    reply(last().id, "Darker.");
    expect(sides()[0].turns.map((t: Any) => [t.text, t.answer?.text])).toEqual([["why grey, not teal?", "Teal is the link colour."], ["and on hover?", "Darker."]]);
  });
  it("can open before anything is asked; nothing is sent until there is", () => {
    expect(act({ kind: "idea-side", id: "Q1", on: "Q1", line: "the dots", by: "you" })).toBe("");
    expect(jobs).toEqual([]);
    expect(sides()[0]).toMatchObject({ by: "you", line: "the dots", turns: [] });
    expect(act({ kind: "idea-side-say", id: "Q1", side: sides()[0].id, text: "which dots?" })).toBe("");
    expect(last().full).toContain("which dots?");
  });
  it("starts from the chat's summary when it has one", () => {
    fs.writeFileSync(sums.summariesFile(p()), JSON.stringify({ Q1: { at: iso(5), upTo: iso(1), summary: "They want calm dots." } }));
    opened("why?", "");
    expect(last().full).toContain("They want calm dots.");
  });
  it("its numbers are never handed out again, the counter put back or not", () => {
    const side = opened(), turn = last().id;
    fs.rmSync(p().ids, { force: true });
    expect([side, turn]).not.toContain(main("grey it is").id);
  });
  it.each([
    ["no such idea", { id: "Q7", on: "Q7", line: "grey" }, "no idea Q7 on this board"],
    ["words not said", { id: "Q1", on: "Q1", line: "blue dots" }, "Those words aren't in Q1"],
    ["no words", { id: "Q1", on: "Q1", line: " " }, "Pick the words"],
    ["a message too long", { id: "Q1", on: "Q1", line: "grey", text: "x".repeat(2001) }, "2,000"],
  ])("refused, nothing written: %s", (_n, a, why) => {
    expect(act({ kind: "idea-side", ...a })).toContain(why);
    expect(have("ideas.json", null)).toBeNull();
    expect(jobs).toEqual([]);
  });
  it("one message at a time; an empty one, and a thread that isn't there, are refused", () => {
    const side = opened("why?", "");
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "hello?" })).toContain("waiting on its answer");
    reply(last().id, "Because.");
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: " " })).toBe("an empty message");
    expect(act({ kind: "idea-side-say", id: "Q1", side: "Q99", text: "x" })).toBe("no side thread Q99 on Q1");
    expect(jobs).toHaveLength(1);
  });
  it("one whose answer never came takes the next message once no job can still be running", () => {
    const side = opened("why?", "");
    now += asker.JOB_MS;
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "still there?" })).toBe("");
  });
  it("a dropped idea takes no message in one; a project without the asker has none", () => {
    const side = opened();
    olderDrop(root, "Q1");
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "x" })).toBe("Q1 is dropped: it takes no messages");
    put("config.json", { name: "proj", asker: false });
    expect(act({ kind: "idea-side", id: "Q1", on: "Q1", line: "grey", text: "x" })).toContain("needs the asker");
  });
});

describe("the main chat", () => {
  it("isn't told of a thread before it is brought back, whatever the job", () => {
    opened();
    const seen: string[] = [given(main("grey it is"))];
    reply(last().id, "Good.\n\nOptions:\na. Task: Grey dots");
    for (const a of [{ kind: "question", text: "", makeTask: "Q1" }, { kind: "question", text: "", makeConcept: "Q1" }, { kind: "brainstorm-review", id: "Q1" }]) { expect(act(a)).toBe(""); seen.push(given(last())); }
    expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "not yet" })).toBe("");
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    seen.push(JSON.stringify(have("ideas.json", {}).Q1.seed));
    expect(seen).toHaveLength(5);
    for (const s of seen) for (const words of ["teal", "Teal", "side thread"]) expect(s).not.toContain(words);
    // and it is no question of its own, nor a turn of the chat
    expect(qmod.questionsFor(p(), now).map((q: Any) => q.id)).toEqual(["Q1"]);
    expect(idea().thread.map((t: Any) => t.text)).toEqual(["grey it is"]);
    expect(sums.chatOf(p(), "Q1")!.turns.map(t => t.text)).toEqual(["the dots shout", "grey it is"]);
  });
  it("the asker's calls: the thread runs in its own session, the main chat resumes its own", async () => {
    const calls: Any[] = [];
    const run = async (job: Any, text: string) => { let n = 0; return asker.answer(p(), job, { call: async (a: Any) => { calls.push(a); return { ok: true, text, session: a.resume ?? a.session }; }, sleep: async () => {}, uuid: () => `s-${job.id}-${++n}`, now: () => new Date(now).toISOString() } as Any); };
    await run(main("grey it is"), "Good.");
    expect(act({ kind: "idea-side", id: "Q1", on: "Q1", line: "grey dots", text: "why not teal?" })).toBe("");
    await run(last(), "Teal is for links.");
    await run(main("and the size?"), "Six.");
    const [one, side, two] = calls;
    expect(side.resume).toBeUndefined();
    expect(side.session).not.toBe(one.session);
    expect(two.resume).toBe(one.session);
    expect(two.prompt).toContain("and the size?");
    expect(two.prompt).not.toMatch(/teal/i);
  });
});

describe("Bring back", () => {
  it("asks the thread's own conversation for the line, and shows it on its way", () => {
    const side = opened();
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toBe("");
    expect(last()).toMatchObject({ thread: side, side: "Q1" });
    expect(last().full).toContain("Teal is the link colour.");
    expect(sides()[0].bringing).toEqual(expect.any(String));
    expect(sides()[0]).not.toHaveProperty("back");
    expect(sides()[0].turns).toHaveLength(1); // its ask is never shown as a message
  });
  it("adds one line, marked as the agent's, though the reply ran on", () => {
    broughtBack("Here's the line:\n\"Grey stays:\nteal is taken   by links.\"");
    expect(sides()[0].back).toEqual({ at: expect.any(String), text: "Grey stays: teal is taken by links.", by: "agent" });
    expect(sides()[0]).not.toHaveProperty("bringing");
  });
  it("the main chat's agent is then given that line and nothing else of the thread, once", () => {
    broughtBack();
    const next = main("so grey");
    for (const s of [next.text, next.full]) {
      expect(s.split("Grey stays: teal is taken by links.")).toHaveLength(2);
      expect(s).toContain("written by the agent, not the designer");
      expect(s).toContain('"grey dots"');
      expect(s).not.toContain("why grey, not teal?");
      expect(s).not.toContain("Teal is the link colour.");
    }
    reply(next.id, "Yes.");
    const later = main("and the size?");
    expect(later.text).not.toContain("Grey stays"); // its session has it
    expect(later.full).toContain("Grey stays");
    // in its place among the turns
    expect(later.full.indexOf("Grey stays")).toBeLessThan(later.full.indexOf("so grey"));
  });
  it("given once to its session, a card or a concept made from the chat counted; again only when that turn's answer was lost", () => {
    broughtBack();
    expect(act({ kind: "question", text: "", makeTask: "Q1" })).toBe("");
    expect(last().text).toContain("Grey stays");
    reply(last().id, "Grey dots everywhere.");
    expect(act({ kind: "question", text: "", makeConcept: "Q1" })).toBe("");
    expect(last().text).not.toContain("Grey stays");
    reply(last().id, "# Dots");
    expect(main("so grey").text).not.toContain("Grey stays");
    reply(last().id, "Yes.");
    const side = sides()[0].id;
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "and links?" })).toBe(""); reply(last().id, "Blue.");
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toBe(""); reply(last().id, "Links go blue.");
    expect(main("ok").text).toContain("Links go blue.");
    reply(last().id, "The answer was lost: ask again", { failed: true });
    expect(main("ok?").text).toContain("Links go blue.");
  });
  it("a card, a concept and a review made next are given it too", () => {
    broughtBack();
    for (const a of [{ kind: "question", text: "", makeTask: "Q1" }, { kind: "question", text: "", makeConcept: "Q1" }, { kind: "brainstorm-review", id: "Q1" }]) {
      expect(act(a)).toBe("");
      expect(last().text, a.kind).toContain("Grey stays: teal is taken by links.");
    }
  });
  it("a fresh session on a picked-up idea, or on a chat with a summary, is given it", () => {
    broughtBack();
    expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "not yet" })).toBe("");
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    const first = main("back to it").full;
    expect(first.split("Grey stays: teal is taken by links.")).toHaveLength(2);
    reply(last().id, "Yes.");
    const side = sides()[0].id;
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "and links?" })).toBe(""); reply(last().id, "Blue.");
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toBe(""); reply(last().id, "Links go blue.");
    expect(main("ok").full).toContain("Links go blue.");
  });
  it("a chat with a summary keeps it: the summary doesn't cover it", () => {
    broughtBack();
    fs.writeFileSync(sums.summariesFile(p()), JSON.stringify({ Q1: { at: new Date(now).toISOString(), upTo: new Date(now).toISOString(), summary: "They want calm dots." } }));
    const { full } = main("so?");
    expect(full).toContain("They want calm dots.");
    expect(full.split("Grey stays: teal is taken by links.")).toHaveLength(2);
  });
  it("brought back again after more was said: the new line takes the old one's place", () => {
    const side = broughtBack();
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toContain("Nothing was said");
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "what if links change?" })).toBe(""); reply(last().id, "Then teal is free.");
    expect(sides()[0].back.text).toContain("Grey stays"); // until the new one is in
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toBe(""); reply(last().id, "Teal, once links change.");
    const { full } = main("ok");
    expect(full).toContain("Teal, once links change.");
    expect(full).not.toContain("Grey stays");
  });
  it("refused while the thread waits on an answer, has nothing said, or is being brought back; one that failed can be asked again", () => {
    expect(act({ kind: "idea-side", id: "Q1", on: "Q1", line: "six pixels" })).toBe("");
    expect(act({ kind: "idea-side-back", id: "Q1", side: sides()[0].id })).toContain("Nothing was said");
    expect(act({ kind: "idea-side", id: "Q1", on: "Q1", line: "grey dots", text: "why?" })).toBe("");
    const side = sides()[1].id;
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toContain("waiting on its answer");
    reply(last().id, "Because.");
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toBe("");
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toContain("being brought back");
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "x" })).toContain("being brought back");
    reply(last().id, "The answer was lost: ask again", { failed: true });
    expect(sides()[1]).not.toHaveProperty("back");
    expect(given(main("hm"))).not.toContain("The answer was lost");
    expect(act({ kind: "idea-side-back", id: "Q1", side })).toBe("");
  });
});

describe("removing a thread", () => {
  it("with no messages: nothing is left of it", () => {
    act({ kind: "idea-side", id: "Q1", on: "Q1", line: "grey dots" });
    expect(act({ kind: "idea-side-remove", id: "Q1", side: sides()[0].id })).toBe("");
    expect(idea()).not.toHaveProperty("sides");
    expect(have("ideas.json", null)).toEqual({});
  });
  it("with messages: they go with it, and so do their answers and its session", () => {
    const side = opened(), turn = last().id;
    fs.writeFileSync(asker.sessionsFile(p()), JSON.stringify({ [side]: { session: "s" }, Q1: { session: "m" } }));
    expect(act({ kind: "idea-side-remove", id: "Q1", side })).toBe("");
    expect(idea()).not.toHaveProperty("sides");
    expect(have("question-answers.json", {})).not.toHaveProperty(turn);
    expect(have("question-answers.json", {})).toHaveProperty("Q1");
    expect(asker.threadSession(p(), side)).toBeNull();
    expect(asker.threadSession(p(), "Q1")).toMatchObject({ session: "m" });
  });
  it("once brought back: its messages go, its line stays in the main chat", () => {
    const side = broughtBack();
    expect(act({ kind: "idea-side-remove", id: "Q1", side })).toBe("");
    expect(sides()).toEqual([expect.objectContaining({ id: side, turns: [], removed: expect.any(String), back: { at: expect.any(String), text: "Grey stays: teal is taken by links.", by: "agent" } })]);
    expect(main("so grey").text).toContain("Grey stays");
    expect(act({ kind: "idea-side-say", id: "Q1", side, text: "x" })).toBe(`no side thread ${side} on Q1`);
    expect(act({ kind: "idea-side-remove", id: "Q1", side })).toBe(`no side thread ${side} on Q1`);
  });
  it("while an answer is on its way: the late one shows nowhere", () => {
    const side = opened("why?", ""), turn = last().id;
    expect(act({ kind: "idea-side-remove", id: "Q1", side })).toBe("");
    reply(turn, "Because teal.");
    expect(idea()).not.toHaveProperty("sides");
    expect(given(main("ok"))).not.toContain("teal");
  });
  it("its job then saves nothing: one still running keeps no session or answer and asks the PM nothing, one not begun makes no call", async () => {
    const side = opened("why?", ""), job = last(), calls: Any[] = [];
    const call = async (a: Any) => { calls.push(a); expect(act({ kind: "idea-side-remove", id: "Q1", side })).toBe(""); return { ok: true, text: "Ask the PM: is teal taken?", session: "s", cost: 1 }; };
    const deps = { call, sleep: async () => {}, now: () => new Date(now).toISOString() } as Any;
    await asker.answer(p(), job, deps);
    expect(have("question-answers.json", {})).not.toHaveProperty(job.id);
    expect(asker.threadSession(p(), side)).toBeNull();
    expect(asker.asks(p())).toEqual([]);
    expect(await asker.answer(p(), job, deps)).toBe("");
    expect(calls).toHaveLength(1);
  });
  it("not while it is being brought back: its line would be lost", () => {
    const side = opened();
    act({ kind: "idea-side-back", id: "Q1", side });
    now += 20 * 60_000; // a slow call and its second try
    expect(act({ kind: "idea-side-remove", id: "Q1", side })).toContain("being brought back");
    reply(last().id, "Grey stays.");
    expect(act({ kind: "idea-side-remove", id: "Q1", side })).toBe("");
    expect(sides()[0].back.text).toBe("Grey stays.");
  });
  it("leaves the other threads, the kept lines and the idea alone", () => {
    act({ kind: "idea-keep", id: "Q1", on: "Q1", text: "grey dots" });
    const side = opened();
    act({ kind: "idea-side", id: "Q1", on: "Q1", line: "six pixels", text: "why six?" });
    expect(act({ kind: "idea-side-remove", id: "Q1", side })).toBe("");
    expect(sides().map((s: Any) => s.line)).toEqual(["six pixels"]);
    expect(have("ideas.json", {}).Q1.kept).toHaveLength(1);
  });
});

it("a thread stays with its idea parked and picked up, and through a verdict and its Change", () => {
  const side = opened();
  for (const a of [{ kind: "idea-park", id: "Q1", how: "later", reason: "not yet" }, { kind: "idea-pickup", id: "Q1" }]) { expect(act(a)).toBe(""); expect(sides().map((s: Any) => s.id), a.kind).toEqual([side]); }
  const mark = { pickedUp: iso(1), sides: [{ id: "Q2" }] }, ruled = giveVerdict(mark, { how: "park", at: iso(2) } as Any) as Any;
  expect(ruled.sides).toEqual(mark.sides);
  expect(ruled.verdict.before).toEqual({ pickedUp: iso(1) });
  // one opened after the verdict isn't lost to Change
  expect(dropVerdict({ ...ruled, sides: [{ id: "Q2" }, { id: "Q5" }] })).toEqual({ pickedUp: iso(1), sides: [{ id: "Q2" }, { id: "Q5" }] });
});

it("a thread's reply is the answer alone: no kind asked for, no name kept, no task made", async () => {
  const side = opened("make a card of it?", "");
  let prompt = "";
  const text = await asker.answer(p(), last(), { call: async (a: Any) => { prompt = a.prompt; return { ok: true, text: "Ask that in the main chat.\nMake a task: Teal dots\nIdea name: Dots | Open", session: "s" }; }, sleep: async () => {}, now: () => new Date(now).toISOString() } as Any);
  expect(prompt).not.toContain("Kind:");
  expect(text).not.toContain("Idea name:");
  expect(asker.pendingTasks(p())).toEqual([]);
  expect(sides()[0].id).toBe(side);
  expect(have("question-answers.json", {})[last().id]).not.toHaveProperty("name");
});
