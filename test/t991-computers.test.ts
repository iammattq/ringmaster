// T991: Settings' Computers, the server's half (the page's is test/t991-computers-page.test.ts): what each computer is
// doing, what has to be right before one is added, and the line to paste.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checks, computers, joinLines, knock, knocker } from "../core/board/computers.mjs";

const ROOT = path.resolve(import.meta.dirname, ".."), HOST = "studio.example-tail.ts.net", NOW = Date.parse("2026-12-24T12:00:00Z");
let dir: string;
const at = (f: string) => path.join(dir, f);
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof v === "string" ? v : JSON.stringify(v), { mode }); return at(f); };
const script = (f: string, body: string) => put(f, `#!/bin/sh\n${body}\n`, 0o755);
beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t991-"))); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

/** A stand-in for Tailscale's CLI, leading to the board on `port`. */
const tailscale = ({ port = 4777, state = "Running", name = HOST, proxy = `http://127.0.0.1:${port}`, more = {} as object } = {}) => script("tailscale", `case "$1 $2" in
  "status --json") echo '${JSON.stringify({ BackendState: state, Self: { DNSName: name + "." } })}' ;;
  "serve status") echo '${JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${name}:443`]: { Handlers: { "/": { Proxy: proxy } } } }, ...more })}' ;;
  *) exit 64 ;;
esac`);
/** A stand-in for `ssh -G`. */
const sshSays = (...lines: string[]) => script("ssh", lines.map(l => `echo '${l}'`).join("\n"));

describe("whether a computer answers", () => {
  it("is asked of its SSH port, with nothing sent", async () => {
    let heard = "";
    const s = net.createServer(c => { c.on("data", d => { heard += d; }); c.on("error", () => {}); });
    await new Promise<void>(r => s.listen(0, "127.0.0.1", r));
    const { port } = s.address() as net.AddressInfo, ssh = sshSays("hostname 127.0.0.1", `port ${port}`);
    expect(await knock("pc", ssh)).toBe("yes");
    await new Promise(r => s.close(r));
    expect(heard).toBe("");
    expect(await knock("pc", ssh)).toBe("no");
  });

  it("can't be told through another computer, and is no for a name ssh wouldn't take", async () => {
    expect(await knock("pc", sshSays("hostname 10.0.0.1", "port 22", "proxyjump hop"))).toBe("unknown");
    expect(await knock("pc", sshSays("hostname 10.0.0.1", "port 22", "proxycommand nc x 22"))).toBe("unknown");
    const ssh = script("ssh", `touch ${at("ran")}; echo 'hostname 127.0.0.1'`);
    expect(await knock("-oProxyCommand=x", ssh)).toBe("no");
    expect(fs.existsSync(at("ran"))).toBe(false);
    expect(await knock("pc", at("no-such-ssh"))).toBe("no");
  });

  it("is asked once a minute at most", async () => {
    let now = 0; const asked: string[] = [];
    const reach = knocker({ now: () => now, ask: async (h: string) => { asked.push(h); if (h === "bad") throw new Error("x"); return "yes"; } });
    await Promise.all([reach("pc"), reach("pc"), reach("mac")]);
    now = 59_999; await reach("pc");
    expect(asked).toEqual(["pc", "mac"]);
    now = 60_000; await reach("pc");
    expect(asked).toEqual(["pc", "mac", "pc"]);
    expect(await reach("bad")).toBe("no");
  });
});

describe("the list", () => {
  const card = (over: object) => ({ pid: 1, machine: "pc", kind: "suite", label: "t1", state: "running", since: "2026-12-24T11:58:00Z", tree: at("shop"), ...over });
  const project = (name: string, config: object = {}) => { put(`${name}/.ringmaster/config.json`, { name, ...config }); return { name, root: at(name) }; };
  const list = (over: object = {}) => computers({ machine: { pc: "pc", mac: "mac" }, projects: [project("shop")], reach: async () => "yes", cards: [], now: NOW, ...over } as any);

  it("has the PC and the Mac, set up the old way, and neither when the settings name neither", async () => {
    expect(await list()).toEqual([
      { id: "pc", name: "PC", old: true, state: "ready", jobs: [], projects: ["shop"] },
      { id: "mac", name: "Mac", old: true, state: "ready", jobs: [], projects: [] },
    ]);
    expect((await list({ machine: { pc: "pc" } })).map(c => c.id)).toEqual(["pc"]);
    expect(await list({ machine: {} })).toEqual([]);
  });

  it("says when one is off, can't be reached, or can't be told", async () => {
    for (const [answer, state] of [["off", "off"], ["no", "unreachable"], ["unknown", "unknown"]]) expect((await list({ reach: async () => answer })).map(c => c.state)).toEqual([state, state]);
  });

  it("has what each runs, running first, with its project; a busy one isn't asked", async () => {
    const asked: string[] = [];
    const [pc, mac] = await list({
      reach: async (h: string) => { asked.push(h); return "yes"; },
      cards: [card({ state: "waiting", label: "t2", tree: at("elsewhere") }), card({}), card({ label: "gone", state: "lost" }), card({ label: "over", state: "limit" })],
    });
    expect(pc!.state).toBe("busy");
    expect(pc!.jobs).toHaveLength(2);
    expect(pc!.jobs[0]).toEqual({ line: "Tests: t1 · running 2 min", project: "shop" });
    expect(pc!.jobs[1]!.line).toMatch(/^Tests: t2 · waiting its turn$/);
    expect(pc!.jobs[1]!.project).toBeUndefined();
    expect([mac!.state, mac!.jobs]).toEqual(["ready", []]);
    expect(asked).toEqual(["mac"]);
  });

  it("leaves out the jobs of a project with a PC of its own, and says what kind the Mac's are", async () => {
    const [pc, mac] = await list({ projects: [project("shop"), project("far", { heavy: { pc: "other" } })], cards: [card({ tree: at("far") }), card({ machine: "mac", kind: "ios", label: "t9" })] });
    expect([pc!.state, pc!.jobs]).toEqual(["ready", []]);
    expect(mac!.jobs[0]!.line).toBe("iPhone app: t9 · running 2 min");
  });

  it("gives each the projects that use it", async () => {
    const [pc, mac] = await list({ projects: [project("shop"), project("app", { ios: { scheme: "App" } }), project("far", { heavy: { pc: "other" } }), project("same", { heavy: { pc: "pc" } })] });
    expect(pc!.projects).toEqual(["shop", "app", "same"]);
    expect(mac!.projects).toEqual(["app"]);
  });
});

describe("the three checks", () => {
  const key = (origin: string) => ({ id: "k", origin });
  const run = (over: object = {}) => checks({ machine: { tailscale: { cli: at("tailscale") } }, host: HOST, port: 4777, phones: 1, keys: { state: "ok", keys: [key(`https://${HOST}`)] }, ...over } as any);
  const why = async (over: object = {}) => Object.fromEntries((await run(over)).filter(c => !c.ok).map(c => [c.id, c.why]));

  it("pass when Tailscale leads here, a phone is approved and a passkey is saved for the address", async () => {
    tailscale();
    expect(await run()).toEqual([{ id: "tailscale", ok: true }, { id: "phone", ok: true }, { id: "passkey", ok: true }]);
  });

  it("say what's wrong with Tailscale", async () => {
    expect(await why()).toEqual({ tailscale: "Tailscale isn’t answering" }); // no CLI
    tailscale({ state: "Stopped" });
    expect(await why()).toEqual({ tailscale: "Tailscale is off or signed out" });
    tailscale({ name: "other.example-tail.ts.net" });
    expect(await why()).toEqual({ tailscale: `This computer isn’t ${HOST} on Tailscale now` });
    tailscale({ proxy: "http://127.0.0.1:9999" });
    expect(await why()).toEqual({ tailscale: `https://${HOST} doesn’t lead to this board` });
    tailscale();
    expect(await why({ host: "" })).toMatchObject({ tailscale: "The board has no Tailscale address yet" });
  });

  it("say when Funnel has the board's address open to the internet, also from a terminal, and how to turn it off", async () => {
    const on = { AllowFunnel: { [`${HOST}:443`]: true } };
    for (const [more, args] of [[on, "serve --bg 4777"], [{ Foreground: { x: on } }, "funnel status"], [{ AllowFunnel: { [`${HOST}:8443`]: true } }, "funnel status"]] as const) {
      tailscale({ more });
      expect((await run())[0]).toEqual({ id: "tailscale", ok: false, why: "Tailscale Funnel is on, so part of this computer is open to the whole internet", fix: { say: expect.any(String), run: `${at("tailscale")} ${args}` } });
    }
    for (const more of [{ AllowFunnel: { [`${HOST}:443`]: false } }, { AllowFunnel: { "other.example-tail.ts.net:443": true } }]) { tailscale({ more }); expect((await run())[0]).toEqual({ id: "tailscale", ok: true }); }
  });

  it("say when no phone is approved, and when no passkey works for the address", async () => {
    tailscale();
    expect(await why({ phones: 0 })).toEqual({ phone: "No phone is approved yet" });
    expect(await why({ keys: { state: "none" } })).toEqual({ passkey: "No passkey is saved yet" });
    expect(await why({ keys: { state: "ok", keys: [key("http://localhost:4777")] } })).toEqual({ passkey: "The saved keys are for another address" });
    expect(await why({ keys: { state: "ok", keys: [{ id: "a", kind: "app", board: `https://${HOST}` }] } })).toEqual({ passkey: "No passkey is saved yet" }); // the iPhone app's own (T1013)
    expect(await why({ keys: { state: "bad", why: "it isn't owned by root" } })).toEqual({ passkey: "The saved passkeys can’t be used: it isn't owned by root" });
  });
});

describe("the line to paste", () => {
  it("is what join-line prints for that system, from one run however many ask", async () => {
    const lines = joinLines({ command: [script("line", `echo x >>${at("runs")}; sleep 0.2; echo "curl it $1"; echo 'about it' >&2`)] });
    expect(await Promise.all([lines("linux"), lines("linux"), lines("mac")])).toEqual([{ line: "curl it linux" }, { line: "curl it linux" }, { line: "curl it mac" }]);
    expect(fs.readFileSync(at("runs"), "utf8")).toBe("x\nx\n");
    await lines("linux");
    expect(fs.readFileSync(at("runs"), "utf8")).toBe("x\nx\nx\n");
  });

  it("is refused with join-line's own reason and fix, or with where to look", async () => {
    expect(await joinLines({ command: [script("line", `printf 'ringmaster join-line: no release\\n  fix: update it\\n' >&2; exit 1`)] })("mac")).toEqual({ error: "no release", fix: "update it" });
    for (const body of ["exit 3", "exit 0", "echo one; echo two"]) expect(await joinLines({ command: [script("line", body)] })("mac")).toMatchObject({ error: "The line couldn’t be made", fix: expect.stringContaining("ringmaster join-line") });
  });
});

describe("the board's route", () => {
  let child: ChildProcess | null = null, port: number;
  const serve = (...args: string[]) => new Promise<void>((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|HEAVY)_/.test(k)));
    child = spawn("node", [ROOT + "/core/board/server.mjs", ...args], {
      env: { ...env, HOME: dir, RINGMASTER_CONFIG: at("machine.json"), RINGMASTER_HARNESS: at("h"), RINGMASTER_STATE: at("state"), RINGMASTER_STATE_ROOT: at("state"), RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: at("dist"), RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", HEAVY_SSH: at("ssh"), HEAVY_LOCK_DIR: at("locks") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.stderr!.on("data", d => { out += d; });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
  const get = (url: string, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: url, headers: { host: `localhost:${port}`, ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json: j }); });
    }).on("error", reject);
  });
  beforeEach(() => {
    put("shop/.ringmaster/config.json", { name: "shop" });
    put("shop/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
    put("machine.json", { designer: "Sam", computer: "studio", projects: [at("shop")], pc: "pc", mac: "mac", remoteHost: HOST, tailscale: { cli: at("tailscale") } });
    put("dist/index.html", "<title>the board</title>");
    sshSays("hostname 10.0.0.1", "port 22", "proxyjump hop");
    // heavy's own files: a live job's card is named by its process, as is its place in the line; its project's past runs
    const card = (pid: number, o: object) => put(`locks/heavy-jobs/${pid}.json`, { machine: "pc", kind: "suite", since: new Date(Date.now() - 120_000).toISOString(), tree: at("shop"), ...o });
    card(process.pid, { label: "t1", state: "running" });
    card(process.ppid, { label: "t2", state: "waiting" });
    put(`locks/heavy-pc.queue/1-${process.ppid}-1`, "");
    const run = (label: string, secs: number) => JSON.stringify({ machine: "pc", kind: "suite", label, secs, code: 0, cmd: "x".repeat(1000) }) + "\n";
    put("state/shop/heavy-times.jsonl", run("t1", 6000).repeat(600) + run("t1", 300).repeat(20));
  });
  afterEach(() => { child?.removeAllListeners("exit"); child?.kill(); child = null; });

  it("lists the computers and the checks", async () => {
    await serve();
    tailscale({ port });
    const { status, json } = await get("/api/computers");
    expect([status, json.ok, json.computer, json.host]).toEqual([200, true, "studio", HOST]);
    expect(json.computers).toEqual([
      { id: "pc", name: "PC", old: true, state: "busy", jobs: [{ line: "Tests: t1 · about 3 min left", project: "shop" }, { line: "Tests: t2 · next in line", project: "shop" }], projects: ["shop"] },
      { id: "mac", name: "Mac", old: true, state: "unknown", jobs: [], projects: [] },
    ]);
    expect(json.checks.map((c: any) => c.id)).toEqual(["tailscale", "phone", "passkey"]);
    expect(json.checks.slice(0, 2)).toEqual([{ id: "tailscale", ok: true }, { id: "phone", ok: false, why: "No phone is approved yet" }]);
  });

  it("lists the waiting jobs by their place in line, whichever began to wait first", async () => {
    const first = spawn("sleep", ["60"], { stdio: "ignore" });
    try {
      put(`locks/heavy-jobs/${first.pid}.json`, { machine: "pc", kind: "suite", label: "t3", state: "waiting", since: new Date().toISOString(), tree: at("shop") });
      put(`locks/heavy-pc.queue/0-${first.pid}-1`, "");
      await serve();
      expect((await get("/api/computers")).json.computers[0].jobs.slice(1).map((j: any) => j.line)).toEqual(["Tests: t3 · next in line", "Tests: t2 · 2nd in line"]);
    } finally { first.kill(); }
  });

  it("gives an unapproved phone neither the list nor a line", async () => {
    await serve();
    for (const url of ["/api/computers", "/api/computers?line=linux"]) expect((await get(url, { host: HOST, "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https" })).status).toBe(403);
  });

  it("makes a line for the board's own page alone, and for no other system", async () => {
    await serve();
    for (const site of ["cross-site", "same-site", "none"]) expect([site, (await get("/api/computers?line=linux", { "sec-fetch-site": site })).status]).toEqual([site, 403]);
    expect((await get("/api/computers?line=beos", { "sec-fetch-site": "same-origin" })).status).toBe(400);
    expect((await get("/api/computers?line=", {})).status).toBe(400);
    // a working copy is no release: join-line refuses, before it goes online
    const r = await get("/api/computers?line=linux", { "sec-fetch-site": "same-origin" });
    expect([r.status, r.json.ok]).toEqual([200, false]);
    expect(r.json.error).toBeTruthy();
    expect(r.json.fix).toBeTruthy();
  });

  it("makes none on a read-only board, which still lists", async () => {
    await serve("--read-only");
    expect((await get("/api/computers")).status).toBe(200);
    expect((await get("/api/computers?line=linux")).status).toBe(403);
  });
});
