// T908: the board says in its journal when it stalls and why a page's socket closed, and a press sent while one version
// hands over to the next is applied exactly once: the page sends it again with the same ID, and the server applies an ID
// once. The server runs as in test/t880-handover.test.ts, the page as in test/t885-designer-stamp.test.ts.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";

const ROOT = path.resolve(__dirname, "..");
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
async function until<T>(what: string, f: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ;) {
    let v: T | null = null;
    try { v = await f(); } catch {}
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error("never: " + what);
    await wait(30);
  }
}

describe("the board server", () => {
  let dir: string, harness: string, repo: string, child: ChildProcess | null, port: number, said: string;
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const release = (hash: string) => { const r = `${harness}/releases/${hash}`; fs.mkdirSync(r, { recursive: true }); execFileSync("cp", ["-r", ROOT + "/bin", ROOT + "/core", r]); };
  const point = (hash: string) => { fs.symlinkSync(`releases/${hash}`, `${harness}/current.new`); fs.renameSync(`${harness}/current.new`, `${harness}/current`); };
  /** What the server wrote to its journal, a line each. */
  const lines = (re: RegExp) => said.split("\n").filter(l => re.test(l));
  async function serve(hash: string) {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "INVOCATION_ID") env[k] = v;
    // a slow read is made slow by hand, so every GET must read (T912's kept state off);
    // under systemd (INVOCATION_ID) the process only ends at a hand-over: the test starts the next, as the unit does
    const c = spawn(process.execPath, ["--import", dir + "/slow.mjs", `${harness}/releases/${hash}/core/board/server.mjs`], { stdio: ["ignore", "pipe", "pipe"], env: { ...env, SLOW_FILE: dir + "/slow-ms", INVOCATION_ID: "test", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: harness, RINGMASTER_STATE_ROOT: dir + "/states", RINGMASTER_BOARD_PORT: String(port), RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_ASKER: "off", RINGMASTER_BOARD_SHARE_MS: "0" } });
    child = c;
    for (const s of [c.stdout!, c.stderr!]) s.on("data", d => { said += d; });
    await until("the server listens", async () => (await send("GET", "/api/version")).status === 200).catch(e => { throw new Error(`${e.message}; it said: ${said}`); });
  }
  const send = (method: string, at: string, headers: Record<string, string> = {}, body?: unknown) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: at, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject);
    r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  /** A press, with its ID; `todo` leaves one line each time it is applied, so a second effect shows. */
  const press = (id: string | null, text: string, headers: Record<string, string> = {}, project = "proj") => send("POST", `/api/action?project=${project}`, { ...(id ? { "x-board-press": id } : {}), ...headers }, { kind: "todo", text });
  const todos = (): string[] => (fs.existsSync(data("todo.json")) ? JSON.parse(fs.readFileSync(data("todo.json"), "utf8")).map((t: { text: string }) => t.text) : []);
  const socket = () => new Promise<Socket>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: "/api/live?project=proj", headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, s) => { s.on("error", () => {}); s.resume(); resolve(s as Socket); });
    r.on("error", reject);
    r.end();
  });
  /** A page's close frame with `code` (masked, as a browser's is), and words the journal must not repeat. */
  const goodbye = (code: number, why = "") => { const b = Buffer.concat([Buffer.from([code >> 8, code & 255]), Buffer.from(why)]); return Buffer.concat([Buffer.from([0x88, 0x80 | b.length, 0, 0, 0, 0]), b]); };

  beforeEach(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t908-")));
    harness = dir + "/h"; repo = dir + "/proj"; said = "";
    // a free one: 1 start in 25 met a taken port when it was picked at random
    port = await new Promise<number>(r => { const s = http.createServer().listen(0, "127.0.0.1", () => { const { port: p } = s.address() as { port: number }; s.close(() => r(p)); }); });
    for (const name of ["proj", "other"]) {
      put(`${dir}/${name}/.ringmaster/config.json`, { name });
      put(`${dir}/${name}/.ringmaster/team-status.json`, { updated: "x", people: [], done: [] });
      put(`${dir}/${name}/.ringmaster/decisions.json`, { decide: [], look: [], run: [] });
    }
    put(dir + "/machine.json", { projects: [repo, dir + "/other"] });
    // the slow job and the stall, forced from outside the server: reading team-status.json takes as long as slow-ms says,
    // and SIGUSR2 blocks the thread for 2 s in a job the server knows nothing of
    put(dir + "/slow.mjs", `import fs from "node:fs";
const block = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const read = fs.readFileSync;
fs.readFileSync = function (f, ...a) { if (String(f).endsWith("/team-status.json")) { let ms = 0; try { ms = Number(read(process.env.SLOW_FILE, "utf8")); } catch {} block(ms); } return read.call(this, f, ...a); };
process.on("SIGUSR2", () => block(2000));
`);
    release("aaaa"); release("bbbb"); point("aaaa");
    await serve("aaaa");
  }, 30_000);
  afterEach(() => { child?.kill("SIGKILL"); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

  describe("its journal", () => {
    /** Past its start, whose first jobs can be slow on a busy machine (and are then rightly named). */
    const settle = async () => { await send("GET", "/api/state?project=proj"); await wait(600); said = ""; };

    it("a job that holds the thread over 250 ms: one line with its name, project and time, and nothing for a quick one", { timeout: 40_000 }, async () => {
      await settle();
      await send("GET", "/api/state?project=proj");
      expect(lines(/slow job/)).toEqual([]);
      put(dir + "/slow-ms", "400");
      await send("GET", "/api/state?project=proj");
      const [line] = await until("the line", () => { const l = lines(/slow job/); return l.length ? l : null; });
      const m = /^board: slow job: GET \/api\/state, project proj, (\d+) ms/.exec(line!);
      expect(Number(m?.[1])).toBeGreaterThanOrEqual(400);
      // the state read inside the request is its part, not a second line
      expect(lines(/slow job/)).toHaveLength(1);
    });

    it("a slow press names its kind, never its words, and no line names a folder", { timeout: 40_000 }, async () => {
      await settle(); // as the first thing after a start, its answer is a job of its own (T912)
      put(dir + "/slow-ms", "400");
      await press(null, "Private words of the card");
      await send("POST", "/api/action?project=proj", {}, { kind: "Private kind, made up", text: "x" });
      await until("both lines", () => lines(/slow job: action/).length === 2);
      expect(lines(/slow job: action todo, project proj, \d+ ms/)).toHaveLength(1);
      expect(said).not.toMatch(/Private/);
      expect(lines(/^board: /).join("\n")).not.toContain(dir);
    });

    it("the thread held over a second by anything at all: the loop's delay, and how much of it was jobs it knows", { timeout: 40_000 }, async () => {
      await settle();
      await wait(600);
      expect(lines(/event loop/)).toEqual([]);
      child!.kill("SIGUSR2");
      const [line] = await until("the line", () => { const l = lines(/event loop/); return l.length ? l : null; });
      const loop = /^board: event loop (\d+) ms late, (\d+) ms of it in the board's timed jobs/, m = loop.exec(line!);
      expect(Number(m?.[1])).toBeGreaterThan(1000);
      expect(Number(m?.[2])).toBeLessThan(1000);
      // held by a job it does know
      said = "";
      put(dir + "/slow-ms", "1800");
      await send("GET", "/api/state?project=proj");
      const known = await until("the second line", () => loop.exec(lines(/event loop/)[0] ?? ""));
      expect(Number(known[2])).toBeGreaterThan(1000);
    });

    it("each socket's close: why, its age and the bytes not sent; a page's own words are left out", { timeout: 40_000 }, async () => {
      const line = async (n: number) => (await until(`close ${n}`, () => { const l = lines(/socket closed/); return l.length === n ? l : null; })).at(-1)!;
      const shape = (why: string) => new RegExp(`^board: socket closed: ${why}, project proj, open \\d+(\\.\\d)? s, \\d+ bytes unsent`);
      const first = await socket();
      await wait(400);
      first.write(goodbye(1000));
      expect(await line(1)).toMatch(shape("the page closed it"));
      // it was read to the end, and open for as long as that
      const [, open, unsent] = /open ([\d.]+) s, (\d+) bytes/.exec(await line(1))!;
      expect(Number(unsent)).toBe(0);
      expect(Number(open)).toBeGreaterThanOrEqual(0.4);
      expect(Number(open)).toBeLessThan(5);
      (await socket()).write(goodbye(4001, "Private words"));
      expect(await line(2)).toMatch(shape("the page heard nothing for 8 s"));
      (await socket()).write(goodbye(4999, "Private words"));
      expect(await line(3)).toMatch(shape("the page closed it"));
      (await socket()).resetAndDestroy();
      expect(await line(4)).toMatch(shape("the connection was lost \\(ECONNRESET\\)"));
      expect(said).not.toMatch(/Private/);
      // a hand-over closes the ones still open
      await socket();
      point("bbbb");
      expect(await line(5)).toMatch(shape("the server is closing"));
    });

    it("a connection that ends with no goodbye is heard at once, not at the next failed write (T885 saw 6 s)", { timeout: 40_000 }, async () => {
      const s = await socket();
      await wait(300);
      s.end();
      const at = Date.now();
      await until("the line", () => lines(/socket closed: the connection ended/).length);
      expect(Date.now() - at).toBeLessThan(1000);
    });

    it("counts what a page that stopped reading was never sent", { timeout: 40_000 }, async () => {
      put(data("team-status.json"), { updated: "x", people: [], done: Array.from({ length: 4000 }, (_, i) => `T${i}: ${"a done line ".repeat(40)}`) });
      const s = await socket();
      s.pause();
      for (let i = 0; i < 8; i++) { put(data("answers.json"), { n: i }); await wait(600); }
      s.resetAndDestroy();
      const [line] = await until("the line", () => { const l = lines(/socket closed/); return l.length ? l : null; });
      expect(Number(/(\d+) bytes unsent/.exec(line!)?.[1])).toBeGreaterThan(100_000);
    });

    it("a storm is held to 20 lines a minute for each sort, and the others still get through", { timeout: 60_000 }, async () => {
      for (let i = 0; i < 30; i++) (await socket()).write(goodbye(1000));
      await until("20 lines", () => lines(/socket closed/).length >= 20);
      await wait(500);
      expect(lines(/socket closed/)).toHaveLength(20);
      put(dir + "/slow-ms", "400");
      await send("GET", "/api/state?project=proj");
      await until("the slow job's line", () => lines(/slow job/).length);
    });
  });

  describe("a press sent again", () => {
    const ID = () => crypto.randomUUID();
    const file = () => dir + "/states/proj/presses.json";
    const kept = (): { id: string; error?: string }[] => JSON.parse(fs.readFileSync(file(), "utf8")).presses;

    it("with the same ID is applied once and answered as the first was; a new ID, or none, applies", { timeout: 40_000 }, async () => {
      const id = ID();
      expect((await press(id, "One")).json.ok).toBe(true);
      const again = await press(id, "One");
      expect(again.status).toBe(200);
      expect(again.json).toMatchObject({ ok: true, state: { project: { name: "proj" } } });
      expect(todos()).toEqual(["One"]);
      await press(ID(), "One");
      await press(null, "One");
      await press(null, "One");
      expect(todos()).toEqual(["One", "One", "One", "One"]);
    });

    it("across a hand-over whose reply was lost: one effect, though the new server has never seen it", { timeout: 60_000 }, async () => {
      const id = ID(), gone = new Promise(r => child!.once("exit", r));
      // sent, and its reply dropped: the page can't tell this from a press that never arrived
      await new Promise<void>(resolve => {
        const body = JSON.stringify({ kind: "todo", text: "Once" });
        const r = http.request({ host: "127.0.0.1", port, path: "/api/action?project=proj", method: "POST", headers: { host: `localhost:${port}`, "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-board-press": id } });
        r.on("error", () => resolve());
        r.on("close", () => resolve());
        r.end(body);
        void until("it is applied", () => todos().length === 1).then(() => r.destroy());
      });
      point("bbbb");
      await gone;
      // nothing listens now: refused, as the page sees it
      await expect(press(id, "Once")).rejects.toThrow(/ECONNREFUSED/);
      await serve("bbbb");
      expect((await press(id, "Once")).json.ok).toBe(true);
      expect(todos()).toEqual(["Once"]);
      expect((await press(ID(), "Twice")).json.ok).toBe(true);
      expect(todos()).toEqual(["Once", "Twice"]);
    });

    it("a refused one is refused again in the same words", { timeout: 40_000 }, async () => {
      const id = ID(), first = await press(id, "");
      expect(first).toMatchObject({ status: 400, json: { ok: false, error: "an empty to-do" } });
      expect(await press(id, "")).toMatchObject({ status: 400, json: { ok: false, error: "an empty to-do" } });
      expect(todos()).toEqual([]);
      // a refusal can quote the press: only its start is kept
      const long = ID();
      await send("POST", "/api/action?project=proj", { "x-board-press": long }, { kind: "x".repeat(5000) });
      expect(kept().find(p => p.id === long)!.error!.length).toBeLessThanOrEqual(500);
    });

    it("one that throws is a refusal, with an ID or without: the server stays up", { timeout: 40_000 }, async () => {
      // a folder where the to-do list should be, so saving it throws
      fs.mkdirSync(data("todo.json"));
      for (const id of [null, ID()]) expect(await press(id, "Thrown")).toMatchObject({ status: 400, json: { ok: false, error: expect.stringMatching(/^bad action: /) } });
      // a kind that can't be made a string, and one nested deeper than JSON can be written
      expect((await send("POST", "/api/action?project=proj", {}, { kind: { toString: 1 } })).status).toBe(400);
      const deep = await new Promise<number>((resolve, reject) => {
        const r = http.request({ host: "127.0.0.1", port, path: "/api/action?project=proj", method: "POST", headers: { host: `localhost:${port}`, "content-type": "application/json", "x-board-press": ID() } }, res => { res.resume(); resolve(res.statusCode!); });
        r.on("error", reject);
        r.end(`{"kind":"todo","text":${"[".repeat(200_000)}${"]".repeat(200_000)}}`);
      });
      expect(deep).toBe(400);
      expect((await send("GET", "/api/version")).status).toBe(200);
    });

    it("an ID that comes with another action is refused: never a yes for something not done", { timeout: 40_000 }, async () => {
      const id = ID();
      expect((await press(id, "First")).status).toBe(200);
      expect(await press(id, "Second")).toMatchObject({ status: 400, json: { ok: false, error: expect.stringMatching(/another press's ID/) } });
      expect(todos()).toEqual(["First"]);
    });

    it("kept presses that can't be read: no press is risked twice, and a minute later they go again", { timeout: 40_000 }, async () => {
      const id = ID();
      expect((await press(id, "Once")).status).toBe(200);
      put(file(), "{ half a fi");
      expect(await press(id, "Once")).toMatchObject({ status: 400, json: { ok: false, error: expect.stringMatching(/check the board/) } });
      // nor when it is sent once more, though the file can be read by then
      expect((await press(id, "Once")).status).toBe(400);
      expect(todos()).toEqual(["Once"]);
      put(file(), { presses: kept(), unsure: new Date(Date.now() - 61_000).toISOString() });
      expect((await press(ID(), "Next")).status).toBe(200);
      expect(todos()).toEqual(["Once", "Next"]);
      expect(fs.readFileSync(file() + ".unreadable", "utf8")).toBe("{ half a fi");
    });

    it("an ID that can't be kept: nothing is done, and the reply says so", { timeout: 40_000 }, async () => {
      // a folder in the way of the server's temporary file, so the write fails whoever runs the test
      fs.mkdirSync(`${file()}.${child!.pid}.tmp`, { recursive: true });
      expect(await press(ID(), "Lost")).toMatchObject({ status: 400, json: { ok: false, error: expect.stringMatching(/nothing was done/) } });
      expect(todos()).toEqual([]);
      expect((await press(null, "No ID")).status).toBe(200);
    });

    it("told to wait for a new key (T885) nothing was done, so the same ID still applies, once", { timeout: 40_000 }, async () => {
      const id = ID(), waits = { "x-board-key": "dead", "x-board-key-wait": "1" };
      expect((await press(id, "Kept", waits)).status).toBe(409);
      expect(todos()).toEqual([]);
      expect((await press(id, "Kept")).status).toBe(200);
      // sent once more with the dead key: it was applied, so it is answered, not told to wait
      expect((await press(id, "Kept", waits)).status).toBe(200);
      expect(todos()).toEqual(["Kept"]);
    });

    it("one the server was stopped in the middle of isn't guessed at: it says to check", { timeout: 40_000 }, async () => {
      const id = ID();
      await press(id, "Maybe");
      put(file(), { presses: kept().map(({ error: _, ...cut }) => cut) });
      const r = await press(id, "Maybe");
      expect(r.status).toBe(400);
      expect(r.json.error).toMatch(/may have gone through.*check the board/i);
      expect(todos()).toEqual(["Maybe"]);
    });

    it("an ID counts for its own project, one that isn't an ID is ignored, and only the newest are kept", { timeout: 60_000 }, async () => {
      const id = ID();
      await press(id, "Here");
      expect((await press(id, "There", {}, "other")).json.ok).toBe(true);
      expect(JSON.parse(fs.readFileSync(`${dir}/other/.ringmaster/todo.json`, "utf8"))).toHaveLength(1);
      await press("../x y", "Loose");
      await press("../x y", "Loose");
      expect(todos()).toEqual(["Here", "Loose", "Loose"]);
      const f = file(), at = new Date().toISOString();
      put(f, { presses: Array.from({ length: 500 }, () => ({ id: ID(), at, error: "" })) });
      const newest = ID();
      await press(newest, "More");
      expect(kept().length).toBeLessThanOrEqual(200);
      expect(kept().at(-1)).toMatchObject({ id: newest, error: "" });
      // no words of the card in the file
      expect(fs.readFileSync(f, "utf8")).not.toContain("More");
    });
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
  const heard: Record<string, () => void> = {};
  const win: Record<string, unknown> = { HTMLIFrameElement: class {}, addEventListener(k: string, f: () => void) { heard[k] = f; }, removeEventListener() {} };
  const head = new N(1, "HEAD");
  const doc = Object.assign(new N(9), { defaultView: win, head, body: { style: { userSelect: "" } }, visibilityState: "visible", getElementsByTagName: () => [head], querySelector: () => null, querySelectorAll: () => [], createElement: (t: string) => new N(1, t.toUpperCase()), createTextNode: (s: string) => Object.assign(new N(3), { data: s }) });
  class FakeSocket { static last: FakeSocket | null = null; readyState = 0; onopen = null; onclose = null; onmessage: ((m: { data: string }) => void) | null = null; constructor() { FakeSocket.last = this; } close() {} }
  const state = { project: { name: "p" }, queue: { decide: [], look: [], run: [] }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [] };
  const roots: ReturnType<typeof createRoot>[] = [];
  const refused = () => { throw new TypeError("Failed to fetch"); };
  const good = () => Response.json({ ok: true, state });
  let posts: { url: string; id?: string; body: string; at: number }[] = [], online = true;

  /** The board in a page whose POSTs meet `answers` in turn, the last one for good. */
  async function mount(...answers: (() => Response | Promise<Response>)[]) {
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (init.method !== "POST") return Response.json(state);
      posts.push({ url, id: (init.headers as Record<string, string>)["x-board-press"], body: String(init.body), at: Date.now() });
      return (answers.length > 1 ? answers.shift()! : answers[0]!)();
    });
    const api = await import("../board/src/api");
    let b: ReturnType<typeof api.useBoard> | null = null;
    const Probe = () => { b = api.useBoard(); return null; };
    const root = createRoot(doc.createElement("div") as never);
    roots.push(root);
    await act(async () => root.render(h(Probe)));
    await act(async () => {});
    return () => b!;
  }
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const pressed = async (b: () => Awaited<ReturnType<Awaited<ReturnType<typeof mount>>>>) => { let r: { ok: boolean; error?: string } | undefined; await act(async () => { void b().tell({ kind: "answer", id: "D1", text: "Yes" }).then(x => { r = x; }); }); return () => r; };
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    posts = []; online = true;
    for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, IS_REACT_ACT_ENVIRONMENT: true, location: { href: "http://x/?project=p", search: "?project=p", protocol: "http:", host: "x" }, history: { replaceState() {} }, navigator: { get onLine() { return online; } } })) vi.stubGlobal(k, v);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => {
    await act(async () => { for (const root of roots.splice(0)) root.unmount(); });
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("a press nothing answered goes again with the same ID until the board is back, and nobody is told it was lost", async () => {
    const b = await mount(refused, refused, good), r = await pressed(b);
    await tick(3000);
    expect(r()).toEqual({ ok: true });
    expect(posts).toHaveLength(3);
    expect(posts[0]!.id).toMatch(/^[\w-]{8,64}$/);
    expect(new Set(posts.map(p => p.id)).size).toBe(1);
    expect(b().lost).toBeNull();
  });

  it("a proxy's 502 (tailscale serve, the board behind it down) is the same", async () => {
    const b = await mount(() => new Response("Bad Gateway", { status: 502 }), good), r = await pressed(b);
    await tick(3000);
    expect(r()).toEqual({ ok: true });
    expect(posts).toHaveLength(2);
    expect(posts[1]!.id).toBe(posts[0]!.id);
  });

  it("a reply cut off in the middle: the press goes again with its ID, though the server had taken it", async () => {
    const cut = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ok":tr')); c.error(new TypeError("network error")); } }));
    const b = await mount(cut, good), r = await pressed(b);
    await tick(3000);
    expect(r()).toEqual({ ok: true });
    expect(posts).toHaveLength(2);
    expect(posts[1]!.id).toBe(posts[0]!.id);
    expect(b().lost).toBeNull();
  });

  it("a first try that hung for longer than the 6 s, then failed, still goes again", async () => {
    const b = await mount(() => new Promise<Response>((_, no) => setTimeout(() => no(new TypeError("Failed to fetch")), 7000)), good), r = await pressed(b);
    await tick(9000);
    expect(r()).toEqual({ ok: true });
    expect(posts).toHaveLength(2);
  });

  it("a page that isn't the board's isn't asked again", async () => {
    const b = await mount(() => new Response("<html>sign in</html>")), r = await pressed(b);
    await tick(10_000);
    expect(r()).toEqual({ ok: false });
    expect(posts).toHaveLength(1);
  });

  it("at a bare address, every try names the project the page shows: the next server may have another default", async () => {
    vi.stubGlobal("location", { href: "http://x/", search: "", protocol: "http:", host: "x" });
    const b = await mount(refused, good);
    await pressed(b);
    await tick(3000);
    expect(posts.map(p => p.url)).toEqual(["/api/action?project=p", "/api/action?project=p"]);
    // the next server does have another default, and its board is now the one on screen
    await act(async () => { FakeSocket.last!.onmessage!({ data: JSON.stringify({ type: "state", state: { ...state, project: { name: "r" } } }) }); });
    await pressed(b);
    expect(posts.at(-1)!.url).toBe("/api/action?project=r");
    // and one held there, sent once the page shows another project
    const api = await import("../board/src/api");
    vi.stubGlobal("location", { href: "http://x/?project=q", search: "?project=q", protocol: "http:", host: "x" });
    await act(async () => { heard.popstate!(); });
    await tick(100);
    expect(api.project()).toBe("q");
    await act(async () => { void api.told(() => b().tell({ kind: "answer", id: "D1", text: "Yes" }), false, ""); });
    expect(posts.at(-1)!.url).toBe("/api/action?project=r");
  });

  it("each press has an ID of its own", async () => {
    const b = await mount(good);
    await pressed(b); await pressed(b);
    expect(posts).toHaveLength(2);
    expect(posts[0]!.id).not.toBe(posts[1]!.id);
  });

  it("a board that stays away: it stops within seconds and says so, as before", async () => {
    const b = await mount(refused), r = await pressed(b);
    await tick(10_000);
    expect(r()).toEqual({ ok: false });
    expect(b().lost).toMatch(/^Your answer to D1 didn't go through: the board can't be reached/);
    const n = posts.length;
    expect(posts.at(-1)!.at - posts[0]!.at).toBeLessThanOrEqual(6000);
    await tick(20_000);
    expect(posts).toHaveLength(n);
  });

  it("stops at once when the browser says the network is gone", async () => {
    const b = await mount(() => { online = false; return refused(); }), r = await pressed(b);
    await tick(1);
    expect(r()).toEqual({ ok: false });
    expect(posts).toHaveLength(1);
  });

  it("a press the board refused, or took too long over, isn't sent again", async () => {
    const no = await mount(() => Response.json({ ok: false, error: "D1 isn't on the queue", state }, { status: 400 })), r = await pressed(no);
    await tick(10_000);
    expect(r()).toEqual({ ok: false, error: "D1 isn't on the queue" });
    expect(posts).toHaveLength(1);
    posts = [];
    const slow = await mount(() => { throw new DOMException("too long", "TimeoutError"); }), r2 = await pressed(slow);
    await tick(10_000);
    expect(r2()).toEqual({ ok: false });
    expect(slow().lost).toMatch(/may not have gone through/);
    expect(posts).toHaveLength(1);
  });

  it("Restart PM and the PM's harness go again too, each with its ID", async () => {
    const b = await mount(refused, good);
    let said: string | undefined;
    await act(async () => { void b().restartPm().then(x => { said = x; }); });
    await tick(3000);
    expect(said).toBe("");
    expect(posts).toHaveLength(2);
    expect(posts[0]!.id).toBeTruthy();
    expect(posts[1]!.id).toBe(posts[0]!.id);
    posts = [];
    const c = await mount(refused, good);
    await act(async () => { void c().switchPmHarness({ harness: "codex" }).then(x => { said = "harness" + x; }); });
    await tick(3000);
    expect(said).toBe("harness");
    expect(posts).toHaveLength(2);
    expect(posts[1]!.id).toBe(posts[0]!.id);
  });
});

it("the page says why it let a socket go, in a code the server knows", async () => {
  const { keepLive, SILENT_MS } = await import("../board/src/connection");
  vi.useFakeTimers();
  try {
    const closes: unknown[][] = [];
    const s = { readyState: 1, onopen: null as (() => void) | null, onmessage: null, onclose: null, close: (...a: unknown[]) => { closes.push(a); } };
    const stop = keepLive({ load: null, open: () => s as never, onMessage() {}, onConnected() {}, onLoadError() {}, win: new EventTarget(), doc: Object.assign(new EventTarget(), { visibilityState: "visible" }) });
    s.onopen!();
    await vi.advanceTimersByTimeAsync(SILENT_MS + 1000);
    expect(closes[0]?.[0]).toBe(4001);
    stop();
  } finally { vi.useRealTimers(); }
});
