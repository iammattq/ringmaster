// T654: a long paste kept as a file. The board's upload takes text/plain or text/markdown, UTF-8 with no NUL, 1 MB at
// most, kept in attachments/ as .txt or .md; it rides in a to-do's (and a question's) `images`, counted in their 4, and
// is served back as plain text. The server runs as `ringmaster board` does, in a child process with a scratch env (as
// test/board-video-upload.test.ts).
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isPlainText, saveText } from "../core/board/actions.mjs";

const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string, child: ChildProcess | null, port: number;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const bells = () => { try { return fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_BOARD_PULSE_MS: "200", RINGMASTER_NOTIFY: "off" };
}
function serve() {
  return new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs"], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
}
type Reply = { status: number; json: any; body: Buffer; headers: http.IncomingHttpHeaders };
function request(method: string, url: string, body?: Buffer, headers: Record<string, string> = {}) {
  return new Promise<Reply>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: url, method, headers: { host: `localhost:${port}`, ...(body ? { "content-length": String(body.length) } : {}), ...headers } }, res => {
      const parts: Buffer[] = [];
      res.on("data", d => parts.push(d));
      res.on("end", () => { const b = Buffer.concat(parts); let j = null; try { j = JSON.parse(b.toString()); } catch {} resolve({ status: res.statusCode!, json: j, body: b, headers: res.headers }); });
    });
    r.on("error", e => (["EPIPE", "ECONNRESET"].includes((e as NodeJS.ErrnoException).code ?? "") ? undefined : reject(e)));
    // a reset that took the reply with it fails here, not at the test's timeout (T327)
    r.on("close", () => reject(new Error(`${method} ${url}: the connection closed with no reply`)));
    r.end(body);
  });
}
const upload = (body: Buffer, type: string) => request("POST", "/api/upload", body, { "content-type": type });
/** An upload the server refuses by its Content-Length alone: the headers, then the reply, and no body (T327). Sent
 *  whole, the body raced the server's close: a reset before the reply was read lost the reply (a 30 s hang on CI). */
function tooBig(bytes: number, type: string) {
  return new Promise<Reply>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: "/api/upload", method: "POST", headers: { host: `localhost:${port}`, "content-type": type, "content-length": String(bytes) } }, res => {
      const parts: Buffer[] = [];
      res.on("data", d => parts.push(d));
      res.on("end", () => { const b = Buffer.concat(parts); resolve({ status: res.statusCode!, json: JSON.parse(b.toString()), body: b, headers: res.headers }); r.destroy(); });
    });
    r.on("error", e => (["EPIPE", "ECONNRESET"].includes((e as NodeJS.ErrnoException).code ?? "") ? undefined : reject(e)));
    r.on("close", () => reject(new Error("the connection closed with no reply")));
    r.flushHeaders();
  });
}
const act = (a: object) => request("POST", "/api/action", Buffer.from(JSON.stringify(a)), { "content-type": "application/json" });
const stored = () => fs.readdirSync(data("attachments")).filter(f => f !== ".gitignore");
const MB = 1024 * 1024;
const PNG = Buffer.from("\x89PNG\r\n\x1a\n....", "latin1");

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "board-text-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj" });
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("team-status.json"), { updated: "x", people: [], done: [] });
  put(data("todo.json"), [{ at: "t", text: "the menu jumps" }]);
  put(data("next.json"), []);
  put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
  await serve();
});
afterEach(() => { child?.kill(); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

// a report as the designer pastes it: 5,000 characters over many lines, some not ASCII
const REPORT = Array.from({ length: 200 }, (_, i) => `Line ${String(i + 1).padStart(3, "0")}: café — naïve “quotes” ${"x".repeat(14)}`).join("\n").slice(0, 5000);

describe("a long paste kept as a file (T654)", () => {
  it("keeps text/plain as .txt and text/markdown as .md, every byte as sent", async () => {
    const t = await upload(Buffer.from(REPORT), "text/plain; charset=utf-8");
    expect([t.status, t.json.image]).toEqual([200, expect.stringMatching(/^attachments\/[a-z0-9-]+\.txt$/)]);
    expect(fs.readFileSync(data(t.json.image), "utf8")).toBe(REPORT);
    expect(REPORT.length).toBe(5000);
    const m = await upload(Buffer.from("# Report\n\nbody"), "text/markdown");
    expect(m.json.image).toMatch(/\.md$/);
  });

  it("refuses a text over 1 MB, one that isn't plain text, and a type it doesn't take", async () => {
    expect((await upload(Buffer.alloc(MB, "a"), "text/plain")).status).toBe(200); // 1 MB exactly
    const big = await tooBig(2 * MB, "text/plain");
    expect([big.status, big.json.error]).toEqual([413, "That text is 2 MB; the most is 1 MB"]);
    expect((await upload(PNG, "text/plain")).json).toEqual({ ok: false, error: "That isn't plain text: a pasted text is plain UTF-8, up to 1 MB" });
    expect((await upload(Buffer.from("a\0b"), "text/plain")).json.ok).toBe(false);
    expect((await upload(Buffer.from("<script>x</script>"), "text/html")).json).toEqual({ ok: false, error: "a pasted text is plain UTF-8, up to 1 MB" });
    expect((await upload(Buffer.from("hello"), "application/octet-stream")).status).toBe(400);
    expect(stored()).toHaveLength(1);
  }, 30000);

  it("serves a stored text as plain text, and nothing outside attachments/", async () => {
    const t = (await upload(Buffer.from(REPORT), "text/plain")).json.image;
    const r = await request("GET", "/api/attachment?path=" + encodeURIComponent(t));
    expect([r.status, r.headers["content-type"], r.headers["x-content-type-options"]]).toEqual([200, "text/plain; charset=utf-8", "nosniff"]);
    expect(r.body.toString("utf8")).toBe(REPORT);
    put(repo + "/notes.txt", "outside");
    put(data("notes.txt"), "outside");
    for (const bad of ["../notes.txt", "notes.txt", "attachments/../notes.txt", "attachments/../../notes.txt", data("notes.txt"), "attachments/x/../../notes.txt"])
      expect((await request("GET", "/api/attachment?path=" + encodeURIComponent(bad))).status).toBe(404);
    // a file named as a text that isn't one is not served
    fs.writeFileSync(data("attachments/fake.txt"), Buffer.from([0xff, 0xfe, 0, 0]));
    expect((await request("GET", "/api/attachment?path=attachments/fake.txt")).status).toBe(404);
  });

  it("rides with a to-do and a question as an image does: saved, counted in the 4, rung by absolute path", async () => {
    const txt = (await upload(Buffer.from(REPORT), "text/plain")).json.image, shot = (await upload(PNG, "image/png")).json.image;
    expect((await act({ kind: "edit", id: "T1", text: "the menu jumps", images: [shot, txt] })).json.ok).toBe(true);
    expect(read(data("todo.json"))[0].images).toEqual([shot, txt]);
    const more = [] as string[];
    for (let i = 0; i < 3; i++) more.push((await upload(Buffer.from("t" + i), "text/plain")).json.image);
    expect((await act({ kind: "todo", text: "five", images: [shot, ...more, txt] })).json).toMatchObject({ ok: false, error: "A to-do holds 4 images at most" });
    expect((await act({ kind: "question", text: "read this", images: [txt] })).json.ok).toBe(true);
    expect(read(data("questions.json")).at(-1).images).toEqual([txt]);
    await act({ kind: "queue", id: "T1" });
    expect(bells().find(b => b.kind === "next")).toMatchObject({ id: "T1", images: [data(shot), data(txt)] });
  });

  it("tells plain text by its bytes and keeps nothing it refuses", () => {
    expect([isPlainText(Buffer.from(REPORT)), isPlainText(Buffer.from([0xc3, 0x28])), isPlainText(Buffer.from("a\0"))]).toEqual([true, false, false]);
    expect(saveText(repo, Buffer.from([0xff]))).toEqual({ error: "That isn't plain text: a pasted text is plain UTF-8, up to 1 MB" });
  });
});
