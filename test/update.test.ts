// UP1: how a new harness version reaches the board server, open pages and the doorbell. The server runs from a fake
// harness copy (HARNESS/releases/<hash>, `current` pointing at one), as `ringmaster board` from the installed copy does.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
let dir: string, harness: string, repo: string, child: ChildProcess | null, port: number;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "INVOCATION_ID") e[k] = v;
  return { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: harness, RINGMASTER_STATE: dir + "/state", RINGMASTER_BOARD_PORT: String(port), RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", ...extra };
}
/** A release in the fake harness copy: this checkout's bin and core. */
function release(hash: string) {
  const r = `${harness}/releases/${hash}`;
  fs.mkdirSync(r, { recursive: true });
  execFileSync("cp", ["-r", ROOT + "/bin", ROOT + "/core", r]);
}
const point = (hash: string) => { fs.symlinkSync(`releases/${hash}`, `${harness}/current.new`); fs.renameSync(`${harness}/current.new`, `${harness}/current`); };
function get(p: string) {
  return new Promise<any>((resolve, reject) => {
    const r = http.get({ host: "127.0.0.1", port, path: p, headers: { host: `localhost:${port}` } }, res => { let t = ""; res.on("data", d => t += d); res.on("end", () => { try { resolve(JSON.parse(t)); } catch { resolve(null); } }); });
    r.on("error", reject);
  });
}
async function until<T>(f: () => Promise<T>, ok: (v: T) => boolean, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await f(); if (ok(v)) return v; } catch {}
    if (Date.now() > end) throw new Error("timed out");
    await new Promise(r => setTimeout(r, 200));
  }
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "update-test-"));
  harness = dir + "/h";
  repo = dir + "/proj";
  port = 41000 + Math.floor(Math.random() * 2000);
  put(repo + "/.ringmaster/config.json", { name: "proj" });
  put(repo + "/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
  put(dir + "/machine.json", { projects: [repo] });
});
afterEach(() => {
  child?.kill(); child = null;
  // the server a hand-over started is its own process: end it by the fake copy's path
  try { execFileSync("pkill", ["-f", harness + "/"]); } catch {}
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
});

describe("the board server and a new harness version", () => {
  it("hands over to the newer version when current moves: same port, new version, state says which", { timeout: 60_000 }, async () => {
    release("aaaa"); point("aaaa");
    child = spawn(`${harness}/current/bin/ringmaster`, ["board"], { env: env(), stdio: "ignore" });
    const v1 = await until(() => get("/api/version"), v => v?.version === "aaaa");
    expect(v1).toMatchObject({ version: "aaaa", current: "aaaa" });
    expect((await get("/api/state")).version).toBe("aaaa");
    // a page says which version it loaded
    const ws = new WebSocket(`ws://localhost:${port}/api/live?v=aaaa`);
    await new Promise(r => { ws.onmessage = r; });
    expect((await get("/api/version")).pages).toEqual([{ project: "proj", v: "aaaa" }]);
    const closed = new Promise(r => { ws.onclose = r; });
    release("bbbb"); point("bbbb");
    await closed; // the old server closes its sockets as it goes
    const v2 = await until(() => get("/api/version"), v => v?.version === "bbbb");
    expect(v2.current).toBe("bbbb");
    expect((await get("/api/state")).version).toBe("bbbb");
    // ringmaster doctor: what runs where, and what is behind
    put(dir + "/states/proj/doorbell.json", { version: "aaaa" });
    const ws2 = new WebSocket(`ws://localhost:${port}/api/live?v=aaaa`);
    await new Promise(r => { ws2.onmessage = r; });
    const doc = execFileSync(`${harness}/current/bin/ringmaster`, ["doctor"], { env: env({ RINGMASTER_STATE_ROOT: dir + "/states" }), encoding: "utf8" });
    ws2.close();
    expect(doc).toContain("harness   current bbbb");
    expect(doc).toContain("server bbbb on port");
    expect(doc).toContain("page    proj: aaaa  BEHIND (current bbbb)");
    expect(doc).toContain("doorbell  proj: aaaa  BEHIND (current bbbb)");
  });

  it("from a checkout it never restarts itself", { timeout: 30_000 }, async () => {
    release("aaaa"); point("aaaa");
    child = spawn("node", [ROOT + "/core/board/server.mjs"], { env: env(), stdio: "ignore" });
    expect((await until(() => get("/api/version"), v => v !== null)).version).toBeNull();
    release("bbbb"); point("bbbb");
    await new Promise(r => setTimeout(r, 6000));
    expect((await get("/api/version")).version).toBeNull();
  });
});

describe("when an open page reloads", () => {
  it("reloads only at a quiet moment, notes instead while the designer is mid-action, and never on the same version", async () => {
    const { reloadAction, draftKey, QUIET_MS } = await import("../core/board/reload.mjs");
    const t0 = 1_000_000;
    const at = (o: object) => reloadAction({ loaded: "aaaa", current: "bbbb", lastInputAt: t0, now: t0, ...o });
    expect(reloadAction({ loaded: "aaaa", current: "aaaa", now: t0 })).toBe("none");
    expect(reloadAction({ loaded: null, current: "bbbb", now: t0 })).toBe("none");
    expect(reloadAction({ loaded: "aaaa", current: null, now: t0 })).toBe("none");
    // just touched: wait; quiet for QUIET_MS: reload
    expect(at({})).toBe("wait");
    expect(at({ now: t0 + QUIET_MS - 1 })).toBe("wait");
    expect(at({ now: t0 + QUIET_MS })).toBe("reload");
    // mid-action, however long ago the last input: a note, never a reload
    for (const busy of [{ dialog: true }, { drag: true }, { unsent: true }]) expect(at({ ...busy, now: t0 + 60_000 })).toBe("note");
    // the action ends: the next check reloads once it's quiet
    expect(at({ dialog: false, lastInputAt: t0 + 60_000, now: t0 + 60_000 + QUIET_MS })).toBe("reload");
    expect(draftKey("proj", "D12")).toBe("ringmaster.draft.proj.D12");
  });

  it("keeps the note through a touch: a wait leaves it as it was (T62)", async () => {
    const { noteAfter } = await import("../core/board/reload.mjs");
    expect(noteAfter("note", false)).toBe(true);
    expect(noteAfter("none", true)).toBe(false);
    expect(noteAfter("wait", true)).toBe(true);
    expect(noteAfter("wait", false)).toBe(false);
  });

  it("waits while an action or an upload is on its way (T62)", async () => {
    const { reloadAction, QUIET_MS } = await import("../core/board/reload.mjs");
    const t0 = 1_000_000;
    expect(reloadAction({ loaded: "aaaa", current: "bbbb", inFlight: true, lastInputAt: t0, now: t0 + 60_000 })).toBe("note");
    expect(reloadAction({ loaded: "aaaa", current: "bbbb", inFlight: false, lastInputAt: t0, now: t0 + QUIET_MS })).toBe("reload");
  });

  it("reads the assets a built page names, and takes only a real answer as there (T62)", async () => {
    const { pageAssets, assetOk } = await import("../core/board/reload.mjs");
    const html = `<!doctype html><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
      <script type="module" crossorigin src="/assets/index-iSsu7kND.js"></script>
      <link rel="modulepreload" href="./assets/chunk-a.js"><link rel="stylesheet" crossorigin href="assets/index-SmwejImh.css">
      <script src="https://cdn.example/x.js"></script><script type="module" src="/assets/index-iSsu7kND.js"></script>`;
    expect(pageAssets(html)).toEqual(["/assets/index-iSsu7kND.js", "/assets/chunk-a.js", "/assets/index-SmwejImh.css"]);
    expect(pageAssets("<p>The board's page isn't built yet</p>")).toEqual([]);
    expect(pageAssets(undefined)).toEqual([]);
    expect(assetOk(200, "text/javascript")).toBe(true);
    expect(assetOk(200, "text/css; charset=utf-8")).toBe(true);
    // an old server answers a missing asset with the page, a 200
    expect(assetOk(200, "text/html; charset=utf-8")).toBe(false);
    expect(assetOk(404, "text/plain")).toBe(false);
    expect(assetOk(502, null)).toBe(false);
  });
});
