// T229: a to-do's screen recordings. The board's upload takes an MP4, MOV or WebM up to 30 MB, by its bytes, beside the
// images (still 5 MB); a recording rides in the to-do's `images` (queued, rung, taken) and is served in ranges; a question
// takes images only, and Assess carries an idea's images, never its recordings. The server runs as `ringmaster board`
// does, in a child process with a scratch env (as test/board.test.ts).
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { videoKind } from "../core/board/actions.mjs";

const ROOT = path.resolve(__dirname, "..");
const CLIPS = path.join(__dirname, "fixtures", "t229");
// reads: test/fixtures/t229
const clip = (name: string) => fs.readFileSync(path.join(CLIPS, name));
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "board-video-"));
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

describe("a to-do's recordings (T229)", () => {
  it("tells a recording by its bytes: an MP4 or MOV's ftyp brand, WebM's EBML doctype; not an AVIF, a Matroska file or an image", () => {
    expect(["clip.mp4", "h264.mov", "hevc.mov", "clip.webm"].map(f => videoKind(clip(f)))).toEqual(["mp4", "mov", "mov", "webm"]);
    expect(videoKind(Buffer.from("\0\0\0\x1cftypavif\0\0\0\0", "latin1"))).toBe("");
    expect(videoKind(Buffer.from("\0\0\0\x18ftypheic\0\0\0\0", "latin1"))).toBe("");
    expect(videoKind(Buffer.from("\x1a\x45\xdf\xa3\x9f\x42\x82\x88matroska", "latin1"))).toBe("");
    expect(videoKind(PNG)).toBe("");
  });

  it("keeps an MP4, MOV and WebM sent as recordings (an iPhone's HEVC .mov too), by their bytes, as .mp4, .mov and .webm", async () => {
    const r = [await upload(clip("clip.mp4"), "video/mp4"), await upload(clip("hevc.mov"), "video/quicktime"), await upload(clip("clip.webm"), "video/webm")];
    expect(r.map(x => x.status)).toEqual([200, 200, 200]);
    expect(r.map(x => x.json.image)).toEqual([expect.stringMatching(/^attachments\/[a-z0-9-]+\.mp4$/), expect.stringMatching(/\.mov$/), expect.stringMatching(/\.webm$/)]);
    expect(fs.readFileSync(data(r[1].json.image))).toEqual(clip("hevc.mov"));
    // the type the request says must match the bytes: a WebM sent as an MP4 is still kept as what it is
    expect((await upload(clip("clip.webm"), "video/mp4")).json.image).toMatch(/\.webm$/);
  });

  // multi-MB uploads: slow under the whole suite's load, so 30 s, not the default 5 s
  it("takes up to 30 MB a recording and refuses past it, or anything that isn't one, with a plain message", async () => {
    const pad = (n: number) => Buffer.concat([clip("clip.mp4"), Buffer.alloc(n - clip("clip.mp4").length)]);
    expect((await upload(pad(30 * MB), "video/mp4")).status).toBe(200); // 30 MB exactly
    const big = await tooBig(31 * MB, "video/mp4");
    expect([big.status, big.json.error]).toEqual([413, "That recording is 31 MB; the most is 30 MB"]);
    expect((await upload(PNG, "video/mp4")).json).toEqual({ ok: false, error: "That isn't a recording: recordings can be MP4, MOV or WebM, up to 30 MB" });
    expect((await upload(Buffer.from("hello"), "video/webm")).json.ok).toBe(false);
    const mkv = await upload(Buffer.from("\x1a\x45\xdf\xa3\x9f\x42\x82\x88matroska", "latin1"), "video/webm");
    expect([mkv.status, mkv.json.error]).toEqual([400, "That isn't a recording: recordings can be MP4, MOV or WebM, up to 30 MB"]);
    expect((await upload(clip("clip.mp4"), "video/x-msvideo")).json).toEqual({ ok: false, error: "recordings can be MP4, MOV or WebM, up to 30 MB" });
    expect(stored()).toHaveLength(1);
  }, 30000);

  // multi-MB uploads: slow under the whole suite's load, so 30 s, not the default 5 s
  it("images keep their 5 MB: a recording's 30 MB is for recordings only, and a video sent as an image is refused", async () => {
    const png = (n: number) => Buffer.concat([PNG, Buffer.alloc(n - PNG.length)]);
    expect((await upload(png(5 * MB), "image/png")).status).toBe(200);
    const big = await tooBig(6 * MB, "image/png");
    expect([big.status, big.json.error]).toEqual([413, "That image is 6 MB; the most is 5 MB"]);
    // a 6 MB image sent as a recording is no recording
    expect((await upload(png(6 * MB), "video/mp4")).json.error).toBe("That isn't a recording: recordings can be MP4, MOV or WebM, up to 30 MB");
    expect((await upload(clip("clip.mp4"), "image/png")).json).toEqual({ ok: false, error: "That isn't an image: images can be PNG, JPEG, WebP or SVG" });
    expect(stored()).toHaveLength(1);
  }, 30000);

  it("serves a stored recording with its type, in ranges a video element asks for", async () => {
    const mov = (await upload(clip("h264.mov"), "video/quicktime")).json.image, webm = (await upload(clip("clip.webm"), "video/webm")).json.image;
    const whole = await request("GET", "/api/attachment?path=" + encodeURIComponent(mov));
    expect([whole.status, whole.headers["content-type"], whole.headers["accept-ranges"]]).toEqual([200, "video/quicktime", "bytes"]);
    expect(whole.body).toEqual(clip("h264.mov"));
    const part = await request("GET", "/api/attachment?path=" + encodeURIComponent(webm), undefined, { range: "bytes=0-99" });
    expect([part.status, part.headers["content-type"], part.headers["content-range"], part.body.length]).toEqual([206, "video/webm", `bytes 0-99/${clip("clip.webm").length}`, 100]);
    // a file named as a recording that isn't one is not served
    put(data("attachments/fake.mp4"), "not a video");
    expect((await request("GET", "/api/attachment?path=attachments/fake.mp4")).status).toBe(404);
  });

  it("a recording rides with a to-do as its images do: saved, queued, rung by absolute path; a question refuses one; Assess leaves it out", async () => {
    const rec = (await upload(clip("clip.mp4"), "video/mp4")).json.image, shot = (await upload(PNG, "image/png")).json.image;
    expect((await act({ kind: "edit", id: "T1", text: "the menu jumps", images: [shot, rec] })).json.ok).toBe(true);
    expect(read(data("todo.json"))[0].images).toEqual([shot, rec]);
    // still 4 attachments at most, recordings counted
    const more = [] as string[];
    for (let i = 0; i < 3; i++) more.push((await upload(clip("clip.webm"), "video/webm")).json.image);
    expect((await act({ kind: "todo", text: "five", images: [shot, ...more, rec] })).json).toMatchObject({ ok: false, error: "A to-do holds 4 images at most" });
    // a question: images only, said plainly
    expect((await act({ kind: "question", text: "what's this?", images: [rec] })).json).toMatchObject({ ok: false, error: "A question takes images only, not recordings" });
    // Assess: the idea's image goes with the question, its recording stays with the idea
    expect((await act({ kind: "question", about: "T1" })).json.ok).toBe(true);
    expect(read(data("questions.json"))[0].images).toEqual([shot]);
    // queued: the line and its bell carry both, the recording by absolute path
    await act({ kind: "queue", id: "T1" });
    expect(read(data("next.json"))[0].images).toEqual([shot, rec]);
    expect(bells().find(b => b.kind === "next")).toMatchObject({ id: "T1", images: [data(shot), data(rec)] });
  });
});
