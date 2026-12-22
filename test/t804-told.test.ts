// T804: a For you press goes through the board's own actions (`told`): the one action it starts, with keepalive when the
// page is going, to the project it was pressed on (a switch since: that project, nothing changed on the board shown);
// a function that starts no action didn't go; a refusal comes back in the board's own words.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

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
class FakeSocket { readyState = 0; onopen = null; onclose = null; onmessage = null; close() {} }
for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, IS_REACT_ACT_ENVIRONMENT: true, location: { href: "http://x/?project=p", search: "?project=p", protocol: "http:", host: "x" }, history: { replaceState() {} } })) Object.defineProperty(globalThis, k, { value: v, configurable: true });
vi.spyOn(console, "error").mockImplementation(() => {});

const state = { project: { name: "p" }, queue: { decide: [], look: [], run: [] }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [] };
const roots: ReturnType<typeof createRoot>[] = [];
const posts: { url: string; init: RequestInit }[] = [];

async function mount(reply: () => object = () => ({ ok: true })) {
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    if (String(url).includes("/api/action")) { posts.push({ url: String(url), init }); return Promise.resolve(new Response(JSON.stringify(reply()))); }
    return Promise.resolve(new Response(JSON.stringify(state)));
  });
  const api = await import("../board/src/api");
  let b: ReturnType<typeof api.useBoard> | null = null;
  const Probe = () => { b = api.useBoard(); return null; };
  const root = createRoot(doc.createElement("div") as never);
  roots.push(root);
  await act(async () => root.render(h(Probe)));
  await act(async () => {});
  return { api, get: () => b! };
}
afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
  vi.unstubAllGlobals();
  posts.splice(0);
});

it("sends the one action the press starts, with keepalive only when the page is going", async () => {
  const { api, get } = await mount();
  let r!: { ok: boolean };
  await act(async () => { r = await api.told(() => get().act({ kind: "dismiss", id: "W1" }), true); });
  expect(r.ok).toBe(true);
  expect(posts).toHaveLength(1);
  expect(posts[0]!.init.keepalive).toBe(true);
  await act(async () => { await api.told(() => get().act({ kind: "dismiss", id: "W2" })); });
  expect(posts[1]!.init.keepalive).toBeUndefined();
});

it("a press that starts no action didn't go", async () => {
  const { api } = await mount();
  expect(await api.told(() => {})).toEqual({ ok: false });
  expect(posts).toHaveLength(0);
});

it("goes to the project it was pressed on", async () => {
  const { api, get } = await mount();
  await act(async () => { await api.told(() => get().act({ kind: "dismiss", id: "W1" }), false, "other-project"); });
  expect(posts[0]!.url).toContain("?project=other-project");
});

it("a refusal comes back in the board's words", async () => {
  const { api, get } = await mount(() => ({ ok: false, error: "D12 isn't on the queue" }));
  let r!: { ok: boolean; error?: string };
  await act(async () => { r = await api.told(() => get().act({ kind: "answer", id: "D12", text: "Ink" })); });
  expect(r).toEqual({ ok: false, error: "D12 isn't on the queue" });
});

it("reads the board fresh for the project asked, and says null when it isn't a board", async () => {
  const { get } = await mount();
  let s: unknown;
  await act(async () => { s = await get().fresh("p"); });
  expect(s).toMatchObject({ project: { name: "p" } });
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: false, error: "no such project" })));
  await act(async () => { s = await get().fresh("other"); });
  expect(s).toBeNull();
});
