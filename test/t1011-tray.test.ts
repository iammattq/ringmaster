// The approvals tray (T1011, board/src/stack/tray.ts): what goes in, the limit, taking out, and one send that signs exactly
// the lines shown. The board (fresh, act) is a stand-in that asks for a signature as the server does.
import { describe, expect, it, vi } from "vitest";
import { CHANGED, createTray, entryOf, linesIn, placesIn, staleWhy, TRAY_MAX, type TrayAnswer, type TrayGuard, type TrayLine } from "../board/src/stack/tray";
import type { BoardState, Sign } from "../core/types";

const line = (id: string, words = "Merge"): TrayLine => ({ id, title: `Title of ${id}`, words, branch: `feature/${id}`, head: "abc1234" });
const signOf = (lines: TrayLine[], project = "p"): Sign => ({ payload: JSON.stringify({ project, items: lines }), challenge: "", rpId: "", allow: [], trial: true });
const entry = (id: string, words = "Merge") => entryOf([{ id, text: words, rev: `r-${id}` }], signOf([line(id, words)]));
const stateOf = (ids: string[], more: { revs?: Record<string, string>; answers?: Record<string, string> } = {}) =>
  ({ queue: { decide: ids.map(id => ({ id, q: id })), look: [] }, answers: more.answers ?? {}, cardRevs: { ...Object.fromEntries(ids.map(id => [id, `r-${id}`])), ...more.revs } }) as unknown as BoardState;
/** A board that asks the guard about `lines` (what it would sign), as passkey.ts withTouch does. */
const board = (lines: (answers: TrayAnswer[]) => TrayLine[] = a => a.map(x => line(x.id, x.text))) => vi.fn(async (answers: TrayAnswer[], g: TrayGuard) => {
  const error = g.sign(signOf(lines(answers))) || await g.touched();
  return error ? { ok: false, error } : { ok: true };
});
const filled = (...ids: string[]) => { const t = createTray(); for (const id of ids) expect(t.add("", entry(id))).toBe(""); return t; };
const keys = (t: ReturnType<typeof createTray>, at = "") => t.view(at).entries.map(e => e.key);

describe("what goes in", () => {
  it("shows each line as the board would have it signed", () => {
    expect(linesIn(filled("D1").view("").entries)).toEqual([line("D1")]);
  });
  it("refuses a sixth until one is taken out, and keeps the five", () => {
    const t = filled("D1", "D2", "D3", "D4", "D5");
    expect(t.add("", entry("D6"))).toContain(`holds ${TRAY_MAX} approvals`);
    expect(keys(t)).toEqual(["D1", "D2", "D3", "D4", "D5"]);
    expect(t.view("").notes[0]).toContain("Title of D6");
    t.take("", "D2");
    expect(t.view("").notes).toEqual([]);
    expect(t.add("", entry("D6"))).toBe("");
    expect(keys(t)).toEqual(["D1", "D3", "D4", "D5", "D6"]);
  });
  it("counts lines, so a look and its decide are two", () => {
    const t = filled("D1", "D2", "D3", "D4");
    expect(t.add("", entryOf([{ id: "L5", text: "Good" }, { id: "D5", text: "Merge" }], signOf([line("L5", "Good"), line("D5")])))).not.toBe("");
    expect(keys(t)).toHaveLength(4);
  });
  it("lets the same question's new press take the old one's place, when full too", () => {
    const t = filled("D1", "D2", "D3", "D4", "D5");
    expect(t.add("", entry("D3", "Hold"))).toBe("");
    expect(linesIn(t.view("").entries).filter(l => l.id === "D3").map(l => l.words)).toEqual(["Hold"]);
  });
  it("gives no place to one that can't go any more, and signs no more than five should it be able to again", async () => {
    const all = ["D1", "D2", "D3", "D4", "D5", "D6"], t = filled(...all.slice(0, 5)), act = board();
    t.mark("", stateOf(all, { revs: { D2: "new" } }));
    expect(t.add("", entry("D6"))).toBe("");
    expect(keys(t)).toEqual(all);
    expect([placesIn(t.view("")), t.view("").stale]).toEqual([5, { D2: CHANGED }]);
    expect(t.add("", entry("D7"))).toContain(`holds ${TRAY_MAX} approvals`);
    expect(await t.send("", { fresh: async () => stateOf(all), act })).toEqual([]);
    expect(act).not.toHaveBeenCalled();
    expect(t.view("").notes).toEqual(["One touch signs at most 5 approvals. Take 1 out first."]);
    expect(await t.send("", { fresh: async () => stateOf(all, { revs: { D2: "new" } }), act })).toEqual(["D1", "D3", "D4", "D5", "D6"]);
  });
  it("forgets the old mark of one pressed again, taken out before or not, and keeps the others'", () => {
    const t = filled("D1", "D2"), both = () => t.mark("", stateOf(["D1", "D2"], { revs: { D1: "new", D2: "new" } }));
    both();
    t.add("", entry("D1"));
    expect(t.view("").stale).toEqual({ D2: CHANGED });
    expect(t.waiting()).toBe(true);
    both();
    t.take("", "D1");
    t.add("", entry("D1"));
    expect(t.view("").stale).toEqual({ D2: CHANGED });
  });
  it("is each project's own", () => {
    const t = filled("D1");
    t.add("other", entry("D9"));
    expect([keys(t), keys(t, "other")]).toEqual([["D1"], ["D9"]]);
    t.take("", "D1");
    expect(t.waiting()).toBe(true);
    t.take("other", "D9");
    expect(t.waiting()).toBe(false);
  });
});

describe("what the page knows of one that waits", () => {
  it("marks one that changed, was answered or is gone, which holds off no reload; not while it is sent", async () => {
    const t = filled("D1", "D2");
    t.mark("", stateOf(["D1", "D2"], { revs: { D1: "new" } }));
    expect(t.view("").stale).toEqual({ D1: CHANGED });
    expect(t.waiting()).toBe(true);
    t.mark("", stateOf(["D1"], { revs: { D1: "new" } }));
    expect(Object.keys(t.view("").stale)).toEqual(["D1", "D2"]);
    expect(t.waiting()).toBe(false);
    t.mark("", stateOf(["D1", "D2"]));
    expect(t.view("").stale).toEqual({});
    await t.send("", { fresh: async () => stateOf(["D1", "D2"]), act: async () => { t.mark("", stateOf([])); return { ok: false, error: "no" }; } });
    expect(t.view("").stale).toEqual({});
  });
  it("points at the one a link names, and at none it doesn't hold", () => {
    const t = filled("D1", "D2");
    expect([t.point("", "D2"), t.view("").pointed, t.point("", "D9")]).toEqual([true, { key: "D2" }, false]);
  });
});

describe("one send", () => {
  it("sends every answer in one action, with the revision each was read at, and empties the tray", async () => {
    const t = filled("D1", "D2"), act = board();
    expect(await t.send("", { fresh: async () => stateOf(["D1", "D2"]), act })).toEqual(["D1", "D2"]);
    expect(act).toHaveBeenCalledTimes(1);
    expect(act.mock.calls[0]![0]).toEqual([{ id: "D1", text: "Merge", rev: "r-D1" }, { id: "D2", text: "Merge", rev: "r-D2" }]);
    expect(t.view("")).toMatchObject({ entries: [], notes: [], sending: false });
  });
  it("leaves a changed question out alone, in the board's words, and sends the rest", async () => {
    const t = filled("D1", "D2", "D3"), act = board();
    expect(await t.send("", { fresh: async () => stateOf(["D1", "D2", "D3"], { revs: { D2: "new" } }), act })).toEqual(["D1", "D3"]);
    expect(act.mock.calls[0]![0].map(a => a.id)).toEqual(["D1", "D3"]);
    expect(keys(t)).toEqual([]);
    expect(t.view("").notes).toEqual([`“Merge” on Title of D2 wasn’t sent. ${CHANGED}.`]);
  });
  it("leaves out one answered or withdrawn elsewhere", async () => {
    const t = filled("D1", "D2", "D3"), act = board();
    expect(await t.send("", { fresh: async () => stateOf(["D1", "D3"], { answers: { D3: "No" } }), act })).toEqual(["D1"]);
    expect(t.view("").notes).toHaveLength(2);
    // a send whose reply was lost may be what answered it, so it isn't said to be unsent
    for (const n of t.view("").notes) { expect(n).toContain("is out of the tray"); expect(n).not.toContain("sent"); }
  });
  it("asks for no touch when nothing is left to send", async () => {
    const t = filled("D1"), act = board();
    expect(await t.send("", { fresh: async () => stateOf([]), act })).toEqual([]);
    expect(act).not.toHaveBeenCalled();
  });
  it("a question with a revision where the press had none has changed", () => {
    expect(staleWhy(entryOf([{ id: "D1", text: "Merge" }], signOf([line("D1")])), stateOf(["D1"]))).toBe(CHANGED);
  });
});

describe("only what is shown is signed", () => {
  it.each([
    ["a line more", (a: TrayAnswer[]) => [...a.map(x => line(x.id)), line("D9")], 1],
    ["the same lines in another order", (a: TrayAnswer[]) => a.map(x => line(x.id)).reverse(), 1],
    ["nothing", () => [], 3],
  ])("refuses %s, before the touch, and sends nothing", async (_, lines, notes) => {
    const t = filled("D1", "D2"), fresh = vi.fn(async () => stateOf(["D1", "D2"]));
    expect(await t.send("", { fresh, act: board(lines) })).toEqual([]);
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(t.view("").notes).toHaveLength(notes);
  });
  it("nothing is signed for another project, though its questions read the same (the bare address came to mean it)", async () => {
    const t = filled("D1"), act = async (answers: TrayAnswer[], g: TrayGuard) => { const error = g.sign(signOf(answers.map(x => line(x.id, x.text)), "q")); return error ? { ok: false, error } : { ok: true }; };
    expect(await t.send("", { fresh: async () => stateOf(["D1"]), act })).toEqual([]);
    expect(keys(t)).toEqual([]);
    expect(t.view("").notes.join(" ")).toContain("another project");
  });
  it("a merge whose branch moved on goes out as changed, and the other waits for another send", async () => {
    const t = filled("D1", "D2");
    expect(await t.send("", { fresh: async () => stateOf(["D1", "D2"]), act: board(a => a.map(x => (x.id === "D1" ? { ...line("D1"), head: "fff0000" } : line(x.id)))) })).toEqual([]);
    expect(keys(t)).toEqual(["D2"]);
    expect(t.view("").notes[0]).toContain(CHANGED);
    expect(t.view("").notes[1]).toContain("send them again");
  });
  it("one that changed during the touch stops the send, and the rest stay", async () => {
    const t = filled("D1", "D2");
    let n = 0;
    expect(await t.send("", { fresh: async () => stateOf(["D1", "D2"], n++ ? { revs: { D1: "new" } } : {}), act: board() })).toEqual([]);
    expect(keys(t)).toEqual(["D2"]);
  });
});

describe("a send that fails", () => {
  it("one that changed between the last look and the send goes out alone, and the rest wait", async () => {
    const t = filled("D1", "D2");
    let n = 0;
    expect(await t.send("", { fresh: async () => stateOf(["D1", "D2"], n++ ? { revs: { D1: "new" } } : {}), act: async () => ({ ok: false, error: CHANGED }) })).toEqual([]);
    expect(keys(t)).toEqual(["D2"]);
    expect(t.view("").notes[0]).toContain("Title of D1");
    expect(t.view("").notes[1]).toContain("send them again");
  });
  it("keeps everything and says why", async () => {
    const t = filled("D1", "D2");
    expect(await t.send("", { fresh: async () => null, act: board() })).toEqual([]);
    expect(await t.send("", { fresh: async () => stateOf(["D1", "D2"]), act: async () => ({ ok: false, error: "Your key wasn’t touched, so nothing was approved" }) })).toEqual([]);
    expect(keys(t)).toEqual(["D1", "D2"]);
    expect(t.view("")).toMatchObject({ sending: false, notes: ["Your key wasn’t touched, so nothing was approved."] });
  });
  it("takes nothing in or out while it goes, and never sends twice", async () => {
    const t = filled("D1", "D2");
    let go = (_: { ok: boolean }) => {};
    const act = vi.fn(() => new Promise<{ ok: boolean }>(r => { go = r; }));
    const how = { fresh: async () => stateOf(["D1", "D2"]), act }, first = t.send("", how);
    await vi.waitFor(() => expect(act).toHaveBeenCalled());
    expect(await t.send("", how)).toEqual([]);
    t.take("", "D1");
    expect(t.add("", entry("D3"))).not.toBe("");
    expect(keys(t)).toEqual(["D1", "D2"]);
    go({ ok: true });
    expect(await first).toEqual(["D1", "D2"]);
    expect(act).toHaveBeenCalledTimes(1);
  });
});
