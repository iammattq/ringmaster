// T912: the board sends less, shares its rebuilds and stops blocking. The socket side (core/board/ws.mjs) on a socket of
// the test's own; the rest on a real server in a temp folder, as in test/t908-board-drops.test.ts.
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net, { type Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// the machine's config and state are read at paths.mjs's import: a temp folder's, set before any import, so nothing here
// reads the real projects or writes their state
const MACHINE = vi.hoisted(() => {
  const d = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "t912-machine-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: d + "/machine.json", RINGMASTER_STATE_ROOT: d + "/state", RINGMASTER_STATE: d + "/state/none", RINGMASTER_HARNESS: d + "/h", RINGMASTER_PROJECT: d + "/none" });
  return d;
});
import { conversationCost, costsRead } from "../core/board/pm.mjs";
import { projects, warmUp } from "../core/board/state.mjs";
import { accept, message } from "../core/board/ws.mjs";

const ROOT = path.resolve(__dirname, "..");
afterAll(() => fs.rmSync(MACHINE, { recursive: true, force: true }));
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
async function until<T>(what: string, f: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ;) {
    let v: T | null = null;
    try { v = await f(); } catch {}
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error("never: " + what);
    await wait(20);
  }
}
/** The server's frames in `b`: each one's op, whether it is compressed, its text and its size on the wire; and what is left over. */
function frames(b: Buffer) {
  const out: { op: number; packed: boolean; text: string; size: number }[] = [];
  for (;;) {
    if (b.length < 2) break;
    let n = b[1]! & 127, at = 2;
    if (n === 126) { if (b.length < 4) break; n = b.readUInt16BE(2); at = 4; }
    else if (n === 127) { if (b.length < 10) break; n = Number(b.readBigUInt64BE(2)); at = 10; }
    if (b.length < at + n) break;
    const packed = !!(b[0]! & 0x40), body = b.subarray(at, at + n);
    // no context is taken over: each message is read by itself, as RFC 7692 says
    out.push({ op: b[0]! & 15, packed, size: at + n, text: (packed ? zlib.inflateRawSync(Buffer.concat([body, Buffer.from([0, 0, 0xff, 0xff])]), { finishFlush: zlib.constants.Z_SYNC_FLUSH }) : body).toString() });
    b = b.subarray(at + n);
  }
  return { out, rest: b };
}

describe("the socket (ws.mjs)", () => {
  const big = (word: string) => JSON.stringify({ type: "state", word, fill: "the same words over and over ".repeat(400) });
  /** A page's socket whose writes finish only when the test says so. */
  function page(offer?: string) {
    const writes: { b: Buffer; done: () => void }[] = [], on: Record<string, (x?: unknown) => void> = {};
    const socket = { write: (b: Buffer | string, cb?: () => void) => { writes.push({ b: Buffer.from(b as Buffer), done: () => cb?.() }); return true; }, on: (k: string, f: () => void) => { on[k] = f; }, setNoDelay() {}, destroy() {} };
    const c = accept({ headers: { upgrade: "websocket", "sec-websocket-key": "x", ...(offer === undefined ? {} : { "sec-websocket-extensions": offer }) } }, socket)!;
    const hello = writes.shift()!.b.toString();
    return { c, writes, hello, on, got: () => writes.map(w => frames(w.b).out[0]!) };
  }
  afterEach(() => { vi.restoreAllMocks(); });

  it("a state is compressed once, however many pages it goes to, and never when no page can read it so", () => {
    const deflate = vi.spyOn(zlib, "deflateRawSync"), m = message(big("one"));
    const plain = page();
    plain.c.state(m);
    expect(deflate).not.toHaveBeenCalled();
    const pages = Array.from({ length: 5 }, () => page("permessage-deflate; client_max_window_bits"));
    for (const p of pages) p.c.state(m);
    expect(deflate).toHaveBeenCalledTimes(1);
    for (const p of pages) {
      expect(p.hello).toMatch(/Sec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover\r\n/);
      expect(p.got()).toEqual([expect.objectContaining({ op: 1, packed: true, text: big("one") })]);
      expect(p.got()[0]!.size).toBeLessThan(big("one").length / 5);
    }
    expect(plain.hello).not.toMatch(/Extensions/);
    expect(plain.got()).toEqual([expect.objectContaining({ op: 1, packed: false, text: big("one") })]);
    // a second message to the same page stands by itself
    pages[0]!.writes[0]!.done();
    pages[0]!.c.state(message(big("two")));
    expect(pages[0]!.got()[1]!.text).toBe(big("two"));
  });

  it("a small message and a control frame go as they are; an offer it can't keep to is not taken", () => {
    const p = page("permessage-deflate");
    p.c.send(JSON.stringify({ type: "key", key: "k" }));
    p.on.data!(Buffer.from([0x89, 0x80, 0, 0, 0, 0]));
    expect(p.got()).toEqual([expect.objectContaining({ op: 1, packed: false }), expect.objectContaining({ op: 10, packed: false })]);
    const takes = (offer: string) => /Extensions/.test(page(offer).hello);
    expect(takes("permessage-deflate; server_max_window_bits=10")).toBe(false);
    expect(takes("permessage-deflate; something_new")).toBe(false);
    expect(takes("x-webkit-deflate-frame")).toBe(false);
    expect(takes("permessage-deflate; server_max_window_bits=10, permessage-deflate; client_no_context_takeover; client_max_window_bits=15")).toBe(true);
  });

  it("behind a state still being sent only the newest waits; a pulse isn't held", () => {
    const p = page("permessage-deflate"), words = () => p.got().map(f => JSON.parse(f.text)).map(m => m.word ?? m.type);
    for (const w of ["1", "2", "3", "4"]) p.c.state(message(big(w)));
    expect(words()).toEqual(["1"]);
    p.c.send(JSON.stringify({ type: "pulse" }));
    expect(words()).toEqual(["1", "pulse"]);
    p.writes[0]!.done();
    expect(words()).toEqual(["1", "pulse", "4"]);
    p.writes[2]!.done();
    expect(p.writes).toHaveLength(3);
    p.c.state(message(big("5")));
    expect(words().at(-1)).toBe("5");
  });

  it("a page that has gone is sent nothing more, and its close says what it was sent", () => {
    const p = page("permessage-deflate"), told: Record<string, unknown>[] = [];
    p.c.onClose(x => told.push(x));
    p.c.state(message(big("1")));
    p.c.state(message(big("2")));
    expect(p.c.open()).toBe(true);
    p.on.end!();
    expect(p.c.open()).toBe(false);
    p.writes[0]!.done();
    expect(p.writes).toHaveLength(1);
    expect(told).toEqual([expect.objectContaining({ why: "the connection ended", states: 1, full: big("1").length, wrote: p.writes[0]!.b.length })]);
  });
});

describe("what the first state after a start needs", () => {
  let at: string;
  beforeEach(() => { at = fs.mkdtempSync(path.join(os.tmpdir(), "t912-cold-")); });
  afterEach(() => { fs.rmSync(at, { recursive: true, force: true }); });
  /** Counts the event loop's turns until stopped. */
  function turns() { let n = 0, on = true; const go = () => { n++; if (on) setImmediate(go); }; setImmediate(go); return { get n() { return n; }, stop() { on = false; } }; }

  it("a long transcript is read in pieces in the background: the last cost stands meanwhile", async () => {
    const reply = (id: string) => JSON.stringify({ type: "assistant", message: { id, model: "claude-opus-5-5", usage: { input_tokens: 1_000_000, output_tokens: 0 } } }) + "\n";
    // tool answers of all sizes, one longer than a piece, and é across the pieces' edges
    const tool = (n: number) => JSON.stringify({ type: "user", text: "é".repeat(n) }) + "\n";
    const main = at + "/s.jsonl", sub = at + "/sub.jsonl";
    fs.writeFileSync(main, tool(700_000) + reply("a") + tool(1_500_001) + reply("b") + tool(10) + reply("b"));
    fs.writeFileSync(sub, tool(600_001) + reply("c"));
    const loop = turns();
    expect(conversationCost([main, sub])).toBeNull();
    expect(conversationCost([main, sub])).toBeNull(); // one read, not two
    await costsRead();
    loop.stop();
    expect(loop.n).toBeGreaterThanOrEqual(5);
    expect(conversationCost([main, sub])).toBe(12);
    fs.appendFileSync(main, reply("d"));
    expect(conversationCost([main, sub])).toBe(16); // a little more is read at once
    fs.appendFileSync(main, tool(700_000) + reply("e"));
    expect(conversationCost([main, sub])).toBe(16);
    await costsRead();
    expect(conversationCost([main, sub])).toBe(20);
  });

  it("is read ahead a piece at a time, with the loop free in between, and one that fails stops nothing", async () => {
    put(at + "/.ringmaster/config.json", { name: "cold", pool: 1 });
    put(at + "/.ringmaster/team-status.json", { people: [], done: Array.from({ length: 95 }, (_, i) => `T${i}: a done line`) });
    expect(projects()).toEqual([]); // none of the machine's own
    const loop = turns(), seen: { name: string; turn: number }[] = [];
    await warmUp(at, { readOnly: true, run: (name: string, fn: () => void) => { seen.push({ name, turn: loop.n }); if (name === "stacks") throw new Error("no git"); fn(); } });
    loop.stop();
    expect(new Set(seen.map(s => s.turn)).size).toBe(seen.length);
    expect(seen.filter(s => s.name === "done lines")).toHaveLength(10);
    expect(seen.findIndex(s => s.name === "stacks")).toBeLessThan(seen.length - 1);
  });
});

describe("the server", () => {
  let dir: string, repo: string, child: ChildProcess | null, port: number, said: string, open: Socket[];
  const data = (rel: string, name = "proj") => path.join(dir, name, ".ringmaster", rel);
  const lines = (re: RegExp) => said.split("\n").filter(l => re.test(l));
  async function serve(env: Record<string, string> = {}) {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "INVOCATION_ID") e[k] = v;
    const c = child = spawn(process.execPath, ["--import", dir + "/slow.mjs", ROOT + "/core/board/server.mjs"], { stdio: ["ignore", "pipe", "pipe"], env: { ...e, SLOW_FILE: dir + "/slow-ms", READS_FILE: dir + "/reads", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/states", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_ASKER: "off", RINGMASTER_SORTER: "off", RINGMASTER_BOARD_PULSE_MS: "60000", ...env } });
    for (const s of [c.stdout!, c.stderr!]) s.on("data", d => { said += d; });
    port = Number(await until("the server listens", () => /localhost:(\d+)/.exec(said)?.[1]).catch(x => { throw new Error(`${x.message}; it said: ${said}`); }));
  }
  const send = (method: string, at: string, headers: Record<string, string> = {}, body?: unknown) => new Promise<{ status: number; json: any; packed: boolean; size: number }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: at, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...headers } }, res => {
      const all: Buffer[] = []; res.on("data", d => all.push(d));
      res.on("end", () => { const b = Buffer.concat(all), packed = res.headers["content-encoding"] === "gzip"; resolve({ status: res.statusCode!, packed, size: b.length, json: JSON.parse((packed ? zlib.gunzipSync(b) : b).toString()) }); });
    });
    r.on("error", reject);
    r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const get = (name = "proj", headers = {}) => send("GET", `/api/state?project=${name}`, headers);
  const press = (body: unknown, headers = {}) => send("POST", "/api/action?project=proj", headers, body);
  /** A page's socket: what it was sent, read as a browser reads it. */
  const live = (name = "proj") => new Promise<{ socket: Socket; got: ReturnType<typeof frames>["out"]; states: () => any[]; key: () => string }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: `/api/live?project=${name}`, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-extensions": "permessage-deflate; client_max_window_bits", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, s, head) => {
      const got: ReturnType<typeof frames>["out"] = [];
      let rest = Buffer.from(head);
      const take = () => { const f = frames(rest); got.push(...f.out); rest = Buffer.from(f.rest); };
      const of = (type: string) => got.filter(f => f.op === 1).map(f => JSON.parse(f.text)).filter(m => m.type === type);
      s.on("data", (d: Buffer) => { rest = Buffer.concat([rest, d]); take(); });
      s.on("error", () => {});
      take();
      open.push(s as Socket);
      resolve({ socket: s as Socket, got, states: () => of("state").map(m => m.state), key: () => of("key")[0]?.key });
    });
    r.on("error", reject);
    r.end();
  });
  /** A page whose first state is in, on a board that has gone quiet. */
  const settled = async (name = "proj") => { const p = await live(name); await until("its first state", () => p.states().length); await wait(500); return p; };

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t912-")));
    repo = dir + "/proj"; said = ""; open = [];
    for (const name of ["proj", "other"]) {
      put(data("config.json", name), { name });
      put(data("team-status.json", name), { updated: "x", people: [], done: Array.from({ length: 200 }, (_, i) => `T${i}: a done line that says much the same as the others`) });
      put(data("decisions.json", name), { decide: [], look: [], run: [] });
    }
    put(dir + "/machine.json", { projects: [repo, dir + "/other"] });
    // each read of team-status.json is counted, and takes as long as slow-ms says: a build is seen from outside, and can be made slow
    put(dir + "/slow.mjs", `import fs from "node:fs";
const read = fs.readFileSync;
fs.readFileSync = function (f, ...a) {
  if (String(f).endsWith("/team-status.json")) {
    fs.appendFileSync(process.env.READS_FILE, String(f).split("/").at(-3) + "\\n");
    let ms = 0; try { ms = Number(read(process.env.SLOW_FILE, "utf8")); } catch {}
    if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  }
  return read.call(this, f, ...a);
};
`);
  });
  afterEach(() => { for (const s of open) s.destroy(); child?.kill("SIGKILL"); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

  describe("sends less", () => {
    it("a page gets its state compressed, and its journal line at the close says by how much", { timeout: 40_000 }, async () => {
      await serve();
      const p = await settled();
      expect(p.got.find(f => JSON.parse(f.text).type === "state")!.packed).toBe(true);
      expect(p.states()[0].project.name).toBe("proj");
      p.socket.destroy();
      const [line] = await until("the line", () => { const l = lines(/socket closed/); return l.length ? l : null; });
      const m = /\d+ bytes unsent, sent \d+ states?, (\d+) KB for (\d+) KB$/.exec(line!);
      expect(Number(m?.[2])).toBeGreaterThan(Number(m?.[1]) * 2);
    });

    it("GET and POST replies are gzipped for a page that takes it, and only for one that does", { timeout: 40_000 }, async () => {
      await serve();
      const zip = { "accept-encoding": "gzip, deflate, br" }, bare = await get(), g = await get("proj", zip);
      expect([bare.packed, g.packed]).toEqual([false, true]);
      expect(g.size).toBeLessThan(bare.size / 2);
      expect({ ...g.json, at: "" }).toEqual({ ...bare.json, at: "" });
      const done = await press({ kind: "todo", text: "One" }, zip);
      expect(done).toMatchObject({ status: 200, packed: true, json: { ok: true } });
      expect(done.json.state.todo.map((t: any) => t.text)).toEqual(["One"]);
      expect((await get("proj", { "accept-encoding": "gzip;q=0" })).packed).toBe(false);
    });

    it("a rebuild that changed nothing but its time isn't sent; the next real change is", { timeout: 40_000 }, async () => {
      await serve();
      const p = await settled(), before = p.states().length;
      const same = fs.readFileSync(data("team-status.json"), "utf8");
      for (let i = 0; i < 3; i++) { put(data("team-status.json"), same); await wait(400); }
      expect(p.states()).toHaveLength(before);
      put(data("todo.json"), [{ id: "T900", text: "New" }]);
      await until("the change", () => p.states().at(-1).todo.some((t: any) => t.text === "New"));
      expect(p.states()).toHaveLength(before + 1);
    });

    it("each page's key is its own and in no state", { timeout: 40_000 }, async () => {
      await serve();
      const a = await settled(), b = await settled();
      expect(a.key()).toMatch(/.{20}/);
      expect(b.key()).not.toBe(a.key());
      for (const p of [a, b]) for (const k of [a.key(), b.key()]) expect(JSON.stringify(p.states())).not.toContain(k);
    });
  });

  it("the first state after a start is told in the journal, once, however many asked for it", { timeout: 40_000 }, async () => {
    await serve();
    const [a, , , c] = await Promise.all([get(), get(), get("other"), settled()]);
    expect(a.json.project.name).toBe("proj");
    expect(c.states()[0].project.name).toBe("proj");
    await get();
    const said = await until("both lines", () => { const l = lines(/first state of/); return l.length >= 2 ? l : null; });
    expect(said.map(l => /first state of (\w+) ready \d+ ms after it was asked for: \d+ ms to build it, \d+ ms the longest step before, \d+ KB$/.exec(l)?.[1]).sort()).toEqual(["other", "proj"]);
  });

  it("a press that is the first thing after a start is saved, and answered with the state it made after the warm-up", { timeout: 40_000 }, async () => {
    await serve();
    const done = await press({ kind: "todo", text: "First" });
    expect(done).toMatchObject({ status: 200, json: { ok: true } });
    expect(done.json.state.todo.map((t: any) => t.text)).toEqual(["First"]);
    expect(await until("the line", () => lines(/first state of proj ready/)[0])).toBeTruthy();
  });

  it("a GET makes no folder of the project's", { timeout: 40_000 }, async () => {
    await serve();
    const inbox = data("inbox"), folders = () => fs.readdirSync(path.dirname(inbox), { withFileTypes: true }).filter(f => f.isDirectory() && f.name !== ".queue-lock").map(f => f.name), before = folders(); // the lock is the state's own
    expect(before).not.toContain("inbox");
    await get();
    expect(folders()).toEqual(before);
    await settled(); // a page's socket does, to watch it
    expect(fs.existsSync(inbox)).toBe(true);
  });

  describe("shares its rebuilds", () => {
    /** The reads counted since the last look, by project, and none from now on. */
    const reads = () => { let t = ""; try { t = fs.readFileSync(dir + "/reads", "utf8"); } catch {} fs.rmSync(dir + "/reads", { force: true }); const n = { proj: 0, other: 0 }; for (const l of t.split("\n")) if (l) n[l as "proj"]++; return n; };
    let changes = 0;
    const change = (name = "proj", text = `Change ${++changes}`) => put(data("todo.json", name), [{ id: "T900", text }]);
    /** The reads one build of a project takes, on a board that has settled; its kept state is then out of date. */
    async function oneBuild(name: string) {
      (await settled(name)).socket.destroy(); // a page has been: its folders are there, so a GET watches them
      await wait(300);
      change(name); await wait(300); reads();
      await get(name);
      const n = reads();
      expect(n[name as "proj"]).toBeGreaterThan(0);
      change(name); await wait(300);
      return n;
    }

    it("10 pages connecting at once to each project, and their GETs, make one rebuild for each project", { timeout: 40_000 }, async () => {
      await serve();
      const p = await oneBuild("proj"), o = await oneBuild("other");
      const pages = await Promise.all(Array.from({ length: 20 }, (_, i) => live(i % 2 ? "other" : "proj")));
      await Promise.all([get("proj"), get("other")]);
      for (const x of pages) await until("its state", () => x.states().length);
      expect(pages.map(x => x.states()[0].project.name)).toEqual(pages.map((_, i) => (i % 2 ? "other" : "proj")));
      expect(reads()).toEqual({ proj: p.proj + o.proj, other: p.other + o.other });
    });

    it("a page that gave up while the board was busy costs no rebuild", { timeout: 40_000 }, async () => {
      await serve();
      await oneBuild("proj");
      const o = await oneBuild("other");
      put(dir + "/slow-ms", "300");
      const busy = get("other");
      await wait(80);
      for (let i = 0; i < 5; i++) {
        const s = net.connect(port, "127.0.0.1");
        s.on("error", () => {});
        s.write(`GET /api/live?project=proj HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\n\r\n`, () => s.destroy());
      }
      await busy;
      put(dir + "/slow-ms", "0");
      await until("their closes", () => lines(/socket closed: .*sent 0 states/).length === 5);
      expect(reads()).toEqual(o);
    });

    it("a state is reused only for its time limit, and not after a change", { timeout: 40_000 }, async () => {
      await serve({ RINGMASTER_BOARD_SHARE_MS: "1000" });
      const p = await oneBuild("proj");
      const [a, b] = [await get(), await get()];
      expect(b.json.at).toBe(a.json.at);
      expect(reads()).toEqual(p);
      await wait(1100);
      expect((await get()).json.at).not.toBe(a.json.at);
      expect(reads()).toEqual(p);
      change("proj", "Seen at once");
      await wait(60);
      expect((await get()).json.todo[0].text).toBe("Seen at once");
    });

    it("a press made while a state is being built is in its own reply and in every state after", { timeout: 40_000 }, async () => {
      await serve();
      const page = await settled();
      change();
      await wait(20);
      put(dir + "/slow-ms", "200");
      const building = get();
      await wait(80);
      const mine = press({ kind: "todo", text: "Mine" }), after = mine.then(() => get());
      const has = (s: any) => s.todo.some((t: any) => t.text === "Mine");
      await building;
      put(dir + "/slow-ms", "0");
      expect(has((await mine).json.state)).toBe(true);
      expect(has((await after).json)).toBe(true);
      await until("the page's", () => has(page.states().at(-1)));
      expect(has((await get()).json)).toBe(true);
    });

    it("after a press every project's next state is new: a press on one shows in the others' switchers", { timeout: 40_000 }, async () => {
      await serve();
      const o = await oneBuild("other");
      await get("other"); await get("other");
      expect(reads()).toEqual(o);
      await press({ kind: "todo", text: "Mine" });
      reads();
      await get("other");
      expect(reads()).toEqual(o);
    });

    it("viewed is answered with no state, and builds none", { timeout: 40_000 }, async () => {
      put(data("decisions.json"), { decide: [{ id: "D1", title: "One", question: "Which?", options: ["A", "B"] }], look: [], run: [] });
      await serve();
      const p = await oneBuild("proj");
      expect((await press({ kind: "viewed", ids: ["D1"] })).json).toEqual({ ok: true });
      expect(fs.readFileSync(dir + "/states/proj/viewed.json", "utf8")).toContain("D1");
      expect(reads().proj).toBeLessThan(p.proj);
    });
  });
});
