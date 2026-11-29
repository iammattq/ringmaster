// T319: a Send that fails must bring the card back (take its ids out of state.answers) and say so; a good Send is as before.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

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
class FakeSocket { readyState = 0; onopen = null; onmessage = null; onclose = null; close() {} }
for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, IS_REACT_ACT_ENVIRONMENT: true, WebSocket: FakeSocket, location: { href: "http://x/", search: "", protocol: "http:", host: "x" }, history: { replaceState() {} } })) Object.defineProperty(globalThis, k, { value: v, configurable: true });
vi.spyOn(console, "error").mockImplementation(() => {});

const board = (answers: Record<string, string> = {}) => ({ project: { name: "p" }, queue: { decide: [], look: [], run: [] }, answers, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [] });
const list = [{ id: "D1", text: "Yes" }, { id: "L1", text: "Good" }];

/** Mounts useBoard against a fake server: `action` answers POST /api/action. */
async function mount(action: () => Promise<Response>) {
  vi.stubGlobal("fetch", (url: string) => (String(url).includes("/api/action") ? action() : Promise.resolve(new Response(JSON.stringify(board({ X1: "kept" }))))));
  const { useBoard } = await import("../board/src/api");
  const { withAnswers } = await import("../board/src/model");
  let b: ReturnType<typeof useBoard> | null = null;
  const Probe = () => { b = useBoard(); return null; };
  const root = createRoot(doc.createElement("div") as never);
  await act(async () => root.render(h(Probe)));
  await act(async () => {});
  const send = async () => { const w = withAnswers(list); let ok = true; await act(async () => { ok = await b!.act({ kind: "answers", answers: list }, w.optimistic, w.revert); }); return ok; };
  return { send, get: () => b!, answers: () => b!.state!.answers };
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("a Send that fails", () => {
  it("refused without a state: the card comes back and the error says to send again", async () => {
    const m = await mount(async () => new Response(JSON.stringify({ ok: false, error: "another origin" })));
    expect(await m.send()).toBe(false);
    expect(m.answers()).toEqual({ X1: "kept" });
    expect(m.get().error).toMatch(/another origin.*didn't go.*send it again/);
  });
  it("a plain network error: the card comes back and the lost line shows", async () => {
    const m = await mount(async () => { throw new TypeError("Failed to fetch"); });
    expect(await m.send()).toBe(false);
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
    const other = m.get().act({ kind: "answer", id: "Z9", text: "Later" }, w2.optimistic);
    expect(await m.send()).toBe(false);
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
