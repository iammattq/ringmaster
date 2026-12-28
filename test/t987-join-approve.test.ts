// T987: a new computer asks to join. The two addresses it can open, the one small request it makes, and that nothing else
// on the board opens to it; and core/join/join.sh asking a real board.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askedFrom, asking, ASK_MS, fingerprint, keyIn, REFUSED_MS, spaced, whois } from "../core/join/ask.mjs";
import { approve, approved, itemFor, mayRun } from "../core/join/approved.mjs";
import { loginFor } from "../core/join/computer.mjs";
import { joinPage, systemFor } from "../core/join/page.mjs";
import { containmentPaths } from "../core/containment-paths.mjs";
import { FRESH_MS, joinPayload, pressKeys, signedJoin } from "../core/press-sign.mjs";
import { keyFile, passkey } from "./helpers/passkey";

const ROOT = path.resolve(import.meta.dirname, ".."), HOST = "studio.example-tail.ts.net";
const KEY = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${"A".repeat(43)}`, OTHER_KEY = KEY.replace(/A$/, "B");
let dir: string;
const at = (f: string) => path.join(dir, f);
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof v === "string" ? v : JSON.stringify(v), { mode }); return at(f); };
beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t987-"))); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const WHO = { node: "n1", host: "workshop.example-tail.ts.net", name: "workshop", address: "100.64.0.9", system: "Linux", account: "sam@example.test" };
/** What `tailscale whois --json` prints for a device. */
const node = (name: string, ip: string, over: object = {}) => ({ Node: { StableID: `id-${name}`, Name: `${name}.example-tail.ts.net.`, Addresses: [`${ip}/32`, "fd7a:115c:a1e0::9/128"], Hostinfo: { OS: "linux" }, ...over }, UserProfile: { LoginName: "sam@example.test" } });

describe("what a request may say", () => {
  it("is its SSH server's key, and nothing else", () => {
    expect(keyIn(JSON.stringify({ v: 1, key: KEY }))).toBe(KEY);
    for (const bad of [{ v: 1 }, { key: KEY }, { v: 2, key: KEY }, { v: 1, key: KEY, name: "workshop" }, { v: 1, key: `${KEY} me@here` }, { v: 1, key: `${KEY}\n` }, { v: 1, key: "ssh-rsa AAAA" }, { v: 1, key: [KEY] }, [1], null, "x"])
      expect([bad, keyIn(JSON.stringify(bad))]).toEqual([bad, null]);
    expect(keyIn("{")).toBe(null);
  });
  it("comes from a Tailscale address, one of them", () => {
    for (const ip of ["100.64.0.9", "100.127.255.255", "fd7a:115c:a1e0::9"]) expect(askedFrom(ip)).toBe(ip);
    for (const ip of [undefined, "", "100.63.0.1", "100.128.0.1", "192.168.1.2", "100.64.0.9, 100.64.0.1", "::1", "fd7a:115c:a1e1::9", "100.64.0.999", "--json"]) expect([ip, askedFrom(ip)]).toEqual([ip, null]);
  });
  it("names the key as ssh-keygen does", () => {
    const r = spawnSync("ssh-keygen", ["-l", "-f", put("k.pub", `${KEY}\n`)], { encoding: "utf8" });
    expect(r.stdout.split(" ")[1]).toBe(fingerprint(KEY));
  });
});

describe("who asks", () => {
  const says = (v: unknown, fail = false) => whois("100.64.0.9", { run: ((_c: string, args: string[], _o: object, done: (e: unknown, out: string) => void) => { expect(args).toEqual(["whois", "--json", "100.64.0.9"]); done(fail ? new Error("x") : null, typeof v === "string" ? v : JSON.stringify(v)); }) as any });
  it("is what Tailscale says", async () => {
    expect(await says(node("workshop", "100.64.0.9"))).toEqual({ ...WHO, node: "id-workshop" });
    expect((await says(node("ci", "100.64.0.9", { Tags: ["tag:server"] })))!.account).toBe("tag:server");
  });
  it("is nobody when it can't say, or its words aren't a device's", async () => {
    expect(await says("", true)).toBe(null);
    for (const v of ["{", {}, node("work shop", "100.64.0.9"), node("workshop", "10.0.0.9", { Addresses: ["10.0.0.9/32"] }), node("workshop", "100.64.0.9", { StableID: "" })]) expect(await says(v)).toBe(null);
  });
});

describe("the requests that wait", () => {
  let now = 1_000_000, n = 0;
  const board = () => asking({ dir: at("c"), now: () => now, code: () => `K7Q4M${++n % 10}` });
  const told: string[] = [];
  const ask = (a: ReturnType<typeof asking>, who: object = {}, key = KEY) => a.ask({ ...WHO, ...who }, key, (why: string) => { told.push(why); }) as any;
  beforeEach(() => { told.length = 0; n = 0; now = 1_000_000; });

  it("never have their code on the board's side", () => {
    const a = board(), { code } = ask(a);
    expect(JSON.stringify(a.list())).not.toContain(code);
    expect(a.list().asking[0]).toMatchObject({ name: "workshop", address: "100.64.0.9", system: "Linux", left: 5 });
    a.close();
  });
  it("have a code nobody could guess, made here", () => {
    const a = asking({ dir: at("c") }), codes = new Set(Array.from({ length: 50 }, () => ask(a).code));
    expect(codes.size).toBe(50);
    for (const c of codes) expect(c).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
    a.close();
  });
  it("take the code however it's typed, and end at the fifth wrong one", () => {
    const a = board(), { id, code } = ask(a);
    expect(a.typed(id, ` ${spaced(code).toLowerCase()} `).request?.key).toBe(KEY);
    for (const left of [4, 3, 2, 1]) expect(a.typed(id, "AAAAAA")).toEqual({ left });
    expect(a.typed(id, "")).toEqual({ gone: "tries" });
    expect(a.typed(id, code)).toEqual({ gone: "tries" });
    expect(told).toEqual(["tries"]);
  });
  it("end after ten minutes", () => {
    const a = board(), { id, code } = ask(a);
    now += ASK_MS;
    expect(a.typed(id, code)).toEqual({ gone: "timeout" });
    expect(a.list()).toMatchObject({ asking: [], ended: [{ id, reason: "timeout", name: "workshop" }] });
  });
  it("are one per computer and three in all", () => {
    const a = board(), first = ask(a), second = ask(a, {}, OTHER_KEY);
    expect(told).toEqual(["again"]);
    expect(a.typed(first.id, first.code)).toEqual({ gone: "again" });
    expect(a.typed(second.id, second.code).request?.key).toBe(OTHER_KEY);
    ask(a, { node: "n2" }); ask(a, { node: "n3" });
    expect(ask(a, { node: "n4" })).toEqual({ no: "full" });
    expect(ask(a).code).toBeTruthy(); // one that waits already may ask again
    a.close();
  });
  it("keep a computer out for a day after Not mine, over a restart too", () => {
    const a = board(), { id } = ask(a);
    expect(a.refuse(id)).toEqual({ ok: true });
    expect(told).toEqual(["refused"]);
    expect(a.refuse(id)).toEqual({ gone: "refused" });
    const later = board();
    expect(ask(later)).toEqual({ no: "day" });
    expect(ask(later, { node: "n2" }).code).toBeTruthy();
    now += REFUSED_MS;
    expect(ask(later).code).toBeTruthy();
    expect(fs.statSync(at("c/refused.json")).mode & 0o777).toBe(0o600);
    later.close();
  });
  it.each(["left", "again", "timeout", "tries"])("keep it out after Not mine on one that is over already (%s)", (why) => {
    const a = board(), { id } = ask(a);
    if (why === "again") ask(a); else if (why === "timeout") now += ASK_MS; else a.end(id, why);
    expect(a.refuse(id)).toEqual({ ok: true });
    expect(ask(a)).toEqual({ no: "day" });
    expect(a.list().asking).toEqual([]); // its newer request too
    expect(told.at(-1)).toBe(why === "again" ? "refused" : why);
    expect(a.list().ended.find((e: any) => e.id === id)!.reason).toBe("refused");
  });
  it("say how one really ended when Not mine comes too late, and save nothing", () => {
    const a = board(), first = ask(a), second = ask(a);
    a.end(second.id, "approved");
    expect(a.refuse(second.id)).toEqual({ gone: "approved" });
    expect(a.refuse(first.id)).toEqual({ gone: "approved" }); // the same computer, by its newer request
    expect(a.refuse("x")).toEqual({ gone: "board" });
    expect(a.typed("x", "AAAAAA")).toEqual({ gone: "board" });
    expect(fs.existsSync(at("c/refused.json"))).toBe(false);
    expect(ask(a).code).toBeTruthy();
    a.close();
  });
  it("are over when the day can't be saved, and never said to be kept out", () => {
    put("c", "a file where the folder goes");
    const a = board(), { id } = ask(a);
    expect(a.refuse(id)).toMatchObject({ gone: "unsaved", error: expect.any(Error) });
    expect(told).toEqual(["unsaved"]);
    expect(a.list()).toMatchObject({ asking: [], ended: [{ id, reason: "unsaved" }] });
    fs.rmSync(at("c"));
    expect(a.refuse(id)).toEqual({ ok: true }); // pressed again, once it can
    expect(ask(a)).toEqual({ no: "day" });
  });
});

describe("the page with the line", () => {
  it("shows it as text, for the computer that opened it", () => {
    const line = `bash -c 'f="<x>" && echo "a & b"'`, html = joinPage({ nonce: "n", studio: "<studio>", system: "mac", line });
    expect(html).not.toContain("<studio>");
    expect(html).not.toContain(line);
    expect(html.match(/<pre id="line">(.*)<\/pre>/)![1]!.replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c))).toBe(line);
    expect([systemFor("mac", ""), systemFor("beos", "Macintosh"), systemFor(null, "X11; Linux"), systemFor(null, undefined)]).toEqual(["mac", "mac", "linux", "linux"]);
    expect(joinPage({ nonce: "n", studio: "studio", system: "linux", line: null })).toContain("can’t add a computer right now");
  });
});

it("a change to the join code or its screens gets the safety review", () => { for (const p of ["core/join/", "board/src/join/"]) expect(containmentPaths).toContain(p); });

describe("the signed approval", () => {
  const key = passkey("ES256", `https://${HOST}`), stranger = passkey("ES256", `https://${HOST}`), now = Date.parse("2026-12-25T12:00:00Z");
  const request = { id: "r1", who: WHO, key: KEY, code: "K7Q4MX" } as any;
  const keys = () => pressKeys(keyFile(dir, { keys: [key.entry] })); // no cut-over: signing is on trial
  const shop = () => { fs.mkdirSync(at("shop"), { recursive: true }); return [{ name: "shop", root: at("shop") }]; };
  const go = (over: object = {}) => approve({ request, projects: shop(), keys: keys(), origin: `https://${HOST}`, dir: at("c"), now, ...over } as any) as any;
  const payload = (over: object = {}, item: object = {}) => joinPayload({ nonce: "r1", item: { ...itemFor(request, shop()), ...item }, at: new Date(now).toISOString(), ...over } as any);
  /** What the board had an approving press sign before T1085: such a signature may still be in answer-presses.jsonl. */
  const press = (items: object[]) => JSON.stringify({ v: 1, project: at("shop"), at: new Date(now).toISOString(), nonce: "r1", items });

  it("asks for the key, and says all it signs", () => {
    const { sign } = go();
    expect([sign.trial, sign.allow, sign.rpId]).toEqual([false, [key.id], HOST]);
    expect(JSON.parse(sign.payload)).toEqual({ v: 1, kind: "computer", at: new Date(now).toISOString(), nonce: "r1", items: [{ kind: "computer", node: "n1", name: "workshop", address: "100.64.0.9", key: fingerprint(KEY), hostKey: KEY, code: "K7Q4MX", projects: [{ name: "shop", root: at("shop") }] }] });
    expect(fs.existsSync(at("c/approved.json"))).toBe(false);
    expect(go({ signed: key.sign(sign.payload) })).toEqual({ ok: true });
    expect(approved(keys(), at("c"))).toMatchObject([{ id: "n1", name: "workshop", ok: true, key: fingerprint(KEY), projects: [{ name: "shop" }] }]);
  });

  it("is refused without a right signature, in the trial too, and nothing is saved", () => {
    const good = key.sign(payload());
    for (const [what, signed] of Object.entries({
      "a key that isn't saved": stranger.sign(payload()), "no touch": key.sign(payload(), { flags: 0 }), "another address": key.sign(payload(), { origin: "https://evil.example-tail.ts.net" }),
      "another request": key.sign(payload({ nonce: "r0" })), "an old one": key.sign(payload({ at: new Date(now - FRESH_MS - 1).toISOString() })), "one from later": key.sign(payload({ at: new Date(now + 120_000).toISOString() })), "no time": key.sign(payload({ at: "x" })),
      "more projects": key.sign(payload({}, { projects: [...itemFor(request, shop()).projects, { name: "tally", root: "/tally" }] })), "another computer": key.sign(payload({}, { node: "n2", name: "studio" })), "another SSH key": key.sign(payload({}, { hostKey: OTHER_KEY })), "another code": key.sign(payload({}, { code: "AAAAAA" })),
      "a press on a question": key.sign(press([{ kind: "computer", projects: [] }])),
      "changed after it was signed": { ...good, payload: good.payload.replace("workshop", "elsewhere") }, "no signature in it": { payload: payload() }, "a word": "yes", "true": true,
    })) { const r = go({ signed }); expect([what, r.ok, typeof r.error]).toEqual([what, undefined, "string"]); }
    expect(go({ signed: null, unsigned: "cancelled" }).sign).toBeTruthy(); // asked again, never let through
    expect(fs.existsSync(at("c/approved.json"))).toBe(false);
  });

  it("waits without a key, with a key file that can't be trusted, and at an address the key doesn't sign at", () => {
    expect(go({ keys: { state: "none" }, signed: key.sign(payload()) }).error).toContain("No passkey is saved yet");
    expect(go({ keys: { state: "ok", keys: [{ id: "a", kind: "app", board: `https://${HOST}` }] } })).toEqual({ error: "No passkey is saved yet, and approving a computer needs one" }); // the iPhone app's own (T1013)
    expect(go({ keys: { state: "bad", why: "x" }, signed: key.sign(payload()) }).error).toContain("can’t check your key");
    expect(go({ origin: "http://localhost:4777" })).toMatchObject({ elsewhere: true, error: expect.stringContaining(`https://${HOST}`) });
  });

  it("lets a computer run the projects picked and no others, whatever the file says", () => {
    expect(go({ signed: key.sign(payload()) })).toEqual({ ok: true });
    fs.mkdirSync(at("tally"));
    const may = (root: string) => mayRun("n1", at(root), keys(), at("c"));
    expect([may("shop"), may("tally"), mayRun("n2", at("shop"), keys(), at("c")), mayRun("n1", at("shop"), { state: "none" } as any, at("c"))]).toEqual([true, false, false, false]);
    const [row] = JSON.parse(fs.readFileSync(at("c/approved.json"), "utf8")), told = JSON.parse(row.signed.payload);
    told.items[0].projects.push({ name: "tally", root: at("tally") });
    put("c/approved.json", [{ ...row, signed: { ...row.signed, payload: JSON.stringify(told) } }, null, { signed: {} }]);
    expect([may("shop"), may("tally")]).toEqual([false, false]);
    expect(approved(keys(), at("c"))).toMatchObject([{ id: "n1", name: "workshop", ok: false, projects: [] }]);
  });

  it("takes the place of the one before it, for the same computer", () => {
    go({ signed: key.sign(payload()) });
    const again = { ...request, id: "r2", key: OTHER_KEY }, { sign } = go({ request: again });
    expect(go({ request: again, signed: key.sign(sign.payload) })).toEqual({ ok: true });
    expect(approved(keys(), at("c")).map((c: any) => c.key)).toEqual([fingerprint(OTHER_KEY)]);
  });

  it("is no press on a question, and one of those is no approval", () => {
    expect(signedJoin(key.sign(payload()), keys()).ok).toBe(true);
    expect(signedJoin(key.sign(press([{ id: "D-1", words: "Yes" }])), keys()).ok).toBe(false);
  });
});

describe("the board", () => {
  let child: ChildProcess | null = null, port = 0;
  const key = passkey("ES256", `https://${HOST}`), token = crypto.randomBytes(32).toString("base64url");
  const serveSays = (more: object = {}) => put("serve.json", { TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } } }, ...more });
  const serve = async () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|HEAVY)_/.test(k)));
    child = spawn(process.execPath, [`${ROOT}/test/helpers/keyed-board.mjs`, at("etc-ringmaster/press-keys.json")], {
      cwd: at("shop"), stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, HOME: dir, RINGMASTER_CONFIG: at("machine.json"), RINGMASTER_HARNESS: at("h"), RINGMASTER_STATE: at("state"), RINGMASTER_STATE_ROOT: at("state"), RINGMASTER_BOARD_DIST: at("dist"), RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", HEAVY_LOCK_DIR: at("locks") },
    });
    await new Promise<void>((resolve, reject) => {
      let out = "";
      child!.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child!.stderr!.on("data", d => { out += d; });
      child!.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
    });
    serveSays();
  };
  type Reply = { status: number; headers: http.IncomingHttpHeaders; text: string; first: Promise<string>; end: () => void; done: Promise<string> };
  /** One request, as `tailscale serve` passes it on. The reply can stay open: `first` is its first piece, `done` all of it. */
  const send = (method: string, url: string, { headers = {}, body, from = "100.64.0.9" }: { headers?: Record<string, string | undefined>; body?: string; from?: string } = {}) => new Promise<Reply>((resolve, reject) => {
    const h = { host: HOST, "x-forwarded-for": from, "x-forwarded-proto": "https", ...headers };
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: Object.fromEntries(Object.entries(h).filter(([, v]) => v !== undefined)) as any }, res => {
      const r = { status: res.statusCode!, headers: res.headers, text: "", end: () => req.destroy() } as Reply;
      r.first = new Promise(ok => res.once("data", d => ok(String(d))));
      r.done = new Promise(ok => { res.on("data", d => { r.text += d; }); res.on("end", () => ok(r.text)); res.on("close", () => ok(r.text)); });
      res.on("error", () => {});
      resolve(r);
    });
    req.on("error", reject);
    req.end(body);
  });
  const join = (o: { headers?: Record<string, string | undefined>; body?: string; from?: string } = {}) => send("POST", "/api/join", { body: JSON.stringify({ v: 1, key: KEY }), ...o, headers: { "content-type": "application/json", ...o.headers } });
  const answer = async (o: Parameters<typeof join>[0] = {}) => { const r = await join(o); return [r.status, await r.done]; };

  beforeEach(() => {
    put("shop/.ringmaster/config.json", { name: "shop" });
    put("shop/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
    put("machine.json", { designer: "Sam", computer: "studio", projects: [at("shop")], remoteHost: HOST, tailscale: { cli: at("tailscale") } });
    put("dist/index.html", "<title>the board</title>");
    keyFile(dir, { keys: [key.entry] });
    put("state/.devices/devices.json", [{ id: "d1", hash: crypto.createHash("sha256").update(token).digest("hex"), name: "iPhone", added: new Date().toISOString(), seen: new Date().toISOString() }]);
    put("status.json", { BackendState: "Running", Self: { DNSName: `${HOST}.` } });
    for (const [name, ip] of [["workshop", "100.64.0.9"], ["attic", "100.64.0.10"], ["studio", "100.64.0.1"]] as const) put(`who/${ip}`, node(name, ip));
    put("tailscale", `#!/bin/sh\ncase "$1 $2" in "status --json") cat ${at("status.json")} ;; "serve status") cat ${at("serve.json")} ;; "whois --json") cat ${dir}/who/$3 ;; *) exit 64 ;; esac\n`, 0o755);
  });
  afterEach(() => { child?.removeAllListeners("exit"); child?.kill(); child = null; });

  it("gives a new computer a code, in the reply to its one request", async () => {
    await serve();
    const own = await send("GET", "/api/computers", { headers: { host: `localhost:${port}`, "x-forwarded-for": undefined, "x-forwarded-proto": undefined } });
    expect(JSON.parse(await own.done).checks).toEqual(["tailscale", "phone", "passkey"].map(id => ({ id, ok: true })));
    const r = await join();
    expect(r.status).toBe(200);
    expect(await r.first).toMatch(/^code [2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3}\n$/);
    expect(r.headers["set-cookie"]).toBeUndefined();
    const again = await join(); // the same request sent again is a new one, with a new code: the old is over
    expect(await r.done).toMatch(/\nno again\n$/);
    expect(await again.first).not.toBe(r.text.split("\n")[0] + "\n");
    again.end();
  });

  it("opens nothing else to it, before or after it asks", async () => {
    await serve();
    const shut = async () => {
      for (const url of ["/api/state?project=shop", "/api/computers", "/api/computers?line=linux", "/api/devices", "/api/hello", "/api/join/x", "/api/joins"]) expect([url, (await send("GET", url)).status]).toEqual([url, 403]);
      expect((await send("POST", "/api/action?project=shop", { headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(403);
      for (const url of ["/", "/join/", "/join/x"]) expect([url, await (await send("GET", url)).done]).toEqual([url, expect.stringContaining("data-pair-page")]);
    };
    await shut();
    const r = await join(); await r.first;
    await shut();
    r.end();
    expect(JSON.parse(fs.readFileSync(at("state/.devices/devices.json"), "utf8"))).toHaveLength(1);
  });

  it("refuses a request from anything but a computer on Tailscale", async () => {
    await serve();
    for (const [headers, from] of [
      [{ host: `localhost:${port}` }], [{ "x-forwarded-for": undefined }], [{}, "192.168.1.2"], [{}, "100.64.0.9, 100.64.0.1"], [{ "tailscale-funnel-request": "?1" }],
      [{ origin: `https://${HOST}` }], [{ cookie: "a=b" }], [{ "sec-fetch-site": "cross-site" }], [{ referer: "https://x.test/" }], [{ "x-board-app": "1" }],
    ] as [Record<string, string | undefined>, string?][]) expect([headers, from, ...(await answer({ headers, ...(from ? { from } : {}) }))]).toEqual([headers, from, 403, "no tailscale\n"]);
    expect(await answer({ from: "100.64.0.77" })).toEqual([403, "no tailscale\n"]); // Tailscale knows no such device
    expect(await answer({ from: "100.64.0.1" })).toEqual([403, "no itself\n"]);
    expect((await send("GET", "/api/join")).status).toBe(405);
  });

  it("refuses one that says more, or something else", async () => {
    await serve();
    for (const body of ["", "{", JSON.stringify({ v: 1, key: KEY, name: "studio" }), JSON.stringify({ v: 1, key: "ssh-rsa AAAA" })]) expect([body, ...(await answer({ body }))]).toEqual([body, 400, "no request\n"]);
    expect(await answer({ headers: { "content-type": "text/plain" } })).toEqual([400, "no request\n"]);
    expect((await join({ body: JSON.stringify({ v: 1, key: "A".repeat(600) }) }).catch(() => ({ status: 413 }))).status).toBe(413);
  });

  it("takes none unless all three checks pass, asked again each time", async () => {
    await serve();
    const fine = await join(); expect(fine.status).toBe(200); await fine.first; fine.end();
    serveSays({ AllowFunnel: { [`${HOST}:8443`]: true } });
    expect(await answer()).toEqual([503, "no ready\n"]);
    serveSays();
    fs.rmSync(at("etc-ringmaster/press-keys.json"));
    expect(await answer()).toEqual([503, "no ready\n"]);
  });

  const mine = { cookie: `__Host-ringmaster=${token}`, origin: `https://${HOST}`, "content-type": "application/json" };
  const say = async (url: string, body: object, headers: Record<string, string | undefined> = mine) => { const r = await send("POST", `/api/computers/${url}`, { from: "100.64.0.2", headers, body: JSON.stringify(body) }), text = await r.done; return { status: r.status, ...JSON.parse(text) }; };
  const asks = async () => JSON.parse(await (await send("GET", "/api/computers/asking", { from: "100.64.0.2", headers: mine })).done);
  /** A computer that asks: its open reply, its code and its id on the board. */
  const asked = async () => { const r = await join(), code = /^code (\S+)/.exec(await r.first)![1]!; return { r, code, id: (await asks()).asking[0].id as string }; };

  it("approves it with the typed code, the projects and the key, and tells it so", async () => {
    await serve();
    const { r, code, id } = await asked(), list = await asks();
    expect(JSON.stringify(list)).not.toContain(code); expect(JSON.stringify(list)).not.toContain(code.replace("-", ""));
    expect(list).toMatchObject({ projects: ["shop"], ended: [], asking: [{ name: "workshop", address: "100.64.0.9", system: "Linux", account: "sam@example.test", key: fingerprint(KEY), left: 5, had: [] }] });
    expect(await say("approve", { id, code: "AAA-AAA", projects: ["shop"] })).toMatchObject({ status: 403, left: 4 });
    expect(await say("approve", { id, code, projects: [] })).toMatchObject({ status: 400 });
    expect(await say("approve", { id, code, projects: ["shop", "other"] })).toMatchObject({ status: 400 });
    const first = await say("approve", { id, code, projects: ["shop"] });
    expect([first.status, first.sign.trial]).toEqual([428, false]);
    // no signature does nothing, though signing is on trial for every other press
    for (const over of [{ unsigned: "cancelled" }, { signed: null }]) expect((await say("approve", { id, code, projects: ["shop"], ...over })).status).toBe(428);
    expect((await say("approve", { id, code, projects: ["shop"], signed: passkey("ES256", `https://${HOST}`).sign(first.sign.payload) })).status).toBe(403);
    expect(fs.existsSync(at("state/.computers/approved.json"))).toBe(false);
    expect((await asks()).asking).toHaveLength(1);
    const signed = key.sign(first.sign.payload);
    expect(await say("approve", { id, code, projects: ["shop"], signed })).toEqual({ status: 200, ok: true });
    // the login its jobs get there and the approval's own number, before the line that says it's approved
    expect((await r.done).endsWith(`\nlogin ${loginFor({ name: "shop", root: at("shop") })}\napproval ${id}\napproved shop\n`)).toBe(true);
    expect(await say("approve", { id, code, projects: ["shop"], signed })).toMatchObject({ status: 410, gone: "approved" });
    // the same signature on the computer's next request
    const next = await asked();
    expect((await asks()).asking[0].had).toEqual(["shop"]);
    expect((await say("approve", { id: next.id, code: next.code, projects: ["shop"], signed })).status).toBe(403);
    next.r.end();
    await expect.poll(async () => (await asks()).ended[0], { timeout: 4000 }).toMatchObject({ id, reason: "approved", had: ["shop"] });
    expect(JSON.stringify(await asks())).not.toContain("id-workshop");
    const own = await send("GET", "/api/computers", { from: "100.64.0.2", headers: mine });
    expect(JSON.parse(await own.done).computers).toEqual([{ id: "id-workshop", name: "workshop", state: "trying", jobs: [], projects: ["shop"] }]);
    await expect.poll(() => { try { return fs.readFileSync(at("trials"), "utf8"); } catch { return ""; } }, { timeout: 4000 }).toBe("id-workshop --new\n");
    // T988: how many jobs it takes is set from an approved device, for an approved computer, and never which projects
    const kinds = { suite: 1, build: 0, capture: 1 }, tell = (what: string, body: object) => say(what, body);
    expect(await tell("settings", { id: "id-workshop", kinds })).toMatchObject({ status: 400, error: "It hasn’t had its trial yet" });
    put("state/.computers/trials.json", { "id-workshop": { at: "x", threads: 16, memory: 32, kinds: { suite: { ok: true }, build: { ok: true }, capture: { ok: true } } } });
    expect(await tell("settings", { id: "id-workshop", kinds, projects: ["app"] })).toEqual({ status: 200, ok: true });
    expect(JSON.parse(fs.readFileSync(at("state/.computers/settings.json"), "utf8"))).toEqual({ "id-workshop": { kinds } });
    for (const what of ["settings", "check"]) for (const id of ["id-other", "__proto__", "", null]) expect([what, id, (await tell(what, { id, kinds })).status]).toEqual([what, id, 404]);
    expect(await tell("check", { id: "id-workshop" })).toEqual({ status: 200, ok: true });
    for (const what of ["settings", "check"]) {
      const body = JSON.stringify({ id: "id-workshop", kinds: { suite: 2, build: 2, capture: 1 } }), type = { "content-type": "application/json" };
      expect((await send("POST", `/api/computers/${what}`, { headers: type, body })).status).toBe(403);
      expect((await send("POST", `/api/computers/${what}`, { from: "100.64.0.2", headers: { ...mine, ...type, origin: "https://evil.example" }, body })).status).toBe(403);
    }
    expect(JSON.parse(fs.readFileSync(at("state/.computers/settings.json"), "utf8"))).toEqual({ "id-workshop": { kinds } });
    // approved to run jobs, and still no device: the board is as shut to it as before
    for (const url of ["/api/state?project=shop", "/api/computers", "/api/computers/asking"]) expect((await send("GET", url)).status).toBe(403);
  });

  it("ends the request at the fifth wrong code", async () => {
    await serve();
    const { r, code, id } = await asked();
    for (const left of [4, 3, 2, 1]) expect((await say("approve", { id, code: "AAAAAA", projects: ["shop"] })).left).toBe(left);
    expect(await say("approve", { id, code: "AAAAAA", projects: ["shop"] })).toMatchObject({ status: 410, gone: "tries" });
    expect(await r.done).toMatch(/\nno tries\n$/);
    expect((await say("approve", { id, code, projects: ["shop"] })).status).toBe(410);
    expect((await asks()).ended).toMatchObject([{ id, name: "workshop", reason: "tries" }]);
  });

  it("keeps it waiting while no key is saved", async () => {
    await serve();
    const { r, code, id } = await asked();
    fs.rmSync(at("etc-ringmaster/press-keys.json"));
    expect((await say("approve", { id, code, projects: ["shop"] })).error).toContain("No passkey is saved yet");
    expect((await asks()).asking).toHaveLength(1);
    r.end();
  });

  it("turns it away at Not mine", async () => {
    await serve();
    const { r, id } = await asked();
    expect((await say("refuse", { id })).status).toBe(200);
    expect(await r.done).toMatch(/\nno refused\n$/);
    expect(await answer()).toEqual([403, "no day\n"]);
    expect(await say("refuse", { id })).toMatchObject({ status: 410, gone: "refused" });
  });

  it("turns it away though it stopped waiting, and says so when that can't be saved", async () => {
    await serve();
    const { r, id } = await asked();
    r.end();
    await expect.poll(async () => (await asks()).asking.length, { timeout: 4000 }).toBe(0);
    put("state/.computers", "a file where the folder goes");
    expect(await say("refuse", { id })).toMatchObject({ status: 500, ok: false, gone: "unsaved", error: "The board couldn’t save that: its log says why" });
    fs.rmSync(at("state/.computers"));
    expect(await say("refuse", { id })).toEqual({ status: 200, ok: true });
    expect(await answer()).toEqual([403, "no day\n"]);
    expect(await say("refuse", { id: "x" })).toMatchObject({ status: 410, gone: "board" });
  });

  it("says why it can't approve two projects with one name", async () => {
    put("other/.ringmaster/config.json", { name: "shop" });
    put("other/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
    put("machine.json", { ...JSON.parse(fs.readFileSync(at("machine.json"), "utf8")), projects: [at("shop"), at("other")] });
    await serve();
    const { r, code, id } = await asked();
    expect((await say("approve", { id, code, projects: ["shop"] })).error).toMatch(/^Two projects on this board are called shop/);
    expect((await say("approve", { id, code, projects: ["shop", "gone"] })).error).toContain("isn’t on this board any more");
    r.end();
  });

  it("lets nobody but an approved device see or answer a request", async () => {
    await serve();
    const { r, code, id } = await asked(), json = { "content-type": "application/json" };
    expect((await send("GET", "/api/computers/asking")).status).toBe(403);
    for (const headers of [json, { ...mine, origin: "https://evil.test" }]) for (const url of ["approve", "refuse"]) expect((await say(url, { id, code, projects: ["shop"] }, headers)).status).toBe(403);
    expect((await asks()).asking).toHaveLength(1);
    r.end();
  });

  it("limits the tries, one computer's apart from another's and from pairing", async () => {
    await serve();
    for (let i = 0; i < 30; i++) expect((await answer({ body: "{" }))[0]).toBe(400);
    expect(await answer({ body: "{" })).toEqual([429, "no often\n"]);
    expect((await answer({ body: "{", from: "100.64.0.10" }))[0]).toBe(400);
    expect((await send("POST", "/api/pair", { headers: { "content-type": "application/json" }, body: `{"code":"AAAA"}` })).status).toBe(403);
  });

  it("ends a request whose computer has gone", async () => {
    await serve();
    for (const ip of ["100.64.0.11", "100.64.0.12", "100.64.0.13"]) put(`who/${ip}`, node(`c${ip.slice(-2)}`, ip));
    const three = []; for (const from of ["100.64.0.11", "100.64.0.12", "100.64.0.13"]) { const r = await join({ from }); await r.first; three.push(r); }
    expect(await answer()).toEqual([429, "no full\n"]);
    three[0]!.end();
    await new Promise(r => setTimeout(r, 200));
    const r = await join(); expect(r.status).toBe(200);
    for (const x of [r, ...three]) x.end();
  });

  it("answers at /join with the page, and says whether it takes requests", async () => {
    await serve();
    const head = await send("HEAD", "/join");
    expect([head.status, head.headers["x-ringmaster-join"]]).toEqual([200, "2"]);
    const page = await send("GET", "/join"); // a working copy makes no line
    expect(await page.done).toContain("data-join-page");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(await (await send("GET", "/join", { headers: { "tailscale-funnel-request": "?1" } })).done).toContain("data-pair-page");
    expect((await send("POST", "/join")).status).toBe(405);
    const from = async (dest: string, mode: string, site: string) => (await send("GET", "/join", { headers: { "sec-fetch-dest": dest, "sec-fetch-mode": mode, "sec-fetch-site": site } })).status;
    expect(await from("document", "navigate", "none")).toBe(200);
    // through the board's own service worker, typed or from a link on another site (board/e2e/t987.mjs has the real one)
    for (const site of ["none", "cross-site"]) expect(await from("empty", "navigate", site)).toBe(200);
    // another site's picture, script, fetch or frame
    for (const [dest, mode] of [["image", "no-cors"], ["script", "no-cors"], ["empty", "no-cors"], ["empty", "cors"], ["iframe", "navigate"]] as const) expect([dest, await from(dest, mode, "cross-site")]).toEqual([dest, 403]);
    fs.rmSync(at("etc-ringmaster/press-keys.json"));
    expect((await send("HEAD", "/join")).headers["x-ringmaster-join"]).toBe("closed");
  });

  /** join.sh's own functions, with studio's HTTPS address led to this board as tailscale serve would. */
  const script = (run: string) => {
    put("computer/host_key.pub", `${KEY} ringmaster\n`);
    const sh = put("run.sh", `${fs.readFileSync(`${ROOT}/core/join/join.sh`, "utf8").replace(/^main "\$@"; exit$/m, "")}
DIR=${at("computer")}
board() { shift 2; local a=() x; for x in "$@"; do a+=("\${x/#https:\\/\\/${HOST}/http://127.0.0.1:${port}}"); done
  curl -q -s --noproxy '*' -H 'host: ${HOST}' -H 'x-forwarded-for: 100.64.0.9' -H 'x-forwarded-proto: https' "\${a[@]}"; }
${run}\n`);
    const c = spawn("bash", [sh], { stdio: ["ignore", "pipe", "pipe"] }), r = { out: "", c, code: null as Promise<number> | null };
    c.stdout.on("data", d => { r.out += d; }); c.stderr.on("data", d => { r.out += d; });
    r.code = new Promise(ok => c.on("close", ok as any));
    return r;
  };
  it("is reached by the address Tailscale gave, for a computer that can't look its name up", async () => {
    put("computer/host_key.pub", `${KEY} ringmaster\n`);
    const sh = put("real.sh", `${fs.readFileSync(`${ROOT}/core/join/join.sh`, "utf8").replace(/^main "\$@"; exit$/m, "")}\nDIR=${at("computer")}\ncurl() { echo "$*" >> ${at("curls")}; return 6; }\n(takes_requests ${HOST} 100.64.0.1) || true; (ask_to_join ${HOST} 100.64.0.1) || true\n`);
    spawnSync("bash", [sh]);
    const calls = fs.readFileSync(at("curls"), "utf8").trim().split("\n");
    expect(calls.map(c => c.split("https://")[1])).toEqual([`${HOST}/join`, `${HOST}/api/join`]);
    for (const c of calls) { expect(c).toContain(` --resolve ${HOST}:443:100.64.0.1 `); expect(c).not.toMatch(/ (-k|--insecure) /); }
  });
  it("is understood by the script, which shows the code and waits", async () => {
    await serve();
    const looked = script(`takes_requests ${HOST} 100.64.0.1; echo fine`);
    expect([await looked.code, looked.out]).toEqual([0, "fine\n"]);
    const asked = script(`ask_to_join ${HOST} 100.64.0.1`);
    await expect.poll(() => asked.out, { timeout: 8000 }).toMatch(/✓ Asked studio to join\n\nYour code is [2-9A-Z]{3}-[2-9A-Z]{3}\n/);
    child!.kill();
    expect(await asked.code).toBe(1);
    expect(asked.out).toContain("Nobody can log in to this computer through Ringmaster yet, studio included.");
    expect(asked.out).toContain("Paste the same line again for a new code");
    expect(asked.out).not.toContain("Copy a new line");
  });
  it("has the script make the approved project's login, and nothing before it is approved", async () => {
    await serve();
    const told = put("told", ""), run = script(`ask_to_join ${HOST} 100.64.0.1 3> ${told}`);
    await expect.poll(() => run.out, { timeout: 8000 }).toMatch(/Your code is \S+\n/);
    const code = /Your code is (\S+)/.exec(run.out)![1]!, id = (await asks()).asking[0].id as string;
    expect(fs.readFileSync(told, "utf8")).toBe("");
    const { sign } = await say("approve", { id, code, projects: ["shop"] });
    expect((await say("approve", { id, code, projects: ["shop"], signed: key.sign(sign.payload) })).status).toBe(200);
    expect([await run.code, fs.readFileSync(told, "utf8")]).toEqual([0, `login ${loginFor({ name: "shop", root: at("shop") })}\napproval ${id}\ngo\n`]);
  });
  it("stops the script with what to do when it isn't ready", async () => {
    await serve();
    fs.rmSync(at("etc-ringmaster/press-keys.json"));
    // before anything there changes, and again if it stopped being ready since
    const looked = script(`takes_requests ${HOST} 100.64.0.1; echo fine`);
    expect(await looked.code).toBe(1);
    expect(looked.out).toContain("studio can’t add a computer right now");
    expect(looked.out).not.toContain("fine");
    const asked = script(`ask_to_join ${HOST} 100.64.0.1`);
    expect(await asked.code).toBe(1);
    expect(asked.out).toContain("studio can’t add a computer right now");
  });
});
