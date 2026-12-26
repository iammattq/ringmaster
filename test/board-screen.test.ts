// Watch and Open terminal (T289): the board server shows a hidden member's tmux screen (GET /api/screen) and opens a
// terminal attached to it (POST /api/terminal) from the laptop only. tmux is real (a server of the test's own); the
// window opener is a stand-in that notes its arguments.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { newCode, redeem } from "../core/board/devices.mjs";

const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string, child: ChildProcess | null, port: number, server: string;
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); if (mode) fs.chmodSync(f, mode); };
const tmux = (...a: string[]) => spawnSync("tmux", ["-L", server, ...a], { encoding: "utf8" });

function serve(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("TMUX")) e[k] = v;
  return new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs"], {
      env: { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_OPEN_WINDOW: dir + "/open-window", ...extra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
}
function req(method: string, url: string, { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: "127.0.0.1", port, path: url, method, headers: { host: `localhost:${port}`, ...(payload ? { "content-type": "application/json" } : {}), ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json: j }); });
    });
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const TS = "laptop.example-tail.ts.net";
/** The cookie of a phone approved on this board (T957). */
const phone = () => `__Host-ringmaster=${redeem(dir + "/state/.devices", newCode(dir + "/state/.devices"), { name: "iPhone" })!.token}`;

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "board-screen-")));
  repo = dir + "/proj";
  server = "ringmaster-bs" + path.basename(dir).slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x");
  put(repo + "/.ringmaster/config.json", { name: "proj" });
  put(repo + "/.ringmaster/team-status.json", { updated: "x", people: [{ who: "eng1", now: "T9: a thing" }, { who: "eng2", now: "T10: another" }], done: [] });
  put(dir + "/machine.json", { designer: "Sam", projects: [repo], remoteHost: TS });
  // eng1 runs hidden; eng2 in a window (no tmux in its entry)
  put(dir + "/state/proj/sessions.json", { members: [
    { name: "eng1", unit: "u1", tree: "t1", started: 1, tmux: { server, session: "proj-eng1" } },
    { name: "eng2", unit: "u2", tree: "t2", started: 1 },
  ] });
  put(dir + "/open-window", `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > ${dir}/opened\n`, 0o755);
  await serve();
});
afterEach(() => {
  child?.kill(); child = null;
  tmux("kill-server");
  fs.rmSync(`/tmp/tmux-${process.getuid!()}/${server}`, { force: true });
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
});

describe("GET /api/screen (Watch)", () => {
  it("returns a hidden member's screen with its colours and width; the state lists who runs hidden", async () => {
    expect(tmux("new-session", "-d", "-s", "proj-eng1", "-x", "100", "-y", "20", "--", "sh", "-c", "printf '\\033[31mred line\\033[0m plain\\n'; sleep 60").status).toBe(0);
    let r = await req("GET", "/api/screen?project=proj&member=eng1");
    for (let i = 0; i < 40 && !String(r.json?.text).includes("red line"); i++) { await new Promise(x => setTimeout(x, 50)); r = await req("GET", "/api/screen?project=proj&member=eng1"); }
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, cols: 100 });
    expect(r.json.text).toMatch(/\x1b\[31mred line\x1b\[(0|39)m plain/);
    expect((await req("GET", "/api/state?project=proj")).json.hidden).toEqual(["eng1"]);
  });

  it("refuses a member not running hidden, one it doesn't know, and a hidden one whose session is gone", async () => {
    expect(await req("GET", "/api/screen?project=proj&member=eng2")).toEqual({ status: 404, json: { ok: false, error: "eng2 isn't running hidden" } });
    expect((await req("GET", "/api/screen?project=proj&member=eng9")).status).toBe(404);
    expect(await req("GET", "/api/screen?project=proj&member=eng1")).toEqual({ status: 404, json: { ok: false, error: "eng1's tmux session isn't running" } });
  });

  it("a member named like an Object method (constructor, toString) is a clean 404/400, and tmux never runs", async () => {
    child!.kill(); child = null;
    put(dir + "/tmux-spy", `#!/bin/sh\necho "$@" >> ${dir}/tmux-ran\nexit 1\n`, 0o755);
    await serve({ RINGMASTER_BOARD_TMUX: dir + "/tmux-spy" });
    for (const m of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(await req("GET", `/api/screen?project=proj&member=${m}`)).toEqual({ status: 404, json: { ok: false, error: `${m} isn't running hidden` } });
      expect(await req("POST", `/api/terminal?project=proj&member=${m}`, { body: {} })).toEqual({ status: 400, json: { ok: false, error: `${m} isn't running hidden` } });
    }
    expect(fs.existsSync(dir + "/tmux-ran")).toBe(false);
    expect(fs.existsSync(dir + "/opened")).toBe(false);
    // the spy does run for a hidden member (so the check above means something)
    await req("GET", "/api/screen?project=proj&member=eng1");
    expect(fs.existsSync(dir + "/tmux-ran")).toBe(true);
  });

  it("answers an approved phone too (the tailnet name), and never another site", async () => {
    tmux("new-session", "-d", "-s", "proj-eng1", "--", "sleep", "60");
    expect((await req("GET", "/api/screen?project=proj&member=eng1", { headers: { host: TS, origin: `https://${TS}`, cookie: phone() } })).status).toBe(200);
    expect((await req("GET", "/api/screen?project=proj&member=eng1", { headers: { origin: "https://evil.example" } })).status).toBe(403);
  });
});

describe("POST /api/terminal (Open terminal)", () => {
  it("from the laptop: opens a window attached to the member's session, in a unit of its own", async () => {
    const r = await req("POST", "/api/terminal?project=proj&member=eng1", { body: {}, headers: { origin: `http://localhost:${port}` } });
    expect(r).toEqual({ status: 200, json: { ok: true } });
    const args = fs.readFileSync(dir + "/opened", "utf8").trim().split("\n");
    expect(args.slice(0, 3)).toEqual(["--title", "proj-eng1 (attached)", "--service"]);
    expect(args[3]).toMatch(/^ringmaster-watch-proj-eng1-\d+$/);
    expect(args.slice(4)).toEqual(["--with-e", "--", "tmux", "-L", server, "attach-session", "-t", "=proj-eng1"]);
    // 127.0.0.1 is the laptop too
    expect((await req("POST", "/api/terminal?project=proj&member=eng1", { body: {}, headers: { host: `127.0.0.1:${port}` } })).status).toBe(200);
  });

  it("refuses an approved phone (the tailnet name, or anything a proxy forwarded), a plain form, and a member not hidden", async () => {
    const no = { status: 403, json: { ok: false, error: "Open terminal works on the laptop only" } }, cookie = phone();
    expect(await req("POST", "/api/terminal?project=proj&member=eng1", { body: {}, headers: { host: TS, origin: `https://${TS}`, cookie } })).toEqual(no);
    expect(await req("POST", "/api/terminal?project=proj&member=eng1", { body: {}, headers: { host: TS + ":443", origin: `https://${TS}`, cookie } })).toEqual(no);
    for (const h of ["x-forwarded-for", "forwarded", "x-forwarded-host", "tailscale-user-login"]) {
      expect(await req("POST", "/api/terminal?project=proj&member=eng1", { body: {}, headers: { [h]: "100.64.0.2", origin: `http://localhost:${port}`, cookie } })).toEqual(no);
    }
    // a browser names its origin with every press: one with its cookie and no Origin is refused before that (T1041)
    expect(await req("POST", "/api/terminal?project=proj&member=eng1", { body: {}, headers: { host: TS + ":443", cookie } })).toEqual({ status: 403, json: { ok: false, error: "not from the board" } });
    expect((await req("POST", "/api/terminal?project=proj&member=eng1", { headers: { "content-type": "text/plain" } })).status).toBe(403);
    expect((await req("POST", "/api/terminal?project=proj&member=eng1", { body: {}, headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect(await req("POST", "/api/terminal?project=proj&member=eng2", { body: {} })).toEqual({ status: 400, json: { ok: false, error: "eng2 isn't running hidden" } });
    expect(fs.existsSync(dir + "/opened")).toBe(false);
  });

  it("says why when the window doesn't open", async () => {
    put(dir + "/open-window", "#!/bin/sh\necho 'open-window: no terminal' >&2\nexit 1\n", 0o755);
    expect(await req("POST", "/api/terminal?project=proj&member=eng1", { body: {} })).toEqual({ status: 400, json: { ok: false, error: "couldn't open a terminal: open-window: no terminal" } });
  });
});
