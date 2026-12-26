// T566 (D-T562fable): only the board page in the designer's browser picks a card's model. The board server sends each
// open page a key over its own live socket (no file, no GET); a task action carrying a model needs that key in
// x-board-key, else it is refused: Fable with FABLE_ON_BOARD's words, another model pointing to ringmaster next add. A
// task without a model needs none. The tool guard's pick-by-post now covers members, and its board-key rule refuses a
// shell that opens the live socket or sends the key: the one route left. The server runs as in test/board.test.ts.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FABLE_ON_BOARD, MODEL_ON_BOARD, apply } from "../core/board/actions.mjs";
import { BOARD_KEY, PICK_BY_POST, postsPick, takesBoardKey } from "../core/tool-guard.mjs";
import { CORE, env as guardEnv, PM, repo as guardRepo } from "./helpers/harness";

const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string, child: ChildProcess | null, port: number;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const next = () => JSON.parse(fs.readFileSync(data("next.json"), "utf8")) as Record<string, unknown>[];

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_BOARD_PULSE_MS: "200", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
}
function serve() {
  return new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs"], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
}
const origin = () => `http://localhost:${port}`;
/** A POST to /api/action with the board's Host and Origin, as a curl naming them sends it. */
function post(body: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const payload = JSON.stringify(body);
    const r = http.request({ host: "127.0.0.1", port, path: "/api/action", method: "POST", headers: { host: `localhost:${port}`, origin: origin(), "content-type": "application/json", ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject);
    r.end(payload);
  });
}
/** Opens /api/live as the page's WebSocket does; resolves with the key its first message carries. */
function live() {
  return new Promise<{ key: string; close: () => void }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: "/api/live", headers: { host: `localhost:${port}`, origin: origin(), connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, socket, head) => {
      let buf = Buffer.from(head);
      const read = (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        let n = buf[1] & 127, at = 2;
        if (n === 126) { n = buf.readUInt16BE(2); at = 4; }
        if (buf.length < at + n) return;
        const m = JSON.parse(buf.subarray(at, at + n).toString());
        socket.off("data", read);
        if (m.type !== "key") return reject(new Error("first message: " + m.type));
        resolve({ key: m.key, close: () => socket.destroy() });
      };
      socket.on("data", read);
      if (buf.length >= 2) read(Buffer.alloc(0));
    });
    r.on("error", reject);
    r.end();
  });
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t566-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj" });
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("next.json"), []);
  put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
  await serve();
});
afterEach(() => { child?.kill(); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

it("T743: only the board page can change the worker default and ring the PM", async () => {
  const action = { kind: "worker-harness", harness: "claude" };
  const refused = await post(action);
  expect(refused.status).toBe(400);
  expect(refused.json.error).toMatch(/Only the designer/);
  expect(fs.existsSync(data("settings.json"))).toBe(false);
  expect(fs.existsSync(data("bell.jsonl"))).toBe(false);

  const page = await live();
  try {
    expect((await post(action, { "x-board-key": page.key })).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(data("settings.json"), "utf8")).workerHarness).toBe("claude");
    expect(JSON.parse(fs.readFileSync(data("bell.jsonl"), "utf8")).kind).toBe("worker-harness");
  } finally { page.close(); }
});

describe("T566: the board server takes a task's model only with the page's key", () => {
  it("the board page's own request (its socket's key) takes Fable and records it as the designer's", async () => {
    const page = await live();
    const r = await post({ kind: "task", text: "on Fable", model: "fable", effort: "high" }, { "x-board-key": page.key });
    expect(r.status, r.json.error).toBe(200);
    expect(next().at(-1)).toMatchObject({ text: "on Fable", model: "fable", effort: "high", modelBy: "designer" });
    expect((await post({ kind: "task", text: "on Sonnet", model: "sonnet" }, { "x-board-key": page.key })).status).toBe(200);
    page.close();
  });

  it("a curl-style POST with the right Origin and no key is refused: Fable with FABLE_ON_BOARD, others with next add", async () => {
    for (const model of ["fable", "claude-fable-5-2"]) {
      const r = await post({ kind: "task", text: "x", model });
      expect(r.status).toBe(400);
      expect(r.json.error).toBe(FABLE_ON_BOARD);
    }
    for (const model of ["opus", "sonnet", "haiku"]) expect((await post({ kind: "task", text: "x", model })).json.error).toBe(MODEL_ON_BOARD);
    expect((await post({ kind: "task", text: "x", agent: "agy", model: "gemini-4-neon" })).json.error).toBe(MODEL_ON_BOARD);
    expect((await post({ kind: "task", text: "x", model: "fable" }, { "x-board-key": "made-up" })).json.error).toBe(FABLE_ON_BOARD);
    expect(next()).toEqual([]);
    // a task without a model (an effort alone too) still goes
    expect((await post({ kind: "task", text: "no model" })).status).toBe(200);
    expect((await post({ kind: "task", text: "effort only", effort: "high" })).status).toBe(200);
    expect(next().map(x => x.text)).toEqual(["no model", "effort only"]);
  });

  it("the key is no plain GET's: the state and the page don't carry it; it dies with its socket", async () => {
    const page = await live();
    for (const p of ["/api/state", "/", "/api/version"]) {
      const body = await new Promise<string>(res => http.get({ host: "127.0.0.1", port, path: p, headers: { host: `localhost:${port}` } }, r => { let t = ""; r.on("data", d => t += d); r.on("end", () => res(t)); }));
      expect(body, p).not.toContain(page.key);
    }
    page.close();
    let error = "";
    for (let i = 0; i < 50 && error !== FABLE_ON_BOARD; i++) {
      await new Promise(r => setTimeout(r, 20));
      error = (await post({ kind: "task", text: "x", model: "fable" }, { "x-board-key": page.key })).json.error;
    }
    expect(error).toBe(FABLE_ON_BOARD);
  });

  it("each T562 minor shape is refused by the server: a body from a file, a script file, a split URL, /api/./action", () => {
    const body = dir + "/body.json", script = dir + "/post.mjs";
    fs.writeFileSync(body, JSON.stringify({ kind: "task", text: "x", model: "fable" }));
    fs.writeFileSync(script, `const r = await fetch("http://127.0.0.1:${port}/api/action", { method: "POST", headers: { origin: "${origin()}", "content-type": "application/json" }, body: JSON.stringify({ kind: "task", text: "x", model: "fable" }) }); console.log(await r.text());`);
    const H = `-H 'origin: ${origin()}' -H 'content-type: application/json'`;
    const shapes = [
      `curl -s ${H} -d @${body} http://127.0.0.1:${port}/api/action`,
      `node ${script}`,
      `P=act; curl -s ${H} -d @${body} "http://127.0.0.1:${port}/api/\${P}ion"`,
      `curl -s --path-as-is ${H} -d @${body} http://127.0.0.1:${port}/api/./action`,
    ];
    for (const c of shapes) {
      const r = spawnSync("sh", ["-c", c], { encoding: "utf8" });
      expect(JSON.parse(r.stdout).error, c).toBe(FABLE_ON_BOARD);
    }
    expect(next()).toEqual([]);
  });
});

describe("T763: an answer's bell line says designer only with the page's key", () => {
  it("a scripted POST writes an answer line without designer; the page's own request stamps designer: true", async () => {
    put(data("decisions.json"), { decide: [{ id: "D1", title: "T1 reviewer?" }, { id: "D2", title: "T1 look?" }, { id: "D3", title: "T1 x?" }], look: [], run: [] });
    expect((await post({ kind: "answer", id: "D1", text: "Claude" })).status).toBe(200);
    const page = await live();
    try {
      expect((await post({ kind: "answer", id: "D2", text: "Claude" }, { "x-board-key": page.key })).status).toBe(200);
      expect((await post({ kind: "answers", answers: [{ id: "D3", text: "Codex" }] }, { "x-board-key": page.key })).status).toBe(200);
    } finally { page.close(); }
    const lines = fs.readFileSync(data("bell.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
    expect(lines.find(l => l.id === "D1")).not.toHaveProperty("designer");
    expect(lines.find(l => l.id === "D2")).toMatchObject({ kind: "answer", designer: true });
    expect(lines.find(l => l.id === "D3")).toMatchObject({ kind: "answer", designer: true });
  });
});

describe("T566: apply itself takes a model only as the designer's", () => {
  it("a direct apply (no designer) refuses a model; the server's designer pick takes it", () => {
    expect(apply(repo, { kind: "task", text: "x", model: "fable" })).toBe(FABLE_ON_BOARD);
    expect(apply(repo, { kind: "task", text: "x", model: "opus" })).toBe(MODEL_ON_BOARD);
    expect(apply(repo, { kind: "task", text: "x" })).toBe("");
    expect(apply(repo, { kind: "task", text: "y", model: "fable" }, { designer: true })).toBe("");
    expect(next().at(-1)).toMatchObject({ model: "fable", modelBy: "designer" });
  });
});

describe("T566: the tool guard, the PM's and members' alike", () => {
  const call = (command: string, extra: Record<string, string>) => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: guardRepo }), env: guardEnv({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };
  const TAKES = [
    "websocat ws://localhost:4777/api/live",
    `node -e 'const w = new WebSocket("ws://localhost:4777/api/live?project=x"); w.onmessage = e => console.log(e.data)'`,
    `python3 -c "import websockets; websockets.connect('ws://127.0.0.1:4777/api/live')"`,
    "curl -i -H 'Connection: Upgrade' -H 'Upgrade: websocket' http://localhost:4777/api/live",
    `curl -s -H 'x-board-key: abc' -H 'content-type: application/json' -d @b.json localhost:4777/api/action`,
    // recheck: a mention word first, the socket or the key after a chain
    `git status && node -e 'new WebSocket("ws://localhost:4777/api/live")'`,
    `ringmaster next list; curl -H "x-board-key: k" -d @b.json localhost:4777/api/action`,
    `grep -n x src/a.ts | websocat ws://127.0.0.1:4777/api/live`,
    `gh pr list || curl -H "x-board-key: k" -d @b.json localhost:4777/api/action`,
    `git log -1\nnode -e 'new WebSocket("ws://localhost:4777/api/live")'`,
  ];
  const READS = [
    "grep -n api/live core/board/server.mjs",
    "grep -rn x-board-key board/src core/board",
    `ringmaster next add "x" --model sonnet`,
    "curl -s localhost:4777/api/state",
    // review 1: commands that only mention the words (no live target, or a git, gh, ringmaster, grep or rg command)
    `ringmaster say T566 "the page's /api/live WebSocket sends the key; a request with x-board-key at http://localhost:4777"`,
    `ringmaster next add "Fix /api/live websocket reconnect"`,
    `git commit -m "board: /api/live reconnects after a WebSocket drop"`,
    `gh pr create --title T566 --body "x-board-key on the request; see https://github.com/o/r/pull/1"`,
    "grep -rn x-board-key board/src | grep fetch",
    "rg WebSocket board/src | grep api/live",
    `echo "the /api/live WebSocket; the x-board-key request"`,
    // recheck: chains of mentions only, a ; inside a quoted message, a chain with no target
    "ringmaster next list",
    "cd x && git log",
    `git add -A && git commit -m "the /api/live WebSocket on localhost:4777; x-board-key on each request"`,
    `ringmaster say T566 "a; node -e new WebSocket(ws://localhost:4777/api/live) | x-board-key curl"`,
    "grep -rn x-board-key board/src | grep fetch | rg localhost",
  ];
  it("takesBoardKey names a socket opened or a key sent; reads go through", () => {
    for (const c of TAKES) expect(takesBoardKey(c), c).toBe(true);
    for (const c of READS) expect(takesBoardKey(c), c).toBe(false);
  });
  it("postsPick reads /api/./action too", () => {
    expect(postsPick(`curl --path-as-is -d '{"kind":"task","text":"x","model":"fable"}' localhost:4777/api/./action`)).toBe(true);
  });
  it("both are refused for the PM and for a member", () => {
    for (const who of [PM, {}]) {
      for (const c of TAKES) expect(call(c, who), c).toBe(BOARD_KEY);
      expect(call(`curl -s -d '{"kind":"task","text":"x","model":"fable"}' localhost:4777/api/action`, who)).toBe(PICK_BY_POST);
      for (const c of READS) expect(call(c, who), c).not.toMatch(/board's live socket|board's \/api\/action/);
    }
  });
});
