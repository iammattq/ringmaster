// T957: each phone is approved once to reach the board: the pairing code and the devices kept (core/board/devices.mjs),
// the board's check on its tailnet name, and the page it gives a device it doesn't know.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CODE_MS, deviceOf, devices, deviceName, newCode, redeem, removeDevice, sawDevice, SEEN_MS, spaced } from "../core/board/devices.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
let dir: string;
beforeEach(() => { dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "t957-")), ".devices"); });
afterEach(() => { fs.rmSync(path.dirname(dir), { recursive: true, force: true }); });

const T0 = Date.parse("2026-12-24T12:00:00Z"), name = "iPhone, Safari";
const pair = (now = T0) => redeem(dir, newCode(dir, now), { name, now })!;

describe("the pairing code", () => {
  it("approves one device, once", () => {
    const code = newCode(dir, T0);
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    const r = redeem(dir, code, { name, now: T0 })!;
    expect(devices(dir)).toEqual([{ id: r.device.id, hash: r.device.hash, name, added: "2026-12-24T12:00:00.000Z", seen: "2026-12-24T12:00:00.000Z" }]);
    expect(deviceOf(dir, r.token)?.id).toBe(r.device.id);
    expect(redeem(dir, code, { name, now: T0 })).toBeNull();
    expect(devices(dir)).toHaveLength(1);
  });

  it("works until it expires, and not from then on", () => {
    expect(redeem(dir, newCode(dir, T0), { name, now: T0 + CODE_MS - 1 })).not.toBeNull();
    expect(redeem(dir, newCode(dir, T0), { name, now: T0 + CODE_MS })).toBeNull();
  });

  it("is refused when wrong or missing, and still works after that", () => {
    const code = newCode(dir, T0);
    for (const bad of ["", "ABCDEFGH", code.slice(1), code + "2", undefined, null, {}]) expect(redeem(dir, bad as string, { name, now: T0 })).toBeNull();
    expect(redeem(dir, code, { name, now: T0 })).not.toBeNull();
    expect(redeem(dir, "", { name, now: T0 })).toBeNull(); // with none made
  });

  it("is the newest one alone", () => {
    const old = newCode(dir, T0), now = newCode(dir, T0);
    expect(redeem(dir, old, { name, now: T0 })).toBeNull();
    expect(redeem(dir, now, { name, now: T0 })).not.toBeNull();
  });

  it("can be typed in small letters, with its dash or spaces", () => {
    const code = newCode(dir, T0);
    expect(spaced(code)).toBe(`${code.slice(0, 4)}-${code.slice(4)}`);
    expect(redeem(dir, ` ${spaced(code).toLowerCase()} `, { name, now: T0 })).not.toBeNull();
  });
});

describe("the devices kept", () => {
  it("are in files of the user's alone, which hold neither a code nor a token", () => {
    const code = newCode(dir, T0);
    const read = () => fs.readdirSync(dir).map(f => { expect(fs.statSync(path.join(dir, f)).mode & 0o777).toBe(0o600); return fs.readFileSync(path.join(dir, f), "utf8"); }).join();
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(read()).not.toContain(code);
    const { token } = redeem(dir, code, { name, now: T0 })!;
    expect(read()).toContain(name);
    expect(read()).not.toContain(token);
  });

  it("let a removed one in no more, and leave the others", () => {
    const a = pair(), b = pair();
    expect(removeDevice(dir, a.device.id)).toBe(true);
    expect(removeDevice(dir, a.device.id)).toBe(false);
    expect(deviceOf(dir, a.token)).toBeNull();
    expect(deviceOf(dir, b.token)?.id).toBe(b.device.id);
  });

  it("take a browser that pairs again as the same one", () => {
    const a = pair(), other = pair();
    const again = redeem(dir, newCode(dir, T0), { name, was: a.token, now: T0 })!;
    expect(again.replaced).toBe(a.device.id);
    expect(devices(dir).map(d => d.id)).toEqual([other.device.id, again.device.id]);
    expect(deviceOf(dir, a.token)).toBeNull();
  });

  it("know when each was last here, written every few minutes at most", () => {
    const { token } = pair();
    expect(sawDevice(dir, deviceOf(dir, token)!, T0 + SEEN_MS - 1)).toBe(false);
    expect(sawDevice(dir, deviceOf(dir, token)!, T0 + SEEN_MS)).toBe(true);
    expect(deviceOf(dir, token)).toMatchObject({ added: "2026-12-24T12:00:00.000Z", seen: "2026-12-24T12:05:00.000Z" });
  });

  it("are none for a missing or broken file, or a row with no hash", () => {
    expect(devices(dir)).toEqual([]);
    expect(deviceOf(dir, "")).toBeNull();
    fs.mkdirSync(dir);
    for (const t of ["{", "{}", "null", '[null, { "id": "a" }, { "id": "b", "hash": "" }]']) {
      fs.writeFileSync(dir + "/devices.json", t);
      expect(devices(dir)).toEqual([]);
      expect(deviceOf(dir, "x")).toBeNull();
    }
  });
});

it("a device is named from its user agent, never with its words", () => {
  const kit = "AppleWebKit/605.1.15 (KHTML, like Gecko)", chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0";
  for (const [ua, want] of [
    [`Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ${kit} Version/18.6 Mobile/15E148 Safari/604.1`, "iPhone, Safari"],
    [`Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ${kit} Mobile/15E148`, "iPhone"],
    [`Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ${kit} CriOS/141.0 Mobile/15E148 Safari/604.1`, "iPhone, Chrome"],
    [`Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`, "Android phone, Chrome"],
    [`Mozilla/5.0 (Linux; Android 10; K) ${chrome} Safari/537.36`, "Android tablet, Chrome"],
    [`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${kit} Version/18.6 Safari/605.1.15`, "Mac, Safari"],
    [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/141.0.0.0`, "Windows computer, Edge"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0", "Linux computer, Firefox"],
    ["<script>alert(1)</script>", "Unknown device"], ["", "Unknown device"], [undefined, "Unknown device"],
  ] as const) expect(deviceName(ua)).toBe(want);
  // an iPad says it's a Mac: its screen tells
  expect(deviceName(`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${kit} Version/18.6 Safari/605.1.15`, true)).toBe("iPad, Safari");
  expect(deviceName(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36`, true)).toBe("Windows computer, Chrome");
});

describe("the board on its tailnet name", () => {
  const TS = "laptop.example-tail.ts.net", IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
  let child: ChildProcess | null = null, port: number;
  const at = (f: string) => path.join(path.dirname(dir), f);
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof v === "string" ? v : JSON.stringify(v)); };
  const subs = () => JSON.parse(fs.readFileSync(at(".push/subscriptions.json"), "utf8"));

  function serve(...args: string[]) {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    return new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs", ...args], {
        env: { ...env, RINGMASTER_CONFIG: at("machine.json"), RINGMASTER_HARNESS: at("h"), RINGMASTER_STATE: path.dirname(dir), RINGMASTER_STATE_ROOT: path.dirname(dir), RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: at("dist"), RINGMASTER_NOTIFY: "off" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.stderr!.on("data", d => { out += d; });
      child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
    });
  }
  type Reply = { status: number; headers: http.IncomingHttpHeaders; text: string; json: any };
  function ask(method: string, url: string, { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {}) {
    return new Promise<Reply>((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const r = http.request({ host: "127.0.0.1", port, path: url, method, headers: { ...(payload ? { "content-type": "application/json" } : {}), ...headers } }, res => {
        let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, headers: res.headers, text: t, json: j }); });
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  }
  /** What tailscale serve passes on from a phone: its name for the board as Host, and who asked. */
  const phone = (cookie = "") => ({ host: TS, "user-agent": IPHONE, "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https", ...(cookie ? { cookie } : {}) });
  const get = (url: string, cookie = "") => ask("GET", url, { headers: phone(cookie) });
  const post = (url: string, body: unknown, cookie = "") => ask("POST", url, { body, headers: { ...phone(cookie), origin: `https://${TS}` } });
  const local = (method: string, url: string, body?: unknown) => ask(method, url, { body, headers: { host: `localhost:${port}` } });
  /** Approves a new phone, with a code as `ringmaster phone` makes one; its cookie. */
  async function approve(cookie = "", subscription?: unknown) {
    const r = await post("/api/pair", { code: newCode(dir), subscription }, cookie);
    expect([r.status, r.json]).toEqual([200, { ok: true }]);
    return r.headers["set-cookie"]![0].split(";")[0];
  }
  /** An open page's socket: how the upgrade was answered, and when it was closed. */
  const live = (headers: Record<string, string>) => new Promise<{ status: number; closed: Promise<void> }>((resolve, reject) => {
    const q = http.request({ host: "127.0.0.1", port, path: "/api/live?project=proj", headers: { ...headers, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": Buffer.from("0123456789abcdef").toString("base64") } });
    q.on("upgrade", (_r, s) => resolve({ status: 101, closed: new Promise<void>(done => { s.on("data", () => {}); s.on("error", () => {}); s.on("end", () => s.end()); s.on("close", () => done()); }) }));
    q.on("response", r => { r.resume(); resolve({ status: r.statusCode!, closed: Promise.resolve() }); });
    q.on("error", reject);
    q.end();
  });

  beforeEach(async () => {
    put("proj/.ringmaster/config.json", { name: "proj" });
    put("proj/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
    put("machine.json", { designer: "Sam", projects: [at("proj")], remoteHost: TS });
    put("dist/index.html", "<title>the board</title>");
    put("dist/assets/app.js", "the board's code");
    put("dist/sw.js", "the worker");
    put("dist/manifest.webmanifest", { name: "Ringmaster" });
    await serve();
  });
  afterEach(() => { child?.removeAllListeners("exit"); child?.kill(); child = null; });

  it("gives a device that isn't approved the page that says so, and nothing of the board's", async () => {
    for (const url of ["/", "/?project=proj", "/pair", "/anything"]) for (const cookie of ["", "__Host-ringmaster=made-up"]) {
      const r = await get(url, cookie);
      expect([url, r.status, r.headers["set-cookie"]]).toEqual([url, 200, undefined]);
      expect(r.text).toContain("This phone isn’t approved");
      expect(r.text).toContain("ringmaster phone");
      expect(r.text).not.toContain("the board</title>");
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.headers["content-security-policy"]).toMatch(/default-src 'none'.*script-src 'nonce-[\w+/=]+'/);
    }
    for (const url of ["/assets/app.js", "/sw.js", "/index.html"]) expect([url, (await get(url)).status]).toEqual([url, 403]);
    // what a browser asks for with no cookie, and which names no project
    expect((await get("/manifest.webmanifest")).json).toEqual({ name: "Ringmaster" });
  });

  it("tells a phone to scan the code and a desktop to type it", async () => {
    const shown = async (ua: string) => {
      const { text } = await ask("GET", "/", { headers: { ...phone(), "user-agent": ua } });
      return [/class="ask lead">(.*?)</.exec(text)![1], text.includes("’s camera")];
    };
    expect(await shown(IPHONE)).toEqual(["Run ringmaster phone on the computer and scan its code. Each phone is approved once.", true]);
    expect(await shown("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36")).toEqual(["Run ringmaster phone on the computer and scan its code. Each device is approved once.", true]);
    for (const os of ["Windows NT 10.0; Win64; x64", "Macintosh; Intel Mac OS X 10_15_7", "X11; Linux x86_64"])
      expect(await shown(`Mozilla/5.0 (${os}) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36`)).toEqual(["Run ringmaster phone on the board’s computer and type its code here. Each device is approved once.", false]);
  });

  it("answers 403 on every /api route, reads and actions, and on the socket", async () => {
    const no = { ok: false, unpaired: true, error: "This phone isn’t approved: run ringmaster phone on the computer and scan its code" };
    for (const url of ["/api/version", "/api/hello", "/api/state?project=proj", "/api/usage", "/api/push?project=proj", "/api/devices", "/api/nothing"]) {
      const r = await get(url);
      expect([url, r.status, r.json]).toEqual([url, 403, no]);
    }
    for (const url of ["/api/action", "/api/client-error", "/api/push/subscribe", "/api/devices/remove", "/api/silence"]) {
      const r = await post(url, {});
      expect([url, r.status, r.json]).toEqual([url, 403, no]);
    }
    expect((await live({ ...phone(), origin: `https://${TS}` })).status).toBe(403);
  });

  it("isn't fooled by a phone that names localhost, which tailscale serve passes on", async () => {
    for (const h of ["x-forwarded-for", "x-forwarded-proto", "tailscale-user-login"]) {
      expect((await ask("GET", "/api/version", { headers: { host: `localhost:${port}`, [h]: "x" } })).status).toBe(403);
      expect((await live({ host: `localhost:${port}`, [h]: "x" })).status).toBe(403);
    }
  });

  it("asks nothing of this computer itself", async () => {
    const page = await local("GET", "/");
    expect(page.text).toContain("the board");
    expect(page.headers["set-cookie"]).toBeUndefined();
    expect((await local("GET", "/api/state?project=proj")).status).toBe(200);
    expect((await ask("GET", "/api/version", { headers: { host: `127.0.0.1:${port}` } })).status).toBe(200);
    expect((await live({ host: `localhost:${port}` })).status).toBe(101);
    expect((await local("GET", "/api/devices")).json).toEqual({ ok: true, host: TS, devices: [] });
    // a code opened here by mistake is still there for the phone
    const code = newCode(dir);
    expect((await local("POST", "/api/pair", { code })).status).toBe(400);
    expect((await post("/api/pair", { code })).status).toBe(200);
  });

  it("lets a phone in from its code on, by a cookie only the browser reads, set again as it's used", async () => {
    const code = newCode(dir), r = await post("/api/pair", { code: spaced(code).toLowerCase() });
    expect(r.status).toBe(200);
    const set = r.headers["set-cookie"]![0];
    expect(set).toMatch(/^__Host-ringmaster=[\w-]{43}; Path=\/; Max-Age=34560000; Secure; HttpOnly; SameSite=Lax$/);
    const cookie = `theme=dark; ${set.split(";")[0]}`;
    const page = await get("/", cookie);
    expect(page.text).toContain("the board");
    expect(page.headers["set-cookie"]).toEqual([set]);
    expect((await get("/assets/app.js", cookie)).status).toBe(200);
    expect((await get("/api/state?project=proj", cookie)).status).toBe(200);
    expect((await live({ ...phone(cookie), origin: `https://${TS}` })).status).toBe(101);
    const { devices: list } = (await get("/api/devices", cookie)).json;
    expect(list).toEqual([{ id: expect.any(String), name: "iPhone, Safari", added: expect.any(String), seen: expect.any(String), here: true }]);
    expect((await local("GET", "/api/devices")).json.devices[0].here).toBe(false);
    // approved, it still can't act as another site
    expect((await ask("POST", "/api/devices/remove", { body: { id: list[0].id }, headers: { ...phone(cookie), origin: "https://evil.example" } })).status).toBe(403);
  });

  it("refuses a used code, an expired one, a wrong one, and one another site sends", async () => {
    const code = newCode(dir);
    expect((await ask("POST", "/api/pair", { body: { code }, headers: { ...phone(), origin: "https://evil.example" } })).status).toBe(403);
    expect((await ask("POST", "/api/pair", { headers: phone() })).status).toBe(403); // no JSON: a plain form
    expect((await get("/api/pair")).status).toBe(404);
    expect((await post("/api/pair", { code })).status).toBe(200);
    for (const bad of [code, newCode(dir, Date.now() - CODE_MS), "ABCDEFGH", "", undefined, { a: 1 }]) {
      const r = await post("/api/pair", { code: bad });
      expect([r.status, r.json.unpaired, r.headers["set-cookie"]]).toEqual([403, true, undefined]);
      expect(r.json.error).toContain("wrong, too old or already used");
    }
    expect(devices(dir)).toHaveLength(1);
  });

  it("stops taking codes for a while when too many are tried", async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await post("/api/pair", { code: "ABCDEFGH" })).status;
    expect(last).toBe(429);
    const code = newCode(dir);
    expect((await post("/api/pair", { code })).status).toBe(429);
    // another device's tries are its own
    expect((await ask("POST", "/api/pair", { body: { code }, headers: { ...phone(), "x-forwarded-for": "100.64.0.3", origin: `https://${TS}` } })).status).toBe(200);
  });

  it("lets an approved phone that opens an old code on to the board, as the phone it was", async () => {
    const cookie = await approve(), before = devices(dir)[0].id;
    const r = await post("/api/pair", { code: "ABCDEFGH" }, cookie);
    expect([r.status, r.json, r.headers["set-cookie"]?.[0]?.split(";")[0] ?? cookie]).toEqual([200, { ok: true }, cookie]);
    expect(devices(dir).map(d => d.id)).toEqual([before]);
    expect((await get("/api/version", cookie)).status).toBe(200);
  });

  it("gives a removed phone its notifications back when it is approved again", async () => {
    const subscription = { endpoint: "https://push.example/a", keys: { p256dh: "p", auth: "a" } };
    await approve("", subscription);
    await local("POST", "/api/devices/remove", { id: devices(dir)[0].id });
    expect(subs()).toEqual([]);
    await approve("", subscription);
    expect(subs()).toEqual([{ ...subscription, at: expect.any(String), device: devices(dir)[0].id }]);
    await approve("", { endpoint: "http://not-a-push-service" }); // approved all the same
    expect(subs()).toHaveLength(1);
  });

  it("refuses a removed phone at its next request, closes its open page and ends its notifications; another stays", async () => {
    const sub = (n: string) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: "p", auth: "a" } });
    const a = await approve(), b = await approve();
    const open = await live({ ...phone(a), origin: `https://${TS}` }), other = await live({ ...phone(b), origin: `https://${TS}` });
    for (const [n, cookie] of [["a", a], ["b", b]]) expect((await post("/api/push/subscribe", { subscription: sub(n) }, cookie)).status).toBe(200);
    expect((await local("POST", "/api/push/subscribe", { subscription: sub("here") })).status).toBe(200);
    const id = (await get("/api/devices", a)).json.devices.find((d: any) => d.here).id;

    for (const bad of [{}, { id: "" }, { id: 1 }, null]) expect((await local("POST", "/api/devices/remove", bad)).status).toBe(400);
    expect(subs()).toHaveLength(3);

    const r = await local("POST", "/api/devices/remove", { id });
    expect([r.status, r.json.devices.map((d: any) => d.id === id)]).toEqual([200, [false]]);
    await open.closed;
    expect((await get("/api/state?project=proj", a)).json.unpaired).toBe(true);
    expect((await get("/", a)).text).toContain("isn’t approved");
    expect(subs().map((s: any) => s.endpoint)).toEqual(["https://push.example/b", "https://push.example/here"]);
    expect((await get("/api/state?project=proj", b)).status).toBe(200);
    expect(await Promise.race([other.closed.then(() => "closed"), new Promise(r => setTimeout(() => r("open"), 200))])).toBe("open");
  });

  it("keeps no notifications a phone was still asking for when it was removed", async () => {
    const cookie = await approve(), body = JSON.stringify({ subscription: { endpoint: "https://push.example/late", keys: { p256dh: "p", auth: "a" } } });
    const late = await new Promise<number>((resolve, reject) => {
      const q = http.request({ host: "127.0.0.1", port, path: "/api/push/subscribe", method: "POST", headers: { ...phone(cookie), origin: `https://${TS}`, "content-type": "application/json", "content-length": String(body.length), expect: "100-continue" } }, r => { r.resume(); resolve(r.statusCode!); });
      q.on("error", reject);
      q.on("continue", async () => { // the board has the request, not yet its words
        q.write(body.slice(0, 9));
        await local("POST", "/api/devices/remove", { id: devices(dir)[0].id });
        q.end(body.slice(9));
      });
      q.flushHeaders();
    });
    expect(late).toBe(403);
    expect(fs.existsSync(at(".push/subscriptions.json")) ? subs() : []).toEqual([]);
  });

  it("keeps one row for a phone that scans again, with the notifications it had", async () => {
    const endpoint = "https://push.example/a", keys = { p256dh: "p", auth: "a" };
    put(".push/subscriptions.json", [{ endpoint, keys, at: "x" }]); // from before phones were approved
    const first = await approve("", { endpoint, keys });
    expect(subs()).toHaveLength(1);
    expect(subs()[0].device).toBe(devices(dir)[0].id);
    expect((await get("/pair", first)).text).toContain("data-pair-page"); // an approved phone's second scan is taken too
    const again = await approve(first);
    expect(devices(dir)).toHaveLength(1);
    expect(subs()).toEqual([expect.objectContaining({ endpoint, device: devices(dir)[0].id })]);
    expect((await get("/api/version", first)).status).toBe(403);
    expect((await get("/api/version", again)).status).toBe(200);
  });

  it("read-only, lets the approved in and changes nothing", async () => {
    const cookie = await approve();
    child!.removeAllListeners("exit"); child!.kill();
    await serve("--read-only");
    const before = fs.readFileSync(path.join(dir, "devices.json"), "utf8");
    expect((await get("/api/version", cookie)).status).toBe(200);
    expect((await get("/api/version")).status).toBe(403);
    expect((await post("/api/pair", { code: newCode(dir) })).status).toBe(403);
    expect((await post("/api/devices/remove", { id: devices(dir)[0].id }, cookie)).status).toBe(403);
    expect(fs.readFileSync(path.join(dir, "devices.json"), "utf8")).toBe(before);
  });
});
