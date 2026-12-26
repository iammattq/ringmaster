// T1006: the iPhone app's notifications, straight from the board to Apple. Apple is a stand-in here: an HTTP/2 server on
// this computer that checks the token as Apple does and answers what the test says.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { codeOf } from "../board/src/passkey";
import { notifies } from "../board/src/settings/Settings";
import { appKey, BOARD, passkey } from "./helpers/passkey";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1006-")));
for (const k of Object.keys(process.env)) if (k.startsWith("RINGMASTER_")) delete process.env[k];
Object.assign(process.env, { RINGMASTER_STATE_ROOT: `${root}/state`, RINGMASTER_STATE: `${root}/state`, RINGMASTER_CONFIG: `${root}/machine.json`, RINGMASTER_HARNESS: `${root}/h` });
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const TS = "laptop.example-tail.ts.net";
put(`${root}/machine.json`, { designer: "Sam", projects: [`${root}/proj`], remoteHost: TS });
const { MOST, appChannel, appPayload, apps, buttons, dropApp, giveApp, hasAppleKey, install, pauseApp, registerApp } = await import("../core/board/apns.mjs");
const { pressKeys } = await import("../core/press-sign.mjs");
const { permissionItem } = await import("../core/permission.mjs");
const { devices, devicesDir, newCode } = await import("../core/board/devices.mjs");
const { start } = await import("../core/board/server.mjs");

const KEY = "ABCDE12345", TEAM = "TEAM123456", A = "a".repeat(64), B = "b".repeat(64);
const made = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = made.privateKey.export({ format: "pem", type: "pkcs8" }) as string;
const claims = (auth: unknown) => {
  const [head, body, sig] = String(auth).replace(/^bearer /, "").split(".");
  const ok = crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key: made.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"));
  const read = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString());
  return { ok, ...read(head!), ...read(body!) };
};

type Got = { to: string; headers: http2.IncomingHttpHeaders; body: any };
let got: Got[], says: (to: string, h: http2.IncomingHttpHeaders) => [number, string?] | null | Promise<[number, string?]>, apple: http2.Http2Server, hosts: { production: string; sandbox: string };
let dir: string, n = 0, log: string[];
// no way to Apple: it hangs up at once. Not a closed port, which some computers leave unanswered for as long as the sender waits
const deaf = net.createServer(s => s.destroy());
await new Promise<void>(r => deaf.listen(0, "127.0.0.1", r));
const nowhere = `http://127.0.0.1:${(deaf.address() as AddressInfo).port}`;

beforeEach(async () => {
  dir = `${root}/push${++n}`; got = []; says = () => [200]; log = [];
  vi.spyOn(console, "error").mockImplementation((...a) => { log.push(a.join(" ")); });
  apple = http2.createServer();
  apple.on("stream", (s, h) => {
    let t = ""; s.on("error", () => {}); s.on("data", d => t += d);
    s.on("end", async () => {
      const to = String(h[":path"]).replace("/3/device/", ""), said = says(to, h);
      got.push({ to, headers: h, body: JSON.parse(t) });
      const a = await said;
      if (!a) return s.close(http2.constants.NGHTTP2_INTERNAL_ERROR);
      s.respond({ ":status": a[0] }); s.end(a[1] ? JSON.stringify({ reason: a[1] }) : "");
    });
  });
  await new Promise<void>(r => apple.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${(apple.address() as AddressInfo).port}`;
  hosts = { production: at, sandbox: at };
});
afterEach(async () => { vi.restoreAllMocks(); await new Promise(r => apple.close(r)); });
afterAll(() => { deaf.close(); fs.rmSync(root, { recursive: true, force: true }); });

const withKey = async () => { put(`${root}/AuthKey_${KEY}.p8`, pem); says = () => [400, "BadDeviceToken"]; const r = await install(dir, `${root}/AuthKey_${KEY}.p8`, TEAM, { hosts }); says = () => [200]; got = []; return r; };
const phones = [{ id: "app1", app: true }, { id: "app2", app: true }, { id: "web1" }];
const channel = (more: object = {}) => appChannel({ dir, hosts, approved: () => phones, ...more });
const NOTE = { project: "proj", kind: "Decide", id: "D1", title: "Decide · D1", body: "Which colour?" };

describe("sending to Apple", () => {
  it("sends each app the notification, signed with the key, and says which browsers need none", async () => {
    await withKey();
    registerApp(dir, { device: "app1", token: A.toUpperCase(), sandbox: false, replaces: ["web1"] });
    registerApp(dir, { device: "app2", token: B, sandbox: true, replaces: [] });
    expect([...await channel().send(NOTE)]).toEqual(["web1"]);
    expect(got.map(g => g.to)).toEqual([A, B]);
    expect(got[0]!.headers).toMatchObject({ ":method": "POST", "apns-topic": "dev.ringmasterai.app", "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": "proj:D1" });
    expect(claims(got[0]!.headers.authorization)).toMatchObject({ ok: true, alg: "ES256", kid: KEY, iss: TEAM });
    expect(got[0]!.body).toEqual({ aps: { alert: { title: "Decide · D1", body: "Which colour?" }, sound: "default", "thread-id": "proj" }, project: "proj", id: "D1" });
    expect(log).toEqual([]);
  });

  it("goes to the sandbox for a development build alone", async () => {
    await withKey();
    registerApp(dir, { device: "app1", token: A, sandbox: true, replaces: [] });
    await channel({ hosts: { ...hosts, production: nowhere } }).send(NOTE);
    expect(got).toHaveLength(1);
    expect(log).toEqual([]);
  });

  it("gives Apple a plain name to tell one item's from another's, whatever the project is called", async () => {
    await withKey(); registerApp(dir, { device: "app1", token: A });
    for (const project of ["proj", "Café", "p".repeat(80), "two words"]) await channel().send({ ...NOTE, project });
    const ids = got.map(g => String(g.headers["apns-collapse-id"]));
    expect(ids[0]).toBe("proj:D1");
    for (const id of ids.slice(1)) expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(ids).size).toBe(4);
  });
  it("uses one token for most of an hour, then a new one", async () => {
    await withKey();
    registerApp(dir, { device: "app1", token: A });
    let now = Date.now();
    const c = channel({ now: () => now });
    for (const min of [0, 45, 10]) { now += min * 60_000; await c.send(NOTE); }
    const [a, b, d] = got.map(g => g.headers.authorization);
    expect(b).toBe(a);
    expect(claims(d).iat - claims(a).iat).toBe(55 * 60);
  });

  it.each([[410, "Unregistered"], [400, "BadDeviceToken"]])("drops an address that is gone (%i %s) and leaves the browser its own", async (status, reason) => {
    await withKey();
    registerApp(dir, { device: "app1", token: A, replaces: ["web1"] }); registerApp(dir, { device: "app2", token: B });
    says = to => (to === A ? [status, reason] : [200]);
    expect([...await channel().send(NOTE)]).toEqual([]);
    expect(apps(dir).map(a => a.device)).toEqual(["app2"]);
  });

  it("leaves the browser its own when Apple is away, refuses or breaks off, and keeps the address", async () => {
    await withKey();
    registerApp(dir, { device: "app1", token: A, replaces: ["web1"] });
    for (const answer of [() => [503, "ServiceUnavailable"], () => [403, "InvalidProviderToken"], () => null] as (typeof says)[]) { says = answer; expect([...await channel().send(NOTE)]).toEqual([]); }
    expect([...await channel({ hosts: { production: nowhere, sandbox: "" } }).send(NOTE)]).toEqual([]);
    expect(apps(dir)).toHaveLength(1);
    expect(log).toHaveLength(4);
    expect(log.join()).not.toContain(A);
  });

  it("sends nothing to an app that isn't approved any more", async () => {
    await withKey();
    registerApp(dir, { device: "gone", token: A, replaces: ["web1"] }); registerApp(dir, { device: "web1", token: B });
    expect([...await channel().send(NOTE)]).toEqual([]);
    expect(got).toEqual([]);
  });

  it("without a key sends nothing and says so once; one put there later is used at once", async () => {
    registerApp(dir, { device: "app1", token: A, replaces: ["web1"] });
    const c = channel();
    for (let i = 0; i < 3; i++) expect([...await c.send(NOTE)]).toEqual([]);
    expect([got, log]).toEqual([[], ["board: the iPhone app gets no notifications: no Apple key is installed (docs/remote.md)"]]);
    await withKey();
    expect([...await c.send(NOTE)]).toEqual(["web1"]);
  });

  it("uses no key that others can read", async () => {
    await withKey();
    registerApp(dir, { device: "app1", token: A });
    fs.chmodSync(`${dir}/AuthKey_${KEY}.p8`, 0o644);
    await channel().send(NOTE);
    expect([got, hasAppleKey(dir)]).toEqual([[], false]);
    expect(log.join()).toContain("chmod 600");
  });
});

describe("installing the key", () => {
  it("asks Apple whether it knows it, and keeps it for the user alone", async () => {
    expect(await withKey()).toMatchObject({ ok: true, words: expect.stringContaining("Apple knows the key") });
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    for (const f of ["apns.json", `AuthKey_${KEY}.p8`]) expect(fs.statSync(`${dir}/${f}`).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(`${dir}/apns.json`, "utf8"))).toEqual({ keyId: KEY, teamId: TEAM, bundleId: "dev.ringmasterai.app", file: `AuthKey_${KEY}.p8` });
  });
  it("installs nothing that is wrong", async () => {
    put(`${root}/AuthKey_${KEY}.p8`, pem); put(`${root}/AuthKey_ZZZZZ12345.p8`, "not a key"); put(`${root}/key.p8`, pem);
    says = () => [403, "InvalidProviderToken"];
    for (const [file, team, why] of [[`AuthKey_${KEY}.p8`, TEAM, "Apple refused the key (InvalidProviderToken)"], [`AuthKey_${KEY}.p8`, "short", "Team ID"], ["AuthKey_ZZZZZ12345.p8", TEAM, "isn’t a key"], ["key.p8", TEAM, "as Apple named it"], ["AuthKey_NONE012345.p8", TEAM, "can’t be read"]] as const)
      expect(await install(dir, `${root}/${file}`, team, { hosts })).toEqual({ ok: false, words: expect.stringContaining(why) });
    expect(fs.existsSync(dir)).toBe(false);
  });
  it("installs with no way to Apple, and says it wasn't checked", async () => {
    put(`${root}/AuthKey_${KEY}.p8`, pem);
    expect(await install(dir, `${root}/AuthKey_${KEY}.p8`, TEAM, { hosts: { ...hosts, production: nowhere } })).toMatchObject({ ok: true, words: expect.stringContaining("couldn’t be asked") });
    expect(hasAppleKey(dir)).toBe(true);
  });
});

describe("the apps' addresses", () => {
  it("are one a phone, move with a new approval and go with the device", () => {
    expect(registerApp(dir, { device: "app1", token: "not one" })).toBe("not an address for notifications");
    registerApp(dir, { device: "app1", token: A, replaces: ["web1", "web1", 7] });
    registerApp(dir, { device: "app2", token: A, replaces: ["web1"] }); // approved again with nothing left of before
    expect(apps(dir)).toMatchObject([{ device: "app2", token: A, sandbox: false, replaces: ["web1"] }]);
    expect(fs.statSync(`${dir}/apps.json`).mode & 0o777).toBe(0o600);
    giveApp(dir, "app3", "app2"); giveApp(dir, "web2", "web1");
    expect(apps(dir)).toMatchObject([{ device: "app3", replaces: ["web2"] }]);
    dropApp(dir, "web2");
    expect(apps(dir)).toMatchObject([{ device: "app3", replaces: [] }]);
    dropApp(dir, "app3");
    expect(apps(dir)).toEqual([]);
  });
  it("are left out while the app wants none, and its browsers remembered", () => {
    registerApp(dir, { device: "app1", token: A, replaces: ["web1"] });
    pauseApp(dir, "app1");
    expect(apps(dir)).toEqual([]);
    expect(fs.readFileSync(`${dir}/apps.json`, "utf8")).not.toContain(A);
    registerApp(dir, { device: "app1", token: B });
    expect(apps(dir)).toMatchObject([{ token: B, replaces: ["web1"] }]);
    registerApp(dir, { device: "app1", token: B, replaces: [] });
    expect(apps(dir)).toMatchObject([{ replaces: [] }]);
  });
});

describe("the buttons", () => {
  const repo = `${root}/proj`, HEAD = "0123456789abcdef0123456789abcdef01234567", none = { state: "none" };
  const registered = () => { const f = `${root}/etc/press-keys.json`; fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o755 }); fs.writeFileSync(f, JSON.stringify({ keys: [passkey().entry], cutover: {} }), { mode: 0o644 }); const k = pressKeys({ file: f, owner: process.getuid!() }); expect(k.state).toBe("ok"); return k; };
  const queue = (q: object, answers = {}) => { put(`${repo}/.ringmaster/config.json`, { name: "proj" }); put(`${repo}/.ringmaster/decisions.json`, { decide: [], look: [], run: [], ...q }); put(`${repo}/.ringmaster/decisions-answers.json`, answers); };
  const of = (kind: string, id: string, keys: object = none, more = {}) => buttons(repo, { ...NOTE, kind, id, ...more }, keys);

  it("a decide's are its options, numbered in the text", () => {
    queue({ decide: [{ id: "D1", q: "Which?", options: ["Blue", "Red"], rec: "Blue" }, { id: "D2", q: "Go?" }, { id: "D3", q: "Many", options: ["a", "b", "c", "d", "e"] }] });
    expect(of("Decide", "D1")).toMatchObject({ category: "choice.1.2", say: { 1: "Blue", 2: "Red" }, lines: ["1. Blue (recommended)", "2. Red"], rev: expect.any(String) });
    expect(of("Decide", "D2")).toMatchObject({ category: "yesno.1.2", say: { 1: "Yes", 2: "No" } });
    expect(of("Decide", "D3")).toMatchObject({ category: "choice.1.2.3.4", lines: expect.arrayContaining(["5. e (open it to choose this)"]) });
  });
  it("an answer that needs the key has none", () => {
    queue({ decide: [{ id: "D-T1m", q: "Merge T1?", options: ["Merge", "Hold"], rec: "Merge", branch: "feature/t1-x", head: HEAD }] });
    expect(of("Decide", "D-T1m", registered())).toMatchObject({ category: "choice.2", say: { 2: "Hold" }, lines: ["1. Merge (recommended, open it to choose this)", "2. Hold"] });
    expect(of("Decide", "D-T1m")).toMatchObject({ category: "choice.1.2" });
  });
  it("a look's are Good and Needs work, and with a decide or its own options what still is an answer", () => {
    queue({ look: [{ id: "L1", what: "x" }, { id: "L2", what: "x", for: "D1" }, { id: "L3", what: "x", options: ["A", "B"] }, { id: "L4", what: "x", study: true }], decide: [{ id: "D1", q: "Which?" }] });
    expect(of("Look", "L1")).toMatchObject({ category: "look.good.work", say: { good: "Good", work: "Needs work" } });
    expect(of("Look + decide", "L2")).toMatchObject({ category: "look.work" });
    for (const id of ["L3", "L4"]) expect(of("Look", id)).toBeNull();
  });
  it("a run's is Done, a repeat's Silence, and the rest have none", () => {
    queue({ run: [{ id: "R1", what: "x" }, { id: "R2", what: "x", auto: "feedback" }] });
    expect(of("Run", "R1")).toMatchObject({ category: "run.done", say: { done: "Done" } });
    expect(of("Alarm", "W1", none, { key: "Alarm:W1" })).toEqual({ category: "repeat" });
    for (const [kind, id] of [["Run", "R2"], ["Run", "R9"], ["Alarm", "W1"], ["Answer", "Q1"], ["Warning", "C1"]] as const) expect([id, of(kind, id)]).toEqual([id, null]);
  });
  it("a permission prompt can be allowed only when its whole command is there to read", () => {
    const asks = (id: string, command: string) => ({ ...permissionItem("eng4", "Bash", { command }, id), id });
    queue({ run: [asks("R-1", "git push origin main"), asks("R-2", `echo ${"a".repeat(60)}; rm -r build`), asks("R-3", "echo a\nrm -r build")] });
    expect(of("Run", "R-1")).toMatchObject({ category: "choice.1.2", say: { 1: "Allow", 2: "Deny" }, lines: ["1. Allow", "2. Deny"] });
    for (const id of ["R-2", "R-3"]) expect(of("Run", id)).toMatchObject({ category: "choice.2", say: { 2: "Deny" }, lines: ["1. Allow (open it to choose this)", "2. Deny"] });
  });
  it("keeps within what Apple takes: long options go with their buttons, long words are cut", () => {
    const offer = { category: "choice.1", say: { 1: "é".repeat(1500) }, lines: ["1. " + "é".repeat(1500)] };
    expect(appPayload(NOTE, { category: "choice.1", say: { 1: "Blue" }, lines: ["1. Blue"] })).toMatchObject({ aps: { category: "choice.1", alert: { body: "Which colour?\n1. Blue" } }, say: { 1: "Blue" } });
    expect(appPayload(NOTE, offer)).toEqual(appPayload(NOTE));
    const long = appPayload({ ...NOTE, body: "🙂".repeat(3000), key: "k" }, { category: "repeat" });
    expect(Buffer.byteLength(JSON.stringify(long))).toBeLessThanOrEqual(MOST);
    expect(long).toMatchObject({ aps: { category: "repeat" }, key: "k" });
    expect(long.aps.alert.body).toMatch(/^(🙂)+…$/u);
  });
});

describe("the board", () => {
  const state = `${root}/state`, push = `${state}/.push`, phone = { host: TS, "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https" }, repo = `${root}/proj`;
  type Board = { port: number; close: () => Promise<void> };
  let s: Board, web: string[], keyed: object;
  const ask = (method: string, url: string, headers: Record<string, string>, body?: unknown) => new Promise<{ status: number; json: any; cookie: string }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: s.port, path: url, method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json: j, cookie: String(res.headers["set-cookie"]?.[0] ?? "").split(";")[0]! }); });
    });
    r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const local = () => ({ host: `localhost:${s.port}` });
  const app = (token: string) => ({ ...phone, "x-board-app": token });
  const pairApp = async (was?: string) => (await ask("POST", "/api/pair", was ? app(was) : phone, { code: newCode(devicesDir()), app: true })).json.token as string;
  const sub = (i: number) => ({ endpoint: `https://push.example/${i}`, keys: { p256dh: "BPk", auth: "YXV0" } });
  const pairWeb = async (i: number) => { const { cookie } = await ask("POST", "/api/pair", { ...phone, origin: `https://${TS}`, "user-agent": "iPhone Safari/605" }, { code: newCode(devicesDir()), subscription: sub(i) }); expect(cookie).toContain("ringmaster="); return devices(devicesDir()).at(-1)!.id; };
  const rows = async (headers = local()) => (await ask("GET", "/api/devices", headers)).json;
  const queue = (q: object) => put(`${repo}/.ringmaster/decisions.json`, { decide: [], look: [], run: [], ...q });
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 20)); };
  /** A new item, and a wait for `there` of what it should bring; then as long again for what it shouldn't. */
  let made = 0;
  const news = async (there: () => boolean) => { got = []; web = []; queue({ decide: [{ id: `D${++made}`, q: "Which?", options: ["Blue", "Red"], rec: "Blue" }] }); await until(there); await new Promise(r => setTimeout(r, 200)); };

  beforeEach(async () => {
    fs.rmSync(state, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
    put(`${repo}/.ringmaster/config.json`, { name: "proj" }); put(`${repo}/.ringmaster/team-status.json`, { updated: "x", people: [], done: [] }); put(`${root}/dist/index.html`, "the board"); queue({});
    web = []; keyed = { state: "none", keys: [], cutover: {} };
    s = await start(options()) as Board;
    await new Promise(r => setTimeout(r, 200)); // its first look at the project, which announces nothing
  });
  const options = () => {
    const pushLib = { generateVAPIDKeys: () => ({ publicKey: "pub", privateKey: "priv" }), sendNotification: async (x: any) => { web.push(x.endpoint.split("/").at(-1)); } };
    return { port: 0, dist: `${root}/dist`, desktopSend: () => {}, pushLib, appleHosts: hosts, notifyMs: 40, readKeys: () => keyed };
  };
  afterEach(() => s.close());
  const key = () => { put(`${root}/AuthKey_${KEY}.p8`, pem); return install(push, `${root}/AuthKey_${KEY}.p8`, TEAM, { hosts }); };

  it("sends the app its notification with buttons, and the browser on the same phone none", async () => {
    await key();
    const same = await pairWeb(1), other = await pairWeb(2), token = await pairApp();
    expect(await ask("POST", "/api/app-push", app(token), { token: A, sandbox: false, replaces: [same, "made-up", devices(devicesDir()).at(-1)!.id] })).toMatchObject({ status: 200, json: { ok: true, key: true } });
    expect(await rows()).toMatchObject({ appleKey: true, devices: [{ id: same, notify: true, inApp: true }, { id: other, notify: true }, { app: true, notify: true }] });
    expect(JSON.stringify(await rows())).not.toContain(A);
    // the app alone is told which browsers its own stand in for
    expect((await ask("GET", "/api/devices", app(token))).json.devices.map((d: any) => [d.here, d.replaces])).toEqual([[false, undefined], [false, undefined], [true, [same]]]);
    expect(JSON.stringify(await rows())).not.toContain("replaces");
    expect(apps(push)).toMatchObject([{ replaces: [same] }]);
    await news(() => got.length > 0 && web.length > 0);
    expect(got.map(g => [g.to, g.body.aps.category, g.body.say])).toEqual([[A, "choice.1.2", { 1: "Blue", 2: "Red" }]]);
    expect(web).toEqual(["2"]);
    // what a press sends
    expect((await ask("POST", "/api/action?project=proj", app(token), { kind: "answer", id: got[0]!.body.id, text: got[0]!.body.say[1], rev: got[0]!.body.rev })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(`${repo}/.ringmaster/decisions-answers.json`, "utf8"))).toEqual({ [got[0]!.body.id]: "Blue" });
    // Apple didn't take the next one: the browser has it after all
    says = () => [503, "ServiceUnavailable"];
    await news(() => web.length > 1);
    expect(web.sort()).toEqual(["1", "2"]);
    // turned off in the app: the browser's again, and nothing to Apple
    says = () => [200];
    expect((await ask("POST", "/api/app-push", app(token), { off: true })).json).toEqual({ ok: true, key: true });
    expect((await rows()).devices.map((d: any) => [d.notify, d.inApp])).toEqual([[true, undefined], [true, undefined], [undefined, undefined]]);
    await news(() => web.length > 1);
    expect([got, web.sort()]).toEqual([[], ["1", "2"]]);
  });

  it("hands over to a newer release only once the browser has what Apple didn't take", async () => {
    await s.close();
    // only a board that runs from a release looks for a newer one
    fs.cpSync("core", `${root}/h/releases/one/core`, { recursive: true });
    const current = (to: string) => { fs.rmSync(`${root}/h/current`, { force: true }); fs.symlinkSync(`releases/${to}`, `${root}/h/current`); };
    current("one");
    let over = false, answer: (() => void) | null = null;
    s = await (await import(pathToFileURL(`${root}/h/releases/one/core/board/server.mjs`).href)).start({ ...options(), onUpdate: () => { over = true; } });
    await new Promise(r => setTimeout(r, 200));
    await key();
    const same = await pairWeb(1), token = await pairApp();
    await ask("POST", "/api/app-push", app(token), { token: A, sandbox: false, replaces: [same] });
    says = () => new Promise(r => { answer = () => r([503, "ServiceUnavailable"]); });
    await news(() => !!answer);
    current("two");
    await new Promise(r => setTimeout(r, 1500));
    expect([over, web]).toEqual([false, []]);
    answer!();
    await until(() => over);
    expect([over, web]).toEqual([true, ["1"]]);
  });

  it("sends a removed app nothing more, and its browser gets its own again", async () => {
    await key();
    const same = await pairWeb(1), token = await pairApp(), id = devices(devicesDir()).at(-1)!.id;
    await ask("POST", "/api/app-push", app(token), { token: A, sandbox: false, replaces: [same] });
    await news(() => got.length > 0);
    expect([got.length, web]).toEqual([1, []]);
    expect((await ask("POST", "/api/devices/remove", local(), { id })).json.devices).toMatchObject([{ id: same, notify: true }]);
    expect(fs.readFileSync(`${push}/apps.json`, "utf8")).not.toContain(A);
    await news(() => web.length > 0);
    expect([got, web]).toEqual([[], ["1"]]);
    expect((await ask("POST", "/api/app-push", app(token), { token: A })).status).toBe(403);
  });

  it("keeps them through a new approval of the phone", async () => {
    await key();
    const first = await pairApp();
    await ask("POST", "/api/app-push", app(first), { token: A, sandbox: false, replaces: [] });
    const second = await pairApp(first);
    expect(second).not.toBe(first);
    expect((await rows()).devices).toMatchObject([{ app: true, notify: true }]);
    await news(() => got.length > 0);
    expect(got.map(g => g.to)).toEqual([A]);
  });

  it("with no key sends Apple nothing and every browser its own", async () => {
    const same = await pairWeb(1), token = await pairApp();
    expect((await ask("POST", "/api/app-push", app(token), { token: A, sandbox: false, replaces: [same] })).json).toEqual({ ok: true, key: false });
    expect(await rows()).toEqual({ ok: true, host: TS, devices: [expect.objectContaining({ notify: true }), expect.objectContaining({ notify: true })] });
    expect((await rows()).devices.map((d: any) => d.inApp)).toEqual([undefined, undefined]); // its own still come
    await news(() => web.length > 0);
    expect([got, web]).toEqual([[], ["1"]]);
  });

  it("takes an address from an approved app alone", async () => {
    await pairWeb(1);
    const { cookie } = await ask("POST", "/api/pair", { ...phone, origin: `https://${TS}` }, { code: newCode(devicesDir()) }), token = await pairApp(), body = { token: A, sandbox: false };
    for (const headers of [local(), phone, { ...phone, cookie }, app("made-up"), { ...app(token), origin: `https://${TS}` }, { ...app(token), cookie }] as Record<string, string>[]) expect((await ask("POST", "/api/app-push", headers, body)).status).toBe(403);
    expect((await ask("GET", "/api/app-push", app(token))).status).toBe(403);
    expect((await ask("POST", "/api/app-push", app(token), { token: "no" })).status).toBe(400);
    expect(apps(push)).toEqual([]);
  });

  it("lets the app silence a repeat, and still nothing else that isn't its own", async () => {
    const token = await pairApp(), no = { ok: false, error: "The app can’t do that. Open the board’s page instead" };
    expect((await ask("POST", "/api/silence", app(token), { project: "proj", key: "blocked:eng4:x", for: "1h" })).json).toMatchObject({ ok: true, until: expect.any(String) });
    for (const [method, url] of [["GET", "/api/silence"], ["PUT", "/api/silence"], ["POST", "/api/silence/all"], ["GET", "/"], ["GET", "/api/version"], ["GET", "/api/push?project=proj"], ["GET", "/api/repos"], ["GET", "/api/computers?project=proj&line=mac"], ["GET", "/api/press-keys?project=proj&save=0000"],
      ["POST", "/api/push/subscribe"], ["POST", "/api/push/unsubscribe"], ["POST", "/api/devices/remove"], ["POST", "/api/add-project"], ["POST", "/api/client-error"], ["POST", "/api/state?project=proj"]] as const)
      expect([method, url, (await ask(method, url, app(token), method === "GET" ? undefined : {})).json]).toEqual([method, url, no]);
    expect((await ask("POST", "/api/silence", phone, { project: "proj", key: "k", for: "1h" })).status).toBe(403);
  });

  it("lets the app offer its own key, which waits to be saved, and change nothing else of the board's keys", async () => {
    const at = "/api/press-keys?project=proj", token = await pairApp(), mine = appKey(), web = passkey("ES256", BOARD).entry, other = appKey().entry, code = await codeOf(mine.sent);
    keyed = { state: "ok", keys: [web, other], cutover: {} };
    const before = structuredClone(keyed), saved = [{ id: web.id, name: web.name }, { id: other.id, name: other.name, app: true }], waiting = [{ id: mine.id, name: "iPhone app", origin: BOARD, app: true, code }];
    // whatever it says of itself, it is kept as the app's, for this board, and is not among the saved
    const sent = await ask("POST", at, app(token), { ...mine.sent, kind: "passkey", origin: "https://evil.example", board: "https://evil.example" });
    expect([sent.status, sent.json.waiting, sent.json.command]).toEqual([200, waiting, undefined]);
    expect(sent.json.keys).toMatchObject(saved);
    // saving is the page's: no way in for the app, by either method, not even to its own key's command
    const no = { ok: false, error: "The app can’t do that. Open the board’s page instead" };
    for (const [method, url] of [["GET", `${at}&save=${encodeURIComponent(code)}`], ["POST", `${at}&save=${encodeURIComponent(code)}`], ["PUT", at], ["PATCH", at], ["DELETE", at], ["DELETE", `${at}&id=${other.id}`], ["POST", "/api/press-keys/remove?project=proj"]] as const)
      expect([method, url, (await ask(method, url, app(token), method === "GET" ? undefined : { ...mine.sent, id: other.id })).json]).toEqual([method, url, no]);
    // nor does what it sends change a key that is there, saved or waiting: not one again under a new name, not another's id
    for (const body of [{ ...mine.sent, name: "renamed" }, { ...appKey().sent, id: other.id }, { ...other, name: "renamed" }, { ...web, name: "renamed" }, { id: other.id, remove: true }, {}]) {
      await ask("POST", at, app(token), body);
      const { json } = await ask("GET", at, app(token));
      expect([body, json.waiting, json.command, json.keys]).toEqual([body, waiting, undefined, saved.map(k => expect.objectContaining(k))]);
    }
    expect(keyed).toEqual(before);
    // the page does give its command, so what the app was refused above is there to be had
    expect((await ask("GET", `${at}&save=${encodeURIComponent(code)}`, local())).json.command).toContain(mine.id);
  });
});

it("says on a phone's row whether its notifications are on", () => {
  const row = (d: object, key = true) => notifies({ id: "a", name: "x", added: "", seen: "", here: false, ...d }, key);
  expect([row({}), row({ notify: true }), row({ notify: true, inApp: true })]).toEqual([null, "Notifications on", "Its notifications come from the app"]);
  expect([row({ app: true }), row({ app: true, notify: true }), row({ app: true, notify: true }, false)]).toEqual(["Notifications off", "Notifications on", "Notifications on, but this computer has no Apple key to send them with"]);
});
