// T880: an answer sent while the board is busy, just as a new version takes over, is saved, never dropped.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
let dir: string, harness: string, repo: string, child: ChildProcess | null, port: number;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const release = (hash: string) => { const r = `${harness}/releases/${hash}`; fs.mkdirSync(r, { recursive: true }); execFileSync("cp", ["-r", ROOT + "/bin", ROOT + "/core", r]); };
const point = (hash: string) => { fs.symlinkSync(`releases/${hash}`, `${harness}/current.new`); fs.renameSync(`${harness}/current.new`, `${harness}/current`); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/** A request's status, or what went wrong with its connection. */
const ask = (method: string, p: string, body = "", agent?: http.Agent) => new Promise<number | string>(resolve => {
  const r = http.request({ host: "127.0.0.1", port, path: p, method, agent, headers: { host: `localhost:${port}`, ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}) } }, res => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); });
  r.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? e.message));
  r.end(body);
});

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t880-")));
  harness = dir + "/h"; repo = dir + "/proj"; port = 43000 + Math.floor(Math.random() * 2000);
  put(repo + "/.ringmaster/config.json", { name: "proj" });
  put(repo + "/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
  put(repo + "/.ringmaster/decisions.json", { decide: [1, 2, 3].map(n => ({ id: `D${n}`, title: `Pick ${n}`, options: ["Yes", "No"] })), look: [], run: [] });
  put(dir + "/machine.json", { projects: [repo] });
  release("aaaa"); release("bbbb"); point("aaaa");
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "INVOCATION_ID") env[k] = v;
  // under systemd (INVOCATION_ID) the process only ends, and the unit starts the next: here nothing does
  child = spawn(process.execPath, [`${harness}/releases/aaaa/core/board/server.mjs`], { stdio: "ignore", env: { ...env, INVOCATION_ID: "test", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: harness, RINGMASTER_STATE_ROOT: dir + "/states", RINGMASTER_STATE: dir + "/states/proj", RINGMASTER_BOARD_PORT: String(port), RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_ASKER: "off" } });
  for (let i = 0; i < 100 && await ask("GET", "/api/version") !== 200; i++) await wait(100);
});
afterEach(() => { child?.kill("SIGCONT"); child?.kill("SIGKILL"); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

it("answers that reached a busy server before a new version took over are all saved", { timeout: 40_000 }, async () => {
  const gone = new Promise(r => child!.once("exit", r));
  // an open page's connection, kept between requests, and two new ones
  const agent = new http.Agent({ keepAlive: true });
  expect(await ask("GET", "/api/version", "", agent)).toBe(200);
  child!.kill("SIGSTOP"); // busy: nothing is read until it goes on
  const sent = [agent, undefined, undefined].map((a, i) => ask("POST", "/api/action", JSON.stringify({ kind: "answer", id: `D${i + 1}`, text: "Yes" }), a));
  await wait(300);
  point("bbbb");
  await wait(5200); // past the server's own version check, so it's due the moment it goes on
  child!.kill("SIGCONT");
  expect(await Promise.all(sent)).toEqual([200, 200, 200]);
  await gone;
  expect(Object.keys(JSON.parse(fs.readFileSync(repo + "/.ringmaster/decisions-answers.json", "utf8"))).sort()).toEqual(["D1", "D2", "D3"]);
});
