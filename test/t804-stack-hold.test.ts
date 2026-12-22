// T804: a press on a For you card is held in the page 5 s with an Undo; Undo never reaches the server. It goes when the
// time runs out, at once when the page is hidden or unloads (keepalive), when the stack closes or another card's option
// is pressed, and never twice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHold } from "../board/src/stack/hold";

describe("T804 held press", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const sender = () => vi.fn(async (_away: boolean) => true);

  it("sends nothing when undone within the time", async () => {
    const h = createHold(5000), send = sender();
    h.hold("D1", "b", send);
    expect(h.pending()).toMatchObject({ key: "D1", label: "b" });
    vi.advanceTimersByTime(4000);
    h.undo();
    expect(h.pending()).toBeNull();
    await vi.advanceTimersByTimeAsync(10000);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends once when the time runs out", async () => {
    const h = createHold(5000), send = sender(), sent = vi.fn();
    h.hold("D1", "b", send, sent);
    await vi.advanceTimersByTimeAsync(4999);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(false);
    expect(sent).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(h.pending()).toBeNull();
  });

  it("sends once, away, when the page is hidden, and never twice", async () => {
    const h = createHold(5000), send = sender();
    h.hold("D1", "b", send);
    await h.flush(true);
    await h.flush(true);
    await vi.advanceTimersByTimeAsync(10000);
    h.undo();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(true);
  });

  it("sends the held press when another card's option is pressed", async () => {
    const h = createHold(5000), first = sender(), second = sender();
    h.hold("D1", "b", first);
    h.hold("D2", "Yes", second);
    expect(first).toHaveBeenCalledTimes(1);
    expect(h.pending()).toMatchObject({ key: "D2" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("tells a failed send, so the full card can open with the reason", async () => {
    const h = createHold(5000), sent = vi.fn();
    h.hold("D1", "b", async () => false, sent);
    expect(await h.flush()).toBe(false);
    expect(sent).toHaveBeenCalledWith(false);
    const thrown = vi.fn();
    h.hold("D2", "b", async () => { throw new Error("lost"); }, thrown);
    expect(await h.flush()).toBe(false);
    expect(thrown).toHaveBeenCalledWith(false);
  });

  it("asks before it goes, still held meanwhile, and Undo then still withdraws it", async () => {
    const h = createHold(5000), send = sender();
    let answer!: (v: null) => void;
    h.hold("D1", "b", send, undefined, () => new Promise(r => { answer = r; }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(send).not.toHaveBeenCalled();
    expect(h.pending()).toMatchObject({ key: "D1" });
    h.undo();
    answer(null);
    await vi.advanceTimersByTimeAsync(10000);
    expect(send).not.toHaveBeenCalled();
  });

  it("goes at once, once, when the page leaves during the check, a replaced press too", async () => {
    const h = createHold(5000), first = sender(), second = sender();
    const answers: ((v: null) => void)[] = [];
    const check = () => new Promise<null>(r => { answers.push(r); });
    h.hold("D1", "b", first, undefined, check);
    h.hold("D2", "a", second, undefined, check);
    expect(first).not.toHaveBeenCalled();
    await h.flush(true);
    answers.forEach(r => r(null));
    await vi.advanceTimersByTimeAsync(10000);
    expect(first.mock.calls).toEqual([[true]]);
    expect(second.mock.calls).toEqual([[true]]);
  });

  it("a press replaced during its check still goes, once", async () => {
    const h = createHold(5000), first = sender(), second = sender();
    h.hold("D1", "b", first, undefined, async () => null);
    h.hold("D2", "a", second, undefined, async () => null);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.mock.calls).toEqual([[false]]);
    expect(h.pending()).toMatchObject({ key: "D2" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("a newer press on a card, or opening it, withdraws its press still being checked", async () => {
    const h = createHold(5000), old = sender(), other = sender(), newer = sender();
    const answers: ((v: null) => void)[] = [];
    const check = () => new Promise<null>(r => { answers.push(r); });
    h.hold("D1", "a", old, undefined, check);
    h.hold("D2", "a", other, undefined, check);
    h.hold("D1", "b", newer);
    expect(h.withdraw("D2")).toMatchObject({ key: "D2", label: "a" });
    answers.forEach(r => r(null));
    await vi.advanceTimersByTimeAsync(5000);
    expect(old).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    expect(newer).toHaveBeenCalledTimes(1);
    expect(h.withdraw("D1")).toBeNull();
  });

  it("has nothing to send when nothing is held", () => {
    expect(createHold(5000).flush()).toBeNull();
  });
});
