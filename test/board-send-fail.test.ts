// T319: a Send that fails must bring the card back (take its ids out of state.answers) and say so; a good Send is as before.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRESS_AGAIN_MS } from "../board/src/connection";

class N {
  kids: N[] = []; parent: N | null = null; attrs: Record<string, string> = {}; data = ""; namespaceURI = "http://www.w3.org/1999/xhtml";
  style = { setProperty() {}, removeProperty() {} }; get ownerDocument() { return doc; }
  constructor(public nodeType: number, public tagName = "") {}
  get firstChild() { return this.kids[0] ?? null; } get nextSibling() { return this.parent?.kids[this.parent.kids.indexOf(this) + 1] ?? null; }
  appendChild(c: N) { this.kids.push(c); c.parent = this; return c; } insertBefore(c: N) { return this.appendChild(c); } removeChild(c: N) { this.kids.splice(this.kids.indexOf(c), 1); return c; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; } removeAttribute(k: string) { delete this.attrs[k]; } addEventListener() {} removeEventListener() {}
}
const win: Record<string, unknown> = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
const head = new N(1, "HEAD");
const doc = Object.assign(new N(9), { defaultView: win, head, body: { style: { userSelect: "" } }, visibilityState: "visible", getElementsByTagName: () => [head], querySelector: () => null, querySelectorAll: () => [], createElement: (t: string) => new N(1, t.toUpperCase()), createTextNode: (s: string) => Object.assign(new N(3), { data: s }) });
class FakeSocket {
  readyState = 0; onopen = null; onclose = null; close() {}
  onmessage: ((event: { data: string }) => void) | null = null;
  push(state: ReturnType<typeof board> & { at: string }) {
    this.onmessage!({ data: JSON.stringify({ type: "state", state }) });
  }
}
for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, IS_REACT_ACT_ENVIRONMENT: true, location: { href: "http://x/", search: "", protocol: "http:", host: "x" }, history: { replaceState() {} } })) Object.defineProperty(globalThis, k, { value: v, configurable: true });
vi.spyOn(console, "error").mockImplementation(() => {});

const board = (answers: Record<string, string> = {}) => ({ project: { name: "p" }, queue: { decide: [], look: [], run: [] }, answers, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [] });
const list = [{ id: "D1", text: "Yes" }, { id: "L1", text: "Good" }];

/** What a test that waits out a press's retries fakes: the waits and the clock they're counted on. */
const CLOCK = { toFake: ["setTimeout", "clearTimeout", "Date"] as ("setTimeout" | "clearTimeout" | "Date")[] };

const roots: ReturnType<typeof createRoot>[] = [];

/** Mounts useBoard against a fake server: `action` answers POST /api/action. */
async function mount(action: () => Promise<Response>, initial = board({ X1: "kept" })) {
  let socket!: FakeSocket;
  vi.stubGlobal("WebSocket", class extends FakeSocket {
    constructor() { super(); socket = this; }
  });
  vi.stubGlobal("fetch", (url: string) => (String(url).includes("/api/action") ? action() : Promise.resolve(new Response(JSON.stringify(initial)))));
  const { useBoard } = await import("../board/src/api");
  const { withAnswers } = await import("../board/src/model");
  let b: ReturnType<typeof useBoard> | null = null;
  const Probe = () => { b = useBoard(); return null; };
  const root = createRoot(doc.createElement("div") as never);
  roots.push(root);
  await act(async () => root.render(h(Probe)));
  await act(async () => {});
  const send = async () => { const w = withAnswers(list); let ok = true; await act(async () => { ok = await b!.act({ kind: "answers", answers: list }, w.optimistic, w.revert); }); return ok; };
  return { socket, send, get: () => b!, answers: () => b!.state!.answers };
}
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
  vi.unstubAllGlobals();
});

it.each([[0, 1], [1, 0]])("T715: neither answer flashes back when replies arrive in order %i then %i", async (early, late) => {
  const replies: ((response: Response) => void)[] = [];
  const m = await mount(() => new Promise(resolve => replies.push(resolve)));
  const { withAnswers } = await import("../board/src/model");
  const send = (answer: typeof list[number]) => {
    const w = withAnswers([answer]);
    return m.get().act({ kind: "answer", ...answer }, w.optimistic, w.revert);
  };
  let first!: Promise<boolean>, second!: Promise<boolean>;
  await act(async () => { first = send(list[0]); });
  await act(async () => { second = send(list[1]); });
  const both = { X1: "kept", D1: "Yes", L1: "Good" };
  expect(m.answers()).toEqual(both);
  const states = [
    { ...board({ X1: "kept", D1: "Yes" }), at: "2026-12-13T12:00:00.000Z" },
    { ...board(both), at: "2026-12-13T12:00:01.000Z" },
  ];
  for (const i of [early, late]) {
    await act(async () => {
      replies[i](Response.json({ ok: true, state: states[i] }));
      await [first, second][i];
    });
    expect(m.answers()).toEqual(both);
  }
  expect(m.get().state?.at).toBe(states[1].at);
});

it("T715: a refused dismissal restores the alarm after an overlapping Send", async () => {
  const replies: ((response: Response) => void)[] = [];
  const initial = { ...board({ X1: "kept" }), watch: { runs: [{ id: "PC-down" }] } };
  const m = await mount(() => new Promise(resolve => replies.push(resolve)), initial);
  const state = { ...initial, answers: { X1: "kept", D1: "Yes", L1: "Good" } };
  let send!: Promise<boolean>, dismiss!: Promise<boolean>;
  const w = (await import("../board/src/model")).withAnswers(list);
  await act(async () => { send = m.get().act({ kind: "answers", answers: list }, w.optimistic, w.revert); });
  await act(async () => {
    dismiss = m.get().act({ kind: "dismiss", id: "PC-down" }, s => ({ ...s, watch: { ...s.watch!, runs: [] } }));
  });
  expect(m.get().state?.watch?.runs).toEqual([]);
  await act(async () => { replies[0](Response.json({ ok: true, state })); await send; });
  expect(m.get().state?.watch?.runs).toEqual([]);
  await act(async () => { replies[1](Response.json({ ok: false, state, error: "refused" })); expect(await dismiss).toBe(false); });
  expect(m.get().state?.watch?.runs).toEqual(state.watch.runs);
});

describe("T716: socket snapshots and Send replies", () => {
  const answers = { X1: "kept", D1: "Yes", L1: "Good" };
  const reply = { ...board(answers), at: "2026-12-13T12:00:01.000Z" };

  it("an older push after Send cannot bring answered cards back", async () => {
    const m = await mount(async () => Response.json({ ok: true, state: reply }));
    expect(await m.send()).toBe(true);
    await act(async () => {
      m.socket.push({ ...board({ X1: "kept" }), at: "2026-12-13T12:00:00.000Z" });
    });
    expect(m.answers()).toEqual(answers);
  });

  it("a newer push during Send appears only once the older reply settles", async () => {
    let resolve!: (response: Response) => void;
    const m = await mount(() => new Promise(done => { resolve = done; }));
    const w = (await import("../board/src/model")).withAnswers(list);
    let sent!: Promise<boolean>;
    await act(async () => { sent = m.get().act({ kind: "answers", answers: list }, w.optimistic, w.revert); });
    const pushed = { ...board({ ...answers, Z9: "Later" }), at: "2026-12-13T12:00:02.000Z" };
    await act(async () => { m.socket.push(pushed); });
    expect(m.answers()).toEqual(answers);
    await act(async () => {
      resolve(Response.json({ ok: true, state: reply }));
      expect(await sent).toBe(true);
    });
    expect(m.answers()).toEqual(pushed.answers);
  });
});

describe("a Send that fails", () => {
  it("refused without a state: the card comes back and the error says to send again", async () => {
    const m = await mount(async () => new Response(JSON.stringify({ ok: false, error: "another origin" })));
    expect(await m.send()).toBe(false);
    expect(m.answers()).toEqual({ X1: "kept" });
    expect(m.get().error).toMatch(/another origin.*didn't go.*send it again/);
  });
  it("a plain network error: the card comes back and the lost line shows", async () => {
    const m = await mount(async () => { throw new TypeError("Failed to fetch"); });
    vi.useFakeTimers(CLOCK);
    const sent = m.send();
    await vi.advanceTimersByTimeAsync(PRESS_AGAIN_MS + 1000);
    expect(await sent).toBe(false);
    expect(m.answers()).toEqual({ X1: "kept" });
    expect(m.get().lost).toMatch(/Your answers to D1 and L1 didn't go through.*send it again/);
  });
  it("a network error after another state change: still only this Send's ids go", async () => {
    let m!: Awaited<ReturnType<typeof mount>>;
    m = await mount(async () => {
      // something else lands while the request is out (a push, another answer)
      throw new TypeError("Failed to fetch");
    });
    // the interleaved change: a second answer applied through its own optimistic step
    const w2 = (await import("../board/src/model")).withAnswers([{ id: "Z9", text: "Later" }]);
    vi.useFakeTimers(CLOCK);
    const other = m.get().act({ kind: "answer", id: "Z9", text: "Later" }, w2.optimistic);
    const sent = m.send();
    await vi.advanceTimersByTimeAsync(PRESS_AGAIN_MS + 1000);
    expect(await sent).toBe(false);
    await act(async () => { await other; });
    expect(m.answers()).toEqual({ X1: "kept", Z9: "Later" });
    expect(m.get().lost).toMatch(/didn't go through/);
  });
  it("a good Send keeps its answers", async () => {
    let calls = 0;
    const m = await mount(async () => { calls++; return new Response(JSON.stringify({ ok: true, state: board({ X1: "kept", D1: "Yes", L1: "Good" }) })); });
    expect(await m.send()).toBe(true);
    expect(calls).toBe(1);
    expect(m.answers()).toEqual({ X1: "kept", D1: "Yes", L1: "Good" });
    expect(m.get().error).toBeNull();
  });
});

describe("a paired Needs work's decide, hidden only while the Send is in flight (T325)", () => {
  const st = (answers: Record<string, string> = {}) => ({ ...board(answers), queue: { decide: [{ id: "D1", q: "?" }, { id: "D2", q: "?" }], look: [{ id: "L1", what: "w", for: "D1" }], run: [] } }) as never;
  const decides = (s: { queue: { decide: { id: string }[] } }) => s.queue.decide.map(d => d.id);
  it("the pair's Send takes the decide off its optimistic state; the undo puts back just that decide", async () => {
    const { withAnswers } = await import("../board/src/model");
    const w = withAnswers([{ id: "L1", text: "Needs work: x" }], true);
    const after = w.optimistic(st());
    expect(decides(after)).toEqual(["D2"]);
    expect(after.answers).toEqual({ L1: "Needs work: x" });
    const back = w.revert(after);
    expect(decides(back)).toEqual(["D2", "D1"]);
    expect(back.answers).toEqual({});
  });
  it("an old Needs work answer hides nothing: only the Send's own ends a pair, and the server's state replaces it", async () => {
    const { withAnswers } = await import("../board/src/model");
    expect(decides(withAnswers([{ id: "D2", text: "Yes" }], true).optimistic(st({ L1: "Needs work: old" })))).toEqual(["D1", "D2"]);
  });
  it("the single answer action (no `ends`) takes off no decide, as the server's answer path withdraws none", async () => {
    const { withAnswers } = await import("../board/src/model");
    expect(decides(withAnswers([{ id: "L1", text: "Needs work: x" }]).optimistic(st()))).toEqual(["D1", "D2"]);
  });
});
