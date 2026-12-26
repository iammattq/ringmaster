// T1041: a published page's script can't act as the board, though the two share one address on the phone. The previews server
// (core/previews.mjs) puts every page in a sandbox with no origin, at an address with a key where it can still load its own
// files; the board (core/board/server.mjs) refuses what such a page, or one that hides where it is from, sends.
// The same in real browsers, with the page trying it: board/e2e/t1041.mjs.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { showsPage } from "../board/src/preview";

const TS = "studio.example-tail.ts.net", root = path.resolve(import.meta.dirname, "..");
let dir: string, srv: { port: number; close: () => Promise<void> }, board: ChildProcess, port: number;
let previews: typeof import("../core/previews.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
type Got = { status: number; headers: http.IncomingHttpHeaders; text: string };
const ask = (at: number, p: string, { method = "GET", headers = {}, body = "" }: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<Got>((ok, no) => {
  const r = http.request({ host: "127.0.0.1", port: at, path: p, method, headers: { host: `127.0.0.1:${at}`, ...headers } }, res => { let t = ""; res.on("data", d => t += d); res.on("end", () => ok({ status: res.statusCode!, headers: res.headers, text: t })); });
  r.on("error", no); r.end(body);
});
const page = (p: string, o = {}) => ask(srv.port, p, { headers: { host: TS }, ...o });
/** Where an address leads, as the browser on the phone resolves it: under /preview. */
const leads = async (p: string) => { const r = await page(p); return r.status === 302 ? new URL(r.headers.location!, `https://${TS}/preview${p}`).pathname.replace(/^\/preview/, "") : `${r.status}`; };

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1041-test-"));
  process.env.RINGMASTER_CONFIG = `${dir}/machine.json`;
  put(`${dir}/p/kite/index.html`, "\uFEFF<!-- a study -->\n<!DOCTYPE html>\n<title>Kïte</title><p>sails</p>");
  put(`${dir}/p/kite/bare.html`, "<p>no doctype</p>");
  put(`${dir}/p/kite/round-1/index.html`, "<!doctype html><p>first</p>");
  put(`${dir}/p/kite/app.js`, "export const sails = 3;");
  put(`${dir}/p/kite/mark.svg`, "<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>");
  put(`${dir}/p/reef/index.html`, "<!doctype html><p>reef</p>");
  put(`${dir}/proj/.ringmaster/config.json`, { name: "proj", asker: false });
  put(`${dir}/proj/.ringmaster/decisions.json`, { look: [], run: [], decide: ["one", "two", "three"].map(n => ({ id: `D-${n}`, title: "Which blue?", q: "Two are left.", options: ["Sky", "Navy"], asked: new Date().toISOString() })) });
  put(`${dir}/machine.json`, { designer: "Sam", projects: [`${dir}/proj`], remoteHost: TS, previewsDir: `${dir}/p` });
  previews = await import("../core/previews.mjs");
  srv = await previews.startPreviews({ dir: `${dir}/p`, port: 0, remoteHost: TS });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k)));
  board = spawn(process.execPath, [`${root}/core/board/server.mjs`], {
    env: { ...env, HOME: dir, RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_CLAUDE_SESSIONS: `${dir}/sessions`, RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: `${dir}/none`, RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  port = await new Promise((ok, no) => { let t = ""; board.stdout!.on("data", d => { t += d; const m = /localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); }); board.once("exit", c => no(new Error(`board exited ${c}`))); });
});
afterAll(async () => { board?.kill(); await srv?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("a published page runs with no origin (T1041)", () => {
  it("every answer says so: a page, a drawing, a script, a redirect, a miss, a refusal", async () => {
    const key = await leads("/kite/");
    for (const [p, o] of [["/kite/", {}], [key, {}], ["/kite/mark.svg", {}], ["/kite/app.js", {}], ["/kite", {}], ["/none/", {}], ["/%zz", {}], ["/kite/", { method: "POST" }], ["/kite/", { headers: { host: "evil.example" } }]] as const) {
      const csp = String((await page(p, o)).headers["content-security-policy"]);
      expect(csp, p).toMatch(/^sandbox allow-scripts /);
      expect(csp, p).not.toMatch(/same-origin|escape|top-navigation/);
    }
  });
  it("an old address leads to the page at its key, its folders and ?query kept; the key is the page's own", async () => {
    const at = await leads("/kite/");
    expect(at).toMatch(/^\/~[\w-]{22}\/kite\/$/);
    expect(await leads("/kite/index.html")).toBe(`${at}index.html`);
    expect(await leads("/kite/round-1/")).toBe(`${at}round-1/`);
    expect((await page("/kite/?a=1&b=%20")).headers.location).toMatch(/\/kite\/\?a=1&b=%20$/);
    expect((await leads("/reef/")).split("/")[1]).not.toBe(at.split("/")[1]);
    expect((await page(at)).status).toBe(200);
    expect((await page(at.slice(0, -1))).headers.location).toBe("kite/"); // the folder without its slash
  });
  it("other origins may read a page's files only at its key: not at the plain address, not with another page's key or an old one", async () => {
    const [kite, reef] = [await leads("/kite/"), await leads("/reef/")], open = async (p: string) => (await page(p)).headers["access-control-allow-origin"];
    expect(await open(kite)).toBe("*");
    expect(await open(`${kite}app.js`)).toBe("*");
    const other = `/${reef.split("/")[1]}/kite/`, old = `/~${"A".repeat(22)}/kite/`;
    for (const p of ["/kite/", "/kite/app.js", other, `${other}app.js`, old, `${old}app.js`]) expect(await open(p), p).toBeUndefined();
    expect(await leads(other)).toBe(kite);
    expect(await leads(old)).toBe(kite);
    expect((await page(`${old}app.js`)).text).toBe("export const sails = 3;"); // still served, as at the plain address
    for (const p of [`/${reef.split("/")[1]}/`, "/~/", `${kite}../reef/`]) expect(await open(p), p).toBeUndefined();
  });
  it("a page may send a header of its own for its files: the browser's question first is answered at its key alone", async () => {
    const at = await leads("/kite/"), asks = async (p: string) => { const r = await page(p, { method: "OPTIONS", headers: { host: TS, origin: "null", "access-control-request-method": "GET", "access-control-request-headers": "x-sail" } }); return [r.status, r.headers["access-control-allow-origin"], r.headers["access-control-allow-headers"], r.text.includes("sails")]; };
    expect(await asks(`${at}app.js`)).toEqual([204, "*", "*", false]);
    for (const p of ["/kite/app.js", `/~${"A".repeat(22)}/kite/app.js`]) expect(await asks(p), p).toEqual([405, undefined, undefined, false]);
  });
  it("the page is as published but for one script, right after its doctype", async () => {
    const r = await page(await leads("/kite/")), [before, script, after] = r.text.split(/(<script>[^]*?<\/script>)/);
    expect(before).toBe("\uFEFF<!-- a study -->\n<!DOCTYPE html>");
    expect(after).toBe("\n<title>Kïte</title><p>sails</p>");
    expect(Number(r.headers["content-length"])).toBe(Buffer.byteLength(r.text));
    expect(() => new vm.Script(script.slice(8, -9))).not.toThrow();
    expect((await page(await leads("/kite/bare.html"))).text).toBe(`${script}<p>no doctype</p>`);
    const head = await page(await leads("/kite/"), { method: "HEAD" });
    expect([head.status, head.text, head.headers["content-length"]]).toEqual([200, "", r.headers["content-length"]]);
  });
  it("what the page kept in the browser works until it is closed, where the browser would throw", async () => {
    const [, script] = /<script>([^]*?)<\/script>/.exec((await page(await leads("/kite/"))).text)!;
    const no = () => { throw new Error("SecurityError"); };
    const document = Object.defineProperty({ currentScript: { remove() {} } }, "cookie", { get: no, configurable: true }), window: Record<string, unknown> = {};
    for (const k of ["localStorage", "sessionStorage"]) Object.defineProperty(window, k, { get: no, configurable: true });
    class Shown { set src(_: string) {} } // the rest of the script is tried in browsers (board/e2e/t1041.mjs)
    const did = vm.runInNewContext(`${script}; const s = window.localStorage; s.setItem("a", 1); s.b = "two"; document.cookie = "c=3; path=/"; document.cookie = "d=e=4";
      const seen = [s.getItem("a"), s.b, s.getItem("none"), s.length, Object.keys(s).join(), s.key(1), window.sessionStorage.length, document.cookie]; delete s.b; s.removeItem("a"); document.cookie = "c=; Max-Age=0"; document.cookie = "d=; expires=Thu, 01 Jan 1970 00:00:00 GMT"; document.cookie = "f=5; expires=Fri, 01 Jan 2100 00:00:00 GMT"; [...seen, s.length, document.cookie].join("|")`, { window, document, navigator: {}, history: {}, location: { href: "" }, HTMLImageElement: Shown, HTMLMediaElement: Shown, MutationObserver: class { observe() {} } });
    expect(did).toBe("1|two||2|a,b|b|0|c=3; d=e=4|0|f=5");
  });
  it("a page of many comments and no doctype is answered at once", async () => {
    put(`${dir}/p/kite/notes.html`, "<!-- a -->".repeat(3000) + "<p>end</p>");
    const at = await leads("/kite/notes.html"), t = performance.now();
    expect((await page(at)).text).toMatch(/^<script>[^]*<p>end<\/p>$/);
    expect(performance.now() - t).toBeLessThan(2000);
  });
  it("a worker's script is answered with one that removes itself, whatever it was", async () => {
    for (const p of ["/kite/sw.js", "/kite/app.js", `${await leads("/kite/")}app.js`]) {
      const r = await page(p, { headers: { host: TS, "service-worker": "script" } });
      expect([r.status, r.headers["content-type"], r.headers["cache-control"]]).toEqual([200, "text/javascript", "no-store"]);
      expect(r.text).toContain("registration.unregister()");
      expect(r.text).not.toContain("sails");
    }
  });
  it("a copied address, with its key, is still that page", async () => {
    const on = { remoteHost: TS, port: 4790 }, at = await leads("/kite/");
    expect(previews.previewOf(`https://${TS}/preview${at}`, on)).toBe("kite");
    expect(previews.previewOf(`http://localhost:4790${at}index.html`, on)).toBe("kite");
    expect(previews.previewOf(`https://${TS}/preview${at}app.js`, on)).toBe("");
    const { opensStudy } = await import("../core/board/idea-extras.mjs");
    expect([`https://${TS}/preview${at}`, `http://localhost:4790${at}`, `https://${TS}/preview/kite/`].map(l => opensStudy(l, "kite"))).toEqual([true, true, true]);
    expect(opensStudy(`https://${TS}/preview${at}`, "reef")).toBe(false);
    const { blank } = await import("../core/board/idea-delete.mjs"), f = `${dir}/words.md`;
    put(f, `see https://${TS}/preview${at} and the kite`);
    blank(f, { names: ["kite"] });
    expect(fs.readFileSync(f, "utf8")).toBe(`see https://${TS}/preview${at.replace("kite", "----")} and the kite`);
  });
  it("the Home Screen app's sheet takes a published page's load as shown, since its address can't be read", () => {
    const shut = { get location(): { href: string } { throw new Error("SecurityError"); } };
    expect(showsPage(shut, `https://${TS}/preview/kite/`)).toBe(true);
    expect(showsPage(shut, "/preview/kite/")).toBe(true);
    expect(showsPage(shut, `https://${TS}/api/attachment?x=1`)).toBe(false);
    expect(showsPage(shut, "/api/study?name=proj--pages-kite-study&project=proj")).toBe(true); // a project's own, which leads to one
    expect(showsPage(null, "/preview/kite/")).toBe(false);
  });
});

describe("the board refuses a page that isn't its own (T1041)", () => {
  const press = (id: string, headers: Record<string, string>, body = JSON.stringify({ kind: "answer", id, text: "Sky" })) => ask(port, "/api/action", { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
  const answered = () => { const f = `${dir}/proj/.ringmaster/decisions-answers.json`; return fs.existsSync(f) ? Object.keys(JSON.parse(fs.readFileSync(f, "utf8"))) : []; };
  it("a press from no origin, from a browser that names none, or as a plain form", async () => {
    const own = `http://127.0.0.1:${port}`, form = '{"kind":"answer","id":"D-one","text":"Sky","x":"="}';
    for (const [what, h, body] of [
      ["Origin: null", { origin: "null" }],
      ["another site", { origin: "https://evil.example" }],
      ["no Origin, a browser's own headers", { "sec-fetch-site": "cross-site" }],
      ["no Origin, a cookie", { cookie: "__Host-ringmaster=x" }],
      ["no Origin, a referrer", { referer: `${own}/` }],
      ["a form, from no origin", { origin: "null", "content-type": "text/plain" }, form],
      ["a form, no Origin", { "content-type": "text/plain", "sec-fetch-mode": "navigate" }, form],
      ["a form, as if from the board", { origin: own, "content-type": "application/x-www-form-urlencoded" }, form],
    ] as [string, Record<string, string>, string?][]) expect((await press("D-one", h, body)).status, what).toBe(403);
    expect(answered()).toEqual([]);
    expect((await press("D-one", { origin: own, "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect((await press("D-two", {})).status).toBe(200); // a program on this computer
    const node = await fetch(`${own}/api/action`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "answer", id: "D-three", text: "Sky" }) });
    expect(node.status).toBe(200); // one in Node, whose fetch adds a header of a browser's
    expect(answered().sort()).toEqual(["D-one", "D-three", "D-two"]);
  });
  it("a plain form's text isn't kept as an upload", async () => {
    // /api/upload takes text/plain, which a form can send, so only where it comes from can refuse it
    const send = (headers: Record<string, string>) => ask(port, "/api/upload", { method: "POST", headers: { "content-type": "text/plain", ...headers }, body: "a kite" });
    const kept = () => { const at = `${dir}/proj/.ringmaster/attachments`; return fs.existsSync(at) ? fs.readdirSync(at).length : 0; };
    for (const [what, h] of [["Origin: null", { origin: "null" }], ["no Origin, a browser's own headers", { "sec-fetch-mode": "navigate", "sec-fetch-site": "cross-site" }], ["no Origin, a cookie", { cookie: "__Host-ringmaster=x" }]] as [string, Record<string, string>][]) expect.soft((await send(h)).status, what).toBe(403);
    expect.soft(kept()).toBe(0);
    expect((await send({ origin: `http://127.0.0.1:${port}` })).status).toBe(200);
    expect(kept()).toBeGreaterThan(0);
  });
  it("the state isn't answered to no origin, and every answer is for the board's own pages alone", async () => {
    expect((await ask(port, "/api/state", { headers: { origin: "null" } })).status).toBe(403);
    for (const p of ["/api/state", "/", "/api/file?path=none.png"]) {
      const { headers } = await ask(port, p);
      expect([headers["cross-origin-resource-policy"], headers["x-frame-options"], headers["access-control-allow-origin"]], p).toEqual(["same-origin", "SAMEORIGIN", undefined]);
    }
  });
});
