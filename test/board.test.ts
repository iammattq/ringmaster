// The board server (core/board/): each action writes its file atomically, rings one bell line and returns the state;
// file changes push a fresh state over the socket; the Completed tab places a release history (a fixture); only
// localhost, only its own page. The server runs as `ringmaster board` does, in a child process with a scratch env.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { imageKind } from "../core/board/actions.mjs";
import { newCode, redeem } from "../core/board/devices.mjs";
import { augmentedPath } from "../core/pm-config.mjs";

const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string, child: ChildProcess | null, port: number;
/** What the server wrote to stderr (its journal under systemd) since it started. */
let logged = "";

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
/** The cookie of a phone approved on this board (T957). */
const phone = () => `__Host-ringmaster=${redeem(dir + "/state/.devices", newCode(dir + "/state/.devices"), { name: "iPhone" })!.token}`;
const bells = () => { try { return fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_SHARE_MS: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_BOARD_PULSE_MS: "200", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", ...extra }; // the PM's route for questions (T339: test/asker-route.test.ts has the asker's)
}
/** Starts the server; resolves once it prints its address. */
function serve(extra: Record<string, string> = {}) {
  return new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs"], { env: env(extra), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    logged = "";
    child.stderr!.on("data", d => { logged += d; if (!/board: client /.test(String(d))) process.stderr.write(d); });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
}
/** A raw request, so the Host and Origin headers are ours to set. */
function req(method: string, url: string, { body, headers = {} }: { body?: unknown; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; json: any; text: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: "127.0.0.1", port, path: url, method, headers: { host: `localhost:${port}`, ...(payload ? { "content-type": "application/json" } : {}), ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json: j, text: t, headers: res.headers }); });
    });
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const act = (a: object, q = "") => req("POST", "/api/action" + q, { body: a });
/** An action only the designer may do, as the server applies one of theirs: over HTTP, `act` sends it as anyone else. */
const press = async (a: object) => {
  for (const [k, v] of Object.entries(env())) if (k.startsWith("RINGMASTER_")) vi.stubEnv(k, v);
  try {
    vi.resetModules();
    const error = (await import("../core/board/actions.mjs")).apply(repo, a as never, { designer: true });
    return { json: { ok: !error, error, state: (await req("GET", "/api/state")).json } };
  } finally { vi.unstubAllEnvs(); }
};

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "board-test-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj", environments: [{ name: "Local", url: "http://localhost:5173" }] });
  put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }], look: [], run: [{ id: "R1", title: "Log in", what: "w", commands: ["x"] }] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: "x", people: [{ who: "PM", now: "board", next: ["ship it"] }], done: ["A1 merged", "v0.1.0 released", "older thing"] });
  put(data("todo.json"), [{ at: "t", text: "fix the rim" }, { at: "t", text: "tune audio" }]);
  put(data("next.json"), [{ at: "t", text: "write docs" }]);
  put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
  await serve();
});
afterEach(() => { child?.kill(); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

describe("state", () => {
  it("names the board's theme from the machine's `boardTheme` (TH1)", async () => {
    child?.kill(); child = null;
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], boardTheme: "Cobalt Tint" });
    await serve();
    expect((await req("GET", "/api/state")).json.boardTheme).toBe("Cobalt Tint");
  });
  it("serves a board file with an object `done` entry, an empty `next` and a nameless person, without rewriting it (HF1)", async () => {
    const bad = { updated: "x", people: [{ who: "eng1", next: "" }, { who: "eng2", next: "one thing" }, { now: "x" }], done: ["A1 merged", { at: "t", text: "object line" }, { at: "t" }, 5] };
    put(data("team-status.json"), bad);
    const r = await req("GET", "/api/state");
    expect(r.status).toBe(200);
    expect(r.json.work.done).toEqual(["A1 merged", "object line"]);
    // eng3 and eng4: the rest of the pool (4 by default, MP1)
    expect(r.json.work.people).toEqual([{ who: "eng1" }, { who: "eng2", next: ["one thing"] }, { who: "eng3" }, { who: "eng4" }]);
    expect(read(data("team-status.json"))).toEqual(bad);
    expect(r.json.completed).toBeDefined();
  });
  it("shows the pool members, and members outside it only while they have a task, queued lines or a window (MP1)", async () => {
    child?.kill(); child = null;
    put(repo + "/.ringmaster/config.json", { name: "proj", pool: 2 });
    put(data("team-status.json"), { updated: "x", done: [], people: [
      { who: "PM", now: "board" }, { who: "eng2" }, { who: "eng5" }, { who: "eng6", now: "T6" }, { who: "eng7", next: ["later"] }, { who: "eng8" }, { who: "fable" },
    ] });
    put(dir + "/states/proj/sessions.json", { members: [{ name: "eng8", unit: "u", tree: "t", started: 1 }] });
    await serve({ RINGMASTER_STATE_ROOT: dir + "/states" });
    const who = (await req("GET", "/api/state")).json.work.people.map((p: { who: string }) => p.who);
    expect(who).toEqual(["PM", "eng2", "eng6", "eng7", "eng8", "eng1"]);
    expect(read(data("team-status.json")).people).toHaveLength(7); // the file is never rewritten
  });
  it("has the board, the designer, the environments, and a number on every card, even a Queued line the PM added", async () => {
    const s = (await req("GET", "/api/state")).json;
    expect(s.project).toEqual({ name: "proj", root: repo });
    expect(s.projects).toEqual([{ name: "proj", root: repo, waiting: 0, blocked: 0, working: false }]);
    expect(s.designer).toBe("Sam");
    expect(s.doorbell).toEqual({ version: null, current: null, behind: false });
    expect(s.version).toBeNull();
    expect(s.environments).toEqual([{ name: "Local", url: "http://localhost:5173" }]);
    expect(s.boardTheme).toBeNull();
    expect(s.todo.map((x: { id: string }) => x.id)).toEqual(["T1", "T2"]);
    expect(s.next.map((x: { id: string }) => x.id)).toEqual(["T3"]);
    expect(read(data("next.json"))[0].id).toBe("T3");
    // Q: next.json's lines, then people's own; F: oldest first (done is newest first), as another project's panel numbers
    expect(s.ids.queued).toEqual({ "write docs": "Q1", "ship it": "Q2" });
    expect(s.ids.done).toEqual({ "older thing": "F1", "v0.1.0 released": "F2", "A1 merged": "F3" });
    // the PM adds a line straight to next.json: it gets the next T number, never a reused one
    put(data("next.json"), [...read(data("next.json")), { at: "t", text: "from the PM" }]);
    const s2 = (await req("GET", "/api/state")).json;
    expect(s2.next.map((x: { id: string }) => x.id)).toEqual(["T3", "T4"]);
  });

  it("hides a look that fails the gate, saying why", async () => {
    put(data("decisions.json"), { decide: [], look: [{ id: "L1", title: "x", what: "w" }], run: [] });
    const s = (await req("GET", "/api/state")).json;
    expect(s.queue.look).toEqual([]);
    expect(s.queue.hidden).toEqual({ L1: "no branch; no screenshot; no target" });
  });
});

describe("releases (T44)", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => (i % 5 === 4 ? `Fix: fix ${i} (T${i + 10})` : `Feature ${i} (T${i + 10})`));
  it("the plan and each item's version are in the state; past 10 the releases carry the caution, never Your work or a Not now (T44, T635)", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(12) });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T10", "T11", "T99"], status: "planned" }]);
    let s = (await req("GET", "/api/state")).json;
    expect(s.releases).toMatchObject({ latest: null, count: 12, next: "v0.1.0", targets: { T10: "v0.1.0", T99: "v0.1.0" } });
    expect(s.releases.versions[0]).toMatchObject({ version: "v0.1.0", pending: ["T99"] });
    expect(s.releases.versions[0].lines.map((l: { kind: string }) => l.kind)).toEqual(["feature", "feature"]);
    expect(s.releases.warning).toMatchObject({ title: "12 features and fixes since the last release", what: expect.stringMatching(/^12 done lines haven't shipped \(no release yet\)\. The PM plans v0\.1\.0/) });
    expect((s.watch?.runs ?? []).map((r: { id: string }) => r.id)).not.toContain("W-release");
    // no Not now for it any more: a dismiss of W-release is refused, the caution stays
    expect((await act({ kind: "dismiss", id: "W-release" })).json.ok).toBe(false);
    expect((await req("GET", "/api/state")).json.releases.warning).toBeTruthy();
    // at 10 (the threshold) there's none: the count looks as it always did
    put(data("team-status.json"), { updated: "x", people: [], done: lines(10) });
    s = (await req("GET", "/api/state")).json;
    expect(s.releases.count).toBe(10);
    expect(s.releases.warning).toBeUndefined();
    put(data("team-status.json"), { updated: "x", people: [], done: lines(11) });
    expect((await req("GET", "/api/state")).json.releases.warning).toMatchObject({ title: "11 features and fixes since the last release" });
  });
  it("Prep next release rings the PM once; the ask stands until a version is ready or the count moves on (T61, T635, T636)", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(12) });
    let s = (await req("GET", "/api/state")).json;
    expect(s.releases.warning.prep).toEqual({ version: "v0.1.0", count: 12 });
    const before = bells().length;
    let r = await act({ kind: "release-prep" });
    expect(r.json.ok).toBe(true);
    expect(r.json.state.releases.warning.prep).toMatchObject({ version: "v0.1.0", count: 12, asked: expect.any(String) });
    expect(bells().slice(before)).toEqual([expect.objectContaining({ v: 1, kind: "release-prep", version: "v0.1.0", count: 12, text: "12 features and fixes since the last release" })]);
    // a second press while asked: nothing more rings
    r = await act({ kind: "release-prep" });
    expect(r.json.ok).toBe(true);
    expect(bells().length).toBe(before + 1);
    // the PM readies a version (any: a planned number is a forecast): the box reads it ready, and Prep goes (T636)
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T10"], status: "ready" }]);
    s = (await req("GET", "/api/state")).json;
    expect(s.releases.warning.prep).toBeUndefined();
    // none ready, the ask stands; the count moving on clears it
    put(data("releases.json"), []);
    expect((await req("GET", "/api/state")).json.releases.warning.prep.asked).toEqual(expect.any(String));
    put(data("team-status.json"), { updated: "x", people: [], done: lines(13) });
    s = (await req("GET", "/api/state")).json;
    expect(s.releases.warning.prep).toEqual({ version: "v0.1.0", count: 13 });
    // asked again at 13: it rings again
    await act({ kind: "release-prep" });
    expect(bells().at(-1)).toMatchObject({ kind: "release-prep", count: 13 });
  });
  it("Prep asks for the first planned version and its lines; none while a version is ready, or under the caution (T61, T635)", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(12) });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T10", "T11", "T12"], status: "planned" }]);
    expect((await req("GET", "/api/state")).json.releases.warning.prep).toEqual({ version: "v0.1.0", count: 3 });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T10", "T11", "T12"], status: "ready" }]);
    expect((await req("GET", "/api/state")).json.releases.warning.prep).toBeUndefined();
    const before = bells().length;
    let r = await act({ kind: "release-prep" });
    expect(r.json.ok).toBe(false);
    expect(r.json.error).toMatch(/v0\.1\.0 is ready/);
    put(data("releases.json"), []);
    put(data("team-status.json"), { updated: "x", people: [], done: lines(10) });
    r = await act({ kind: "release-prep" });
    expect(r.json.ok).toBe(false);
    expect(r.json.error).toMatch(/nothing to prep/);
    expect(bells().length).toBe(before);
  });
  it("past 20 Prep still rings (T61)", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(23) });
    const s = (await req("GET", "/api/state")).json;
    expect(s.releases.warning).toMatchObject({ prep: { version: "v0.1.0", count: 23 } });
    expect((await act({ kind: "release-prep" })).json.ok).toBe(true);
    expect(bells().at(-1)).toMatchObject({ kind: "release-prep", version: "v0.1.0", count: 23 });
  });
  it("Release (T87): the cut is offered for the next version only, its unlanded work moved on; Release cuts it, readies it with the go, answers its Cut item and rings once", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(4) });
    // v0.1.0 planned with T10, T11 landed and T99 not; v0.2.0 after it with T12
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T10", "T11", "T99"], status: "planned" }, { version: "v0.2.0", items: ["T12"], status: "planned" }]);
    let s = (await req("GET", "/api/state")).json;
    expect(s.releases.cut).toMatchObject({ version: "v0.1.0", planned: "v0.1.0", status: "planned", moved: ["T99"], to: "v0.2.0" });
    expect(s.releases.cut.lines.map((l: { text: string }) => l.text)).toEqual(["Feature 0 (T10)", "Feature 1 (T11)"]);
    expect(s.releases.cut.command).toMatch(/tag -a v0\.1\.0 main -m 'v0\.1\.0/);
    const before = bells().length;
    // only the cut's version
    let r = await act({ kind: "release-go", version: "v0.2.0", lines: [] });
    expect(r.json).toMatchObject({ ok: false, error: "the next release is v0.1.0, not v0.2.0" });
    expect(bells().length).toBe(before);
    put(data("decisions.json"), { decide: [], look: [], run: [{ id: "R-cut-v0.1.0", title: "Cut v0.1.0", what: "w", commands: [] }] });
    // the dialog showed one line, but two have landed (a merge in between): refused, nothing written or rung
    r = await act({ kind: "release-go", version: "v0.1.0", lines: ["Feature 0 (T10)"] });
    expect(r.json).toMatchObject({ ok: false, error: expect.stringMatching(/^v0\.1\.0 changed since you opened it \(2 lines now, 1 shown\)/) });
    expect(read(data("releases.json"))[0].status).toBe("planned");
    expect(bells().length).toBe(before);
    r = await act({ kind: "release-go", version: "v0.1.0", lines: ["Feature 1 (T11)", "Feature 0 (T10)"] });
    expect(r.json.ok).toBe(true);
    const plan = read(data("releases.json"));
    expect(plan[0]).toMatchObject({ version: "v0.1.0", items: ["T10", "T11"], status: "ready", go: expect.any(String) });
    expect(plan[1]).toMatchObject({ items: ["T12", "T99"], status: "planned" });
    expect(read(data("decisions-answers.json"))).toMatchObject({ "R-cut-v0.1.0": "Release" });
    expect(bells().slice(before)).toEqual([expect.objectContaining({ kind: "release-go", version: "v0.1.0", count: 2, text: "Release v0.1.0", moved: ["T99"], to: "v0.2.0", command: expect.stringMatching(/tag -a v0\.1\.0/) })]);
    s = r.json.state;
    expect(s.releases.cut).toMatchObject({ version: "v0.1.0", status: "ready", moved: [], go: expect.any(String) });
    // a second press: nothing more
    expect((await act({ kind: "release-go", version: "v0.1.0", lines: ["Feature 0 (T10)", "Feature 1 (T11)"] })).json.ok).toBe(true);
    expect(bells().length).toBe(before + 1);
  });
  it("Keep adding (T307): the ready version back to planned and held, its Cut item and answer gone, no bell; harmless again; never while releasing", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(3) });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T10", "T11"], status: "ready", at: "x" }]);
    put(data("decisions.json"), { decide: [], look: [], run: [{ id: "R-cut-v0.1.0", title: "Cut v0.1.0", what: "w", commands: [] }, { id: "R5", title: "other", what: "w", commands: [] }] });
    put(data("decisions-answers.json"), { "R-cut-v0.1.0": "Release" });
    const before = bells().length;
    expect((await act({ kind: "release-hold", version: "v0.2.0" })).json).toMatchObject({ ok: false, error: "the next release is v0.1.0, not v0.2.0" });
    const r = await act({ kind: "release-hold", version: "v0.1.0" });
    expect(r.json.ok).toBe(true);
    expect(read(data("releases.json"))).toEqual([{ version: "v0.1.0", items: ["T10", "T11"], status: "planned", held: expect.any(String) }]);
    expect(read(data("decisions.json")).run.map((x: { id: string }) => x.id)).toEqual(["R5"]);
    expect(read(data("decisions-answers.json"))).toEqual({});
    expect(bells().length).toBe(before);
    expect(r.json.state.releases.versions[0]).toMatchObject({ version: "v0.1.0", status: "planned", held: expect.any(String) });
    expect(r.json.state.releases.cut).toMatchObject({ version: "v0.1.0", status: "planned" });
    const held = read(data("releases.json"));
    expect((await act({ kind: "release-hold", version: "v0.1.0" })).json.ok).toBe(true);
    expect(read(data("releases.json"))).toEqual(held);
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T10", "T11"], status: "ready", at: "x", go: "y" }]);
    expect((await act({ kind: "release-hold", version: "v0.1.0" })).json.error).toMatch(/v0\.1\.0 is releasing/);
  });
  it("Release (T87): nothing landed for the next version, no cut and no go", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(2) });
    put(data("releases.json"), [{ version: "v0.1.0", items: ["T98", "T99"], status: "planned" }]);
    expect((await req("GET", "/api/state")).json.releases.cut).toBeNull();
    expect((await act({ kind: "release-go", version: "v0.1.0", lines: [] })).json.error).toMatch(/no release to cut/);
    // a go that doesn't say what it showed (an older page): refused
    expect((await act({ kind: "release-go", version: "v0.1.0" } as any)).json.error).toMatch(/didn't say which lines it showed/);
  });
  it("no warning at 10 or fewer", async () => {
    put(data("team-status.json"), { updated: "x", people: [], done: lines(10) });
    expect((await req("GET", "/api/state")).json.watch).toBeNull();
  });
});

describe("actions", () => {
  const noTmp = () => expect(fs.readdirSync(data("")).filter(f => f.endsWith(".tmp"))).toEqual([]);

  it("the PM's context warning shows as an alarm beside the watchdog's, with or without watch.json, and can be put off", async () => {
    const warning = { id: "W-pm-context", title: "PM context over 300k", what: "w", commands: ["/compact"] };
    put(dir + "/state/proj/context-warning.json", { session: "s1", run: warning });
    expect((await req("GET", "/api/state")).json.watch.runs.map((x: { id: string }) => x.id)).toEqual(["W-pm-context"]);
    put(data("watch.json"), { at: "x", runs: [{ id: "W-eng1", title: "eng1 silent", what: "w", commands: [] }] });
    expect((await req("GET", "/api/state")).json.watch.runs.map((x: { id: string }) => x.id)).toEqual(["W-eng1", "W-pm-context"]);
    const r = await act({ kind: "dismiss", id: "W-pm-context" });
    expect(r.json.state.watch.runs.map((x: { id: string }) => x.id)).toEqual(["W-eng1"]);
    fs.rmSync(dir + "/state/proj/context-warning.json");
    expect((await req("GET", "/api/state")).json.watch.runs.map((x: { id: string }) => x.id)).toEqual(["W-eng1"]);
  });

  it("the PM-logged-out alarm the doorbell raises (T152) shows beside the watchdog's; its {} once cleared shows nothing", async () => {
    const run = { id: "W-pm-login", title: "PM logged out: run /login in its terminal", what: "w", commands: ["/login"], dismiss: false, auto: "doorbell" };
    put(data("watch.json"), { at: "x", runs: [{ id: "W-eng1", title: "eng1 silent", what: "w", commands: [] }] });
    put(dir + "/state/proj/pm-login.json", { run });
    expect((await req("GET", "/api/state")).json.watch.runs.map((x: { id: string }) => x.id)).toEqual(["W-eng1", "W-pm-login"]);
    put(dir + "/state/proj/pm-login.json", {});
    expect((await req("GET", "/api/state")).json.watch.runs.map((x: { id: string }) => x.id)).toEqual(["W-eng1"]);
  });

  it("dismiss (\"Not now\") hides a watchdog alarm while it stays the same, and rings which one; an unknown one is refused", async () => {
    const down = "PC set up but unreachable since 09:12; jobs running on the laptop";
    put(data("watch.json"), { at: "x", runs: [{ id: "PC-down", title: down, what: "w", commands: [] }, { id: "W-eng1", title: "eng1 silent", what: "w", commands: [] }] });
    const r = await act({ kind: "dismiss", id: "PC-down" });
    expect(r.json.ok).toBe(true);
    expect(r.json.state.watch.runs.map((x: { id: string }) => x.id)).toEqual(["W-eng1"]);
    expect(read(data("watch-dismissed.json"))).toEqual([{ id: "PC-down", title: down }]);
    expect(bells()).toMatchObject([{ v: 1, kind: "dismiss", id: "PC-down", text: down }]);
    // the watchdog's file stays its own; a new spell (another title) shows
    expect(read(data("watch.json")).runs).toHaveLength(2);
    put(data("watch.json"), { at: "x", runs: [{ id: "PC-down", title: down.replace("09:12", "14:40"), what: "w", commands: [] }] });
    expect((await req("GET", "/api/state")).json.watch.runs.map((x: { id: string }) => x.id)).toEqual(["PC-down"]);
    expect((await act({ kind: "dismiss", id: "W-9" })).json).toMatchObject({ ok: false, error: "W-9 isn't on the board" });
    noTmp();
  });

  it("pool writes the worker count into the data folder's settings.json, never the tracked config; no bell; 1–10 only (MP1)", async () => {
    expect((await req("GET", "/api/state")).json.pool).toBe(4);
    const cfg = fs.readFileSync(repo + "/.ringmaster/config.json", "utf8");
    put(data("settings.json"), { other: "kept" });
    const r = await act({ kind: "pool", size: 6 });
    expect(r.json.ok).toBe(true);
    expect(r.json.state.pool).toBe(6);
    expect(read(data("settings.json"))).toEqual({ other: "kept", pool: 6 });
    expect(fs.readFileSync(repo + "/.ringmaster/config.json", "utf8")).toBe(cfg);
    expect(bells()).toEqual([]);
    for (const size of [0, 11, 3.5, "5"]) expect((await act({ kind: "pool", size })).json).toMatchObject({ ok: false, error: "the worker count is a whole number from 1 to 10" });
    expect(read(data("settings.json")).pool).toBe(6);
  });

  it("desktop-notify writes the laptop's switch into the data folder's settings.json; no bell; true or false only (T108)", async () => {
    put(data("settings.json"), { pool: 3 });
    expect((await act({ kind: "desktop-notify", on: false })).json.ok).toBe(true);
    expect(read(data("settings.json"))).toEqual({ pool: 3, desktopNotify: false });
    expect((await act({ kind: "desktop-notify", on: true })).json.ok).toBe(true);
    expect(read(data("settings.json"))).toEqual({ pool: 3, desktopNotify: true });
    expect(bells()).toEqual([]);
    for (const on of ["false", 0, undefined]) expect((await act({ kind: "desktop-notify", on })).json).toMatchObject({ ok: false, error: "on is true or false" });
    expect(read(data("settings.json")).desktopNotify).toBe(true);
  });

  it("the board's pool: settings.json's, else the config's, else 4 (MP1)", async () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", pool: 3 });
    expect((await req("GET", "/api/state")).json.pool).toBe(3);
    put(data("settings.json"), { pool: 7 });
    const s = (await req("GET", "/api/state")).json;
    expect(s.pool).toBe(7);
    expect(s.work.people.map((p: { who: string }) => p.who)).toEqual(["PM", "eng1", "eng2", "eng3", "eng4", "eng5", "eng6", "eng7"]);
  });

  it("answer writes the answer, rings once, returns the state; an empty answer withdraws it", async () => {
    const r = await act({ kind: "answer", id: "D1", text: " blue " });
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(r.json.state.answers).toEqual({ D1: "blue" });
    expect(read(data("decisions-answers.json"))).toEqual({ D1: "blue" });
    expect(bells()).toMatchObject([{ v: 1, kind: "answer", id: "D1", text: "blue" }]);
    await act({ kind: "answer", id: "R1", text: "Done" });
    await act({ kind: "answer", id: "D1", text: "" });
    expect(read(data("decisions-answers.json"))).toEqual({ R1: "Done" });
    expect(bells().map(b => `${b.id}:${b.text}`)).toEqual(["D1:blue", "R1:Done", "D1:"]);
    expect((await act({ kind: "answer", id: "D9", text: "x" })).json).toMatchObject({ ok: false, error: "D9 isn't on the queue" });
    noTmp();
  });

  it("an answer to a member's permission prompt is written for its hook, and doesn't ring the PM (HF6)", async () => {
    const q = read(data("decisions.json"));
    put(data("decisions.json"), { ...q, run: [...q.run, { id: "P-eng7-42", title: "eng7 asks: git push", what: "w", commands: ["git push"], options: ["Allow", "Deny"], member: "eng7", auto: "permission" }] });
    expect((await act({ kind: "answer", id: "P-eng7-42", text: "Deny: not yet" })).json.ok).toBe(true);
    expect(read(data("decisions-answers.json"))).toEqual({ "P-eng7-42": "Deny: not yet" });
    expect(bells()).toEqual([]);
  });

  it("answers writes a look's and its decide's answers in one write and rings once with both (T36)", async () => {
    put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }], look: [], run: [{ id: "R1", title: "Log in", what: "w", commands: ["x"] }] });
    put(data("decisions-answers.json"), { R1: "Done" });
    const r = await act({ kind: "answers", answers: [{ id: "R1", text: " Good " }, { id: "D1", text: "Blue: a lighter one" }] });
    expect(r.json.ok).toBe(true);
    expect(r.json.state.answers).toEqual({ R1: "Good", D1: "Blue: a lighter one" });
    expect(read(data("decisions-answers.json"))).toEqual({ R1: "Good", D1: "Blue: a lighter one" });
    const rung = bells();
    expect(rung).toMatchObject([{ v: 1, kind: "answer", id: "R1", text: "Good" }, { v: 1, kind: "answer", id: "D1", text: "Blue: a lighter one" }]);
    // one append: the doorbell reads both in one poll and rings once (doorbell/tests/bell.test.tsx, "a batch")
    expect(rung[0].at).toBe(rung[1].at);
    // refused whole, nothing written: an item not on the queue, an empty answer, one answered twice, none at all, too long
    for (const [answers, error] of [
      [[{ id: "D1", text: "x" }, { id: "L9", text: "Good" }], "L9 isn't on the queue"],
      [[{ id: "D1", text: "x" }, { id: "R1", text: "  " }], "an empty answer for R1"],
      [[{ id: "D1", text: "x" }, { id: "D1", text: "y" }], "an item answered twice"],
      [[], "no answers"],
      [[{ id: "D1", text: "a".repeat(4001) }], "The answer for D1 is 4,001 characters; the most is 4,000"],
    ] as const) expect((await act({ kind: "answers", answers })).json).toMatchObject({ ok: false, error });
    expect(read(data("decisions-answers.json"))).toEqual({ R1: "Good", D1: "Blue: a lighter one" });
    expect(bells()).toHaveLength(2);
    noTmp();
  });

  describe("Needs work on a paired look ends the pair (T325)", () => {
    const pair = (extra: object = {}) => put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }], look: [{ id: "L1", what: "the sky", for: "D1" }], run: [], ...extra });
    const queued = () => { const q = read(data("decisions.json")); return [...q.decide, ...q.look].map((x: { id: string }) => x.id); };
    const cleared = () => { try { return read(dir + "/state/proj/bell-cleared.json"); } catch { return []; } };
    const log = () => { try { return read(data("pm-log.json")).map((l: { text: string }) => l.text); } catch { return []; } };

    it("writes the look's answer and withdraws its decide: off the queue, not answered, logged, the bell line says so", async () => {
      pair();
      const r = await act({ kind: "answers", answers: [{ id: "L1", text: "Needs work: the gap is off" }] });
      expect(r.json.ok).toBe(true);
      expect(read(data("decisions-answers.json"))).toEqual({ L1: "Needs work: the gap is off" });
      expect(queued()).toEqual(["L1"]);
      expect(r.json.state.queue.decide).toEqual([]);
      expect(cleared()).toEqual(["D1"]);
      expect(log()).toEqual(["Withdrew D1 (Sky): the look L1 needs work"]);
      expect(bells()).toMatchObject([{ kind: "answer", id: "L1", text: "Needs work: the gap is off", withdrew: "D1" }]);
      expect(bells()).toHaveLength(1);
      noTmp();
    });
    it("Good doesn't: the decide stays, and the pair's Send answers both", async () => {
      pair();
      await act({ kind: "answers", answers: [{ id: "L1", text: "Good" }, { id: "D1", text: "Blue" }] });
      expect(queued()).toEqual(["D1", "L1"]);
      expect(read(data("decisions-answers.json"))).toEqual({ L1: "Good", D1: "Blue" });
      expect(bells().map((b: { withdrew?: string }) => b.withdrew)).toEqual([undefined, undefined]);
      expect(cleared()).toEqual([]);
    });
    it("an unpaired look's Needs work is only its answer", async () => {
      pair({ look: [{ id: "L1", what: "the sky" }] });
      await act({ kind: "answers", answers: [{ id: "L1", text: "Needs work: x" }] });
      expect(queued()).toEqual(["D1", "L1"]);
      expect(bells()).toEqual([expect.not.objectContaining({ withdrew: expect.anything() })]);
      expect(log()).toEqual([]);
    });
    it("an old Needs work answer, or one through the single answer action, withdraws nothing: the decide stays in the state", async () => {
      pair();
      put(data("decisions-answers.json"), { L1: "Needs work: old" });
      const r = await act({ kind: "answer", id: "D1", text: "Blue" });
      expect(queued()).toEqual(["D1", "L1"]);
      expect(r.json.state.queue.decide.map((d: { id: string }) => d.id)).toEqual(["D1"]);
      put(data("decisions-answers.json"), {});
      const s = await act({ kind: "answer", id: "L1", text: "Needs work: x" });
      expect(queued()).toEqual(["D1", "L1"]);
      expect(s.json.state.queue.decide.map((d: { id: string }) => d.id)).toEqual(["D1"]);
      expect(bells().map((b: { withdrew?: string }) => b.withdrew)).toEqual([undefined, undefined]);
      expect(cleared()).toEqual([]);
    });
    it("records the withdrawal straight after the queue write: a failed answers write leaves it logged", async () => {
      pair();
      fs.rmSync(data("decisions-answers.json"));
      fs.mkdirSync(data("decisions-answers.json"));
      const r = await act({ kind: "answers", answers: [{ id: "L1", text: "Needs work: x" }] });
      expect(r.json.ok).not.toBe(true);
      expect(queued()).toEqual(["L1"]);
      expect(cleared()).toEqual(["D1"]);
      expect(log()).toEqual(["Withdrew D1 (Sky): the look L1 needs work"]);
    });
    it("a decide already answered, or gone, is left alone", async () => {
      pair();
      put(data("decisions-answers.json"), { D1: "Blue" });
      await act({ kind: "answers", answers: [{ id: "L1", text: "Needs work: x" }] });
      expect(queued()).toEqual(["D1", "L1"]);
      expect(read(data("decisions-answers.json"))).toEqual({ D1: "Blue", L1: "Needs work: x" });
      expect(bells()[0].withdrew).toBeUndefined();
      pair({ decide: [], look: [{ id: "L1", what: "the sky", for: "D1" }] });
      put(data("decisions-answers.json"), {});
      await act({ kind: "answers", answers: [{ id: "L1", text: "Needs work: y" }] });
      expect(queued()).toEqual(["L1"]);
      expect(bells()[1].withdrew).toBeUndefined();
      expect(cleared()).toEqual([]);
    });
  });

  it("todo and drop change the to-do list and ring nothing; start rings and takes it off, as the panel does", async () => {
    const r = await act({ kind: "todo", text: "new idea" });
    expect(r.json.state.todo.map((x: { id: string; text: string }) => x.id + " " + x.text)).toEqual(["T1 fix the rim", "T2 tune audio", "T4 new idea"]);
    await act({ kind: "drop", id: "T2" });
    expect(read(data("todo.json")).map((x: { id: string }) => x.id)).toEqual(["T1", "T4"]);
    expect(bells()).toEqual([]);
    const s = await act({ kind: "start", id: "T1" });
    expect(s.json.state.todo.map((x: { id: string }) => x.id)).toEqual(["T4"]);
    expect(bells()).toMatchObject([{ kind: "start", text: "fix the rim", id: "T1" }]);
    expect((await act({ kind: "todo", text: "  " })).json.ok).toBe(false);
    expect((await act({ kind: "drop", id: "T99" })).json).toMatchObject({ ok: false, error: "no to-do T99" });
    noTmp();
  });

  it("edit changes a To do line's text by its number, in place, keeping its time; refuses an empty one, an unknown one, a Queued one", async () => {
    await req("GET", "/api/state"); // the board numbers the lines when it first reads them
    const before = read(data("todo.json"));
    const r = await act({ kind: "edit", id: "T1", text: "  fix the rim, then the hub  " });
    expect(r.json.ok).toBe(true);
    const after = read(data("todo.json"));
    expect(after.map((x: { id: string }) => x.id)).toEqual(before.map((x: { id: string }) => x.id));
    expect(after[0]).toEqual({ ...before[0], text: "fix the rim, then the hub" });
    expect(r.json.state.todo.find((x: { id: string }) => x.id === "T1").text).toBe("fix the rim, then the hub");
    expect(bells()).toEqual([expect.objectContaining({ v: 1, kind: "edit", id: "T1", text: "fix the rim, then the hub", list: "todo" })]);
    expect((await act({ kind: "edit", id: "T1", text: "fix the rim, then the hub" })).json.ok).toBe(true); // unchanged: nothing
    expect(bells()).toHaveLength(1);
    expect((await act({ kind: "edit", id: "T1", text: "   " })).json).toMatchObject({ ok: false, error: "an empty to-do" });
    expect((await act({ kind: "edit", id: "T99", text: "x" })).json).toMatchObject({ ok: false, error: "no to-do T99" });
    expect((await act({ kind: "edit", id: "T3", text: "x" })).json).toMatchObject({ ok: false, error: "no to-do T3" }); // Queued
    noTmp();
  });

  it("caps a to-do (added or edited) at 2,000 characters and an answer at 4,000, saying why", async () => {
    await req("GET", "/api/state");
    const add = await act({ kind: "todo", text: "x".repeat(2001) });
    expect(add.json).toMatchObject({ ok: false, error: "This to-do is 2,001 characters; the most is 2,000" });
    expect((await act({ kind: "todo", text: "y".repeat(2000) })).json.ok).toBe(true);
    expect((await act({ kind: "edit", id: "T1", text: "z".repeat(2001) })).json).toMatchObject({ ok: false, error: "This to-do is 2,001 characters; the most is 2,000" });
    expect(read(data("todo.json")).find((x: { id: string }) => x.id === "T1").text).toBe("fix the rim");
    expect((await act({ kind: "answer", id: "D1", text: "a".repeat(4001) })).json).toMatchObject({ ok: false, error: "This answer is 4,001 characters; the most is 4,000" });
    expect((await act({ kind: "answer", id: "D1", text: "a".repeat(4000) })).json.ok).toBe(true);
    // the cap is on the trimmed text: spaces around it don't count
    expect((await act({ kind: "todo", text: "  " + "w".repeat(2000) + "  " })).json.ok).toBe(true);
    expect(bells().map(b => b.kind)).toEqual(["answer"]);
    noTmp();
  });

  it("move reorders To do too, in the order the board shows it (newest first); todo.json keeps its order on disk", async () => {
    await act({ kind: "todo", text: "third" }); // todo.json: T1 T2 T4; shown T4 T2 T1
    const m = await act({ kind: "move", id: "T1", before: "T4" }); // shown: T1 T4 T2
    expect(m.json.ok).toBe(true);
    expect(read(data("todo.json")).map((x: { id: string }) => x.id)).toEqual(["T2", "T4", "T1"]);
    await act({ kind: "move", id: "T1", before: null }); // shown: T4 T2 T1
    expect(read(data("todo.json")).map((x: { id: string }) => x.id)).toEqual(["T1", "T2", "T4"]);
    await act({ kind: "move", id: "T1", before: null }); // already there: nothing, no bell
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T3"]); // Queued untouched
    expect(bells().map(b => [b.kind, b.list, b.id, b.otherId, b.how, b.whose].join(" "))).toEqual([
      "move todo T1 T4 up designer", "move todo T1 T2 down designer",
    ]);
    // a line of one list can't be placed before a line of the other
    expect((await act({ kind: "move", id: "T1", before: "T3" })).json).toMatchObject({ ok: false, error: "no To do line T3" });
    expect((await act({ kind: "move", id: "T99", before: null })).json).toMatchObject({ ok: false, error: "no To do or Queued line T99" });
    noTmp();
  });

  it("New task (T251): straight to the end of Queued with the next number, rung as a queued card; never in To do", async () => {
    const r = await act({ kind: "task", text: "  split the fixture  " });
    expect(r.json.ok).toBe(true);
    expect(read(data("next.json"))).toEqual([expect.objectContaining({ id: "T3", text: "write docs" }), expect.objectContaining({ id: "T4", text: "split the fixture", at: expect.any(String) })]);
    expect(read(data("todo.json")).map((x: { id: string }) => x.id)).toEqual(["T1", "T2"]);
    expect(r.json.state.next.at(-1)).toMatchObject({ id: "T4", text: "split the fixture" });
    expect(bells()).toEqual([expect.objectContaining({ kind: "next", id: "T4", text: "split the fixture" })]);
    expect((await act({ kind: "task", text: "  " })).json).toMatchObject({ ok: false, error: "an empty task" });
    expect((await act({ kind: "task", text: "x".repeat(2001) })).json).toMatchObject({ ok: false, error: "This task is 2,001 characters; the most is 2,000" });
    expect((await act({ kind: "task", text: "x", images: ["attachments/nope.png"] })).json).toMatchObject({ ok: false, error: "no image attachments/nope.png" });
    expect(bells()).toHaveLength(1);
    noTmp();
  });

  it("queue, unqueue and move address lines by id, keep their numbers, and ring once each", async () => {
    await act({ kind: "queue", id: "T1" });
    await act({ kind: "queue", id: "T2", before: "T3" });
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T2", "T3", "T1"]);
    expect(read(data("todo.json"))).toEqual([]);
    const m = await act({ kind: "move", id: "T1", before: "T2" });
    expect(m.json.state.next.map((x: { id: string }) => x.id)).toEqual(["T1", "T2", "T3"]);
    await act({ kind: "move", id: "T1", before: null });
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T2", "T3", "T1"]);
    // a move to where it already is changes nothing and rings nothing
    await act({ kind: "move", id: "T1", before: null });
    await act({ kind: "unqueue", id: "T3" });
    expect(read(data("todo.json")).map((x: { id: string; text: string }) => x.id + " " + x.text)).toEqual(["T3 write docs"]);
    expect(bells().map(b => [b.kind, b.id, b.otherId ?? "", b.how ?? "", b.whose ?? ""].join(" ").trim())).toEqual([
      "next T1", "next T2", "move T1 T2 up PM", "move T1 T3 down PM", "cancel T3   PM",
    ]);
    expect((await act({ kind: "move", id: "T2", before: "T2" })).json.ok).toBe(false);
    expect((await act({ kind: "queue", id: "T3", before: "T99" })).json).toMatchObject({ ok: false, error: "no Queued line T99" });
    expect((await act({ kind: "unqueue", id: "T99" })).status).toBe(400);
    noTmp();
  });

  it("nudge moves a Queued line to the top, clears its hold, rings once; the top line rings again; an unknown id is refused", async () => {
    put(data("next.json"), [{ at: "t", text: "one", id: "T3" }, { at: "t", text: "two", id: "T4", hold: { reason: "after T3", at: "t" } }, { at: "t", text: "three", id: "T5" }]);
    const r = await act({ kind: "nudge", id: "T4" });
    expect(r.json.ok).toBe(true);
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T4", "T3", "T5"]);
    expect(read(data("next.json"))[0].hold).toBeUndefined();
    expect(r.json.state.next.map((x: { id: string }) => x.id)).toEqual(["T4", "T3", "T5"]);
    expect(bells()).toMatchObject([{ v: 1, kind: "nudge", id: "T4", text: "two" }]);
    await act({ kind: "nudge", id: "T4" });
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T4", "T3", "T5"]);
    expect(bells()).toHaveLength(2);
    const bad = await act({ kind: "nudge", id: "T99" });
    expect([bad.status, bad.json.error]).toEqual([400, "no Queued line T99"]);
    expect(bells()).toHaveLength(2);
    noTmp();
  });

  it("serves a held Queued line's reason; sent back to To do, it loses its hold", async () => {
    put(data("next.json"), [{ at: "t", text: "write docs", id: "T3", hold: { reason: "after T2", at: "t" } }]);
    expect((await req("GET", "/api/state")).json.next[0].hold).toEqual({ reason: "after T2", at: "t" });
    await act({ kind: "unqueue", id: "T3" });
    expect(read(data("todo.json")).find((x: { id: string }) => x.id === "T3").hold).toBeUndefined();
  });

  it("sent back to To do, a Queued card loses its category too, so queued again it arrives unclassified (T223)", async () => {
    put(data("todo.json"), [{ at: "t", text: "write docs", id: "T3" }]);
    put(data("next.json"), []);
    await act({ kind: "queue", id: "T3" });
    await act({ kind: "category", id: "T3", category: "fix" });
    expect(read(data("next.json"))[0].category).toBe("fix");
    await act({ kind: "unqueue", id: "T3" });
    expect(read(data("todo.json")).find((x: { id: string }) => x.id === "T3").category).toBeUndefined();
    await act({ kind: "queue", id: "T3" });
    // queued again it carries only the board's guess (T465), marked so the doorbell still rings it
    expect(read(data("next.json"))[0]).toMatchObject({ category: "feature", categoryBy: "board" });
  });

  it("a card the designer queues gets the board's category, marked as the board's; a pick drops the mark (T465)", async () => {
    put(data("todo.json"), [{ at: "t", text: "the rim crashes on load", id: "T3" }, { at: "t", text: "a dark mode", id: "T4" }, { at: "t", text: "x", id: "T5" }]);
    put(data("next.json"), []);
    await act({ kind: "queue", id: "T3" });
    await act({ kind: "queue", id: "T4", category: "Polish" });
    await act({ kind: "queue", id: "T5", category: "bogus" });
    await act({ kind: "task", text: "Study: three rims" });
    expect(read(data("next.json")).map((x: any) => [x.id, x.category, x.categoryBy])).toEqual([
      ["T3", "fix", "board"], ["T4", "polish", "board"], ["T5", "feature", "board"], ["T6", "research", "board"],
    ]);
    // the designer's pick on the card replaces the guess: no longer the board's
    await act({ kind: "category", id: "T3", category: "polish" });
    expect(read(data("next.json"))[0]).toEqual(expect.not.objectContaining({ categoryBy: expect.anything() }));
    expect(read(data("next.json"))[0].category).toBe("polish");
    // back to To do, both go
    await act({ kind: "unqueue", id: "T4" });
    const back = read(data("todo.json")).find((x: { id: string }) => x.id === "T4");
    expect(back.category).toBeUndefined();
    expect(back.categoryBy).toBeUndefined();
  });
});

describe("a to-do's images (T23, D257)", () => {
  const PNG = Buffer.from("\x89PNG\r\n\x1a\n....", "latin1"), JPG = Buffer.from("\xff\xd8\xff\xe0..", "latin1"), WEBP = Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1");
  const GIF = Buffer.from("GIF89a....", "latin1");
  /** Posts raw bytes to /api/upload as the page does (fetch with a Blob body). */
  function upload(body: Buffer, type = "image/png", headers: Record<string, string> = {}) {
    return new Promise<{ status: number; json: any }>((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port, path: "/api/upload", method: "POST", headers: { host: `localhost:${port}`, "content-type": type, "content-length": String(body.length), ...headers } }, res => {
        let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json: j }); });
      });
      r.on("error", e => (e as NodeJS.ErrnoException).code === "EPIPE" || (e as NodeJS.ErrnoException).code === "ECONNRESET" ? undefined : reject(e));
      // a reset that took the reply with it fails here, not at the test's timeout (T358, as T327 did for recordings)
      r.on("close", () => reject(new Error("the connection closed with no reply")));
      r.end(body);
    });
  }
  /** An upload the server refuses by its Content-Length alone: the headers, then the reply, and no body (T358). Sent whole,
   *  the 6 MB body raced the server's close: a reset before the reply was read lost it, and the test hung to its limit. */
  function tooBig(bytes: number, type = "image/png") {
    return new Promise<{ status: number; json: any }>((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port, path: "/api/upload", method: "POST", headers: { host: `localhost:${port}`, "content-type": type, "content-length": String(bytes) } }, res => {
        let t = ""; res.on("data", d => t += d); res.on("end", () => { resolve({ status: res.statusCode!, json: JSON.parse(t) }); r.destroy(); });
      });
      r.on("error", e => (e as NodeJS.ErrnoException).code === "EPIPE" || (e as NodeJS.ErrnoException).code === "ECONNRESET" ? undefined : reject(e));
      r.on("close", () => reject(new Error("the connection closed with no reply")));
      r.flushHeaders();
    });
  }
  const stored = () => fs.readdirSync(data("attachments")).filter(f => f !== ".gitignore");

  it("keeps PNG, JPEG and WebP under attachments/ (git-ignored), by their bytes; refuses a GIF, a non-image and over 5 MB, saying why", async () => {
    const a = await upload(PNG), b = await upload(JPG, "image/jpeg"), c = await upload(WEBP, "image/webp");
    for (const r of [a, b, c]) expect(r.status).toBe(200);
    expect([a, b, c].map(r => path.extname(r.json.image))).toEqual([".png", ".jpg", ".webp"]);
    expect(a.json.image).toMatch(/^attachments\/[a-z0-9-]+\.png$/);
    expect(fs.readFileSync(data(a.json.image))).toEqual(PNG);
    expect(fs.readFileSync(data("attachments/.gitignore"), "utf8")).toMatch(/^\*$/m);
    // the bytes decide, not the type the request says
    expect((await upload(GIF)).json).toEqual({ ok: false, error: "That's a GIF: images can be PNG, JPEG, WebP or SVG" });
    expect((await upload(Buffer.from("hello"))).json).toEqual({ ok: false, error: "That isn't an image: images can be PNG, JPEG, WebP or SVG" });
    expect((await upload(GIF, "image/gif")).json).toEqual({ ok: false, error: "images can be PNG, JPEG, WebP or SVG" });
    const big = await tooBig(PNG.length + 6 * 1024 * 1024);
    expect(big.status).toBe(413);
    expect(big.json.error).toBe("That image is 6 MB; the most is 5 MB");
    expect((await upload(Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 - PNG.length)]))).status).toBe(200); // 5 MB exactly
    expect(stored()).toHaveLength(4);
    // never from another site, never as a plain form, never on a read-only board (that describe covers it)
    expect((await upload(PNG, "image/png", { origin: "https://evil.example" })).status).toBe(403);
    expect((await upload(PNG, "application/x-www-form-urlencoded")).status).toBe(400);
    expect(stored()).toHaveLength(4);
  });

  // T200: an SVG goes in as the others do, checked by its content; it is a script carrier, so it is served to run nothing
  const HOSTILE = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!-- made by hand -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="120" height="80" onload="fetch('http://127.0.0.1:9/onload')">
  <script>fetch('http://127.0.0.1:9/script')</script>
  <rect width="120" height="80" fill="#2a7"/>
  <image href="http://127.0.0.1:9/image.png" width="10" height="10"/>
</svg>
`);

  it("tells an SVG by its content (T200): an <svg> root after an optional prolog, closed; not HTML, text or a PNG", () => {
    const svg = (t: string) => imageKind(Buffer.from(t));
    expect(svg('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe("svg");
    expect(svg('\ufeff\n  <svg viewBox="0 0 1 1"><path d="M0 0"/></svg>\n')).toBe("svg");
    expect(svg('<!-- a -- b --><svg>\n</svg ><!-- end -->')).toBe("svg");
    expect(svg('<?xml version="1.0"?><!DOCTYPE svg [ <!ENTITY a "b"> ]><svg></svg>')).toBe("svg");
    expect(imageKind(HOSTILE)).toBe("svg");
    for (const t of ["<html><body><svg></svg></body></html>", "<!doctype html><svg></svg>", "hello <svg></svg>", "<svgfoo></svgfoo>",
      "<svg>", "<svg></svg> trailing text", '<!DOCTYPE html><svg></svg>', "<svg>\0</svg>", "<SVG></SVG>", "", "plain text"]) expect(svg(t)).toBe("");
    expect(imageKind(Buffer.from([0x3c, 0x73, 0x76, 0x67, 0x3e, 0xff, 0xfe, 0x3c, 0x2f, 0x73, 0x76, 0x67, 0x3e]))).toBe(""); // not UTF-8
    expect(imageKind(PNG)).toBe("png");
  });

  it("the SVG check stays fast on a long miss (no catastrophic backtracking): 100k chars each, well under a second", () => {
    const ws = " \n\t".repeat(34000);
    const misses = [
      ws + "x", // the prolog: whitespace, then not a root
      "<!-- a -->" + ws + "x",
      "<svg/>" + ws + "x", // the end: a closed-looking root, whitespace, then trailing garbage
      "<svg>" + ws + "</svg" + ws + "x",
      "<svg>" + "/>x".repeat(34000), // many "/>", none at the end
      "<svg>" + "<!--".repeat(25000) + "-->", // a trailing comment whose opening is the last of many
    ];
    for (const t of misses) {
      const start = performance.now();
      expect(imageKind(Buffer.from(t))).toBe("");
      expect(performance.now() - start).toBeLessThan(250);
    }
    const start = performance.now();
    expect(imageKind(Buffer.from("<svg>" + ws + "</svg>" + ws))).toBe("svg");
    expect(performance.now() - start).toBeLessThan(250);
  });

  it("the SVG check takes a 5 MB whitespace run without throwing (no star turn per character)", () => {
    const ws = " ".repeat(5 * 1024 * 1024);
    for (const [t, kind] of [[ws, ""], [ws + "<svg/>", "svg"], ["<!-- a -->" + ws + "<svg/>", "svg"]] as const) {
      const start = performance.now();
      expect(() => imageKind(Buffer.from(t))).not.toThrow();
      expect(imageKind(Buffer.from(t))).toBe(kind);
      expect(performance.now() - start).toBeLessThan(250);
    }
  });

  it("keeps an SVG as attachments/<id>.svg and serves it with a policy that runs and fetches nothing (T200)", async () => {
    const r = await upload(HOSTILE, "image/svg+xml");
    expect(r.status).toBe(200);
    expect(r.json.image).toMatch(/^attachments\/[a-z0-9-]+\.svg$/);
    expect(fs.readFileSync(data(r.json.image))).toEqual(HOSTILE); // kept as uploaded, not cleaned
    const got = await req("GET", "/api/attachment?path=" + encodeURIComponent(r.json.image));
    expect(got.status).toBe(200);
    expect(got.headers["content-type"]).toBe("image/svg+xml");
    expect(got.headers["x-content-type-options"]).toBe("nosniff");
    expect(got.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    // a raster image gets no policy (it can't carry one)
    const png = await req("GET", "/api/attachment?path=" + encodeURIComponent((await upload(PNG)).json.image));
    expect(png.headers["content-security-policy"]).toBeUndefined();
    // a file sent as SVG that isn't one: HTML, text; a GIF sent as SVG is still a GIF; a PNG sent as SVG is kept as the PNG its bytes say
    expect((await upload(Buffer.from("<!doctype html><script>alert(1)</script>"), "image/svg+xml")).json).toEqual({ ok: false, error: "That isn't an image: images can be PNG, JPEG, WebP or SVG" });
    expect((await upload(Buffer.from("just some notes"), "image/svg+xml")).json.ok).toBe(false);
    expect((await upload(GIF, "image/svg+xml")).json).toEqual({ ok: false, error: "That's a GIF: images can be PNG, JPEG, WebP or SVG" });
    expect((await upload(PNG, "image/svg+xml")).json.image).toMatch(/\.png$/);
    // a stored .svg that isn't one (put there by hand) isn't served; nor is an SVG renamed to .png served as a PNG
    put(data("attachments/fake.svg"), "<html></html>");
    expect((await req("GET", "/api/attachment?path=attachments/fake.svg")).status).toBe(404);
    fs.copyFileSync(data(r.json.image), data("attachments/hidden.png"));
    const renamed = await req("GET", "/api/attachment?path=attachments/hidden.png");
    expect([renamed.status, renamed.headers["content-security-policy"]]).toEqual([200, "default-src 'none'; style-src 'unsafe-inline'; sandbox"]);
    // an SVG can be a to-do's image
    expect((await act({ kind: "todo", text: "the logo", images: [r.json.image] })).json.ok).toBe(true);
  });

  it("a to-do holds up to 4 of them; add and edit save the paths; start and queue ring them as absolute paths, adding never rings", async () => {
    const im = [] as string[];
    for (let i = 0; i < 5; i++) im.push((await upload(PNG)).json.image);
    expect((await act({ kind: "todo", text: "five", images: im })).json).toMatchObject({ ok: false, error: "A to-do holds 4 images at most" });
    expect((await act({ kind: "todo", text: "made up", images: ["attachments/nope.png"] })).json).toMatchObject({ ok: false, error: "no image attachments/nope.png" });
    expect((await act({ kind: "todo", text: "outside", images: ["../decisions.json"] })).json.ok).toBe(false);
    const r = await act({ kind: "todo", text: "the rim, see these", images: im.slice(0, 2) });
    expect(r.json.ok).toBe(true);
    const line = read(data("todo.json")).find((x: { text: string }) => x.text === "the rim, see these");
    expect(line).toMatchObject({ id: "T4", images: im.slice(0, 2) });
    expect(r.json.state.todo.find((x: { id: string }) => x.id === "T4").images).toEqual(im.slice(0, 2));
    // a to-do without images has no `images` key
    await act({ kind: "todo", text: "plain" });
    expect(read(data("todo.json")).find((x: { text: string }) => x.text === "plain")).not.toHaveProperty("images");
    expect(bells()).toEqual([]);
    // edit: images left out keep them; a list replaces them; an empty list clears them
    await act({ kind: "edit", id: "T4", text: "the rim, see these!" });
    expect(read(data("todo.json")).find((x: { id: string }) => x.id === "T4").images).toEqual(im.slice(0, 2));
    await act({ kind: "edit", id: "T4", text: "the rim, see these!", images: [im[1], im[2], im[3]] });
    expect(read(data("todo.json")).find((x: { id: string }) => x.id === "T4").images).toEqual([im[1], im[2], im[3]]);
    expect((await act({ kind: "edit", id: "T4", text: "the rim, see these!", images: im })).json).toMatchObject({ ok: false, error: "A to-do holds 4 images at most" });
    expect(bells().map(b => [b.kind, (b.images ?? []).length].join(" "))).toEqual(["edit 2", "edit 3"]);
    await act({ kind: "edit", id: "T5", text: "plain", images: [im[4]] });
    await act({ kind: "edit", id: "T5", text: "plain", images: [] });
    expect(read(data("todo.json")).find((x: { id: string }) => x.id === "T5")).not.toHaveProperty("images");
    // queue and start carry absolute paths, which exist
    await act({ kind: "queue", id: "T4" });
    expect(read(data("next.json")).find((x: { id: string }) => x.id === "T4").images).toEqual([im[1], im[2], im[3]]);
    await act({ kind: "unqueue", id: "T4" });
    await act({ kind: "start", id: "T4" });
    const rung = bells().filter(b => b.id === "T4" && (b.kind === "next" || b.kind === "start"));
    expect(rung.map(b => b.kind)).toEqual(["next", "start"]);
    for (const b of rung) {
      expect(b.images).toEqual([im[1], im[2], im[3]].map(i => data(i)));
      for (const f of b.images) expect(fs.existsSync(f)).toBe(true);
    }
    await act({ kind: "start", id: "T1" });
    expect(bells().at(-1)).not.toHaveProperty("images");
  });

  it("serves a stored image by its path; nothing else", async () => {
    const im = (await upload(WEBP, "image/webp")).json.image;
    const ok = await req("GET", "/api/attachment?path=" + encodeURIComponent(im));
    expect(ok.status).toBe(200);
    put(data("attachments/x.png"), "not an image");
    put(data("secret.png"), "x");
    for (const p of ["attachments/x.png", "attachments/../secret.png", "../proj/.ringmaster/" + im, "attachments/none.png", "decisions.json"]) {
      expect((await req("GET", "/api/attachment?path=" + encodeURIComponent(p))).status).toBe(404);
    }
    expect((await req("GET", "/api/attachment?path=" + encodeURIComponent(im), { headers: { origin: "https://evil.example" } })).status).toBe(403);
  });

  it("a question keeps its images as an idea does (T80): checked the same, named by absolute path on its bell line", async () => {
    const im: string[] = [];
    for (let i = 0; i < 5; i++) im.push((await upload(PNG)).json.image);
    expect((await act({ kind: "question", text: "five?", images: im })).json).toMatchObject({ ok: false, error: "A question holds 4 images at most" });
    expect((await act({ kind: "question", text: "made up?", images: ["attachments/nope.png"] })).json).toMatchObject({ ok: false, error: "no image attachments/nope.png" });
    expect((await act({ kind: "question", text: "outside?", images: ["../decisions.json"] })).json.ok).toBe(false);
    expect((await act({ kind: "question", text: "not a list?", images: "attachments/x.png" })).json.ok).toBe(false);
    expect(bells()).toEqual([]);
    const r = await act({ kind: "question", text: "what's this?", images: [im[0], im[1], im[0]] });
    expect(r.json.ok).toBe(true);
    expect(read(data("questions.json"))[0]).toMatchObject({ id: "Q3", text: "what's this?", images: [im[0], im[1]] });
    expect(r.json.state.questions[0].images).toEqual([im[0], im[1]]);
    expect(bells()).toEqual([expect.objectContaining({ kind: "question", id: "Q3", images: [data(im[0]), data(im[1])] })]);
    // one without images has no `images` key, here or on its bell line
    await act({ kind: "question", text: "plain?" });
    expect(read(data("questions.json"))[1]).not.toHaveProperty("images");
    expect(bells().at(-1)).not.toHaveProperty("images");
    // Make an idea: the idea carries the question's images; one from a plain question has none
    put(data("question-answers.json"), { Q3: { at: "2026-11-23T12:00:00Z", text: "A rim." }, Q4: { at: "2026-11-23T12:00:00Z", text: "No." } });
    expect((await act({ kind: "question-idea", id: "Q3", text: "Fix the rim" })).json.ok).toBe(true);
    expect((await act({ kind: "question-idea", id: "Q4", text: "Plain idea" })).json.ok).toBe(true);
    const todo = read(data("todo.json"));
    expect(todo.find((x: { text: string }) => x.text === "Fix the rim")).toMatchObject({ question: "Q3", images: [im[0], im[1]] });
    expect(todo.find((x: { text: string }) => x.text === "Plain idea")).not.toHaveProperty("images");
    // checked again as they're copied: one gone since, or not ours, is left out; the idea is still made
    await act({ kind: "question", text: "these?", images: [im[2], im[3]] });
    fs.rmSync(data(im[2]));
    put(data("questions.json"), read(data("questions.json")).map((q: { id: string; images?: string[] }) => (q.id === "Q5" ? { ...q, images: [...q.images!, "../decisions.json"] } : q)));
    put(data("question-answers.json"), { ...read(data("question-answers.json")), Q5: { at: "2026-11-23T12:00:00Z", text: "Yes." } });
    expect((await act({ kind: "question-idea", id: "Q5", text: "Checked copy" })).json.ok).toBe(true);
    expect(read(data("todo.json")).find((x: { text: string }) => x.text === "Checked copy").images).toEqual([im[3]]);
  });

  it("Assess (T99): a question `about` a To do idea, its text built here, the idea's images with it; one bell; refuses a Queued or unknown id and a second while one waits", async () => {
    const im = (await upload(PNG)).json.image;
    put(data("todo.json"), [{ id: "T1", at: "t", text: "fix the rim", images: [im, "../decisions.json"] }, { id: "T2", at: "t", text: "Tune audio?" }]);
    expect((await act({ kind: "question", about: "T3" })).json).toMatchObject({ ok: false, error: "T3 is queued: only a To do idea is assessed" });
    expect((await act({ kind: "question", about: "T9" })).json).toMatchObject({ ok: false, error: "no idea T9 in To do" });
    expect(bells()).toEqual([]);
    const r = await act({ kind: "question", about: "T1", text: "ignored" });
    expect(r.json.ok).toBe(true);
    const text = "Assess T1: fix the rim. Delegate the research to a read-only sub-agent; answer with a first read on feasibility: how hard, what it touches, risks, the open forks.";
    expect(read(data("questions.json"))).toEqual([{ id: "Q3", at: expect.any(String), text, images: [im], about: "T1" }]);
    expect(r.json.state.questions[0]).toMatchObject({ id: "Q3", about: "T1" });
    expect(bells()).toEqual([expect.objectContaining({ kind: "question", id: "Q3", text, about: "T1", images: [data(im)] })]);
    // the idea itself is untouched: still in To do
    expect(read(data("todo.json")).map((x: { id: string }) => x.id)).toEqual(["T1", "T2"]);
    // one waiting is enough; once it's answered, Assess asks again (the old one stays)
    expect((await act({ kind: "question", about: "T1" })).json).toMatchObject({ ok: false, error: "T1 is already being assessed" });
    put(data("question-answers.json"), { Q3: { at: "2026-11-23T12:00:00Z", text: "Easy." } });
    expect((await act({ kind: "question", about: "T1" })).json.ok).toBe(true);
    // an idea already ending in a stop isn't given a second; one with no images has none
    expect((await act({ kind: "question", about: "T2" })).json.ok).toBe(true);
    const qs = read(data("questions.json"));
    expect(qs.map((q: { id: string; about: string }) => [q.id, q.about])).toEqual([["Q3", "T1"], ["Q4", "T1"], ["Q5", "T2"]]);
    expect(qs[2].text).toMatch(/^Assess T2: Tune audio\? Delegate/);
    expect(qs[2]).not.toHaveProperty("images");
    expect(bells()).toHaveLength(3);
  });
});

describe("live", () => {
  it("pushes a fresh state when a data file changes, and the pulse every few seconds", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/api/live`);
    const got: any[] = [];
    ws.onmessage = e => got.push(JSON.parse(String(e.data)));
    const until = async (f: () => boolean) => { for (let i = 0; i < 50 && !f(); i++) await new Promise(r => setTimeout(r, 100)); expect(f()).toBe(true); };
    await until(() => got.some(m => m.type === "state"));
    put(data("decisions-answers.json"), { D1: "grey" });
    await until(() => got.some(m => m.type === "state" && m.state.answers.D1 === "grey"));
    await until(() => got.some(m => m.type === "pulse" && typeof m.live.at === "number" && typeof m.live.trees === "object"));
    ws.close();
  });
});

describe("the studies (T399)", () => {
  it("makes a missing previews folder and watches it: a page published there pushes a state carrying the study", async () => {
    child?.kill(); child = null;
    const previews = dir + "/previews";
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], previewsDir: previews });
    await serve();
    const ws = new WebSocket(`ws://localhost:${port}/api/live`);
    const got: any[] = [];
    ws.onmessage = e => got.push(JSON.parse(String(e.data)));
    const until = async (f: () => boolean) => { for (let i = 0; i < 50 && !f(); i++) await new Promise(r => setTimeout(r, 100)); expect(f()).toBe(true); };
    await until(() => got.some(m => m.type === "state"));
    expect(fs.existsSync(previews)).toBe(true);
    // publish records the page as this project's (T403: a board lists only its own)
    put(previews + "/.studies.json", { t1: { project: "proj", at: new Date().toISOString() } });
    put(previews + "/t1-study/index.html", "<title>A study</title>");
    fs.renameSync(previews + "/t1-study", previews + "/t1");
    await until(() => got.some(m => m.type === "state" && m.state.studies?.some((s: { title: string }) => s.title === "A study")));
    ws.close();
  });
});

describe("studies, round 2 (T400)", () => {
  it("lists a project's study, opens it through the previews folder, and archives and restores a study in the data folder", async () => {
    child?.kill(); child = null;
    const previews = dir + "/previews";
    // a second registered project with a study of its own (T403: never on this board, never opened from it)
    const other = dir + "/other";
    put(other + "/.ringmaster/config.json", { name: "other" });
    put(other + "/pages/x-study/index.html", "<title>Other's study</title>");
    put(dir + "/machine.json", { designer: "Sam", projects: [repo, other], previewsDir: previews, remoteHost: "laptop.example-tail.ts.net" });
    put(repo + "/pages/intro-study/index.html", "<title>Intro study</title>");
    put(previews + "/own/index.html", "<title>Own</title>");
    // T403: the board lists only its project's: a page recorded as another's, or not recorded, stays off it
    put(previews + "/theirs/index.html", "<title>Theirs</title>");
    put(previews + "/unrecorded/index.html", "<title>Unrecorded</title>");
    put(previews + "/.studies.json", { own: { project: "proj", at: "2026-01-02T00:00:00Z" }, theirs: { project: "other", at: "2026-01-03T00:00:00Z" } });
    await serve();
    const name = "proj--pages-intro-study";
    let st = (await req("GET", "/api/state")).json;
    expect(st.studies.map((s: { name: string }) => s.name).sort()).toEqual(["own", name]);
    const s = st.studies.find((x: { name: string }) => x.name === name);
    expect(s).toMatchObject({ project: "proj", title: "Intro study", url: `/api/study?name=${name}` });

    // the link copies it into the previews folder and sends the browser there; another site's link copies nothing
    expect((await req("GET", `/api/study?name=${name}`, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect(fs.existsSync(`${previews}/${name}`)).toBe(false);
    const r = await req("GET", `/api/study?name=${name}`, { headers: { "sec-fetch-site": "same-origin" } });
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe(`https://laptop.example-tail.ts.net/preview/${name}/`);
    expect(fs.readFileSync(`${previews}/${name}/index.html`, "utf8")).toContain("Intro study");
    expect((await req("GET", "/api/study?name=own")).status).toBe(404);
    // another project's study: not opened from this board, nothing copied (T403)
    expect((await req("GET", "/api/study?name=other--pages-x-study", { headers: { "sec-fetch-site": "same-origin" } })).status).toBe(404);
    expect(fs.existsSync(`${previews}/other--pages-x-study`)).toBe(false);
    // ...though its own board lists it (and the page recorded as its) and opens it
    expect((await req("GET", "/api/state?project=other")).json.studies.map((x: { name: string }) => x.name)).toEqual(["other--pages-x-study", "theirs"]);
    expect((await req("GET", "/api/study?name=other--pages-x-study&project=other", { headers: { "sec-fetch-site": "same-origin" } })).status).toBe(302);

    // archive: out of the list into studiesArchived, kept in the data folder; restore brings it back
    expect((await act({ kind: "study-archive", name: "own" })).status).toBe(200);
    expect(read(data("studies-archived.json"))).toHaveProperty("own");
    st = (await req("GET", "/api/state")).json;
    expect(st.studies.map((x: { name: string }) => x.name)).toEqual([name]);
    expect(st.studiesArchived).toHaveLength(1);
    expect(st.studiesArchived[0]).toMatchObject({ name: "own", title: "Own" });
    expect(fs.existsSync(previews + "/own/index.html")).toBe(true);
    expect((await act({ kind: "study-unarchive", name: "own" })).status).toBe(200);
    st = (await req("GET", "/api/state")).json;
    expect(st.studies).toHaveLength(2);
    expect(st.studiesArchived).toEqual([]);
    expect((await act({ kind: "study-archive", name: "../x" })).status).toBe(400);
  });
});

describe("a study's outcome (T406)", () => {
  // two of this project's studies (T403: recorded as its), one with a card whose decided.md lines are under Mixer
  const setup = async () => {
    child?.kill(); child = null;
    const previews = dir + "/previews";
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], previewsDir: previews });
    put(previews + "/rim/index.html", "<title>Rim — three ways</title>");
    put(previews + "/sky/index.html", "<title>Sky</title>");
    put(previews + "/.studies.json", { rim: { project: "proj", card: "T9", at: "2026-01-02T00:00:00Z" }, sky: { project: "proj", at: "2026-01-03T00:00:00Z" } });
    put(data("decided.md"), "# Decided\n\n## Mixer\n- D-T9 · 2026-11-20 · Rim? — frosted\n\n## Bench\n- D8 · 2026-11-20 · Name? — Bench\n");
    put(data("attachments/notes.png"), "png");
    await serve();
  };
  const state = async () => (await req("GET", "/api/state")).json;
  const names = (l: { name: string }[] = []) => l.map(x => x.name).sort();

  it("Needs work rings the PM with the study, its card, the words and images, and counts the round; it stays open", async () => {
    await setup();
    expect((await act({ kind: "study-needs-work", name: "rim", text: "  " })).json).toMatchObject({ ok: false, error: "Say what needs work" });
    expect((await act({ kind: "study-needs-work", name: "rim", text: "", images: ["attachments/notes.png"] })).json).toMatchObject({ ok: false, error: "Images go with an answer: say what you see" });
    expect((await act({ kind: "study-needs-work", name: "rim", text: "x", images: ["attachments/nope.png"] })).json).toMatchObject({ ok: false, error: "no image attachments/nope.png" });
    expect(bells().filter(b => b.kind === "study")).toEqual([]);
    const r = await act({ kind: "study-needs-work", name: "rim", text: " The third reads too dark. ", images: ["attachments/notes.png"] });
    expect(r.json.ok).toBe(true);
    expect(bells().at(-1)).toMatchObject({ kind: "study", name: "rim", title: "Rim — three ways", card: "T9", text: "The third reads too dark.", url: r.json.state.studies.find((x: { name: string }) => x.name === "rim").url, round: 2, images: [data("attachments/notes.png")] });
    expect(read(data("studies-outcomes.json"))).toEqual({ rim: { rounds: 1 } });
    expect(r.json.state.studies.find((x: { name: string }) => x.name === "rim")).toMatchObject({ round: 2 });
    await act({ kind: "study-needs-work", name: "rim", text: "Closer." });
    expect(bells().at(-1)).toMatchObject({ kind: "study", round: 3 });
    expect(bells().at(-1).card).toBe("T9");
    expect(bells().at(-1).images).toBeUndefined();
    const sky = await act({ kind: "study-needs-work", name: "sky", text: "Bluer." });
    expect(bells().at(-1)).toMatchObject({ kind: "study", name: "sky", round: 2 });
    expect(bells().at(-1).card).toBeUndefined();
    expect(names(sky.json.state.studies)).toEqual(["rim", "sky"]);
    expect(sky.json.state.studiesDecided).toEqual([]);
    // decided.md is untouched
    expect(fs.readFileSync(data("decided.md"), "utf8")).not.toContain("S-");
  });

  it("Go ahead writes a decided.md line under the card's feature (else Studies), with the words; the study is decided, no bell", async () => {
    await setup();
    const before = bells().length;
    const r = await act({ kind: "study-go", name: "rim", text: " Ship B,\n on both sizes " });
    expect(r.json.ok).toBe(true);
    const md = fs.readFileSync(data("decided.md"), "utf8");
    expect(md).toMatch(/## Mixer\n- D-T9 · 2026-11-20 · Rim\? — frosted\n- S-rim · \d{4}-\d\d-\d\d · Study: Rim - three ways — Go ahead: Ship B, on both sizes\n/);
    expect(bells().length).toBe(before);
    expect(read(data("studies-outcomes.json")).rim.decided).toMatchObject({ how: "go", words: "Ship B,\n on both sizes".trim() });
    expect(names(r.json.state.studies)).toEqual(["sky"]);
    expect(r.json.state.studiesDecided).toEqual([expect.objectContaining({ name: "rim", decided: expect.objectContaining({ how: "go" }) })]);
    expect(r.json.state.studiesDecided[0].archived).toBeUndefined();
    // no card: under Studies, and no words
    await act({ kind: "study-go", name: "sky" });
    expect(fs.readFileSync(data("decided.md"), "utf8")).toMatch(/## Studies\n- S-sky · \d{4}-\d\d-\d\d · Study: Sky — Go ahead\n/);
    // decided once
    expect((await act({ kind: "study-go", name: "rim" })).json).toMatchObject({ ok: false, error: "rim is decided already" });
    expect((await act({ kind: "study-needs-work", name: "rim", text: "x" })).json).toMatchObject({ ok: false, error: "rim is decided already" });
    expect(names((await state()).studiesDecided)).toEqual(["rim", "sky"]);
  });

  it("Drop (T1028): what it would delete is asked first, and only the designer's own press with that list's key is taken", async () => {
    await setup();
    const ask = await req("GET", "/api/idea-drop?id=study:sky");
    expect(ask.json).toMatchObject({ ok: true, id: "study:sky", whole: true, title: "Drop this idea?", button: "Drop", key: expect.stringMatching(/^[0-9a-f]{32}$/) });
    expect(ask.json.lines.join(" ")).toMatch(/Sky.*can’t be undone/);
    expect((await req("GET", "/api/idea-drop?id=study:sky", { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    expect((await req("GET", "/api/idea-drop?id=../sky")).json).toMatchObject({ ok: false, error: expect.stringContaining("isn't an idea") });
    expect((await req("GET", "/api/idea-drop?id=Q99")).json).toMatchObject({ ok: false, error: "no idea Q99 on this board" });
    // over HTTP without the page's own key it's anyone's: an agent, a command, an old app
    expect((await act({ kind: "idea-drop", id: "study:sky", confirm: ask.json.key })).json).toMatchObject({ ok: false, error: "Only the designer drops an idea, on the board" });
    for (const a of [{ kind: "study-drop", name: "sky" }, { kind: "idea-park", id: "study:sky", how: "no" }, { kind: "idea-verdict", id: "study:sky", verdict: "drop" }])
      expect((await act(a)).json).toMatchObject({ ok: false, error: expect.stringMatching(/^Drop now deletes for good.*update the app or reload the page/) });
    expect((await press({ kind: "idea-drop", id: "study:sky" })).json).toMatchObject({ ok: false, error: expect.stringMatching(/update the app or reload/) });
    expect((await press({ kind: "idea-drop", id: "study:sky", confirm: "0".repeat(32) })).json).toMatchObject({ ok: false, error: expect.stringMatching(/^Something on it changed/) });
    expect(names((await state()).studies).sort()).toEqual(["rim", "sky"]);
    expect(fs.existsSync(data("studies-archived.json"))).toBe(false);
  });

  it("refuses an archived study (restore it first), one not on this board, and a bad name", async () => {
    await setup();
    await act({ kind: "study-archive", name: "rim" });
    expect((await act({ kind: "study-go", name: "rim" })).json).toMatchObject({ ok: false, error: "rim is archived: restore it first" });
    expect((await act({ kind: "study-needs-work", name: "nope", text: "x" })).json).toMatchObject({ ok: false, error: "no study nope on this board" });
    expect((await act({ kind: "study-go", name: "../x", text: "x" })).json.ok).toBe(false);
    expect(fs.existsSync(data("studies-outcomes.json"))).toBe(false);
  });

  it("refuses another project's study (T403: a page recorded as its in .studies.json): Needs work and Go ahead write nothing", async () => {
    await setup();
    const previews = dir + "/previews";
    put(previews + "/theirs/index.html", "<title>Theirs</title>");
    put(previews + "/.studies.json", { ...read(previews + "/.studies.json"), theirs: { project: "other", at: "2026-01-04T00:00:00Z" } });
    const md = fs.readFileSync(data("decided.md"), "utf8"), rung = bells().length;
    for (const a of [{ kind: "study-needs-work", text: "x" }, { kind: "study-go", text: "x" }])
      expect((await act({ ...a, name: "theirs" })).json).toMatchObject({ ok: false, error: "no study theirs on this board" });
    expect(bells()).toHaveLength(rung);
    expect(fs.readFileSync(data("decided.md"), "utf8")).toBe(md);
    expect(fs.existsSync(data("studies-outcomes.json"))).toBe(false);
    expect(fs.existsSync(data("studies-archived.json"))).toBe(false);
  });

  it("a project study's Needs work (T400: source) rings with its folder and its full address, not the board's /api/study link", async () => {
    child?.kill(); child = null;
    const previews = dir + "/previews";
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], previewsDir: previews, remoteHost: "laptop.example-tail.ts.net" });
    put(repo + "/pages/intro-study/index.html", "<title>Intro study</title>");
    await serve();
    const name = "proj--pages-intro-study";
    expect((await act({ kind: "study-needs-work", name, text: "Shorter." })).json.ok).toBe(true);
    expect(bells().at(-1)).toEqual(expect.objectContaining({ kind: "study", name, title: "Intro study", text: "Shorter.", round: 2, url: `https://laptop.example-tail.ts.net/preview/${name}/`, source: expect.stringMatching(/\/proj\/pages\/intro-study$/) }));
    // an own (published) study keeps its page's address and has no source
    put(previews + "/sky/index.html", "<title>Sky</title>");
    put(previews + "/.studies.json", { sky: { project: "proj", at: "2026-01-03T00:00:00Z" } });
    expect((await act({ kind: "study-needs-work", name: "sky", text: "Bluer." })).json.ok).toBe(true);
    expect(bells().at(-1)).toMatchObject({ url: "https://laptop.example-tail.ts.net/preview/sky/" });
    expect(bells().at(-1).source).toBeUndefined();
  });
});

describe("Make a study (T406)", () => {
  const answer = (id: string, text: string) => put(data("question-answers.json"), { ...(() => { try { return read(data("question-answers.json")); } catch { return {}; } })(), [id]: { at: "2026-11-24T12:00:00Z", text } });

  it("rings a Make turn like Make a task's; the reply is queued as a research card that says it's a study, rung with study:true", async () => {
    await act({ kind: "question", text: "which rim?" });
    answer("Q3", "Frosted, probably.");
    const r = await act({ kind: "question", makeStudy: "Q3" });
    expect(r.json.ok).toBe(true);
    expect(read(data("questions.json"))[1]).toMatchObject({ id: "Q4", makeStudy: "Q3", text: "Make a study from Q3" });
    const b = bells().at(-1);
    expect(b).toMatchObject({ kind: "question", id: "Q4", makeStudy: "Q3" });
    expect(b.text).toMatch(/^Make a study from Q3: /);
    expect(b.text).toContain("Study:");
    expect(r.json.state.questions).toEqual([expect.objectContaining({ id: "Q3", writingStudy: expect.any(String) })]);
    expect((await act({ kind: "question", makeStudy: "Q3" })).json).toMatchObject({ ok: false, error: "Q3's study is being written" });
    // a task is still open beside it
    answer("Q4", "Compare three rims on the phone.");
    const s = (await req("GET", "/api/state")).json;
    expect(read(data("next.json")).at(-1)).toEqual(expect.objectContaining({ id: "T4", text: "Study: Compare three rims on the phone.", question: "Q3", category: "research" }));
    expect(s.questions[0]).toMatchObject({ id: "Q3", study: "T4", archived: expect.any(String) });
    expect(bells().at(-1)).toMatchObject({ kind: "next", id: "T4", study: true, question: "Q3" });
    expect((await act({ kind: "question", makeStudy: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 is already study T4" });
    expect((await act({ kind: "question", makeTask: "Q3" })).json.ok).toBe(true);
  });

  it("a reply that already names a study keeps its own words", async () => {
    await act({ kind: "question", text: "which rim?" });
    answer("Q3", "Frosted.");
    await act({ kind: "question", makeStudy: "Q3" });
    answer("Q4", "A study of three rims.");
    await req("GET", "/api/state");
    expect(read(data("next.json")).at(-1).text).toBe("A study of three rims.");
  });
});

describe("a brainstorm's conclusion (T406 step 2)", () => {
  const answer = (id: string, text: string) => put(data("question-answers.json"), { ...(() => { try { return read(data("question-answers.json")); } catch { return {}; } })(), [id]: { at: "2026-11-24T12:00:00Z", text } });
  const OPTIONS = "Two ways.\n\nOptions:\na. Frosted rim\nb. Clear rim, thinner\nc. Leave it";
  const root = () => read(data("questions.json")).find((q: { id: string }) => q.id === "Q3");
  const ledger = () => { try { return fs.readFileSync(data("decided.md"), "utf8"); } catch { return ""; } };
  /** Brainstorm Q3, answered with the options. */
  const start = async () => {
    expect((await act({ kind: "question", text: "which rim?", brainstorm: true })).json.ok).toBe(true);
    answer("Q3", OPTIONS);
  };

  it("a letter picks its option as the conclusion line, with the designer's notes; a later pick replaces it; other responses don't", async () => {
    await start();
    // the board's letter button sends "b. <option>"
    await act({ kind: "question", text: "b. Clear rim, thinner", followUp: "Q3" });
    expect(root().conclusion).toEqual({ text: "Clear rim, thinner", at: expect.any(String), from: "Q4" });
    // an ordinary response, a bare letter as a word, and an answer with no options leave it as it was
    answer("Q4", "Fine. " + OPTIONS);
    await act({ kind: "question", text: "A sounds right, but what about the glow?", followUp: "Q3" });
    expect(root().conclusion.from).toBe("Q4");
    answer("Q5", OPTIONS);
    await act({ kind: "question", text: "how thin?", followUp: "Q3" });
    expect(root().conclusion.from).toBe("Q4");
    answer("Q6", "About 2px.");
    await act({ kind: "question", text: "a. then", followUp: "Q3" });
    expect(root().conclusion.from).toBe("Q4");
    // a later pick replaces it: typed with notes, by the letter or by the option's words
    answer("Q7", OPTIONS);
    await act({ kind: "question", text: "C, for now:\nship first", followUp: "Q3" });
    expect(root().conclusion).toMatchObject({ text: "Leave it: for now: ship first", from: "Q8" });
    answer("Q8", OPTIONS);
    const r = await act({ kind: "question", text: "Frosted rim - on both sizes", followUp: "Q3" });
    expect(root().conclusion).toMatchObject({ text: "Frosted rim: on both sizes", from: "Q9" });
    // the board shows it on the brainstorm, still open
    expect(r.json.state.questions.find((q: { id: string }) => q.id === "Q3")).toMatchObject({ conclusion: { text: "Frosted rim: on both sizes" } });
    expect(r.json.state.questions.find((q: { id: string }) => q.id === "Q3").archived).toBeUndefined();
  });

  it("a plain question's letter is no conclusion (only a brainstorm keeps one)", async () => {
    await act({ kind: "question", text: "which rim?" });
    answer("Q3", OPTIONS);
    await act({ kind: "question", text: "a. Frosted rim", followUp: "Q3" });
    expect(root().conclusion).toBeUndefined();
  });

  it("the designer's own response marked as the pick is the conclusion line; refused off the thread", async () => {
    await start();
    await act({ kind: "question", text: "Frosted,\n but only on the phone", followUp: "Q3" });
    answer("Q4", "Noted. " + OPTIONS);
    await act({ kind: "question", text: "b", followUp: "Q3" });
    expect(root().conclusion).toMatchObject({ text: "Clear rim, thinner", from: "Q5" });
    expect((await act({ kind: "brainstorm-pick", id: "Q3", from: "Q4" })).json.ok).toBe(true);
    expect(root().conclusion).toEqual({ text: "Frosted, but only on the phone", at: expect.any(String), from: "Q4" });
    expect((await act({ kind: "brainstorm-pick", id: "Q3", from: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 isn't a response in Q3" });
    expect((await act({ kind: "brainstorm-pick", id: "Q3", from: "Q99" })).json).toMatchObject({ ok: false, error: "Q99 isn't a response in Q3" });
    expect(bells().filter(b => b.kind !== "question")).toEqual([]);
  });

  it("Close with conclusion writes B-<id> to decided.md under its cards' feature, else Brainstorms, and leaves the open list; no bell", async () => {
    put(data("decided.md"), "# Decided\n\n## Mixer\n- D-T4 · 2026-11-20 · Rim? — frosted\n");
    await start();
    await act({ kind: "question", text: "a. Frosted rim", followUp: "Q3" });
    answer("Q4", "Good. Shall I write it up?");
    // a task made from it (T4, whose decision sits under Mixer) leaves it open
    await act({ kind: "question", makeTask: "Q4" });
    answer("Q5", "Frost the rim on both sizes.");
    const s = (await req("GET", "/api/state")).json;
    expect(s.questions.find((q: { id: string }) => q.id === "Q3").archived).toBeUndefined();
    expect(s.questions.find((q: { id: string }) => q.id === "Q3").thread[0]).toMatchObject({ id: "Q4", tasks: ["T4"] });
    // an empty conclusion is refused; nothing written
    expect((await press({ kind: "brainstorm-close", id: "Q3", text: " \n " })).json).toMatchObject({ ok: false, error: "Say the conclusion, in a line" });
    expect((await press({ kind: "brainstorm-close", id: "Q3", text: "x".repeat(2001) })).json).toMatchObject({ ok: false, error: "A conclusion is at most 2,000 characters (this one is 2,001)" });
    // only the designer's own press (T1027): it ends the idea
    expect((await act({ kind: "brainstorm-close", id: "Q3", text: "Frosted" })).json).toMatchObject({ ok: false, error: "Only the designer's Done ends an idea, on the board" });
    expect(ledger()).not.toContain("B-");
    const before = bells().length;
    const r = await press({ kind: "brainstorm-close", id: "Q3", text: " Frosted rim —\n on both [sizes] " });
    expect(r.json.ok).toBe(true);
    expect(ledger()).toMatch(/## Mixer\n- D-T4 · 2026-11-20 · Rim\? — frosted\n- B-Q3 · \d{4}-\d\d-\d\d · Brainstorm: which rim\? — Frosted rim - on both \(sizes\)\n/);
    expect(bells().length).toBe(before);
    expect(root()).toMatchObject({ closed: expect.any(String), archived: expect.any(String), conclusion: { text: "Frosted rim — on both [sizes]" } });
    // out of the open list, where archived brainstorms go, still there to open
    expect(r.json.state.questions.find((q: { id: string }) => q.id === "Q3")).toMatchObject({ closed: expect.any(String), archived: expect.any(String), answer: expect.anything() });
    // closed stays closed: no second close, no unarchive, no pick
    expect((await press({ kind: "brainstorm-close", id: "Q3", text: "again" })).json).toMatchObject({ ok: false, error: "Q3 is closed already" });
    expect((await act({ kind: "question-unarchive", id: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 is closed: its conclusion is in decided.md" });
    expect((await act({ kind: "brainstorm-pick", id: "Q3", from: "Q4" })).json).toMatchObject({ ok: false, error: "Q3 is closed already" });
    expect(ledger().match(/B-Q3/g)).toHaveLength(1);
    // T4 is still open, so the idea is Active, and a response opens it again (T858)
    expect((await act({ kind: "question", text: "one more", followUp: "Q3" })).json.ok).toBe(true);
    expect(root().closed).toBeUndefined();
    expect(root().archived).toBeUndefined();
  });

  it("a brainstorm with no cards closes under Brainstorms; one with a card being written, or archived, is refused", async () => {
    await start();
    // Make a study from it leaves it open, and while it's written Close waits
    await act({ kind: "question", makeStudy: "Q3" });
    expect((await press({ kind: "brainstorm-close", id: "Q3", text: "Frosted" })).json).toMatchObject({ ok: false, error: "Q3's study is being written: close it once it's made" });
    answer("Q4", "Compare three rims.");
    const s = (await req("GET", "/api/state")).json;
    expect(s.questions.find((q: { id: string }) => q.id === "Q3")).toMatchObject({ studies: ["T4"] });
    expect(s.questions.find((q: { id: string }) => q.id === "Q3").archived).toBeUndefined();
    // T4 has no decided.md line: Brainstorms
    // review 1: a trailing "(superseded by …)" is rewritten, so the line doesn't read as superseded
    expect((await press({ kind: "brainstorm-close", id: "Q3", text: "Frosted (superseded by D8)" })).json.ok).toBe(true);
    expect(ledger()).toMatch(/## Brainstorms\n- B-Q3 · \d{4}-\d\d-\d\d · Brainstorm: which rim\? — Frosted - superseded by D8\n/);
    expect(ledger()).not.toContain("(superseded by");
    // an archived one: unarchive first
    const g = (await act({ kind: "question", text: "glow?", brainstorm: true })).json.state.questions.find((q: { text: string }) => q.text === "glow?").id;
    answer(g, "Maybe.");
    await act({ kind: "question-archive", id: g });
    expect((await press({ kind: "brainstorm-close", id: g, text: "No glow" })).json).toMatchObject({ ok: false, error: `${g} is archived: unarchive it first` });
  });

  it("refuses a plain question and another project's brainstorm (as T403's other-project studies are)", async () => {
    // another project with a brainstorm Q50 and its own decided.md
    const other = dir + "/other";
    put(other + "/.ringmaster/config.json", { name: "other" });
    put(other + "/.ringmaster/questions.json", [{ id: "Q50", at: "2026-11-24T10:00:00Z", text: "theirs", brainstorm: true }]);
    put(other + "/.ringmaster/question-answers.json", { Q50: { at: "2026-11-24T11:00:00Z", text: OPTIONS } });
    put(other + "/.ringmaster/decided.md", "# Decided\n");
    await act({ kind: "question", text: "plain?" });
    answer("Q3", OPTIONS);
    expect((await press({ kind: "brainstorm-close", id: "Q50", text: "Frosted" })).json).toMatchObject({ ok: false, error: "no brainstorm Q50 on this board" });
    expect((await act({ kind: "brainstorm-pick", id: "Q50", from: "Q51" })).json).toMatchObject({ ok: false, error: "no brainstorm Q50 on this board" });
    expect((await press({ kind: "brainstorm-close", id: "Q3", text: "Frosted" })).json).toMatchObject({ ok: false, error: "no brainstorm Q3 on this board" });
    expect(fs.readFileSync(other + "/.ringmaster/decided.md", "utf8")).toBe("# Decided\n");
    expect(ledger()).not.toContain("B-");
    expect(read(other + "/.ringmaster/questions.json")[0].closed).toBeUndefined();
  });
});

describe("the PM's vitals for the header (T31)", () => {
  let sleeper: ChildProcess;
  const sessions = () => dir + "/claude-sessions", transcripts = () => dir + "/claude-projects", prompts = () => dir + "/prompts";
  const start = (pid: number) => { const f = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); return f.slice(f.lastIndexOf(")") + 2).split(" ")[19]; };
  /** The PM's Claude session file, for a live process (the sleeper) unless told otherwise. */
  const session = (o: Record<string, unknown> = {}) => put(`${sessions()}/${sleeper.pid}.json`, { pid: sleeper.pid, procStart: start(sleeper.pid!), sessionId: "s1", cwd: repo, name: "pm-proj", startedAt: 1, status: "busy", statusUpdatedAt: 1_700_000_000_000, ...o });
  const transcript = (lines: object[]) => put(`${transcripts()}/${repo.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  const usage = (n: number, o: object = {}) => ({ type: "assistant", message: { role: "assistant", usage: { input_tokens: 1000, cache_read_input_tokens: n - 3000, cache_creation_input_tokens: 2000 } }, ...o });
  const state = async () => (await req("GET", "/api/state")).json.pm;

  beforeEach(async () => {
    sleeper = spawn("sleep", ["60"], { stdio: "ignore" });
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], promptStates: prompts() });
    fs.mkdirSync(sessions(), { recursive: true });
    child?.kill(); child = null;
    await serve({ RINGMASTER_CLAUDE_SESSIONS: sessions(), RINGMASTER_CLAUDE_PROJECTS: transcripts() });
  });
  afterEach(() => { sleeper.kill(); });

  it("working: since the turn began, with the newest reply's context (a sub-agent's reply doesn't count)", async () => {
    session();
    transcript([usage(90_000), usage(142_000), usage(400_000, { isSidechain: true }), { type: "user" }]);
    expect(await state()).toEqual({ state: "working", since: 1_700_000_000_000, harness: "claude", tokens: 142_000, cost: 0, compactions: 0, restart: null });
  });
  it("idle, and since when; the pulse carries the change with no data file touched", async () => {
    session();
    transcript([usage(142_000)]);
    const ws = new WebSocket(`ws://localhost:${port}/api/live`);
    const got: any[] = [];
    ws.onmessage = e => got.push(JSON.parse(String(e.data)));
    const until = async (f: () => boolean) => { for (let i = 0; i < 50 && !f(); i++) await new Promise(r => setTimeout(r, 100)); expect(f()).toBe(true); };
    await until(() => got.some(m => m.type === "pulse" && m.live.pm?.state === "working"));
    session({ status: "idle", statusUpdatedAt: 1_700_000_600_000 });
    transcript([usage(142_000), usage(260_000)]);
    await until(() => got.some(m => m.type === "pulse" && m.live.pm?.state === "idle"));
    expect(got.filter(m => m.type === "pulse").at(-1).live.pm).toEqual({ state: "idle", since: 1_700_000_600_000, harness: "claude", tokens: 260_000, cost: 0, compactions: 0, restart: null });
    ws.close();
  });
  it("waiting on you: only the PM's own session at a permission prompt, since the prompt", async () => {
    session();
    put(prompts() + "/claude-other.json", { pid: sleeper.pid, state: "waiting", since: 1_700_000_100 });
    expect((await state()).state).toBe("working");
    put(prompts() + "/claude-s1.json", { pid: sleeper.pid, state: "waiting", since: 1_700_000_100 });
    // at it for over 5 minutes, so stuck too (T172), waiting on nothing the transcript names
    expect(await state()).toEqual({ state: "waiting", since: 1_700_000_100_000, harness: "claude", tokens: null, cost: null, compactions: 0, restart: null, stuck: { why: "prompt", since: 1_700_000_100_000, what: "", dialog: false, handoffAt: null } });
    put(prompts() + "/claude-s1.json", { pid: sleeper.pid, state: "working", since: 1_700_000_200 });
    expect((await state()).state).toBe("working");
  });
  it("shows nothing it can't read: no PM, a dead one, another name, an unknown status or time; tokens alone when the transcript is missing", async () => {
    expect(await state()).toBeNull();
    session({ procStart: "1" }); // the pid was reused: not the PM's process
    expect(await state()).toBeNull();
    session({ name: "eng1" });
    expect(await state()).toBeNull();
    session({ status: "starting" });
    expect(await state()).toBeNull();
    session({ statusUpdatedAt: undefined });
    expect(await state()).toBeNull();
    session();
    expect(await state()).toEqual({ state: "working", since: 1_700_000_000_000, harness: "claude", tokens: null, cost: null, compactions: 0, restart: null });
    transcript([{ type: "user" }]);
    expect((await state()).tokens).toBeNull();
  });
  it("costs the conversation so far (D303): each reply once, by model, cache and fast mode included, sub-agents too; an unpriced model gives none", async () => {
    session();
    // Opus 5.5: $4 in, $20 out, $5 cache write (5 min), $8 (1 h), $0.20 cache read per million; fast mode 2x
    const reply = (id: string, model: string, u: object, o: object = {}) => ({ type: "assistant", uuid: "u-" + id, message: { id, role: "assistant", model, usage: u }, ...o });
    const a = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 2000, cache_read_input_tokens: 100_000 }; // 0.004 + 0.01 + 0.01 + 0.02 = $0.044
    transcript([
      reply("m1", "claude-opus-5-5", { ...a, output_tokens: 10 }), reply("m1", "claude-opus-5-5", a), // one reply over two lines: the last count
      reply("m2", "claude-opus-5-5", { ...a, speed: "fast" }), // $0.088
      { type: "user" },
    ]);
    expect((await state()).cost).toBeCloseTo(0.132, 6);
    // a sub-agent's transcript counts toward the PM's conversation: Sonnet 5.5 at $2 in, $10 out, 1-hour cache write $4
    put(`${transcripts()}/${repo.replace(/[^A-Za-z0-9]/g, "-")}/s1/subagents/agent-1.jsonl`, JSON.stringify(reply("s1", "claude-sonnet-5-5", { input_tokens: 1_000_000, output_tokens: 0, cache_creation_input_tokens: 1_000_000, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 1_000_000 } })) + "\n");
    expect((await state()).cost).toBeCloseTo(6.132, 6);
    // an appended reply adds to it (read from where the last read stopped)
    fs.appendFileSync(`${transcripts()}/${repo.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`, JSON.stringify(reply("m3", "claude-opus-5-5", a)) + "\n");
    expect((await state()).cost).toBeCloseTo(6.176, 6);
    // a model with no price: no cost at all, never a guess
    fs.appendFileSync(`${transcripts()}/${repo.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`, JSON.stringify(reply("m4", "claude-unknown-9", a)) + "\n");
    expect((await state()).cost).toBeNull();
  });
  it("counts this session's compactions (T50); an older session's count is 0", async () => {
    session();
    put(dir + "/state/proj/pm-compactions.json", { session: "s1", count: 2 });
    expect((await state()).compactions).toBe(2);
    put(dir + "/state/proj/pm-compactions.json", { session: "s0", count: 3 });
    expect((await state()).compactions).toBe(0);
  });
  it("Restart PM (T50): refused with why (no PM, no doorbell, one running, a member's open question); else asked, and the vitals carry its steps", async () => {
    const restart = () => (fs.existsSync(dir + "/state/proj/pm-restart.json") ? read(dir + "/state/proj/pm-restart.json") : null);
    let r = await act({ kind: "restart" });
    expect(r.json).toMatchObject({ ok: false, error: "The PM isn't running: start it with ringmaster pm" });
    // the watchdog's restart (T614) of a PM that is down: already running, whatever else holds
    put(dir + "/state/proj/pm-restart.json", { at: new Date().toISOString(), updated: new Date().toISOString(), step: "ending", forced: true, by: "watchdog" });
    expect((await act({ kind: "restart" })).json.error).toBe("A restart is already running");
    fs.rmSync(dir + "/state/proj/pm-restart.json");
    session();
    r = await act({ kind: "restart" });
    expect(r.json.error).toContain("The PM's doorbell isn't running");
    put(dir + "/state/proj/doorbell.json", { version: "v1", at: "t" });
    // a member's question with no answer: refused, with who and how long ago
    put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", now: "T9" }], done: [] });
    put(data("inbox/eng3.jsonl"), JSON.stringify({ at: new Date(Date.now() - 4 * 60_000).toISOString(), kind: "question", text: "which branch?" }) + "\n");
    r = await act({ kind: "restart" });
    expect(r.json.error).toBe("eng3 asked the PM a question 4m ago with no answer yet: the PM answers first, then Restart");
    expect(restart()).toBeNull();
    fs.appendFileSync(data("inbox/eng3.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "answer", text: "main" }) + "\n");
    r = await act({ kind: "restart" });
    expect(r.json.ok).toBe(true);
    expect(restart()).toMatchObject({ step: "asked" });
    expect(r.json.state.pm.restart).toMatchObject({ step: "asked" });
    expect(bells()).toEqual([]);
    // one at a time, while the doorbell beats; a stale one (no beat for a minute) can be pressed again
    put(dir + "/state/proj/pm-restart.json", { at: new Date().toISOString(), updated: new Date().toISOString(), step: "handoff" });
    r = await act({ kind: "restart" });
    expect(r.json.error).toBe("A restart is already running");
    expect((await state()).restart.step).toBe("handoff");
    put(dir + "/state/proj/pm-restart.json", { at: "2026-11-23T10:00:00Z", updated: "2026-11-23T10:00:00Z", step: "handoff" });
    expect((await act({ kind: "restart" })).json.ok).toBe(true);
  });
  it("Restart anyway (T172): offered once the PM is stuck at a dialog 5 min; ends its Claude, opens a fresh `ringmaster pm` window outside the board, steps in the vitals", async () => {
    // a stand-in for the PM's Claude: a process named claude, in the project, run as `claude --name pm-proj`
    fs.mkdirSync(dir + "/fake", { recursive: true });
    fs.copyFileSync(fs.realpathSync("/bin/bash"), dir + "/fake/claude");
    fs.chmodSync(dir + "/fake/claude", 0o755);
    const pm = spawn(dir + "/fake/claude", ["-c", "sleep 30; :", "--name", "pm-proj"], { cwd: repo, stdio: "ignore", env: { PATH: "/pm/bin:/usr/bin:/bin" } });
    const alive = () => { try { process.kill(pm.pid!, 0); return fs.readFileSync(`/proc/${pm.pid}/stat`, "utf8").split(") ")[1][0] !== "Z"; } catch { return false; } };
    try {
      put(dir + "/systemd-run", `#!/bin/sh\nprintf '%s\\n' "$@" > ${dir}/systemd-run.args\n`);
      fs.chmodSync(dir + "/systemd-run", 0o755);
      put(dir + "/machine.json", { designer: "Sam", projects: [repo], promptStates: prompts(), terminal: "ghostty" });
      child?.kill(); child = null;
      await serve({ RINGMASTER_CLAUDE_SESSIONS: sessions(), RINGMASTER_CLAUDE_PROJECTS: transcripts(), OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run" });
      const until = async (f: () => boolean | Promise<boolean>, n = 100) => { for (let i = 0; i < n && !(await f()); i++) await new Promise(r => setTimeout(r, 100)); expect(await f()).toBe(true); };
      put(`${sessions()}/${pm.pid}.json`, { pid: pm.pid, procStart: start(pm.pid!), sessionId: "s1", cwd: repo, name: "pm-proj", startedAt: 1, status: "busy", statusUpdatedAt: 1_700_000_000_000 });
      // its PATH as `ringmaster pm` records it at start (T270: never read from the process's environment)
      put(dir + "/state/proj/pm.json", { pid: pm.pid, start: start(pm.pid!), path: "/pm/bin:/usr/bin:/bin", at: new Date().toISOString() });
      transcript([{ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "tool_use", id: "t1", name: "AskUserQuestion", input: { questions: [{ question: "Deploy which build?" }] } }] } }]);
      put(data("PM-HANDOFF.md"), "# handoff\n");
      const handoffAt = fs.statSync(data("PM-HANDOFF.md")).mtimeMs;
      // at the dialog a minute: not stuck yet
      put(prompts() + "/claude-s1.json", { pid: pm.pid, state: "waiting", since: Math.floor(Date.now() / 1000) - 60 });
      expect((await state()).stuck).toBeUndefined();
      expect((await act({ kind: "pm-restart-force" })).json.error).toBe("The PM isn't stuck: Restart PM waits for it to be between turns");
      // 6 minutes: stuck, with what it waits on and when its handoff was written
      const since = Math.floor(Date.now() / 1000) - 360;
      put(prompts() + "/claude-s1.json", { pid: pm.pid, state: "waiting", since });
      expect((await state()).stuck).toEqual({ why: "prompt", since: since * 1000, what: 'a question: "Deploy which build?"', dialog: true, handoffAt });
      // no terminal in the machine config: refused, nothing ended
      put(dir + "/machine.json", { designer: "Sam", projects: [repo], promptStates: prompts() });
      expect((await act({ kind: "pm-restart-force" })).json.error).toContain("The machine config has no terminal");
      put(dir + "/machine.json", { designer: "Sam", projects: [repo], promptStates: prompts(), terminal: "ghostty" });
      expect(alive()).toBe(true);

      const r = await act({ kind: "pm-restart-force" });
      expect(r.json.ok).toBe(true);
      expect(r.json.state.pm.restart).toMatchObject({ step: "ending", forced: true });
      expect(r.json.state.pm.stuck).toBeUndefined();
      expect(bells()).toEqual([]);
      // pressed again while it runs: refused
      expect((await act({ kind: "pm-restart-force" })).json.error).toBe("A restart is already running");
      await until(() => !alive());
      // the window (core/open-window, T271): systemd-run --user outside the board, in the project, with the board's
      // augmented PATH (not pm.json's untrusted path), the terminal running ringmaster pm, recorded by pm-window.sh (T967)
      await until(() => fs.existsSync(dir + "/systemd-run.args"));
      const args = fs.readFileSync(dir + "/systemd-run.args", "utf8").trim().split("\n");
      expect(args.slice(0, 4)).toEqual(["--user", "--quiet", "--collect", "--unit"]);
      expect(args[4]).toMatch(/^proj-pm-\d+$/);
      expect(args.slice(5)).toEqual([`--working-directory=${repo}`, `--setenv=PATH=${augmentedPath()}`, "ghostty", `--working-directory=${repo}`, "-e", ROOT + "/core/pm-window.sh", dir + "/state/proj", r.json.state.pm.restart.at, dir + "/h/current/bin/ringmaster", "pm"]);
      // no PM session until the fresh one is live: the vitals say down, with the step
      await until(async () => (await state())?.restart?.step === "opening");
      expect(await state()).toMatchObject({ state: "down", tokens: null, cost: null, restart: { step: "opening", forced: true } });
      // the fresh PM: done
      session({ sessionId: "s2", startedAt: 2 });
      await until(async () => (await state())?.restart?.step === "done");
      expect((await state()).restart).toMatchObject({ step: "done", forced: true, unit: args[4] });
    } finally { pm.kill("SIGKILL"); }
  });
  it("Restart anyway (T172) won't end a pid that isn't the PM's Claude, nor a PM that isn't stuck; an unpicked `asked` counts as stuck", async () => {
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], promptStates: prompts(), terminal: "ghostty" });
    expect((await act({ kind: "pm-restart-force" })).json.error).toBe("The PM isn't running: start it with ringmaster pm");
    session();
    expect((await act({ kind: "pm-restart-force" })).json.error).toBe("The PM isn't stuck: Restart PM waits for it to be between turns");
    const at = new Date(Date.now() - 2 * 60_000).toISOString();
    put(dir + "/state/proj/pm-restart.json", { at, updated: at, step: "asked" });
    expect((await state()).stuck).toMatchObject({ why: "unpicked", since: Date.parse(at), what: "", dialog: false });
    // the sleeper is `sleep`, not claude: refused, and still running
    expect((await act({ kind: "pm-restart-force" })).json.error).toBe(`pid ${sleeper.pid} doesn't look like the PM's Claude (claude --name pm-proj in ${repo}), so the board won't end it: end it in its window`);
    expect(sleeper.exitCode).toBeNull();
    expect(read(dir + "/state/proj/pm-restart.json").step).toBe("asked");
  });
  it("finds the PM by the config's pmName when it has one (D252)", async () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", pmName: "pm-sample" });
    session();
    expect(await state()).toBeNull();
    session({ name: "pm-sample" });
    expect((await state()).state).toBe("working");
  });
});

describe("which projects are working (T38, D293)", () => {
  let sleeper: ChildProcess;
  const sessions = () => dir + "/claude-sessions";
  const start = (pid: number) => { const f = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); return f.slice(f.lastIndexOf(")") + 2).split(" ")[19]; };
  const session = (o: Record<string, unknown>) => put(`${sessions()}/${sleeper.pid}.json`, { pid: sleeper.pid, procStart: start(sleeper.pid!), sessionId: "s1", cwd: repo, name: "pm-proj", startedAt: 1, status: "busy", statusUpdatedAt: 1_700_000_000_000, ...o });
  const working = async () => (await req("GET", "/api/state")).json.projects[0].working;

  beforeEach(async () => {
    sleeper = spawn("sleep", ["60"], { stdio: "ignore" });
    fs.mkdirSync(sessions(), { recursive: true });
    child?.kill(); child = null;
    await serve({ RINGMASTER_CLAUDE_SESSIONS: sessions() });
  });
  afterEach(() => { sleeper.kill(); });

  it("false with no session at all", async () => { expect(await working()).toBe(false); });
  it("true when the PM is mid-turn, false when it is idle", async () => {
    session({});
    expect(await working()).toBe(true);
    session({ status: "idle" });
    expect(await working()).toBe(false);
  });
  it("true when a member is busy, false when the member is idle; a session outside the team folder doesn't count", async () => {
    session({ name: "eng1", cwd: dir + "/proj-team/eng1" });
    expect(await working()).toBe(true);
    session({ name: "eng1", cwd: dir + "/proj-team/eng1", status: "idle" });
    expect(await working()).toBe(false);
    session({ name: "eng1", cwd: dir + "/elsewhere/eng1" });
    expect(await working()).toBe(false);
    session({ name: "eng1", cwd: dir + "/proj-team2/eng1" });
    expect(await working()).toBe(false);
  });
  it("false for a dead session (pid reused)", async () => {
    session({ procStart: "1" });
    expect(await working()).toBe(false);
  });
});

describe("only localhost, only its own page", () => {
  it("refuses another host name, a write from another site or not as JSON, and a socket from another site", async () => {
    expect((await req("GET", "/api/state", { headers: { host: `evil.example:${port}` } })).status).toBe(421);
    expect((await req("POST", "/api/action", { body: { kind: "todo", text: "x" }, headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await req("POST", "/api/action", { body: { kind: "todo", text: "x" }, headers: { "content-type": "text/plain" } })).status).toBe(403);
    expect((await req("POST", "/api/action", { body: { kind: "todo", text: "x" }, headers: { origin: `http://localhost:${port}` } })).status).toBe(200);
    const bad = await new Promise<string>(r => { const ws = new WebSocket(`ws://localhost:${port}/api/live`, { headers: { origin: "https://evil.example" } } as never); ws.onerror = () => r("refused"); ws.onopen = () => { ws.close(); r("open"); }; });
    expect(bad).toBe("refused");
  });

  it("listens on the loopback only", async () => {
    const other = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === "IPv4" && !i.internal);
    if (!other) return;
    const r = await new Promise<string>(res => { const s = http.get({ host: other.address, port, path: "/api/state" }, () => res("answered")); s.on("error", (e: NodeJS.ErrnoException) => res(e.code ?? "error")); s.setTimeout(2000, () => { s.destroy(); res("timeout"); }); });
    expect(r).not.toBe("answered");
  });
});

describe("projects and the page", () => {
  it("serves each registered project by name", async () => {
    const two = dir + "/two";
    put(two + "/.ringmaster/config.json", { name: "two" });
    put(two + "/.ringmaster/team-status.json", { people: [], done: [] });
    put(dir + "/machine.json", { designer: "Sam", projects: [repo, two] });
    child?.kill(); await serve();
    const s = (await req("GET", "/api/state?project=two")).json;
    expect(s.project.name).toBe("two");
    expect(s.projects.map((p: { name: string }) => p.name)).toEqual(["proj", "two"]);
    await act({ kind: "todo", text: "for two" }, "?project=two");
    expect(read(two + "/.ringmaster/todo.json")[0].text).toBe("for two");
    expect((await req("GET", "/api/state?project=nope")).status).toBe(404);
  });

  it("lists a project registered after the board started, and drops it when removed, with no restart (HF3)", async () => {
    const two = dir + "/two", names = async (q = "") => (await req("GET", "/api/state" + q)).json.projects.map((p: { name: string }) => p.name);
    put(two + "/.ringmaster/config.json", { name: "two" });
    put(two + "/.ringmaster/team-status.json", { people: [], done: [] });
    put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
    child?.kill(); await serve();
    expect(await names()).toEqual(["proj"]);
    expect((await req("GET", "/api/state?project=two")).status).toBe(404);
    put(dir + "/machine.json", { designer: "Pat", boardTheme: "Cobalt Tint", projects: [repo, two] });
    expect(await names()).toEqual(["proj", "two"]);
    const s = (await req("GET", "/api/state?project=two")).json;
    expect(s.project.name).toBe("two");
    expect([s.designer, s.boardTheme]).toEqual(["Pat", "Cobalt Tint"]);
    put(dir + "/machine.json", { designer: "Pat", projects: [repo] });
    expect(await names()).toEqual(["proj"]);
    expect((await req("GET", "/api/state?project=two")).status).toBe(404);
  });

  it("gives each project its alert marks for the switcher: blocked plus alarms (LY4); a member waiting on the designer no longer lights the blue mark, only unviewed Your work items do (T252)", async () => {
    const two = dir + "/two";
    put(two + "/.ringmaster/config.json", { name: "two" });
    put(two + "/.ringmaster/team-status.json", { people: [
      { who: "PM", now: "reviewing" }, { who: "eng1 (ui)", now: "A1: a page" }, { who: "eng2", now: "A2: a list" }, { who: "eng3", now: "A3: a form" },
      { who: "eng4", next: ["later"] }, // not on a task: its old question doesn't count
      { who: "eng5", now: "A5: fresh" }, { who: "eng6", now: "A6: answered" }, // HF4: the PM's first 15 minutes; answered
    ], done: [] });
    const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
    const line = (kind: string, m = 20) => JSON.stringify({ at: ago(m + 1), kind: "progress", text: "earlier" }) + "\n" + JSON.stringify({ at: ago(m), kind, text: "x" }) + "\n";
    put(two + "/.ringmaster/inbox/eng1.jsonl", line("question", 16));
    put(two + "/.ringmaster/inbox/eng2.jsonl", line("blocked", 1));
    put(two + "/.ringmaster/inbox/eng4.jsonl", line("question"));
    put(two + "/.ringmaster/inbox/eng5.jsonl", line("question", 14));
    put(two + "/.ringmaster/inbox/eng6.jsonl", line("question", 30) + JSON.stringify({ at: ago(25), kind: "answer", text: "y" }) + "\n");
    put(two + "/.ringmaster/watch.json", { people: { eng3: { state: "at a prompt", lastSeen: null, alive: true }, PM: { state: "at a prompt", lastSeen: null, alive: true, busy: true } }, runs: [{ id: "W-eng5", what: "silent", commands: [] }] });
    put(dir + "/machine.json", { designer: "Sam", projects: [repo, two] });
    child?.kill(); await serve();
    // the same marks whichever project's board is open, except that the shown project's own row leaves out its For you
    // stack (it is on the page) while another's row counts it (T159): proj's D1 and R1. two's members waiting on the
    // designer (eng1's old question, eng3 at a prompt) aren't Your work cards, so they no longer light it (T252)
    expect((await req("GET", "/api/state")).json.projects).toEqual([
      { name: "proj", root: repo, waiting: 0, blocked: 0, working: false },
      { name: "two", root: two, waiting: 0, blocked: 2, working: false },
    ]);
    expect((await req("GET", "/api/state?project=two")).json.projects).toEqual([
      { name: "proj", root: repo, waiting: 2, blocked: 0, working: false },
      { name: "two", root: two, waiting: 0, blocked: 2, working: false },
    ]);
  });

  it("serves the built page, with a note when there is none", async () => {
    expect((await req("GET", "/")).text).toContain("isn't built yet");
    put(dir + "/dist/index.html", "<p>board</p>");
    put(dir + "/dist/assets/a.js", "1");
    expect((await req("GET", "/")).text).toBe("<p>board</p>");
    expect((await req("GET", "/assets/a.js")).text).toBe("1");
    expect((await req("GET", "/some/route")).text).toBe("<p>board</p>");
    // T62: an asset that isn't there is a 404, never the page (a script tag would take the page for a script)
    const gone = await req("GET", "/assets/index-old.js");
    expect(gone.status).toBe(404);
    expect(gone.text).not.toContain("<p>board</p>");
    expect((await req("GET", "/../../machine.json")).text).not.toContain("projects");
  });

  it("answers a malformed address with 400 and keeps running", async () => {
    for (const u of ["/%zz", "/%E0%A4%A", "/api/file?path=%zz", "/assets/%"]) expect((await req("GET", u)).status).toBeLessThan(500);
    expect((await req("GET", "/%zz")).status).toBe(400);
    expect((await req("GET", "/api/state")).status).toBe(200);
  });

  it("is a Home Screen app (RM3): the page links a manifest whose icons exist at their sizes, served as a manifest", async () => {
    // reads: board/index.html board/public
    const B = ROOT + "/board";
    const html = fs.readFileSync(B + "/index.html", "utf8");
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    expect(html).toMatch(/name="viewport" content="[^"]*viewport-fit=cover/);
    const m = read(B + "/public/manifest.webmanifest");
    expect(m).toMatchObject({ display: "standalone", start_url: "/", scope: "/" });
    for (const i of m.icons) {
      const png = fs.readFileSync(B + "/public" + i.src);
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(i.sizes);
    }
    expect(m.icons.map((i: any) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512", "180x180"]));
    // vite copies public/ to the page's root; the server names the manifest's type
    fs.cpSync(B + "/public", dir + "/dist", { recursive: true });
    put(dir + "/dist/index.html", html);
    const r = await new Promise<any>(res => http.get({ host: "127.0.0.1", port, path: "/manifest.webmanifest", headers: { host: `localhost:${port}` } }, res));
    expect(r.headers["content-type"]).toBe("application/manifest+json");
    r.resume();
  });
});

describe("a project beside the registered ones (--project … --config … --plus-registered)", () => {
  it("serves both; the outside config applies to its project alone", async () => {
    child?.kill();
    // proj (registered, its own config) and other (unregistered, its config elsewhere)
    const other = dir + "/other";
    put(dir + "/other-config.json", { name: "outside", dataDir: "notes" });
    put(other + "/notes/decisions.json", { decide: [{ id: "D9", q: "Outside?" }], look: [], run: [] });
    put(other + "/notes/todo.json", [{ at: "t", text: "outside to-do" }]);
    await new Promise<void>((resolve, reject) => {
      child = spawn(ROOT + "/bin/ringmaster", ["board", "--project", other, "--config", dir + "/other-config.json", "--plus-registered"], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.stderr!.on("data", d => process.stderr.write(d));
      child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
    });
    const a = (await req("GET", "/api/state?project=outside")).json;
    expect(a.queue.decide[0].id).toBe("D9");
    expect(a.todo.map((t: any) => t.text)).toEqual(["outside to-do"]);
    const b = (await req("GET", "/api/state?project=proj")).json;
    expect(b.queue.decide[0].id).toBe("D1");
    expect(b.todo.map((t: any) => t.text)).toEqual(["fix the rim", "tune audio"]);
    expect((await req("GET", "/api/state")).json.project.name).toBe("outside"); // the --project comes first
    expect((await act({ kind: "todo", text: "from the board" }, "?project=proj")).status).toBe(200);
    expect(read(data("todo.json")).map((t: any) => t.text)).toContain("from the board");
  });
});

describe("Completed", () => {
  it("leaves out the harness's window-closed lines and keeps a feature line beside them", async () => {
    const { completed } = await import("../core/board/completed.mjs");
    const git = { tags: () => [], isCommit: () => false, firstTag: () => null };
    const c = completed(["eng18's window closed by the harness: reported done, idle 21 min", "A real feature (T9)", "eng2's window closed"], git, {});
    expect(c.lines.map((l: { text: string }) => l.text)).toEqual(["A real feature (T9)"]);
    expect(c.stats.total).toBe(1);
  });

  it("places a release history (fixture): by commit, by the release line above, folding empty tags, a failed deploy's lines to its replacement", async () => {
    const f = read(ROOT + "/test/fixtures/done-history.json");
    const { completed } = await import("../core/board/completed.mjs");
    const git = { tags: () => f.tags, isCommit: (h: string) => h in f.commits, firstTag: (h: string) => f.commits[h] ?? null };
    const c = completed(f.done, git, { notShipped: f.notShipped });
    expect(c.stats).toEqual({ releases: 9, averageGapDays: 2.3, unreleased: 5, placed: 40, total: 45 });
    const by: Record<string, number> = {};
    for (const l of c.lines) by[l.by] = (by[l.by] ?? 0) + 1;
    expect(by).toEqual({ hash: 4, position: 36, none: 5 });
    expect(c.releases.map((r: { tag: string; count: number }) => `${r.tag}:${r.count}`)).toEqual(["v0.7.0:9", "v0.6.1:10", "v0.5.0:5", "v0.4.1:2", "v0.2.0:7", "v0.1.1:4", "v0.1.0:3"]);
    // tags no line landed in fold into the next newer group, which says so
    expect(c.releases.find((r: { tag: string }) => r.tag === "v0.4.1")).toMatchObject({ label: "v0.4.1 and earlier", includes: ["v0.3.0", "v0.4.0"], gapDays: 3 });
    // v0.6.0's deploy failed: its lines are v0.6.1's, and it isn't a release
    expect(c.releases.some((r: { tag: string }) => r.tag === "v0.6.0")).toBe(false);
    // a commit no tag holds yet is not released, whatever line sits above it
    expect(c.lines.filter((l: { hash?: string; by: string }) => l.hash && l.by !== "hash").every((l: { release: string | null }) => l.release === null)).toBe(true);
  });

  it("carries each line's task stats, and totals per release and for the lines not released, a task once (T40)", async () => {
    const { completed, readStats } = await import("../core/board/completed.mjs");
    const tokens = (n: number) => ({ input: n, output: n, cacheWrite: n, cacheRead: n });
    const st = (id: string, cost: number | null, n: number) => ({ v: 1, id, members: ["eng1"], sessions: 1, from: "", to: "", wallMs: n * 1000, activeMs: n * 500, tokens: tokens(n), models: {}, cost, pricesAt: "", source: "done", at: "" });
    const git = { tags: () => [{ tag: "v1.0.0", date: "2026-11-20" }], isCommit: () => false, firstTag: () => null };
    const done = ["New thing (T3, merged)", "T3 review fixes", "A line with no task", "v1.0.0 released (D9)", "Old thing (HF1)", "Odd thing (T2)", "No stats (T7)"];
    const c = completed(done, git, { stats: { T3: st("T3", 1.5, 10), HF1: st("HF1", 0.25, 2), T2: st("T2", null, 4) } });
    expect(c.lines.map((l: { stats?: { id: string } }) => l.stats?.id ?? "-")).toEqual(["T3", "T3", "-", "-", "HF1", "T2", "-"]);
    expect(c.unreleasedTotals).toEqual({ tasks: 1, wallMs: 10_000, activeMs: 5000, tokens: tokens(10), cost: 1.5, costUnknown: 0 });
    expect(c.releases[0].totals).toEqual({ tasks: 2, wallMs: 6000, activeMs: 3000, tokens: tokens(6), cost: 0.25, costUnknown: 1 });
    // nothing with stats: no totals
    expect(completed(["a (T1)"], git, {}).unreleasedTotals).toBeUndefined();
    // the files on disk, by ID; a broken file is skipped
    put(data("stats/T3.json"), st("T3", 1, 1));
    put(data("stats/bad.json"), "{");
    expect(Object.keys(readStats(data("stats")))).toEqual(["T3"]);
  });

  it("places the designer's decisions in release windows by when they were answered, and counts them by bucket (T42)", async () => {
    const { completed, readDecisions } = await import("../core/board/completed.mjs");
    const git = { tags: () => [{ tag: "v1.0.0", date: "2026-11-20", at: "2026-11-20T15:00:00-05:00" }, { tag: "v1.1.0", date: "2026-11-22", at: "2026-11-22T10:00:00-05:00" }], isCommit: () => false, firstTag: () => null };
    const done = ["Newer (T3)", "v1.1.0 released", "Mid (T2)", "v1.0.0 released", "Old (T1)"];
    const decisions = [
      { id: "D1", date: "2026-11-19", title: "a", answer: "Merge", bucket: "with" },
      { id: "D2", date: "2026-11-20", at: "2026-11-20T19:00:00Z", title: "b", answer: "Hold", bucket: "against" }, // 14:00 local: before v1.0.0's 15:00
      { id: "D3", date: "2026-11-20", at: "2026-11-20T21:00:00Z", title: "c", answer: "mine", bucket: "own" }, // 16:00: after it
      { id: "D4", date: "2026-11-22", title: "d", answer: "x" }, // a day only: v1.1.0's day counts
      { id: "D5", date: "2026-11-23", title: "e", answer: "Yes", bucket: "with" },
    ];
    const c = completed(done, git, { decisions });
    expect(c.decisions.map((d: { id: string; release: string | null }) => `${d.id}:${d.release}`)).toEqual(["D1:v1.0.0", "D2:v1.0.0", "D3:v1.1.0", "D4:v1.1.0", "D5:null"]);
    expect(c.releases.map((r: { tag: string; decisions?: object }) => [r.tag, r.decisions])).toEqual([
      ["v1.1.0", { with: 0, against: 0, own: 1, none: 1 }],
      ["v1.0.0", { with: 1, against: 1, own: 0, none: 0 }],
    ]);
    expect(c.unreleasedDecisions).toEqual({ with: 1, against: 0, own: 0, none: 0 });
    expect(completed(done, git, {}).unreleasedDecisions).toBeUndefined();
    // from the ledger, with each one's time from the bell; a backfilled "answer unknown" isn't a decision
    put(data("decided.md"), "# Decided\n\n## Mixer\n- D7 · 2026-11-21 · Glass? — clear [rec: Frosted · against]\n- D6 · 2026-11-20 · Rim? — answer unknown (backfilled)\n\n## Bench\n- D8 · 2026-11-20 · Name? — Bench\n");
    put(data("bell.jsonl"), [{ v: 1, at: "2026-11-21T04:00:00.000Z", kind: "answer", id: "D7", text: "first" }, { v: 1, at: "2026-11-21T05:00:00.000Z", kind: "answer", id: "D7", text: "clear" }, { v: 1, at: "x", kind: "move" }].map(l => JSON.stringify(l)).join("\n") + "\nnot json\n");
    expect(readDecisions(data("decided.md"), data("bell.jsonl"))).toEqual([
      { id: "D8", date: "2026-11-20", title: "Name?", answer: "Bench" },
      { id: "D7", date: "2026-11-21", title: "Glass?", answer: "clear", rec: "Frosted", bucket: "against", at: "2026-11-21T05:00:00.000Z" },
    ]);
    expect(readDecisions(data("missing.md"), data("missing.jsonl"))).toEqual([]);
  });

  it("is in the state, by the project's own tags", async () => {
    const s = (await req("GET", "/api/state")).json;
    expect(s.completed.stats).toMatchObject({ total: 3, unreleased: 3 });
  });
});

describe("read-only (the switch-over's step 2)", () => {
  /** Every file under the project, with its content: the read-only board must leave it exactly as it was. */
  const snapshot = (d: string): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (x: string) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const f = path.join(x, e.name); if (e.isDirectory()) walk(f); else out[path.relative(d, f)] = fs.readFileSync(f, "utf8"); } };
    walk(d);
    return out;
  };

  it("serves a project it isn't registered for, numbers cards for the look only, refuses every action, and writes nothing", async () => {
    child?.kill();
    put(dir + "/machine.json", { designer: "Sam", projects: [] });
    fs.rmSync(data("inbox"), { recursive: true, force: true });
    const before = snapshot(repo);
    await new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs", "--read-only", "--project", repo], { env: env({ RINGMASTER_STATE: dir + "/readonly", RINGMASTER_STATE_ROOT: dir + "/readonly" }), stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+) \(read-only\)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.on("exit", code => reject(new Error("board exited " + code)));
    });
    const s = (await req("GET", "/api/state")).json;
    expect(s.project.name).toBe("proj");
    expect(s.todo.map((x: { id: string }) => x.id)).toEqual(["T1", "T2"]);
    const r = await act({ kind: "todo", text: "x" });
    expect([r.status, r.json.error]).toEqual([403, "the board is read-only"]);
    const nu = await act({ kind: "nudge", id: "T3" });
    expect([nu.status, nu.json.error]).toEqual([403, "the board is read-only"]);
    const up = await req("POST", "/api/upload", { headers: { "content-type": "image/png" } });
    expect([up.status, up.json.error]).toEqual([403, "the board is read-only"]);
    const ws = new WebSocket(`ws://localhost:${port}/api/live`);
    await new Promise(res => { ws.onmessage = res; });
    ws.close();
    expect(fs.existsSync(dir + "/readonly/codex/activity")).toBe(false);
    expect(fs.existsSync(dir + "/readonly/proj/codex/activity")).toBe(false);
    expect(snapshot(repo)).toEqual(before);
    expect(fs.existsSync(data("inbox"))).toBe(false);
  });
});

describe("the phone over Tailscale (RM3): the tailnet name only when configured", () => {
  const TS = "laptop.example-tail.ts.net";
  const restart = async (machine: object) => { child?.kill(); put(dir + "/machine.json", { designer: "Sam", projects: [repo], ...machine }); await serve(); };
  const sock = (host: string, origin: string, cookie: string) => new Promise<string>(r => {
    const k = Buffer.from("0123456789abcdef").toString("base64");
    const q = http.request({ host: "127.0.0.1", port, path: "/api/live", headers: { host, origin, cookie, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": k } });
    q.on("upgrade", (_res, s) => { s.destroy(); r("open"); });
    q.on("response", () => r("refused"));
    q.on("error", () => r("refused"));
    q.end();
  });

  it("refuses the tailnet name while remoteHost isn't set", async () => {
    expect((await req("GET", "/api/state", { headers: { host: TS } })).status).toBe(421);
  });

  it("accepts it as Host (with or without :443) and as an https Origin, for reads, actions and the socket; never another name", async () => {
    await restart({ remoteHost: TS });
    const cookie = phone();
    expect((await req("GET", "/api/state", { headers: { host: TS, cookie } })).status).toBe(200);
    expect((await req("GET", "/api/state", { headers: { host: TS.toUpperCase() + ":443", cookie } })).status).toBe(200);
    expect((await req("GET", "/", { headers: { host: TS, cookie } })).status).toBe(200);
    expect((await req("POST", "/api/action", { body: { kind: "todo", text: "from the phone" }, headers: { host: TS, origin: `https://${TS}`, cookie } })).status).toBe(200);
    expect(read(data("todo.json")).map((t: any) => t.text)).toContain("from the phone");
    expect(await sock(TS, `https://${TS}`, cookie)).toBe("open");
    // another name, a look-alike, plain http from it, or another site: refused
    expect((await req("GET", "/api/state", { headers: { host: "other.example-tail.ts.net", cookie } })).status).toBe(421);
    expect((await req("GET", "/api/state", { headers: { host: TS + ".evil.example", cookie } })).status).toBe(421);
    expect((await req("GET", "/api/state", { headers: { host: TS + ":8080", cookie } })).status).toBe(421);
    expect((await req("POST", "/api/action", { body: { kind: "todo", text: "x" }, headers: { host: TS, origin: `http://${TS}`, cookie } })).status).toBe(403);
    expect((await req("POST", "/api/action", { body: { kind: "todo", text: "x" }, headers: { host: TS, origin: "https://evil.example", cookie } })).status).toBe(403);
    expect(await sock(TS, "https://evil.example", cookie)).toBe("refused");
    // localhost still works as before
    expect((await req("GET", "/api/state")).status).toBe(200);
  });

  it("ignores a remoteHost that isn't a host name", async () => {
    await restart({ remoteHost: "*" });
    expect((await req("GET", "/api/state", { headers: { host: "*" } })).status).toBe(421);
  });
});

describe("images a queue item names", () => {
  const PNG = "\x89PNG\r\n\x1a\n....", JPG = "\xff\xd8\xff\xe0..", WEBP = "RIFF\0\0\0\0WEBPVP8 ";
  const bin = (f: string, s: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(s, "latin1")); };
  const file = async (p: string, headers: Record<string, string> = {}) => { const r = await req("GET", "/api/file?path=" + encodeURIComponent(p), { headers }); return r.status; };
  beforeEach(() => {
    bin(repo + "/shots/a.png", PNG);
    bin(dir + "/ref/t.webp", WEBP);
    bin(repo + "/shots/secret.png", PNG);
    bin(repo + "/shots/b.jpg", JPG);
    bin(repo + "/shots/fake.png", "not an image at all");
    put(repo + "/notes.txt", "text");
    bin(dir + "/outside/private.png", PNG);
    fs.symlinkSync(dir + "/outside/private.png", repo + "/shots/link.png");
    bin(repo + "/shots/inside.png", PNG);
    fs.symlinkSync(repo + "/shots/inside.png", repo + "/shots/link-in.png");
    put(data("decisions.json"), { decide: [{ id: "D1", q: "?", link: "file://" + repo + "/notes.txt", links: [{ name: "x", url: "shots/b.jpg" }, { name: "f", url: "shots/fake.png" }, { name: "l", url: "shots/link.png" }, { name: "i", url: "shots/link-in.png" }] }], look: [{ id: "L1", what: "w", screenshot: "shots/a.png", target: dir + "/ref/t.webp" }], run: [] });
  });

  it("serves exactly the images items name: by path from the project, absolute or file://", async () => {
    expect(await file("shots/a.png")).toBe(200);
    expect(await file(repo + "/shots/a.png")).toBe(200);
    expect(await file("file://" + dir + "/ref/t.webp")).toBe(200);
    expect(await file("shots/b.jpg")).toBe(200);
    // a link inside the project to a file inside it is the same file
    expect(await file("shots/link-in.png")).toBe(200);
  });

  it("serves a look's file held under the home folder as ~/… (T314)", async () => {
    child?.kill(); await serve({ HOME: dir });
    put(data("decisions.json"), { decide: [], look: [{ id: "L1", what: "w", screenshot: "~/ref/t.webp", target: "shots/a.png" }], run: [] });
    expect(await file("~/ref/t.webp")).toBe(200);
    expect(await file(dir + "/ref/t.webp")).toBe(200);
    expect(await file("~/outside/private.png")).toBe(404); // not named
  });

  it("refuses what isn't named, isn't an image by its bytes, leads out through a link, or comes from elsewhere", async () => {
    expect(await file("shots/secret.png")).toBe(404); // not named
    expect(await file("shots/../shots/secret.png")).toBe(404);
    expect(await file(repo + "/notes.txt")).toBe(404); // named, not an image
    expect(await file("shots/fake.png")).toBe(404); // named, .png, but not an image's bytes
    expect(await file("shots/link.png")).toBe(404); // named, but a link out of the project
    expect(await file("shots/a.png", { host: "evil.example" })).toBe(421);
    expect(await file("shots/a.png", { origin: "https://evil.example" })).toBe(403);
  });

  it("serves a look's recording (T221), a video or a GIF, and nothing it doesn't name", async () => {
    fs.writeFileSync(repo + "/shots/rec.webm", Buffer.concat([Buffer.from("\x1a\x45\xdf\xa3", "latin1"), Buffer.alloc(64, 1)]));
    bin(repo + "/shots/rec.gif", "GIF89a....");
    bin(repo + "/shots/other.webm", "\x1a\x45\xdf\xa3....");
    put(data("decisions.json"), { decide: [], look: [{ id: "L1", what: "w", screenshot: "shots/a.png", recording: "shots/rec.webm" }, { id: "L2", what: "w", recording: "shots/rec.gif" }], run: [] });
    expect(await file("shots/rec.webm")).toBe(200);
    expect(await file("shots/rec.gif")).toBe(200);
    expect(await file("shots/other.webm")).toBe(404);
  });

  it("serves videos items name, by their bytes, with range requests for seeking", async () => {
    const mp4 = Buffer.concat([Buffer.from("\0\0\0\x18ftypmp42", "latin1"), Buffer.alloc(5000, 1)]);
    fs.writeFileSync(repo + "/shots/clip.mp4", mp4);
    bin(repo + "/shots/fake.mp4", "\x89PNG\r\n\x1a\n....");
    bin(repo + "/shots/img.mp4", "\0\0\0\x18ftypavif....");
    put(data("decisions.json"), { decide: [], look: [{ id: "L1", what: "w", screenshot: "shots/a.png", target: "shots/clip.mp4", links: [{ name: "f", url: "shots/fake.mp4" }, { name: "i", url: "shots/img.mp4" }] }], run: [] });
    const whole = await new Promise<{ status: number; headers: any; body: Buffer }>((resolve) => {
      http.get({ host: "127.0.0.1", port, path: "/api/file?path=shots/clip.mp4", headers: { host: `localhost:${port}` } }, res => { const c: Buffer[] = []; res.on("data", d => c.push(d)); res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(c) })); });
    });
    expect(whole.status).toBe(200);
    expect(whole.headers["content-type"]).toBe("video/mp4");
    expect(whole.headers["accept-ranges"]).toBe("bytes");
    expect(whole.body.equals(mp4)).toBe(true);
    const range = (r: string) => new Promise<{ status: number; headers: any; body: Buffer }>((resolve) => {
      http.get({ host: "127.0.0.1", port, path: "/api/file?path=shots/clip.mp4", headers: { host: `localhost:${port}`, range: r } }, res => { const c: Buffer[] = []; res.on("data", d => c.push(d)); res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(c) })); });
    });
    const a = await range("bytes=0-1");
    expect(a.status).toBe(206);
    expect(a.headers["content-range"]).toBe(`bytes 0-1/${mp4.length}`);
    expect(a.body.equals(mp4.subarray(0, 2))).toBe(true);
    const b = await range("bytes=100-");
    expect(b.body.equals(mp4.subarray(100))).toBe(true);
    const c = await range("bytes=-10");
    expect(c.body.equals(mp4.subarray(mp4.length - 10))).toBe(true);
    expect((await range(`bytes=${mp4.length}-`)).status).toBe(416);
    expect(await file("shots/fake.mp4")).toBe(404); // .mp4, an image's bytes
    expect(await file("shots/img.mp4")).toBe(404); // an AVIF image's ftyp
  });

  it("serves the same, and writes nothing, on a read-only board", async () => {
    child?.kill();
    await new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs", "--read-only", "--project", repo], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.on("exit", code => reject(new Error("board exited " + code)));
    });
    expect(await file("shots/a.png")).toBe(200);
    expect(await file("shots/secret.png")).toBe(404);
    expect(await file("shots/link.png")).toBe(404);
  });
});

describe("step 3: the board writing beside another project's /queue panel", () => {
  const files = ["decisions.json", "team-status.json"];
  const bytes = () => Object.fromEntries(files.map(f => [f, fs.readFileSync(data(f), "utf8")]));

  it("never writes decisions.json or team-status.json, through every action and read", async () => {
    const before = bytes();
    await req("GET", "/api/state");
    for (const a of [{ kind: "answer", id: "D1", text: "yes" }, { kind: "answer", id: "D1", text: "" }, { kind: "todo", text: "x" }, { kind: "start", id: "T1" }, { kind: "queue", id: "T2" },
      { kind: "move", id: "T2", before: "T3" }, { kind: "unqueue", id: "T2" }, { kind: "drop", id: "T2" }]) expect((await act(a)).json.ok, JSON.stringify(a)).toBe(true);
    // a line added by hand, then a fresh read numbers it
    put(data("next.json"), [...read(data("next.json")), { at: "t", text: "by hand" }]);
    await req("GET", "/api/state");
    expect(bytes()).toEqual(before);
  });

  it("a T number two lines share keeps the first; the other gets a new one", async () => {
    put(data("todo.json"), [{ at: "t", text: "a", id: "T7" }, { at: "t", text: "b", id: "T7" }]);
    put(data("next.json"), [{ at: "t", text: "c", id: "T7" }]);
    const s = (await req("GET", "/api/state")).json;
    expect([...s.todo, ...s.next].map((x: { id: string; text: string }) => x.text + x.id)).toEqual(["aT7", "bT8", "cT9"]);
  });

  it("for a project not yet registered (its PM on its old harness), bell lines go to the state folder, not the checkout", async () => {
    child?.kill();
    put(dir + "/machine.json", { designer: "Sam", projects: [] });
    await new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs", "--project", repo], { env: env({ RINGMASTER_STATE_ROOT: dir + "/states" }), stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.on("exit", code => reject(new Error("board exited " + code)));
    });
    expect((await act({ kind: "answer", id: "D1", text: "yes" })).json.ok).toBe(true);
    expect(fs.existsSync(data("bell.jsonl"))).toBe(false);
    expect(fs.readFileSync(dir + "/states/proj/bell.jsonl", "utf8")).toContain('"kind":"answer"');
    // registered: the data folder, where the doorbell reads
    put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
    await act({ kind: "answer", id: "D1", text: "again" });
    expect(bells()).toMatchObject([{ kind: "answer", text: "again" }]);
  });
});

describe("two writers: the board and a terminal panel on the same files", () => {
  const ids = (f: string) => read(data(f)).map((x: { id?: string; text: string }) => `${x.id ?? "-"} ${x.text}`);

  it("agree on to-do numbers, Start/Queue/Drop, move and cancel, whichever side acts", async () => {
    const { panel } = await import("./helpers/panel-writer.mjs");
    const pn = panel(data(""));
    await req("GET", "/api/state"); // the board numbers T1 T2 (to-dos), T3 (Queued)
    pn.addTodo("from the panel");
    await act({ kind: "todo", text: "from the board" });
    pn.addTodo("panel again");
    expect(ids("todo.json")).toEqual(["T1 fix the rim", "T2 tune audio", "T4 from the panel", "T5 from the board", "T6 panel again"]);
    expect(read(data("board-ids.json")).last.T).toBe(6);
    // the panel acts on board-numbered lines, the board on panel-numbered ones
    pn.take("fix the rim", "queue");
    await act({ kind: "queue", id: "T4" });
    pn.take("tune audio", "drop");
    await act({ kind: "start", id: "T6" });
    pn.take("from the board", "start");
    expect(read(data("todo.json"))).toEqual([]);
    // the panel's queued line has no number until the board's next read gives it one
    const s = (await req("GET", "/api/state")).json;
    expect(s.next.map((x: { id: string; text: string }) => `${x.id} ${x.text}`)).toEqual(["T3 write docs", "T7 fix the rim", "T4 from the panel"]);
    // moves keep numbers on both sides
    pn.reorder("from the panel", "up");
    await act({ kind: "move", id: "T3", before: null });
    expect(ids("next.json")).toEqual(["T4 from the panel", "T7 fix the rim", "T3 write docs"]);
    // cancel: the board keeps the line's number; the panel's cancel makes a new to-do, which gets a new number
    await act({ kind: "unqueue", id: "T3" });
    pn.reorder("fix the rim", "cancel");
    expect(ids("todo.json")).toEqual(["T3 write docs", "T8 fix the rim"]);
    expect(read(data("board-ids.json")).last.T).toBe(8);
  });

  it("answers: the board keeps the panel's; the panel, writing from its own memory, drops the board's (the panel's to fix)", async () => {
    const { panel } = await import("./helpers/panel-writer.mjs");
    put(data("decisions.json"), { decide: [{ id: "D1", q: "?" }, { id: "D2", q: "?" }], look: [], run: [] });
    const pn = panel(data(""));
    pn.answer("D1", "from the panel");
    await act({ kind: "answer", id: "D2", text: "from the board" });
    expect(read(data("decisions-answers.json"))).toEqual({ D1: "from the panel", D2: "from the board" });
    pn.answer("D1", "changed");
    expect(read(data("decisions-answers.json"))).toEqual({ D1: "changed" }); // D2 is lost
  });
});


describe("questions from the board (T49)", () => {
  it("a question is kept as Q<n> on the Q counter and rings once as a question bell line", async () => {
    const r = await act({ kind: "question", text: "  why is eng3 idle?  " });
    expect(r.json.ok).toBe(true);
    const qs = read(data("questions.json"));
    expect(qs).toHaveLength(1);
    // the Q counter is shared with the Queued lines' numbers ("write docs", "ship it" took Q1 and Q2)
    expect(qs[0]).toMatchObject({ id: "Q3", text: "why is eng3 idle?" });
    expect(read(data("board-ids.json")).last.Q).toBe(3);
    expect(bells()).toEqual([expect.objectContaining({ v: 1, kind: "question", id: "Q3", text: "why is eng3 idle?" })]);
    expect(r.json.state.questions).toEqual([expect.objectContaining({ id: "Q3", text: "why is eng3 idle?" })]);
    const r2 = await act({ kind: "question", text: "and eng4?" });
    expect(r2.json.state.questions.map((q: { id: string }) => q.id)).toEqual(["Q3", "Q4"]);
  });

  it("an empty or overlong question is refused and rings nothing", async () => {
    expect((await act({ kind: "question", text: "  " })).json).toMatchObject({ ok: false, error: "an empty question" });
    expect((await act({ kind: "question", text: "x".repeat(2001) })).json.ok).toBe(false);
    expect(bells()).toEqual([]);
  });

  it("the doorbell's answer shows with its question; Done marks it done; a done one leaves after a day", async () => {
    await act({ kind: "question", text: "why?" });
    expect((await act({ kind: "question-done", id: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 has no answer yet" });
    put(data("question-answers.json"), { Q3: { at: "2026-11-23T12:00:00Z", text: "Because.\n\nMore." } });
    const s = (await req("GET", "/api/state")).json;
    expect(s.questions[0]).toMatchObject({ id: "Q3", answer: { text: "Because.\n\nMore." } });
    expect(s.questions[0].done).toBeUndefined();
    const done = await act({ kind: "question-done", id: "Q3" });
    expect(done.json.ok).toBe(true);
    expect(done.json.state.questions[0].done).toBeTruthy();
    expect(bells()).toHaveLength(1); // Done rings nothing
    expect((await act({ kind: "question-done", id: "Q9" })).json).toMatchObject({ ok: false, error: "no question Q9" });
    // a day on, it is gone from the board and still in the file
    const qs = read(data("questions.json"));
    put(data("questions.json"), qs.map((q: object) => ({ ...q, done: new Date(Date.now() - 25 * 3600e3).toISOString() })));
    expect((await req("GET", "/api/state")).json.questions).toEqual([]);
    expect(read(data("questions.json"))).toHaveLength(1);
  });
});

describe("answered questions: archive, dismiss, make an idea (T69)", () => {
  const answered = async () => {
    await act({ kind: "question", text: "why?" });
    put(data("question-answers.json"), { Q3: { at: "2026-11-23T12:00:00Z", text: "Because." } });
  };

  it("an unanswered question takes none of them", async () => {
    await act({ kind: "question", text: "why?" });
    for (const a of [{ kind: "question-archive" }, { kind: "question-dismiss" }, { kind: "question-idea", text: "x" }])
      expect((await act({ ...a, id: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 has no answer yet" });
    expect(read(data("questions.json"))[0]).toEqual(expect.not.objectContaining({ archived: expect.anything() }));
    expect(read(data("todo.json"))).toHaveLength(2); // the fixture's own two
  });

  it("Archive moves it out of the list into the archive, ringing nothing; Unarchive brings it back", async () => {
    await answered();
    const r = await act({ kind: "question-archive", id: "Q3" });
    expect(r.json.ok).toBe(true);
    expect(read(data("questions.json"))[0].archived).toBeTruthy();
    expect(r.json.state.questions).toEqual([expect.objectContaining({ id: "Q3", archived: expect.any(String), answer: expect.objectContaining({ text: "Because." }) })]);
    expect(bells()).toHaveLength(1); // the question's own
    // archived after a Done a day old, it still shows in the archive
    put(data("questions.json"), read(data("questions.json")).map((q: object) => ({ ...q, done: new Date(Date.now() - 25 * 3600e3).toISOString() })));
    expect((await req("GET", "/api/state")).json.questions).toHaveLength(1);
    const back = await act({ kind: "question-unarchive", id: "Q3" });
    expect(back.json.ok).toBe(true);
    expect(read(data("questions.json"))[0].archived).toBeUndefined();
    // back in the list, not in Your work: its answer was read
    expect(read(data("questions.json"))[0].unarchived).toBeTruthy();
  });

  it("Dismiss removes it from the board, no archive; it stays in the file, marked", async () => {
    await answered();
    const r = await act({ kind: "question-dismiss", id: "Q3" });
    expect(r.json.ok).toBe(true);
    expect(r.json.state.questions).toEqual([]);
    expect(read(data("questions.json"))[0]).toMatchObject({ id: "Q3", dismissed: expect.any(String) });
    expect(read(data("questions.json"))[0].archived).toBeUndefined();
    expect((await act({ kind: "question-archive", id: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 was dismissed" });
  });

  it("Make an idea adds the designer's text as a numbered idea linked to the question, and archives the question linked to it", async () => {
    await answered();
    expect((await act({ kind: "question-idea", id: "Q3", text: "  " })).json).toMatchObject({ ok: false, error: "an empty idea" });
    expect((await act({ kind: "question-idea", id: "Q3", text: "x".repeat(2001) })).json.ok).toBe(false);
    const r = await act({ kind: "question-idea", id: "Q3", text: "  Split the fixture  " });
    expect(r.json.ok).toBe(true);
    const todo = read(data("todo.json")).slice(2); // after the fixture's own two
    expect(todo).toEqual([expect.objectContaining({ text: "Split the fixture", question: "Q3", id: expect.stringMatching(/^T\d+$/) })]);
    const q = read(data("questions.json"))[0];
    expect(q).toMatchObject({ archived: expect.any(String), idea: todo[0].id });
    expect(r.json.state.todo.at(-1)).toMatchObject({ id: todo[0].id, question: "Q3" });
    expect(bells()).toHaveLength(1); // an added idea rings nothing
    expect((await act({ kind: "question-idea", id: "Q3", text: "again" })).json).toMatchObject({ ok: false, error: `Q3 is already idea ${todo[0].id}` });
    // queued, the idea carries its question to the PM's bell line
    await act({ kind: "queue", id: todo[0].id, before: null });
    expect(bells().at(-1)).toMatchObject({ kind: "next", id: todo[0].id, question: "Q3" });
  });
});

describe("Respond and Make an idea (T105)", () => {
  const answer = (id: string, text: string) => put(data("question-answers.json"), { ...(() => { try { return read(data("question-answers.json")); } catch { return {}; } })(), [id]: { at: "2026-11-24T12:00:00Z", text } });
  const answered = async () => { await act({ kind: "question", text: "why?" }); answer("Q3", "Because."); };
  const state = async () => (await req("GET", "/api/state")).json;

  it("Respond: a follow-up kept in the thread, rung with the thread before it, shown under the first question", async () => {
    await act({ kind: "question", text: "why?" });
    expect((await act({ kind: "question", text: "and?", followUp: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 has no answer yet" });
    answer("Q3", "Because.");
    put(data("questions.json"), read(data("questions.json")).map((q: object) => ({ ...q, unarchived: "t", done: "t" })));
    expect((await act({ kind: "question", text: "  ", followUp: "Q3" })).json).toMatchObject({ ok: false, error: "an empty question" });
    const r = await act({ kind: "question", text: " and the rest? ", followUp: "Q3" });
    expect(r.json.ok).toBe(true);
    const qs = read(data("questions.json"));
    expect(qs[1]).toMatchObject({ id: "Q4", text: "and the rest?", followUp: "Q3" });
    expect(qs[0].done).toBeUndefined(); // its new answer lands in Your work
    expect(qs[0].unarchived).toBeUndefined();
    expect(bells().at(-1)).toMatchObject({ kind: "question", id: "Q4", followUp: "Q3",
      text: "Follow-up on Q3. The thread so far, oldest first:\n\nQ3, the designer asked: why?\nYour answer: Because.\n\nThe designer now responds: and the rest?" });
    expect(r.json.state.questions).toEqual([expect.objectContaining({ id: "Q3", answer: expect.objectContaining({ text: "Because." }), thread: [expect.objectContaining({ id: "Q4", text: "and the rest?" })] })]);
    // one at a time: the thread waits on the PM
    expect((await act({ kind: "question", text: "more?", followUp: "Q3" })).json).toMatchObject({ ok: false, error: "Q3's thread is waiting on its answer (Q4)" });
    expect((await act({ kind: "question", makeIdea: "Q3" })).json).toMatchObject({ ok: false, error: "Q3's thread is waiting on its answer (Q4)" });
    answer("Q4", "The rest is cached.");
    expect((await state()).questions[0].thread[0].answer).toMatchObject({ text: "The rest is cached." });
    // a response to the response's answer joins the same thread, the whole thread in its frame
    expect((await act({ kind: "question", text: "ok, how long?", followUp: "Q4" })).json.ok).toBe(true);
    expect(read(data("questions.json"))[2]).toMatchObject({ id: "Q5", followUp: "Q3" });
    expect(bells().at(-1).text).toContain("Your answer: Because.\n\nThe designer responded: and the rest?\nYour answer: The rest is cached.\n\nThe designer now responds: ok, how long?");
    expect((await state()).questions.map((q: { id: string }) => q.id)).toEqual(["Q3"]);
  });

  it("Respond is refused on a dismissed or unknown question; an archived one it brings back (T1027)", async () => {
    await answered();
    expect((await act({ kind: "question", text: "x", followUp: "Q9" })).json).toMatchObject({ ok: false, error: "no question Q9" });
    await act({ kind: "question-archive", id: "Q3" });
    expect((await act({ kind: "question", text: "x", followUp: "Q3" })).json.ok).toBe(true);
    expect((await state()).questions.find((q: { id: string }) => q.id === "Q3").archived).toBeUndefined();
    answer("Q4", "Because.");
    await act({ kind: "question-dismiss", id: "Q3" });
    expect((await act({ kind: "question", text: "x", followUp: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 was dismissed" });
  });

  it("Make an idea: rings for the idea, shows Writing…, and the saved reply becomes a To do idea linked to the question", async () => {
    await answered();
    const r = await act({ kind: "question", makeIdea: "Q3" });
    expect(r.json.ok).toBe(true);
    expect(read(data("questions.json"))[1]).toMatchObject({ id: "Q4", makeIdea: "Q3" });
    const b = bells().at(-1);
    expect(b).toMatchObject({ kind: "question", id: "Q4", makeIdea: "Q3" });
    expect(b.text).toMatch(/^Make an idea from Q3: write one To do idea from your last answer in this thread, in the designer's voice, one to three sentences\. Reply with only the idea's text/);
    expect(b.text).toContain("Don't queue or start anything");
    expect(b.text).toContain("Q3, the designer asked: why?\nYour answer: Because.");
    // never its own card: Q3 says it's being written
    expect(r.json.state.questions).toEqual([expect.objectContaining({ id: "Q3", writing: expect.any(String) })]);
    expect((await act({ kind: "question", makeIdea: "Q3" })).json).toMatchObject({ ok: false, error: "Q3's idea is being written" });
    // the doorbell saves the PM's reply as Q4's answer; the server makes it the idea
    answer("Q4", "  \"Cache the large fixture's index so the first run doesn't take 52 minutes.\"  ");
    const s = await state();
    const todo = read(data("todo.json")).slice(2);
    expect(todo).toEqual([expect.objectContaining({ text: "Cache the large fixture's index so the first run doesn't take 52 minutes.", question: "Q3", id: expect.stringMatching(/^T\d+$/) })]);
    expect(read(data("questions.json"))[0]).toMatchObject({ archived: expect.any(String), idea: todo[0].id });
    expect(s.questions).toEqual([expect.objectContaining({ id: "Q3", idea: todo[0].id, archived: expect.any(String) })]);
    expect(s.questions[0].writing).toBeUndefined();
    expect(s.todo.at(-1)).toMatchObject({ id: todo[0].id, question: "Q3" });
    // once: a second read makes nothing more
    await state();
    expect(read(data("todo.json"))).toHaveLength(3);
    expect((await act({ kind: "question", makeIdea: "Q3" })).json).toMatchObject({ ok: false, error: `Q3 is already idea ${todo[0].id}` });
  });

  it("a reply with a preamble line and the /ask frame's one-line offer: the idea is only the idea's text", async () => {
    await answered();
    await act({ kind: "question", makeIdea: "Q3" });
    answer("Q4", "Here's the idea:\n\n\"Cache the large fixture's index between runs.\"\n\nWant me to queue it?");
    await state();
    expect(read(data("todo.json")).at(-1)).toMatchObject({ text: "Cache the large fixture's index between runs.", question: "Q3" });
  });

  it("ideaText: an offer or preamble line goes only when other lines are left; the idea's own lines stay", async () => {
    const { ideaText } = await import("../core/board/questions.mjs");
    expect(ideaText("Cache the index.\nIt saves 48 minutes a run.\n\nI can queue it if you like.")).toBe("Cache the index.\nIt saves 48 minutes a run.");
    expect(ideaText("Should the index be cached?")).toBe("Should the index be cached?");
    expect(ideaText("Cache the index.\nThen split it: four parts.")).toBe("Cache the index.\nThen split it: four parts.");
    expect(ideaText("**Want me to start it?**")).toBe("**Want me to start it?**");
    // a real lead line into a list, and a real closing question, are the idea's own
    expect(ideaText("Split the fixture into four parts:\n- search\n- billing")).toBe("Split the fixture into four parts:\n- search\n- billing");
    expect(ideaText("Here's the idea:\nSplit the fixture into four parts:\n- search\n- billing")).toBe("Split the fixture into four parts:\n- search\n- billing");
    expect(ideaText("Cache the index between runs.\nCould the PC warm it overnight?")).toBe("Cache the index between runs.\nCould the PC warm it overnight?");
    expect(ideaText("Cache the index between runs.\nShall I queue it?")).toBe("Cache the index between runs.");
    // an ordinary first line that starts like a lead-in is kept whole; a bare "Sure." is dropped
    expect(ideaText("The idea is to cache the index between runs.\nSecond sentence.")).toBe("The idea is to cache the index between runs.\nSecond sentence.");
    expect(ideaText("OK files should skip the index.\nmore.")).toBe("OK files should skip the index.\nmore.");
    expect(ideaText("Sure.\nCache the index between runs.")).toBe("Cache the index between runs.");
  });

  it("the follow-up and Make an idea rings carry the first question's images, as absolute paths", async () => {
    fs.mkdirSync(data("attachments"), { recursive: true });
    fs.writeFileSync(data("attachments/shot.png"), "\x89PNG\r\n\x1a\n....", "latin1");
    await act({ kind: "question", text: "why?", images: ["attachments/shot.png"] });
    answer("Q3", "Because.");
    await act({ kind: "question", text: "and?", followUp: "Q3" });
    expect(bells().at(-1)).toMatchObject({ id: "Q4", followUp: "Q3", images: [data("attachments/shot.png")] });
    answer("Q4", "More.");
    await act({ kind: "question", makeIdea: "Q3" });
    expect(bells().at(-1)).toMatchObject({ id: "Q5", makeIdea: "Q3", images: [data("attachments/shot.png")] });
  });

  it("an empty reply makes no idea: the question stays as it was, Make an idea offered again", async () => {
    await answered();
    await act({ kind: "question", makeIdea: "Q3" });
    answer("Q4", " \"\" ");
    const s = await state();
    expect(read(data("todo.json"))).toHaveLength(2);
    expect(read(data("questions.json"))[1].failed).toBeTruthy();
    expect(s.questions).toEqual([expect.objectContaining({ id: "Q3" })]);
    expect(s.questions[0].archived).toBeUndefined();
    expect(s.questions[0].writing).toBeUndefined();
    expect((await act({ kind: "question", makeIdea: "Q3" })).json.ok).toBe(true);
  });

  it("a Make an idea turn left unanswered past 15 minutes stops showing Writing…; a new press gives it up", async () => {
    await answered();
    await act({ kind: "question", makeIdea: "Q3" });
    put(data("questions.json"), read(data("questions.json")).map((q: { id: string }) => (q.id === "Q4" ? { ...q, at: new Date(Date.now() - 16 * 60e3).toISOString() } : q)));
    expect((await state()).questions[0].writing).toBeUndefined();
    expect((await act({ kind: "question", makeIdea: "Q3" })).json.ok).toBe(true);
    const qs = read(data("questions.json"));
    expect(qs[1].dismissed).toBeTruthy();
    expect(qs[2]).toMatchObject({ id: "Q5", makeIdea: "Q3" });
    // the late reply to the given-up turn makes nothing; the new one's does
    answer("Q4", "Late idea.");
    answer("Q5", "Fresh idea.");
    await state();
    expect(read(data("todo.json")).slice(2).map((t: { text: string }) => t.text)).toEqual(["Fresh idea."]);
  });
});

describe("Make a task (T251)", () => {
  const state = async () => (await req("GET", "/api/state")).json;
  const answer = (id: string, text: string) => put(data("question-answers.json"), { ...(() => { try { return read(data("question-answers.json")); } catch { return {}; } })(), [id]: { at: "2026-11-24T12:00:00Z", text } });
  const answered = async () => { await act({ kind: "question", text: "why?" }); answer("Q3", "Because."); };

  it("rings for the task, shows Writing…, and the saved reply is queued at the end of Queued, linked, and rung as a queued card", async () => {
    await answered();
    const r = await act({ kind: "question", makeTask: "Q3" });
    expect(r.json.ok).toBe(true);
    expect(read(data("questions.json"))[1]).toMatchObject({ id: "Q4", makeTask: "Q3", text: "Make a task from Q3" });
    const b = bells().at(-1);
    expect(b).toMatchObject({ kind: "question", id: "Q4", makeTask: "Q3" });
    expect(b.makeIdea).toBeUndefined();
    expect(b.text).toMatch(/^Make a task from Q3: write one task from your last answer in this thread, in the designer's voice/);
    expect(b.text).toContain("Reply with only the task's text");
    expect(b.text).toContain("the board adds your reply to Queued, linked to Q3");
    expect(b.text).toContain("Q3, the designer asked: why?\nYour answer: Because.");
    expect(r.json.state.questions).toEqual([expect.objectContaining({ id: "Q3", writingTask: expect.any(String) })]);
    expect(r.json.state.questions[0].writing).toBeUndefined();
    expect((await act({ kind: "question", makeTask: "Q3" })).json).toMatchObject({ ok: false, error: "Q3's task is being written" });
    expect((await act({ kind: "question", text: "and?", followUp: "Q3" })).json).toMatchObject({ ok: false, error: "Q3's task is being written" });
    // the turn's reply is never an answer in Your work
    answer("Q4", "Here's the idea:\n\n\"Split the fixture into four parts.\"\n\nWant me to start it?");
    const s = await state();
    const next = read(data("next.json"));
    expect(next.at(-1)).toEqual(expect.objectContaining({ text: "Split the fixture into four parts.", question: "Q3", id: "T4" }));
    expect(read(data("todo.json"))).toHaveLength(2);
    expect(read(data("questions.json"))[0]).toMatchObject({ archived: expect.any(String), task: "T4" });
    expect(s.questions).toEqual([expect.objectContaining({ id: "Q3", task: "T4" })]);
    expect(s.questions[0].writingTask).toBeUndefined();
    expect(s.next.at(-1)).toMatchObject({ id: "T4", question: "Q3" });
    expect(bells().at(-1)).toMatchObject({ kind: "next", id: "T4", text: "Split the fixture into four parts.", question: "Q3" });
    // once
    await state();
    expect(read(data("next.json"))).toHaveLength(2);
    expect((await act({ kind: "question", makeTask: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 is already task T4" });
    // its idea is still on the go, so it takes a response all the same (T858): the same thread, open again
    expect((await act({ kind: "question", text: "x", followUp: "Q3" })).json.ok).toBe(true);
    expect(read(data("questions.json"))[0]).toMatchObject({ id: "Q3", task: "T4", brainstorm: true });
    expect(read(data("questions.json"))[0].archived).toBeUndefined();
  });

  it("one of each per question: an idea after the task (the question archived by it), and a task after the idea", async () => {
    // a queued card takes a Q number too (ids.mjs, T214): each turn's id is read back, not assumed
    const last = () => read(data("questions.json")).at(-1).id;
    await answered();
    await act({ kind: "question", makeTask: "Q3" });
    answer(last(), "Split the fixture.");
    await state();
    expect((await act({ kind: "question", makeIdea: "Q3" })).json.ok).toBe(true);
    answer(last(), "Cache the index.");
    const s = await state();
    expect(s.questions[0]).toMatchObject({ id: "Q3", task: "T4", idea: "T5", archived: expect.any(String) });
    expect(read(data("todo.json")).at(-1)).toMatchObject({ id: "T5", text: "Cache the index.", question: "Q3" });
    expect((await act({ kind: "question", makeIdea: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 is already idea T5" });
    // the other way round
    await act({ kind: "question", text: "how?" });
    const q = last();
    answer(q, "Like so.");
    await act({ kind: "question", makeIdea: q });
    answer(last(), "An idea.");
    await state();
    expect((await act({ kind: "question", makeTask: q })).json.ok).toBe(true);
    answer(last(), "A task.");
    expect((await state()).questions.find((x: { id: string }) => x.id === q)).toMatchObject({ idea: "T6", task: "T7" });
  });

  it("a question archived by hand takes neither until it's unarchived; an empty reply makes nothing", async () => {
    await answered();
    await act({ kind: "question-archive", id: "Q3" });
    expect((await act({ kind: "question", makeTask: "Q3" })).json).toMatchObject({ ok: false, error: "Q3 is archived: unarchive it first" });
    await act({ kind: "question-unarchive", id: "Q3" });
    await act({ kind: "question", makeTask: "Q3" });
    answer("Q4", " \"\" ");
    const s = await state();
    expect(read(data("next.json"))).toHaveLength(1);
    expect(read(data("questions.json"))[1].failed).toBeTruthy();
    expect(s.questions[0].task).toBeUndefined();
    expect(s.questions[0].archived).toBeUndefined();
    expect(bells().filter(b => b.kind === "next")).toEqual([]);
    expect((await act({ kind: "question", makeTask: "Q3" })).json.ok).toBe(true);
  });
});

describe("client errors (T62)", () => {
  const report = { kind: "render", message: "TypeError: Cannot read properties of undefined (reading 'decide')", where: "Ideas", stack: "TypeError: x\n    at A9 (index.js:71)", version: "abc123", page: "/?project=proj" };
  const post = (body: unknown, headers: Record<string, string> = {}) => req("POST", "/api/client-error", { body, headers: { "user-agent": "Mozilla/5.0 (iPhone) Brave", ...headers } });
  const until = async (re: RegExp) => { for (let i = 0; i < 40 && !re.test(logged); i++) await new Promise(r => setTimeout(r, 25)); return logged; };

  it("writes a page's error to the journal with its version, page and user agent", async () => {
    const r = await post(report);
    expect(r.status).toBe(200);
    const log = await until(/client render/);
    expect(log).toContain("board: client render in Ideas: TypeError: Cannot read properties of undefined (reading 'decide') (page abc123 at /?project=proj · Mozilla/5.0 (iPhone) Brave)");
    expect(log).toContain("  at A9 (index.js:71)");
  });

  it("logs each report as a board incident in the machine's Ringmaster project, and none without one (T180)", async () => {
    const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
    expect((await post(report)).status).toBe(200);
    expect(events()).toEqual([]);
    child?.kill(); child = null;
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], source: repo });
    await serve();
    expect((await post(report)).status).toBe(200);
    expect(events()).toEqual([expect.objectContaining({ kind: "incident", area: "board", what: "client render in Ideas: TypeError: Cannot read properties of undefined (reading 'decide') (page abc123 at /?project=proj · Mozilla/5.0 (iPhone) Brave)" })]);
    // one that isn't a report isn't an incident
    expect((await post({ kind: "render" })).status).toBe(400);
    expect(events()).toHaveLength(1);
  });

  it("takes an approved phone's, through tailscale serve", async () => {
    const TS = "laptop.tail1234.ts.net";
    child?.kill(); child = null;
    put(dir + "/machine.json", { designer: "Sam", projects: [repo], remoteHost: TS });
    await serve();
    expect((await post(report, { host: TS, origin: `https://${TS}`, cookie: phone() })).status).toBe(200);
  });

  it("refuses another site, a form's body, a report too big and one that isn't a report", async () => {
    expect((await post(report, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(report, { "content-type": "text/plain" })).status).toBe(415);
    expect((await post({ ...report, stack: "x".repeat(9000) })).status).toBe(413);
    expect((await post({ kind: "render" })).status).toBe(400);
    expect((await post([1, 2])).status).toBe(400);
    await new Promise(r => setTimeout(r, 100));
    expect(logged).not.toContain("board: client");
  });

  it("keeps a report to one line per field: a newline can't forge a journal line", async () => {
    await post({ ...report, message: "boom\nboard: ringmaster board: fake hand-over", where: "Ideas\r\nx" });
    const log = await until(/client render/);
    expect(log).toContain("client render in Ideas x: boom board: ringmaster board: fake hand-over (page");
  });

  it("takes 30 a minute from a page, then answers it 429; another page still gets through", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 32; i++) codes.push((await post({ ...report, client: "page-a", message: "n" + i })).status);
    expect(codes.slice(0, 30).every(c => c === 200)).toBe(true);
    expect(codes.slice(30)).toEqual([429, 429]);
    expect((await post({ ...report, client: "page-b", message: "from b" })).status).toBe(200);
  });

  it("answers a body too big with the 413 itself, sent before the request is cut", async () => {
    // no content-length: the body streams in, and the limit is met while reading it
    const r = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const q = http.request({ host: "127.0.0.1", port, path: "/api/client-error", method: "POST", headers: { host: `localhost:${port}`, "content-type": "application/json", "transfer-encoding": "chunked" } }, res => {
        let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, text: t }));
      });
      q.on("error", reject);
      q.write("{\"message\":\"" + "x".repeat(4096));
      q.write("x".repeat(6000));
      setTimeout(() => q.end("\"}"), 50);
    });
    expect(r.status).toBe(413);
    expect(JSON.parse(r.text)).toEqual({ ok: false, error: "too big" });
  });
});
