// T1048: an answer stays in For you until the designer acts on it. Opening it, there or in Ideas, only clears its unread
// mark (`opened`); a reply, a Make, an option, Done, Archive and Dismiss take it off (`read`, or put away), on every screen.
// Asked of the server's files and of the page's copy (apply.mjs) alike.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { answerWaits } from "../board/src/stack/waiting";
import { answer } from "../core/asker.mjs";
import { apply as press, setAskerStarter } from "../core/board/actions.mjs";
import { questionDismiss, questionRead } from "../core/board/questions.mjs";
import { workItems } from "../core/board/notify.mjs";
import { readState } from "../core/board/state.mjs";
import { chatUnread, unreadChats } from "../core/board/unread.mjs";
import { setWorkStarter } from "../core/discovery.mjs";
import { projectPaths } from "../core/paths.mjs";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const dirs: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); setAskerStarter(null as Any); setWorkStarter(null as Any); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const SAID = "60 cm.\n\nOptions:\na. Task: widen the shelf\nb. Study: how shelves bend\nc. Park: not now\nd. Leave it";
/** A made-up board, and what its For you, its unread list, its notifications and its Ideas say of a question's answer. */
function board() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1048-")), root = path.join(dir, "stay-project"), jobs: Any[] = [];
  dirs.push(dir);
  fs.mkdirSync(path.join(root, ".ringmaster"), { recursive: true });
  for (const [k, v] of Object.entries({ RINGMASTER_STATE_ROOT: path.join(dir, "state"), RINGMASTER_ASKER: "", CLAUDE_CONFIG_DIR: dir, CLAUDE_BIN: process.execPath, RINGMASTER_IDEAS_DIR: path.join(dir, "ideas"), RINGMASTER_PREVIEW_ROOT: path.join(dir, "previews") })) vi.stubEnv(k, v);
  setAskerStarter(((_p: unknown, job: Any) => jobs.push(job)) as Any);
  setWorkStarter({ spawn: () => ({ pid: undefined, unref() {}, on() {} }), problem: () => "" } as Any);
  const p = projectPaths(root) as Any, state = () => readState(root, { readOnly: true }) as Any;
  const q = (id = "Q1") => state().questions.find((x: Any) => x.id === id);
  return {
    root, p, state, q, jobs,
    press: (a: Any) => press(root, a, { designer: true }),
    reply: (text: string) => answer(p, jobs.at(-1), { sleep: async () => {}, check: async () => ({ ok: true, text: "Good as it is" }), call: async (a: Any) => ({ ok: true, text, session: a.resume ?? "s1", cost: 0 }) } as Any),
    forYou: () => state().questions.filter(answerWaits).map((x: Any) => x.id),
    unread: () => unreadChats(state()).map((n: Any) => n.id),
    told: () => workItems(p).filter((i: Any) => i.kind === "Answer").map((i: Any) => i.key),
    idea: (id = "Q1") => state().ideas.find((i: Any) => i.id === id),
  };
}
const asked = async (said = SAID) => { const b = board(); expect(b.press({ kind: "question", text: "How wide is the shelf?" })).toBe(""); await b.reply(said); return b; };

describe("the server", () => {
  it("opened, it stays in For you and in what the notifications count; only its unread mark goes", async () => {
    const b = await asked();
    expect([b.forYou(), b.unread(), b.told()]).toEqual([["Q1"], ["Q1"], ["Answer:Q1"]]);
    expect(b.press({ kind: "question-read", id: "Q1" })).toBe("");
    expect([b.forYou(), b.unread(), b.told()]).toEqual([["Q1"], [], ["Answer:Q1"]]);
    expect(b.q()).toMatchObject({ opened: expect.any(String) });
    expect(b.q().read).toBeUndefined();
    // opened again, on another screen: the first time stands
    const first = b.q().opened;
    b.press({ kind: "question-read", id: "Q1" });
    expect([b.forYou(), b.q().opened]).toEqual([["Q1"], first]);
  });
  it("a reply takes it off and clears both marks; the answer to that is back, new", async () => {
    const b = await asked();
    b.press({ kind: "question-read", id: "Q1" });
    const opened = b.q().opened;
    expect(b.press({ kind: "question", text: "And how deep?", followUp: "Q1" })).toBe("");
    expect([b.forYou(), b.told()]).toEqual([[], []]);
    expect(b.q()).toMatchObject({ seen: opened });
    expect([b.q().opened, b.q().read]).toEqual([undefined, undefined]);
    await b.reply("30 cm.");
    expect([b.forYou(), b.unread()]).toEqual([["Q1"], ["Q1"]]);
  });
  it("an option that studies or parks, Archive, Done and Dismiss each take it off, opened before or not", async () => {
    const acts: Any[] = [
      { kind: "question", makeStudy: "Q1", option: "Study: how shelves bend" }, { kind: "question", makeStudy: "Q1" },
      { kind: "idea-option", id: "Q1", on: "Q1", option: "Park: not now" },
      { kind: "question-archive", id: "Q1" }, { kind: "question-dismiss", id: "Q1" },
    ];
    for (const a of acts) for (const open of [false, true]) {
      const b = await asked();
      if (open) b.press({ kind: "question-read", id: "Q1" });
      expect([a.kind, b.forYou()]).toEqual([a.kind, ["Q1"]]);
      expect([a.kind, b.press(a)]).toEqual([a.kind, ""]);
      expect([a.kind, b.forYou(), b.unread(), b.told()]).toEqual([a.kind, [], [], []]);
    }
  });
  it("an idea or a task made from it stays until its card is there, then it's off", async () => {
    for (const [a, made] of [[{ kind: "question", makeIdea: "Q1" }, "idea"], [{ kind: "question", makeTask: "Q1", option: "Task: widen the shelf" }, "task"]] as [Any, string][]) {
      const b = await asked();
      b.press({ kind: "question-read", id: "Q1" });
      expect(b.press(a)).toBe("");
      expect(b.forYou()).toEqual(["Q1"]);
      await b.reply("Widen the shelf to 80 cm.");
      readState(b.root); // (the board's own read makes the card)
      expect([made, b.forYou(), b.told()]).toEqual([made, [], []]);
      expect(b.q()[made]).toMatch(/^T\d+$/);
    }
  });
  it("the designer's Park and Done of its idea take it off as their options do", async () => {
    for (const a of [{ kind: "idea-park", id: "Q1", how: "later" }, { kind: "idea-done", id: "Q1" }]) {
      const b = await asked();
      expect(b.press(a)).toBe("");
      expect([a.kind, b.forYou(), b.unread()]).toEqual([a.kind, [], []]);
    }
  });
  it("a dismissed one's thread is kept, in Ideas and in search, and a message there goes on with it", async () => {
    const b = await asked();
    expect(b.press({ kind: "question-dismiss", id: "Q1" })).toBe("");
    expect(b.q()).toMatchObject({ id: "Q1", read: expect.any(String), answer: { text: expect.stringContaining("60 cm.") } });
    expect(b.q().dismissed).toBeUndefined();
    expect(b.idea()).toMatchObject({ id: "Q1", aside: "question" });
    expect(b.press({ kind: "question-dismiss", id: "Q1" })).toBe(""); // twice, from another screen: nothing more
    expect(b.press({ kind: "question", text: "And how deep?", followUp: "Q1" })).toBe("");
    await b.reply("30 cm.");
    expect([b.forYou(), b.unread()]).toEqual([["Q1"], ["Q1"]]);
  });
  it("dismissed while its next answer is on the way, that answer still comes", async () => {
    const b = await asked();
    b.press({ kind: "question", text: "And how deep?", followUp: "Q1" });
    expect(b.press({ kind: "question-dismiss", id: "Q1" })).toBe("");
    await b.reply("30 cm.");
    expect([b.forYou(), b.unread()]).toEqual([["Q1"], ["Q1"]]);
  });
  it("one that was never answered is still dismissed whole", () => {
    const b = board();
    b.press({ kind: "question", text: "How wide is the shelf?" });
    expect(questionDismiss(b.p, "Q1", new Date(Date.now() + 3 * 3600e3).toISOString())).toBe("");
    expect([b.q(), b.idea()]).toEqual([undefined, undefined]);
  });
  it("one opened before this change stays off, and is still read", async () => {
    const b = await asked(), qs = () => JSON.parse(fs.readFileSync(b.p.questions, "utf8"));
    fs.writeFileSync(b.p.questions, JSON.stringify(qs().map((q: Any) => ({ ...q, read: new Date().toISOString() }))));
    expect([b.forYou(), b.unread(), b.told()]).toEqual([[], [], []]);
    expect(questionRead(b.p, "Q1")).toBe("");
    expect(qs()[0].opened).toBeUndefined();
  });
  it("two chats made one: an answer that waited still waits, opened or not, and one that was off stays off", async () => {
    for (const [mark, waits, isNew] of [[{}, ["Q2"], true], [{ opened: 1 }, ["Q2"], false], [{ read: 1 }, [], false]] as [Any, string[], boolean][]) {
      const b = await asked();
      b.press({ kind: "question", text: "And the lamp?" });
      await b.reply("Yes.");
      const at = new Date().toISOString();
      const set = Object.fromEntries(Object.keys(mark).map(k => [k, at]));
      fs.writeFileSync(b.p.questions, JSON.stringify(JSON.parse(fs.readFileSync(b.p.questions, "utf8")).map((q: Any) => ({ ...q, ...set }))));
      expect(b.press({ kind: "idea-join", id: "Q1", into: "Q2" })).toBe("");
      expect([mark, b.forYou(), chatUnread(b.q("Q2"))]).toEqual([mark, waits, isNew]);
    }
  });
  it("two chats made one: an answer that came after its thread was dismissed, then opened, still waits", async () => {
    for (const [from, into] of [["Q1", "Q2"], ["Q2", "Q1"]]) {
      const b = await asked(), later = () => new Promise(r => setTimeout(r, 5));
      b.press({ kind: "question", text: "And the lamp?" });
      await b.reply("Yes.");
      expect(b.press({ kind: "question-dismiss", id: "Q2" })).toBe("");
      b.press({ kind: "question", text: "And how deep?", followUp: "Q1" });
      expect(b.press({ kind: "question-dismiss", id: "Q1" })).toBe("");
      await later(); await b.reply("30 cm."); await later();
      expect(b.press({ kind: "question-read", id: "Q1" })).toBe("");
      expect([b.forYou(), b.unread()]).toEqual([["Q1"], []]);
      expect(b.press({ kind: "idea-join", id: from, into })).toBe("");
      expect([into, b.forYou(), b.unread()]).toEqual([into, [into], []]);
    }
  });
});

describe("the page's copy", () => {
  const T0 = "2026-12-27T10:00:00.000Z", NOW = "2026-12-27T11:00:00.000Z";
  const base = (more: Any = {}): Any => ({ answers: {}, ids: { last: { Q: 1, T: 0 } }, todo: [], next: [], queue: { look: [], decide: [] },
    ideas: [{ id: "Q1", title: "How wide is the shelf?", state: "active", from: "question", aside: "question", at: T0, cards: [], messages: 2, track: {}, events: [] }],
    questions: [{ id: "Q1", at: T0, text: "How wide is the shelf?", answer: { at: T0, text: SAID }, ...more }] });
  const go = (s: Any, a: Any) => { const r = apply(s, a, NOW) as Any; expect(r.error).toBeUndefined(); return r.state; };
  const at = (s: Any) => [s.questions.filter(answerWaits).map((q: Any) => q.id), unreadChats(s).map((n: Any) => n.id)];

  it("opened stays, read; a reply clears both marks", () => {
    const s = go(base(), { kind: "question-read", id: "Q1" });
    expect([at(s), s.questions[0].opened, s.questions[0].read]).toEqual([[["Q1"], []], NOW, undefined]);
    const r = go(s, { kind: "question", text: "And how deep?", followUp: "Q1" }).questions[0];
    expect([r.seen, r.opened, r.read]).toEqual([NOW, undefined, undefined]);
  });
  it("Dismiss, Archive, Park and Done take it off, and only leave the list: the thread is there", () => {
    for (const a of [{ kind: "question-dismiss", id: "Q1" }, { kind: "question-archive", id: "Q1" }, { kind: "idea-option", id: "Q1", on: "Q1", option: "Park: not now" }, { kind: "idea-done", id: "Q1" }]) {
      const s = go(base({ opened: T0 }), a);
      expect([a.kind, ...at(s), s.questions.length]).toEqual([a.kind, [], [], 1]);
    }
  });
  it("Park as the verdict on its study's look takes it off too; Approve doesn't", () => {
    const look = () => { const s = base(); s.queue.look = [{ id: "L-T5" }]; s.ideas[0].prototype = { study: "bend", title: "Bend", url: "/bend/", look: "L-T5" }; return s; };
    for (const [verdict, waits] of [["park", []], ["approve", ["Q1"]]]) expect([verdict, at(go(look(), { kind: "idea-verdict", id: "Q1", look: "L-T5", verdict }))[0]]).toEqual([verdict, waits]);
  });
  it("one opened before this change stays off", () => expect(at(base({ read: NOW }))).toEqual([[], []]));
});
