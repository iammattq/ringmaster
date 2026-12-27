// T1000: the iPhone app reaches the board as an approved phone, by a token in a header of its own, at the tailnet name alone.
// It can answer, but never approve what needs a key without its own saved one (T1013); and no browser's request gets in that way.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_NAME, deviceOf, devices, newCode, redeem } from "../core/board/devices.mjs";
import { passkey } from "./helpers/passkey";

const TS = "laptop.example-tail.ts.net", UA = "Ringmaster/1 CFNetwork/3860.100.1 Darwin/25.0.0", HEAD = "0123456789abcdef0123456789abcdef01234567";
const QUEUE = {
  decide: [
    { id: "D-T1m", title: "Merge T1?", q: "It passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t1-x", head: HEAD },
    { id: "D-T2q", title: "Which colour?", q: "Two would do.", rec: "Blue", options: ["Blue", "Red"] },
  ],
  look: [], run: [],
};
let root: string, dir: string, repo: string, keyed: string, child: ChildProcess, port: number;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const data = (f: string) => path.join(repo, ".ringmaster", f);
const answers = () => { try { return JSON.parse(fs.readFileSync(data("decisions-answers.json"), "utf8")); } catch { return {}; } };

type Headers = Record<string, string>;
type Reply = { status: number; headers: http.IncomingHttpHeaders; text: string; json: any };
const ask = (method: string, url: string, headers: Headers, body?: unknown) => new Promise<Reply>((resolve, reject) => {
  const r = http.request({ host: "127.0.0.1", port, path: url, method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers } }, res => {
    let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, headers: res.headers, text: t, json: j }); });
  });
  r.on("error", reject);
  r.end(body === undefined ? undefined : JSON.stringify(body));
});
const live = (headers: Headers) => new Promise<{ status: number; closed: Promise<void> }>((resolve, reject) => {
  const q = http.request({ host: "127.0.0.1", port, path: "/api/live?project=proj", headers: { ...headers, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": Buffer.from("0123456789abcdef").toString("base64") } });
  q.on("upgrade", (_r, s) => resolve({ status: 101, closed: new Promise<void>(done => { s.on("data", () => {}); s.on("error", () => {}); s.on("end", () => s.end()); s.on("close", () => done()); }) }));
  q.on("response", r => { r.resume(); resolve({ status: r.statusCode!, closed: Promise.resolve() }); });
  q.on("error", reject);
  q.end();
});
/** What tailscale serve passes on from the phone. */
const passed = (host = TS): Headers => ({ host, "user-agent": UA, "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https" });
const app = (token: string, more: Headers = {}): Headers => ({ ...passed(), "x-board-app": token, ...more });
const local = (): Headers => ({ host: `localhost:${port}` });
const STATE = "/api/state?project=proj", ACTION = "/api/action?project=proj";
const pairApp = async () => {
  const r = await ask("POST", "/api/pair", passed(), { code: newCode(dir), app: true });
  expect([r.status, r.json]).toEqual([200, { ok: true, token: expect.stringMatching(/^[\w-]{43}$/) }]);
  expect(r.headers["set-cookie"]).toBeUndefined();
  return r.json.token as string;
};
const pairBrowser = async () => {
  const r = await ask("POST", "/api/pair", { ...passed(), origin: `https://${TS}` }, { code: newCode(dir) });
  return /^__Host-ringmaster=([\w-]+)/.exec(r.headers["set-cookie"]![0]!)![1]!;
};

beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1000-"))); dir = `${root}/state/.devices`; repo = `${root}/proj`; keyed = `${root}/etc/press-keys.json`;
  fs.mkdirSync(`${root}/etc`, { mode: 0o755 });
  put(data("config.json"), { name: "proj" }); put(data("decisions.json"), QUEUE); put(data("team-status.json"), { updated: "x", people: [], done: [] });
  put(`${root}/machine.json`, { designer: "Sam", projects: [repo], remoteHost: TS });
  put(`${root}/dist/index.html`, "<title>the board</title>");
  const env: Headers = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
  Object.assign(env, { RINGMASTER_CONFIG: `${root}/machine.json`, RINGMASTER_HARNESS: `${root}/h`, RINGMASTER_STATE: `${root}/state`, RINGMASTER_STATE_ROOT: `${root}/state`, RINGMASTER_BOARD_DIST: `${root}/dist`, RINGMASTER_NOTIFY: "off" });
  port = await new Promise((resolve, reject) => {
    child = spawn("node", [path.join(__dirname, "helpers/keyed-board.mjs"), keyed], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) resolve(Number(m[1])); });
    child.on("exit", code => reject(new Error(`board exited ${code}: ${out}`)));
  });
});
afterEach(async () => { await new Promise(r => { child.once("exit", r); child.kill(); }); fs.rmSync(root, { recursive: true, force: true }); });

describe("an app that was approved", () => {
  it("reads the board, opens its socket and answers", async () => {
    const token = await pairApp();
    expect((await ask("GET", STATE, app(token))).json).toMatchObject({ queue: { decide: [{ id: "D-T1m" }, { id: "D-T2q" }] } });
    for (const r of ["hello", "usage", "flow", "knowledge", "knowledge-docs", "month", "landed", "devices", "computers", "press-keys", "feedback", "feedback-quote", "file", "attachment", "idea-drop"])
      expect([r, (await ask("GET", `/api/${r}?project=proj`, app(token))).status]).toEqual([r, (await ask("GET", `/api/${r}?project=proj`, local())).status]);
    expect((await ask("POST", "/api/upload?project=proj", app(token), {})).status).not.toBe(403);
    expect((await live(app(token))).status).toBe(101);
    expect((await ask("POST", ACTION, app(token), { kind: "answer", id: "D-T2q", text: "Blue" })).status).toBe(200);
    expect(answers()).toEqual({ "D-T2q": "Blue" });
  });

  it("is listed as an app, and is refused from the moment it's removed, its socket too", async () => {
    const token = await pairApp(), open = await live(app(token));
    const { devices: list } = (await ask("GET", "/api/devices", local())).json;
    expect(list).toMatchObject([{ name: "iPhone, Ringmaster app" }]);
    expect(JSON.stringify(list)).not.toContain(token);
    expect((await ask("POST", "/api/devices/remove", local(), { id: list[0].id })).json.devices).toEqual([]);
    await open.closed;
    expect((await ask("GET", STATE, app(token))).status).toBe(403);
    expect((await ask("POST", ACTION, app(token), { kind: "answer", id: "D-T2q", text: "Blue" })).status).toBe(403);
    expect((await live(app(token))).status).toBe(403);
    expect(answers()).toEqual({});
  });

  it("gets a card's chat, and no one gets it without a token or once their phone is removed (T1077)", async () => {
    put(data("card-chats/T1.jsonl"), [{ at: "2026-12-24T10:00:00.000Z", from: "you", text: "Is it done?" }, { at: "2026-12-24T10:00:05.000Z", from: "host", text: "Nearly." }].map(l => JSON.stringify(l)).join("\n") + "\n");
    const CHAT = "/api/card-chat?project=proj&id=T1", token = await pairApp(), said = await ask("GET", CHAT, app(token));
    expect(said.status).toBe(200);
    expect(said.json).toMatchObject({ ok: true, id: "T1", lines: [{ from: "you", text: "Is it done?" }, { from: "host", text: "Nearly." }], history: [{ kind: "asked", id: "D-T1m" }] });
    expect(said.json).toEqual((await ask("GET", CHAT, local())).json);
    expect((await ask("GET", "/api/card-chat?project=proj&id=..%2Fx", app(token))).status).toBe(400);
    const refused = async (headers: Headers) => { const [a, b] = [await ask("GET", CHAT, headers), await ask("GET", STATE, headers)]; expect([a.status, a.json]).toEqual([b.status, b.json]); expect(a.status).toBe(403); };
    for (const no of [passed(), app(""), app("made-up")]) await refused(no);
    await ask("POST", "/api/devices/remove", local(), { id: devices(dir)[0]!.id });
    await refused(app(token));
  });

  it("gets nothing that isn't on the app's list", async () => {
    const token = await pairApp(), no = { ok: false, error: "The app can’t do that. Open the board’s page instead" };
    for (const [method, url] of [["GET", "/"], ["GET", "/pair"], ["GET", "/index.html"], ["GET", "/api/version"], ["GET", "/api/push?project=proj"], ["GET", "/api/nothing"], ["GET", "/api/find-cards?project=proj&q=map"], ["GET", "/api/action"], ["GET", "/api/computers?project=proj&line=mac"], ["GET", "/api/press-keys?project=proj&save=0000"]] as const)
      expect([url, (await ask(method, url, app(token))).json]).toEqual([url, no]);
    for (const url of ["/api/devices/remove", "/api/press-keys?project=proj&save=0000", "/api/push/subscribe", "/api/state?project=proj"])
      expect([url, (await ask("POST", url, app(token), { id: devices(dir)[0]!.id })).json]).toEqual([url, no]);
    expect(devices(dir)).toHaveLength(1);
  });
});

describe("a Drop from the app (T1029)", () => {
  const LIST = "/api/idea-drop?project=proj&id=Q1", files = () => ["questions.json", "question-answers.json"].map(f => fs.readFileSync(data(f), "utf8"));
  beforeEach(() => {
    put(data("questions.json"), [{ id: "Q1", brainstorm: true, text: "Kites that fold flat", at: "2026-12-26T01:00:00.000Z" }]);
    put(data("question-answers.json"), { Q1: { text: "Use thin rods.", at: "2026-12-26T01:05:00.000Z" } });
  });

  it("may ask what would go, once approved and not before", async () => {
    for (const no of [passed(), app(""), app("made-up")]) expect((await ask("GET", LIST, no)).status).toBe(403);
    const list = await ask("GET", LIST, app(await pairApp()));
    expect([list.status, list.json]).toEqual([200, { ok: true, id: "Q1", whole: true, key: expect.stringMatching(/./), title: "Drop this idea?", lines: expect.any(Array), button: expect.any(String) }]);
    expect(list.json).toEqual((await ask("GET", LIST, local())).json);
  });

  // what the board does with a missing or an old key from the designer's own page is in t1028-idea-drop.test.ts
  it("deletes nothing with no key or an old one, nor by the token alone, and the list's key is another once it changed", async () => {
    const me = app(await pairApp()), was = files(), old = (await ask("GET", LIST, me)).json.key;
    put(data("questions.json"), [...JSON.parse(was[0]!), { id: "Q2", followUp: "Q1", text: "And the string?", at: "2026-12-26T02:00:00.000Z" }]);
    const longer = files(), now = (await ask("GET", LIST, me)).json.key;
    expect(now).not.toBe(old);
    for (const more of [{}, { confirm: "" }, { confirm: true }, { confirm: old }, { confirm: now }]) {
      const r = await ask("POST", ACTION, me, { kind: "idea-drop", id: "Q1", ...more });
      expect([more, r.status, r.json.ok]).toEqual([more, 400, false]);
    }
    expect(files()).toEqual(longer);
  });
});

describe("the app's token anywhere else", () => {
  it("is refused at this computer's own address, forwarded or not", async () => {
    const token = await pairApp();
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) for (const headers of [{ host, "x-board-app": token }, app(token, { host })]) {
      expect((await ask("GET", STATE, headers)).status).toBe(403);
      expect((await live(headers)).status).toBe(403);
    }
    expect((await ask("GET", STATE, local())).status).toBe(200); // which lets in what doesn't send it
  });

  it("is refused as a cookie, and a browser's in the header", async () => {
    const token = await pairApp(), browser = await pairBrowser();
    expect((await ask("GET", STATE, { ...passed(), cookie: `__Host-ringmaster=${token}` })).status).toBe(403);
    expect((await ask("GET", STATE, app(browser))).status).toBe(403);
    expect((await live(app(browser))).status).toBe(403);
    expect((await ask("GET", STATE, { ...passed(), cookie: `__Host-ringmaster=${browser}` })).status).toBe(200);
    for (const bad of ["", "made-up", `${token}x`]) expect((await ask("GET", STATE, app(bad))).status).toBe(403);
  });

  it("is refused with anything a browser adds, from another site or the board's own", async () => {
    const token = await pairApp(), browser = await pairBrowser();
    for (const more of [{ origin: "https://evil.example" }, { origin: `https://${TS}` }, { origin: "null" }, { referer: "https://evil.example/" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-mode": "no-cors" }, { cookie: "a=b" }, { cookie: `__Host-ringmaster=${browser}` }] as Headers[]) {
      expect([more, (await ask("GET", STATE, app(token, more))).status]).toEqual([more, 403]);
      expect([more, (await ask("POST", ACTION, app(token, more), { kind: "answer", id: "D-T2q", text: "Blue" })).status]).toEqual([more, 403]);
      expect([more, [400, 403].includes((await live(app(token, more))).status)]).toEqual([more, true]);
    }
    expect(answers()).toEqual({});
    // a page of another site has to ask before it sends the header, and is never told it may
    const pre = await ask("OPTIONS", ACTION, { ...passed(), origin: "https://evil.example", "access-control-request-method": "POST", "access-control-request-headers": "x-board-app" });
    expect(Object.keys(pre.headers).filter(h => h.startsWith("access-control"))).toEqual([]);
  });
});

describe("pairing the app", () => {
  it("takes the code once, and gives no token to what a page could have sent", async () => {
    const code = newCode(dir);
    for (const headers of [{ ...passed(), origin: `https://${TS}` }, { ...passed(), "sec-fetch-site": "same-origin" }, { ...passed(), cookie: "a=b" }, local(), passed(`localhost:${port}`)] as Headers[]) {
      const r = await ask("POST", "/api/pair", headers, { code, app: true });
      expect([headers, r.status, r.json.token]).toEqual([headers, 403, undefined]);
    }
    expect((await ask("POST", "/api/pair", passed(), { code, app: true })).status).toBe(200);
    expect((await ask("POST", "/api/pair", passed(), { code, app: true })).json).toMatchObject({ ok: false, unpaired: true });
    expect(devices(dir)).toHaveLength(1);
  });

  it("replaces the app's own row when it pairs again, and no browser's", async () => {
    await pairBrowser();
    const first = await pairApp(), again = (await ask("POST", "/api/pair", app(first), { code: newCode(dir), app: true })).json.token;
    expect(devices(dir).map(d => d.name)).toEqual([expect.not.stringContaining("Ringmaster app"), "iPhone, Ringmaster app"]);
    expect(deviceOf(dir, first, true)).toBeNull();
    expect((await ask("GET", STATE, app(again))).status).toBe(200);
  });

  it("keeps the app's token and a browser's apart", () => {
    const { token } = redeem(dir, newCode(dir), { name: APP_NAME, app: true })!;
    expect(deviceOf(dir, token)).toBeNull();
    expect(deviceOf(dir, token, true)).toMatchObject({ app: true });
  });
});

describe("an approval that needs a key, from the app", () => {
  const register = (cutover: object) => { put(keyed, { keys: [passkey("ES256", `https://${TS}`).entry], cutover }); fs.chmodSync(keyed, 0o644); };
  it.each([["in the trial", false], ["after the cut-over", true]])("is refused %s, and sent to Safari", async (_n, past) => {
    register(past ? { [repo]: "2020-01-01T00:00:00Z" } : {});
    const token = await pairApp(), rev = (await ask("GET", STATE, app(token))).json.cardRevs["D-T1m"], merge = { kind: "answer", id: "D-T1m", text: "Merge", rev };
    expect((await ask("POST", "/api/touch?project=proj", app(token), merge)).json).toEqual({ ok: true, touch: true });
    for (const more of [{}, { unsigned: "cancelled" }, { signed: { payload: "{}" } }]) {
      const r = await ask("POST", ACTION, app(token), { ...merge, ...more });
      expect([r.status, r.json]).toEqual([428, { ok: false, error: "This approval needs your key. Nothing was done: finish it on the board’s page in Safari" }]);
    }
    // one that needs it holds back all it was sent with
    expect((await ask("POST", ACTION, app(token), { kind: "answers", answers: [{ id: "D-T2q", text: "Blue" }, merge] })).status).toBe(428);
    expect(answers()).toEqual({});
    expect((await ask("POST", ACTION, app(token), { kind: "answer", id: "D-T2q", text: "Blue" })).status).toBe(200);
  });

  it("is taken where the web asks for none: no key is registered", async () => {
    const token = await pairApp();
    expect((await ask("POST", ACTION, app(token), { kind: "answer", id: "D-T1m", text: "Merge" })).status).toBe(200);
  });
});
