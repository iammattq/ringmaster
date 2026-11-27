// The board's notices (T75): the bar under the header is gone; each of its lines is a card in the bell's popover with
// an X. Builds running makes none. A dismissed card stays dismissed until its notice changes or clears and comes back.
import { describe, expect, it } from "vitest";
import { dismiss, noticesFor, parseSeen, reconcile, shown, stackOf, type NoticeInput } from "../board/src/notices";

const calm: NoticeInput = { connected: true, sync: { ok: true }, doorbell: { version: "a", current: "a", behind: false } };

describe("the board's notices", () => {
  it("a calm board has none", () => {
    expect(noticesFor(calm)).toEqual([]);
  });
  it("each of the bar's lines becomes a notice", () => {
    const all = noticesFor({
      demo: true, updated: true, stale: { at: "2026-11-23T10:00:00Z", ago: "20m" }, sync: { ok: false, error: "fetch failed" },
      connected: false, error: "The server said no", doorbell: { version: "a", current: "b", behind: true },
    });
    expect(all.map(n => n.key)).toEqual(["updated", "offline", "error", "sync", "doorbell", "stale", "preview"]);
    expect(all.find(n => n.key === "doorbell")?.text).toBe("The PM is on an older doorbell; restart the PM when convenient.");
    expect(all.find(n => n.key === "stale")?.text).toBe("The PM hasn't updated the board for 20m.");
    expect(all.find(n => n.key === "updated")?.text).toMatch(/^The board has been updated/);
  });
  it("builds running makes none (the count is a quiet line in In progress)", () => {
    expect(noticesFor({ ...calm, builds: 7 } as NoticeInput)).toEqual([]);
    expect(noticesFor(calm).some(n => /builds running/.test(n.text))).toBe(false);
  });
});

describe("dismissing a notice", () => {
  const doorbell = (current: string) => noticesFor({ ...calm, doorbell: { version: "a", current, behind: true } });

  it("X hides its card; the bell has nothing waiting", () => {
    let seen = reconcile({}, doorbell("b"), 1);
    expect(shown(seen, doorbell("b")).map(n => n.key)).toEqual(["doorbell"]);
    seen = dismiss(seen, "doorbell");
    expect(shown(seen, doorbell("b"))).toEqual([]);
    // the same notice, read again (a new state, a reload): still dismissed
    seen = reconcile(parseSeen(JSON.stringify(seen)), doorbell("b"), 5);
    expect(shown(seen, doorbell("b"))).toEqual([]);
  });
  it("a changed notice comes back (a new doorbell version)", () => {
    let seen = dismiss(reconcile({}, doorbell("b"), 1), "doorbell");
    seen = reconcile(seen, doorbell("c"), 2);
    expect(shown(seen, doorbell("c")).map(n => n.key)).toEqual(["doorbell"]);
  });
  it("one that clears and comes back shows again (a new sync failure)", () => {
    const bad = noticesFor({ ...calm, sync: { ok: false, error: "x" } });
    let seen = dismiss(reconcile({}, bad, 1), "sync");
    seen = reconcile(seen, noticesFor(calm), 2);
    expect(seen.sync).toBeUndefined();
    seen = reconcile(seen, bad, 3);
    expect(shown(seen, bad).map(n => n.key)).toEqual(["sync"]);
  });
  it("the stale notice's text ticks without coming back; a new silence does", () => {
    const at = "2026-11-23T10:00:00Z";
    let seen = dismiss(reconcile({}, noticesFor({ ...calm, stale: { at, ago: "20m" } }), 1), "stale");
    const later = noticesFor({ ...calm, stale: { at, ago: "25m" } });
    seen = reconcile(seen, later, 2);
    expect(shown(seen, later)).toEqual([]);
    const next = noticesFor({ ...calm, stale: { at: "2026-11-23T11:00:00Z", ago: "16m" } });
    expect(shown(reconcile(seen, next, 3), next).map(n => n.key)).toEqual(["stale"]);
  });
  it("dismissing one leaves the others", () => {
    const two = noticesFor({ ...calm, connected: false, doorbell: { version: "a", current: "b", behind: true } });
    const seen = dismiss(reconcile({}, two, 1), "offline");
    expect(shown(seen, two).map(n => n.key)).toEqual(["doorbell"]);
  });
});

describe("the cards' order and the store", () => {
  it("newest first", () => {
    const one = noticesFor({ ...calm, doorbell: { version: "a", current: "b", behind: true } });
    let seen = reconcile({}, one, 1);
    const two = noticesFor({ ...calm, connected: false, doorbell: { version: "a", current: "b", behind: true } });
    seen = reconcile(seen, two, 2);
    expect(shown(seen, two).map(n => n.key)).toEqual(["offline", "doorbell"]);
  });
  it("unchanged notices keep the same store (no re-render loop)", () => {
    const n = noticesFor({ ...calm, connected: false });
    const seen = reconcile({}, n, 1);
    expect(reconcile(seen, n, 2)).toBe(seen);
  });
  it("an unreadable store reads as empty", () => {
    expect(parseSeen("not json")).toEqual({});
    expect(parseSeen("[1]")).toEqual({});
    expect(parseSeen(null)).toEqual({});
  });
});

describe("the bell's list past 3 (T77)", () => {
  it("shows the first 3 and counts the rest behind +N more; opened, all of them", () => {
    const five = [1, 2, 3, 4, 5];
    expect(stackOf(five, false)).toEqual({ list: [1, 2, 3], more: 2 });
    expect(stackOf(five, true)).toEqual({ list: five, more: 0 });
    expect(stackOf([1, 2, 3], false)).toEqual({ list: [1, 2, 3], more: 0 });
  });
});
