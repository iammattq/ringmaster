// T804: just before a held press goes, the board is asked again: an item answered or gone since (this page's socket quiet,
// or the answer only just in) drops the press, so it can't overwrite another screen's answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardState } from "../core/types";
import { createHold } from "../board/src/stack/hold";
import { droppedLine, stillWaiting, waitingCheck } from "../board/src/stack/waiting";

const board = (over: object = {}) => ({
  project: { name: "p" }, queue: { decide: [{ id: "D12", q: "Teal or Ink?" }], look: [{ id: "L7", what: "Look" }], run: [{ id: "R1", what: "Run" }] },
  answers: {}, todo: [], next: [], work: { people: [] },
  questions: [{ id: "Q7", at: "", text: "?", answer: { at: "", text: "Yes" } }], watch: { runs: [{ id: "W-eng4" }] }, ...over,
}) as unknown as BoardState;

describe("T804 a held press whose item was answered meanwhile", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  async function press(key: string, fresh: BoardState | null) {
    const h = createHold(5000), send = vi.fn(async (_away: boolean) => true), gone = vi.fn(), lost = vi.fn();
    const ask = vi.fn(async () => fresh);
    h.hold(key, "a. Teal", send, undefined, waitingCheck(key, ask, gone, lost));
    await vi.advanceTimersByTimeAsync(4999);
    expect(ask).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(h.pending()).toBeNull();
    return { sent: send.mock.calls.length, gone: gone.mock.calls.length, lost: lost.mock.calls.length };
  }

  it("is dropped when the fresh state has an answer, though the item is still on the queue", async () => {
    expect(await press("D12", board({ answers: { D12: "Ink" } }))).toEqual({ sent: 0, gone: 1, lost: 0 });
  });
  it("is dropped when the item is gone", async () => {
    expect(await press("D12", board({ queue: { decide: [], look: [], run: [] } }))).toEqual({ sent: 0, gone: 1, lost: 0 });
  });
  it("goes once when the item still waits", async () => {
    expect(await press("D12", board())).toEqual({ sent: 1, gone: 0, lost: 0 });
  });
  it("isn't sent blind when the board can't be read", async () => {
    expect(await press("D12", null)).toEqual({ sent: 0, gone: 0, lost: 1 });
  });

  it("knows each kind of card", () => {
    for (const key of ["D12", "L7", "R1", "answer-Q7", "alarm-W-eng4"]) expect(stillWaiting(board(), key), key).toBe(true);
    const later = board({ answers: { D12: "Ink", L7: "Good", R1: "Done" }, questions: [{ id: "Q7", at: "", text: "?", answer: { at: "", text: "Yes" }, done: true }], watch: { runs: [] } });
    for (const key of ["D12", "L7", "R1", "answer-Q7", "alarm-W-eng4"]) expect(stillWaiting(later, key), key).toBe(false);
  });
  it("says why on the bar", () => {
    expect(droppedLine("D12", "a. Teal")).toBe("“a. Teal” not sent: D12 was answered elsewhere");
    expect(droppedLine("alarm-W-eng4", "Dismiss")).toBe("“Dismiss” not sent: W-eng4 has cleared");
    expect(droppedLine("D12", "a. Teal", true)).toBe("“a. Teal” not sent: D12 now has a look with it");
  });
});
