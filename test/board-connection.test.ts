// T173: the board on a bad connection (board/src/connection.ts): the backoffs, the line for an action the network lost,
// and keepLive, the first load and the live socket kept up through a dropped link, on fake timers and a fake socket.
// The header's lines (ly1/Offline.tsx) as markup. The whole thing in a real browser, offline for minutes and back:
// board/e2e/t173-check.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepLive, lostLine, OFFLINE_TEXT, OPEN_TIMEOUT_MS, retryAfter, silent, SILENT_MS, SOCKET_RETRY, UPDATE_RETRY, type LiveOptions } from "../board/src/connection";
import { ConnectionNotices, LostLine, OfflineLine } from "../board/src/ly1/Offline";

describe("the backoffs", () => {
  it("the socket's: half a second, doubling, never more than 5 s (live again within seconds of the network's return)", () => {
    expect([1, 2, 3, 4, 5, 6, 40].map(n => retryAfter(n, SOCKET_RETRY))).toEqual([500, 1000, 2000, 4000, 5000, 5000, 5000]);
  });
  it("the update check's: 1 s up to 30 s", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 100].map(n => retryAfter(n, UPDATE_RETRY))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });
  it("no failures yet waits the base", () => {
    expect(retryAfter(0, SOCKET_RETRY)).toBe(500);
  });
  it("a socket is silent after two missed pulses and some slack", () => {
    expect(silent(0, SILENT_MS - 1)).toBe(false);
    expect(silent(0, SILENT_MS)).toBe(true);
  });
});

describe("an action the network lost", () => {
  it("names what it was, says it didn't go through and that the text is kept", () => {
    expect(lostLine({ kind: "answer", id: "D12", text: "Ship it" }, "offline")).toBe("Your answer to D12 didn't go through: the board can't be reached. What you typed is kept; send it again once the board is back.");
    expect(lostLine({ kind: "answers", answers: [{ id: "L8", text: "Good" }, { id: "D8", text: "Yes" }] }, "offline")).toMatch(/^Your answers to L8 and D8 didn't go through.*What you typed is kept/);
    expect(lostLine({ kind: "todo", text: "x" }, "offline")).toMatch(/^Your new feature didn't go through/);
    expect(lostLine({ kind: "task", text: "x" }, "offline")).toMatch(/^Your new task didn't go through.*kept/);
    expect(lostLine({ kind: "question", text: "why?" }, "offline")).toMatch(/^Your question didn't go through.*kept/);
    expect(lostLine({ kind: "question", text: "and?", followUp: "Q3" }, "offline")).toMatch(/^Your response on Q3 didn't go through.*kept/);
  });
  it("claims nothing kept where nothing was typed, or the dialog took it with it", () => {
    for (const a of [{ kind: "move", id: "T4", before: null }, { kind: "question", about: "T5" }, { kind: "question", makeIdea: "Q3" }, { kind: "question", makeTask: "Q3" }, { kind: "edit", id: "T4", text: "x" }] as const) {
      const line = lostLine(a, "offline");
      expect(line).toContain("didn't go through: the board can't be reached.");
      expect(line).not.toContain("kept");
    }
    expect(lostLine({ kind: "move", id: "T4", before: null }, "offline")).toBe("That change didn't go through: the board can't be reached. Try again once the board is back.");
  });
  it("no answer in time: it may have landed, so check before sending again", () => {
    expect(lostLine({ kind: "answer", id: "D12", text: "Ship it" }, "timeout")).toBe("Your answer to D12 may not have gone through: the board didn't answer. What you typed is kept; check the board before sending it again.");
  });
});

describe("the header's lines: levain Notices (v0.12.0)", () => {
  it("offline: a muted Notice, a quiet status", () => {
    const html = renderToStaticMarkup(createElement(OfflineLine));
    expect(html).toContain(OFFLINE_TEXT);
    expect(html).toContain('role="status"');
    expect(html).toContain('data-notice=""');
    expect(html).toContain('data-tone="muted"');
    expect(OFFLINE_TEXT).toBe("Offline, reconnecting…");
  });
  it("a lost action: an error Notice, an alert with Dismiss", () => {
    const html = renderToStaticMarkup(createElement(LostLine, { text: "Your answer to D12 didn't go through", onDismiss: () => {} }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-tone="error"');
    expect(html).toContain("Your answer to D12 didn&#x27;t go through");
    expect(html).toContain("Dismiss");
  });
  it("both stack under the header, offline first; neither, nothing", () => {
    const both = renderToStaticMarkup(createElement(ConnectionNotices, { offline: true, lost: "Your new idea didn't go through", onDismiss: () => {}, className: "px-lg" }));
    expect(both.match(/data-notice=""/g)).toHaveLength(2);
    expect(both.indexOf("data-offline")).toBeLessThan(both.indexOf("data-lost"));
    expect(renderToStaticMarkup(createElement(ConnectionNotices, { offline: false, lost: null, onDismiss: () => {} }))).toBe("");
  });
});

/** A WebSocket stand-in: the test opens, messages and closes it. */
class FakeSocket {
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  closed = false;
  close() { this.closed = true; this.readyState = 3; }
  up() { this.readyState = 1; this.onopen?.({}); }
  say(data: string) { this.onmessage?.({ data }); }
  /** the server or the network closes it */
  down() { this.readyState = 3; this.onclose?.({}); }
}

describe("keepLive", () => {
  let sockets: FakeSocket[], said: unknown[], ups: boolean[], loadErrors: unknown[], win: EventTarget, doc: EventTarget & { visibilityState: string };
  const start = (o: Partial<LiveOptions> = {}) => keepLive({
    load: null, open: () => { const s = new FakeSocket(); sockets.push(s); return s as never; },
    onMessage: d => said.push(d), onConnected: u => ups.push(u), onLoadError: e => loadErrors.push(e), win, doc, ...o,
  });
  const last = () => sockets.at(-1)!;
  beforeEach(() => {
    vi.useFakeTimers();
    sockets = []; said = []; ups = []; loadErrors = [];
    win = new EventTarget();
    doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  });
  afterEach(() => vi.useRealTimers());

  it("with the board in hand, opens the socket at once and passes its messages on", () => {
    const stop = start();
    expect(sockets).toHaveLength(1);
    last().up();
    last().say('{"type":"pulse"}');
    expect(ups).toEqual([true]);
    expect(said).toEqual(['{"type":"pulse"}']);
    stop();
  });

  it("a first load that fails is asked again with the backoff; the socket starts once it brings a board", async () => {
    let tries = 0;
    const stop = start({ load: () => (++tries < 3 ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(true)) });
    await vi.advanceTimersByTimeAsync(0);
    expect(tries).toBe(1);
    expect(loadErrors).toHaveLength(1);
    expect(sockets).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(499);
    expect(tries).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tries).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tries).toBe(3);
    expect(sockets).toHaveLength(1);
    stop();
  });

  it("a first reply that isn't a board stops there: no socket, no retry", async () => {
    let tries = 0;
    const stop = start({ load: () => { tries++; return Promise.resolve(false); } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(tries).toBe(1);
    expect(sockets).toHaveLength(0);
    stop();
  });

  it("a socket that closes says so and is asked again, sooner once one has opened", async () => {
    const stop = start();
    last().up();
    last().down();
    expect(ups).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(2);
    last().down(); // fails to connect
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);
    last().up(); // back: the backoff starts over
    last().down();
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(4);
    stop();
  });

  it("after two minutes of failures it still asks every 5 s, so it's live again within seconds of the network's return", async () => {
    const stop = start();
    last().down();
    for (let t = 0; t < 120_000; t += 100) { await vi.advanceTimersByTimeAsync(100); if (last().readyState === 0) last().down(); }
    const before = sockets.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(sockets.length).toBe(before + 1);
    last().up();
    expect(ups.at(-1)).toBe(true);
    stop();
  });

  it("an open socket gone silent (a dropped link) is dropped and asked again", async () => {
    const stop = start();
    last().up();
    await vi.advanceTimersByTimeAsync(SILENT_MS - 2000);
    last().say("pulse"); // heard: the clock starts again
    await vi.advanceTimersByTimeAsync(SILENT_MS - 2000);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(sockets[0]!.closed).toBe(true);
    expect(ups).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(500);
    expect(sockets).toHaveLength(2);
    stop();
  });

  it("a socket that never opens (a dropped link hangs it) is given up on and asked again at once, so it's live within OPEN_TIMEOUT_MS of the link's return", async () => {
    const stop = start();
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS - 1);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS * 10); // still hanging: one try per OPEN_TIMEOUT_MS, no more
    expect(sockets).toHaveLength(12);
    last().up();
    expect(ups.at(-1)).toBe(true);
    stop();
  });

  it("offline drops the socket at once; online asks again at once, not at the backoff's end", async () => {
    const stop = start();
    last().up();
    win.dispatchEvent(new Event("offline"));
    expect(sockets[0]!.closed).toBe(true);
    expect(ups).toEqual([true, false]);
    // a few failed tries while offline, the backoff growing
    for (let i = 0; i < 4; i++) { await vi.advanceTimersByTimeAsync(5000); last().down(); }
    const n = sockets.length;
    win.dispatchEvent(new Event("online"));
    expect(sockets.length).toBe(n + 1);
    last().up();
    expect(ups.at(-1)).toBe(true);
    stop();
  });

  it("online leaves a socket alone that's open and heard from lately", () => {
    const stop = start();
    last().up();
    last().say("pulse");
    win.dispatchEvent(new Event("online"));
    expect(sockets).toHaveLength(1);
    stop();
  });

  it("back in view (a Home Screen app resumed): a socket not heard from lately is replaced; hidden does nothing", async () => {
    const stop = start();
    last().up();
    await vi.advanceTimersByTimeAsync(6000); // the app in the background: no pulses
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(sockets).toHaveLength(1);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.closed).toBe(true);
    stop();
  });

  it("stopped: the socket closes, nothing is asked again, the events are let go", async () => {
    const stop = start();
    last().up();
    stop();
    expect(sockets[0]!.closed).toBe(true);
    win.dispatchEvent(new Event("online"));
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(1);
  });
});
