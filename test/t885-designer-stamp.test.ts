// T885: the designer's stamp on an answer survives a dropped live connection, and each press records the question the
// page showed. The board server gives each open page a key over its live socket (T566) and forgets it once that socket is
// gone, so a press sent with the old key was saved with no stamp. Now the page asks the server to wait: a key it doesn't
// know gets a 409 with nothing done, the page takes its new socket's key and sends the press again. The server runs as in
// test/t566-fable-board-only.test.ts, the page as in test/t804-told.test.ts.
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";

const ROOT = path.resolve(__dirname, "..");
const GRACE = 400;
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };

describe("the board server", () => {
  let dir: string, repo: string, child: ChildProcess | null, port: number;
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  function env() {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    return { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_BOARD_PULSE_MS: "200", RINGMASTER_BOARD_KEY_GRACE_MS: String(GRACE), RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
  }
  const serve = () => new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs"], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
  const stop = () => new Promise<void>(r => { if (!child) return r(); child.once("exit", () => r()); child.kill(); child = null; });
  const send = (method: string, at: string, headers: Record<string, string> = {}, body?: unknown) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: at, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject);
    r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const state = async () => (await send("GET", "/api/state?project=proj")).json;
  /** The page's press on decide `id`: `key` its key, `waits` as the page asks (T885), `rev` the question as it was shown. */
  const press = (id: string, key: string, { waits = false, rev, text = "Yes", project = "proj" }: { waits?: boolean; rev?: string; text?: string; project?: string } = {}) =>
    send("POST", `/api/action?project=${project}`, { ...(key ? { "x-board-key": key } : {}), ...(waits ? { "x-board-key-wait": "1" } : {}) }, { kind: "answer", id, text, ...(rev ? { rev } : {}) });
  const bells = () => (fs.existsSync(data("bell.jsonl")) ? fs.readFileSync(data("bell.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
  const last = (id: string) => bells().filter(b => b.kind === "answer" && b.id === id).at(-1);
  /** The page's socket: the key it was sent; `drop` as a lost link ends it. */
  const live = (project = "proj") => new Promise<{ key: string; drop: () => void }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: `/api/live?project=${project}`, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, socket, head) => {
      let all = head.toString("latin1"), done = false;
      const read = () => { const m = /"type":"key","key":"([^"]+)"/.exec(all); if (m && !done) { done = true; resolve({ key: m[1]!, drop: () => socket.destroy() }); } };
      socket.on("data", d => { all += d.toString("latin1"); read(); });
      socket.on("error", () => {});
      read();
    });
    r.on("error", reject);
    r.end();
  });
  const decide = (id: string, over: object = {}) => ({ id, title: "Merge it?", q: "It passed.", rec: "Yes", options: ["Yes", "No"], ...over });

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t885-"));
    repo = dir + "/proj";
    for (const name of ["proj", "other"]) {
      put(`${dir}/${name}/.ringmaster/config.json`, { name });
      put(`${dir}/${name}/.ringmaster/decisions.json`, { decide: [], look: [], run: [] });
    }
    put(data("decisions.json"), { decide: ["D-T1a", "D-T1b", "D-T1c", "D-loose"].map(id => decide(id)), look: [], run: [] });
    put(data("next.json"), [{ id: "T1", text: "The card" }]);
    put(dir + "/machine.json", { designer: "Sam", projects: [repo, dir + "/other"] });
    await serve();
  });
  afterEach(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

  it("a press with a live page's key is stamped", async () => {
    const page = await live();
    expect((await press("D-T1a", page.key, { waits: true })).status).toBe(200);
    expect(last("D-T1a")).toMatchObject({ designer: true, option: "Yes" });
    page.drop();
  });

  it("the cause: once the socket is gone its key stamps nothing; the page is told, nothing is saved, and the new key stamps", async () => {
    const page = await live();
    page.drop();
    await pause(GRACE + 300);
    const r = await press("D-T1a", page.key, { waits: true });
    expect({ status: r.status, saved: last("D-T1a") }).toEqual({ status: 409, saved: undefined });
    expect((await state()).answers).toEqual({});
    const again = await live();
    expect((await press("D-T1a", again.key, { waits: true })).status).toBe(200);
    expect(last("D-T1a")).toMatchObject({ designer: true });
    again.drop();
  });

  it("the same after a server restart, which loses every key", async () => {
    const page = await live();
    await stop();
    await serve();
    const r = await press("D-T1a", page.key, { waits: true });
    expect({ status: r.status, saved: last("D-T1a") }).toEqual({ status: 409, saved: undefined });
    const again = await live();
    expect((await press("D-T1a", again.key, { waits: true })).status).toBe(200);
    expect(last("D-T1a")).toMatchObject({ designer: true });
    again.drop();
  });

  it("a page that has no key yet is told to wait too", async () => {
    expect((await press("D-T1a", "", { waits: true })).status).toBe(409);
    expect(last("D-T1a")).toBeUndefined();
  });

  it("a press that doesn't ask to wait is saved as before, with no stamp: an older page, or anything but the page", async () => {
    for (const [id, key] of [["D-T1a", ""], ["D-T1b", "made-up"]] as const) {
      expect((await press(id, key)).status).toBe(200);
      expect(last(id)).toMatchObject({ text: "Yes" });
      expect(last(id)).not.toHaveProperty("designer");
    }
  });

  it("a key holds a moment longer than its socket, for a press sent as the page goes, then no more", async () => {
    const page = await live();
    page.drop();
    await pause(50);
    expect((await press("D-T1a", page.key)).status).toBe(200);
    expect(last("D-T1a")).toMatchObject({ designer: true });
    await pause(GRACE + 300);
    expect((await press("D-T1b", page.key)).status).toBe(200);
    expect(last("D-T1b")).not.toHaveProperty("designer");
  });

  it("that moment is for an answer alone: a task's model needs a live page's key", async () => {
    const page = await live();
    const task = () => send("POST", "/api/action?project=proj", { "x-board-key": page.key }, { kind: "task", text: "x", model: "fable" });
    expect((await task()).status).toBe(200);
    page.drop();
    await pause(150);
    const r = await task();
    expect(r.status).toBe(400);
    expect(r.json.error).toContain("Fable is picked on the board only");
    expect((await press("D-T1a", page.key)).status).toBe(200);
    expect(last("D-T1a")).toMatchObject({ designer: true });
  });

  it("another project's key stamps nothing here, live or just gone", async () => {
    const other = await live("other");
    expect((await press("D-T1a", other.key, { waits: true })).status).toBe(409);
    other.drop();
    await pause(50);
    await press("D-T1a", other.key);
    expect(last("D-T1a")).not.toHaveProperty("designer");
  });

  it("each press records the question as the page showed it, whether or not its id names an open card", async () => {
    const page = await live();
    const seen = (await state()).cardRevs as Record<string, string>;
    for (const id of ["D-T1a", "D-loose"]) {
      expect((await press(id, page.key, { rev: seen[id] })).status).toBe(200);
      expect(last(id).question).toMatch(/^[0-9a-f]{64}$/);
      expect(last(id)).not.toHaveProperty("decideChanged");
    }
    expect(last("D-loose")).not.toHaveProperty("cardDigest");
    // edited after the page showed it: the digest is the one shown, not the one stored now
    const shown = last("D-loose").question;
    put(data("decisions.json"), { decide: [decide("D-loose", { q: "It failed." })], look: [], run: [] });
    await press("D-loose", page.key, { rev: seen["D-loose"] });
    expect(last("D-loose")).toMatchObject({ question: shown, decideChanged: true });
    await press("D-loose", page.key, { rev: (await state()).cardRevs["D-loose"] });
    expect(last("D-loose").question).not.toBe(shown);
    page.drop();
  });
});

describe("the page", () => {
  class N {
    kids: N[] = []; parent: N | null = null; attrs: Record<string, string> = {}; data = ""; namespaceURI = "http://www.w3.org/1999/xhtml";
    style = { setProperty() {}, removeProperty() {} }; get ownerDocument() { return doc; }
    constructor(public nodeType: number, public tagName = "") {}
    get firstChild() { return this.kids[0] ?? null; } get nextSibling() { return this.parent?.kids[this.parent.kids.indexOf(this) + 1] ?? null; }
    appendChild(c: N) { this.kids.push(c); c.parent = this; return c; } insertBefore(c: N) { return this.appendChild(c); } removeChild(c: N) { this.kids.splice(this.kids.indexOf(c), 1); return c; }
    setAttribute(k: string, v: string) { this.attrs[k] = v; } removeAttribute(k: string) { delete this.attrs[k]; } addEventListener() {} removeEventListener() {}
  }
  const events = new EventTarget();
  const win: Record<string, unknown> = { HTMLIFrameElement: class {}, addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) };
  const head = new N(1, "HEAD");
  const doc: any = Object.assign(new N(9), { defaultView: win, head, body: { style: { userSelect: "" } }, visibilityState: "visible", getElementsByTagName: () => [head], querySelector: () => null, querySelectorAll: () => [], createElement: (t: string) => new N(1, t.toUpperCase()), createTextNode: (s: string) => Object.assign(new N(3), { data: s }) });
  doc.addEventListener = (k: string, f: () => void) => { if (k === "visibilitychange") events.addEventListener(k, f); };
  doc.removeEventListener = (k: string, f: () => void) => events.removeEventListener(k, f);
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    readyState = 1; onopen: (() => void) | null = null; onclose: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null;
    constructor() { sockets.push(this); }
    close() {}
    key(key: string) { this.onmessage!({ data: JSON.stringify({ type: "key", key }) }); }
  }
  const state = { project: { name: "p" }, queue: { decide: [], look: [], run: [] }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [] };
  type Post = { key?: string; waits: boolean; keepalive: boolean };
  const roots: ReturnType<typeof createRoot>[] = [];
  let posts: Post[], good: string;

  /** The board page against a server that knows the key `good` alone. */
  async function mount() {
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (!String(url).includes("/api/action")) return new Response(JSON.stringify(state));
      const sent = init.headers as Record<string, string>;
      const p = { key: sent["x-board-key"], waits: sent["x-board-key-wait"] === "1", keepalive: init.keepalive === true };
      posts.push(p);
      return p.waits && p.key !== good ? Response.json({ ok: false, error: "stale" }, { status: 409 }) : Response.json({ ok: true, state });
    });
    const api = await import("../board/src/api");
    let b: ReturnType<typeof api.useBoard> | null = null;
    const Probe = () => { b = api.useBoard(); return null; };
    const root = createRoot(doc.createElement("div") as never);
    roots.push(root);
    await act(async () => root.render(h(Probe)));
    await act(async () => {});
    return { api, get: () => b!, answer: (id = "D1") => b!.tell({ kind: "answer", id, text: "Yes" }) };
  }
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    posts = []; good = "one"; sockets.splice(0);
    for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, IS_REACT_ACT_ENVIRONMENT: true, location: { href: "http://x/?project=p", search: "?project=p", protocol: "http:", host: "x" }, history: { replaceState() {} } })) vi.stubGlobal(k, v);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => {
    await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it("a press the server has no key for waits for the new socket's key and goes again with it", async () => {
    const m = await mount();
    sockets[0]!.key("one");
    good = "two"; // the link dropped, or the server restarted
    let r: { ok: boolean } | undefined;
    await act(async () => { void m.answer().then(x => { r = x; }); });
    await tick(2000);
    expect(posts).toEqual([{ key: "one", waits: true, keepalive: false }]);
    expect(r).toBeUndefined();
    sockets.at(-1)!.key("two");
    await tick(300);
    expect(posts.slice(1)).toEqual([{ key: "two", waits: false, keepalive: false }]);
    expect(r).toEqual({ ok: true });
  });

  it("with no new key in time the press still goes, as it did before, and isn't lost", async () => {
    const m = await mount();
    sockets[0]!.key("one");
    good = "two";
    let r: { ok: boolean } | undefined;
    await act(async () => { void m.answer().then(x => { r = x; }); });
    await tick(30_000);
    expect(posts).toHaveLength(2);
    expect(posts[1]!.waits).toBe(false);
    expect(r).toEqual({ ok: true });
  });

  it("a page that goes while a press waits sends it then, so it outlives the page", async () => {
    const m = await mount();
    sockets[0]!.key("one");
    good = "two";
    await act(async () => { void m.answer(); });
    await tick(500);
    await act(async () => { events.dispatchEvent(new Event("pagehide")); });
    expect(posts.slice(1)).toEqual([{ key: "one", waits: false, keepalive: true }]);
  });

  it.each(["while a press waits", "before its press is told to wait"])("a page hidden %s sends it then: a phone may end the page with no other word", async (when) => {
    const m = await mount();
    sockets[0]!.key("one");
    good = "two";
    const hide = () => { doc.visibilityState = "hidden"; events.dispatchEvent(new Event("visibilitychange")); };
    try {
      await act(async () => { void m.answer(); if (when.startsWith("before")) hide(); });
      if (when.startsWith("while")) { await tick(500); expect(posts).toHaveLength(1); await act(async () => hide()); }
      expect(posts.slice(1)).toEqual([{ key: "one", waits: false, keepalive: true }]);
    } finally { doc.visibilityState = "visible"; }
  });

  it("a press sent as the page goes doesn't ask to wait: nobody would be there to send it again", async () => {
    const m = await mount();
    sockets[0]!.key("one");
    await act(async () => { await m.api.told(() => void m.answer(), true); });
    expect(posts).toEqual([{ key: "one", waits: false, keepalive: true }]);
  });

  it("a press held across a switch goes to its own project with that project's key, and doesn't wait", async () => {
    const m = await mount();
    sockets[0]!.key("one");
    await act(async () => { await m.api.told(() => void m.answer(), false, "elsewhere"); });
    expect(posts).toEqual([{ key: undefined, waits: false, keepalive: false }]);
    await act(async () => { await m.api.told(() => void m.answer(), false, "p"); });
    expect(posts[1]).toEqual({ key: "one", waits: true, keepalive: false });
  });
});
