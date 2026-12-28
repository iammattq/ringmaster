// T1085: one press approves. With keys saved, and with a cut-over set, the board takes every approval at once, from the
// laptop's page, the phone's page and the iPhone app: no 428, nothing to sign, no key file read. What it still refuses, it does.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeOf } from "../board/src/passkey";
import { newCode } from "../core/board/devices.mjs";
import { BOARD, passkey } from "./helpers/passkey";

const TS = new URL(BOARD).host, HEAD = "0123456789abcdef0123456789abcdef01234567";
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const card = { id: "T9", text: "Fix the rim" };
const QUEUE = {
  decide: [
    { id: "D-T1m", title: "Merge T1?", q: "It passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t1-x", head: HEAD },
    { id: "D-T2q", title: "Which colour?", q: "Two would do.", rec: "Blue", options: ["Blue", "Red"] },
    { id: "D-T9worker", title: "Who builds it?", q: "Either could.", options: ["Codex builds it [worker: codex]", "Wait"] },
    { id: "D-T3s", title: "A safety point", q: "Is it real?", options: ["Require a fix", "Dismiss the finding"] },
    { id: "D-T4rounds3", title: "Three rounds", q: "What next?", options: ["Merge with the gaps", "One more round", "Stop"] },
    { id: "D-T5r", title: "The review", q: "Gaps.", options: ["Send it back: the rim", "Merge as is, gaps listed", "Stop"] },
    { id: "D-floor", title: "Go past the floor?", q: "12% is left.", options: ["Yes, this once", "Not now"] },
    { id: "D-T8rev", title: "Who reviews T8?", q: "Codex is the usual one.", options: ["Codex reviews it", "Neither"] },
    { id: "D-rule", title: "Change the rule?", q: "New words.", options: ["Merge", "Hold"], rule: "R4" },
  ],
  look: [{ id: "L-T6", title: "T6", branch: "feature/t6-x", verifiedAt: HEAD }],
  run: [{ id: "perm-eng1-5", title: "eng1 asks: rm x", options: ["Allow", "Deny"], auto: "permission" }],
};
const APPROVALS = { "D-T1m": "Merge", "L-T6": "Good", "D-T9worker": "Codex builds it [worker: codex]", "perm-eng1-5": "Allow", "D-rule": "Merge", "D-T8rev": "Codex reviews it", "D-floor": "Yes, this once", "D-T3s": "Dismiss the finding", "D-T4rounds3": "One more round", "D-T5r": "Merge as is, gaps listed" };

let dir: string, repo: string, keyed: string, child: ChildProcess, port: number, from: Record<string, Record<string, string>>;
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const rows = (f = "answer-presses.jsonl") => { try { return fs.readFileSync(data(f), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
const answers = () => { try { return JSON.parse(fs.readFileSync(data("decisions-answers.json"), "utf8")); } catch { return {}; } };
const ask = (method: string, at: string, headers: Record<string, string>, body?: unknown) => new Promise<{ status: number; json: any; cookie: string }>((resolve, reject) => {
  const r = http.request({ host: "127.0.0.1", port, path: `/api/${at}${at.includes("?") ? "&" : "?"}project=proj`, method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers } }, res => {
    let t = ""; res.on("data", d => t += d); res.on("end", () => { let json = null; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json, cookie: String(res.headers["set-cookie"]?.[0] ?? "").split(";")[0]! }); });
  });
  r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
});
const revs = async () => (await ask("GET", "state", from.laptop!)).json.cardRevs;
const press = (body: object, who = "laptop") => ask("POST", "action", from[who]!, body);
/** An answer as the page sends it: with the revision it shows now. */
const answer = async (id: string, text: string, who?: string) => press({ kind: "answer", id, text, rev: (await revs())[id] }, who);
/** The laptop's and the phone's keys saved, the cut-over long past. */
const register = (cutover: object = { [repo]: "2020-01-01T00:00:00Z" }) => { put(keyed, { keys: [passkey("ES256", from.laptop!.origin).entry, passkey("ES256", BOARD).entry], cutover }); fs.chmodSync(keyed, 0o644); };

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1085-"))); repo = `${dir}/proj`; keyed = `${dir}/etc/press-keys.json`;
  fs.mkdirSync(`${dir}/etc`, { mode: 0o755 });
  put(data("config.json"), { name: "proj" }); put(data("decisions.json"), QUEUE); put(data("next.json"), [card]);
  put(`${dir}/machine.json`, { designer: "Sam", projects: [repo], remoteHost: TS });
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
  Object.assign(env, { RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_BOARD_DIST: `${dir}/dist`, RINGMASTER_NOTIFY: "off" });
  port = await new Promise((resolve, reject) => {
    child = spawn("node", [path.join(__dirname, "helpers/keyed-board.mjs"), keyed], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) resolve(Number(m[1])); });
    child.on("exit", code => reject(new Error(`board exited ${code}: ${out}`)));
  });
  const passed = { host: TS, "user-agent": "Ringmaster/1", "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https" }, code = () => newCode(`${dir}/state/.devices`);
  const phone = await ask("POST", "pair", { ...passed, origin: BOARD }, { code: code() }), app = await ask("POST", "pair", passed, { code: code(), app: true });
  from = { laptop: { host: `localhost:${port}`, origin: `http://localhost:${port}` }, phone: { ...passed, origin: BOARD, cookie: phone.cookie }, app: { ...passed, "x-board-app": app.json.token } };
});
afterEach(async () => { await new Promise(r => { child.once("exit", r); child.kill(); }); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

describe("each kind of approval is taken by one press, with keys saved", () => {
  it.each(["laptop", "phone", "app"])("from the %s", async (who) => {
    register();
    for (const [id, text] of Object.entries(APPROVALS)) {
      const r = await answer(id, text, who);
      expect([id, r.status, r.json?.error, r.json?.sign]).toEqual([id, 200, undefined, undefined]);
    }
    expect(answers()).toEqual(APPROVALS);
    expect((await press({ kind: "task", text: "New thing", agent: "codex" }, who)).status).toBe(200);
    // each answer has its rows as before, and no signature or reason in them, nor in its bell line
    expect(rows().filter((r: any) => r.status === "accepted").flatMap((r: any) => r.ids)).toEqual(Object.keys(APPROVALS));
    for (const r of [...rows(), ...rows("bell.jsonl")]) for (const k of ["signed", "unsigned", "lines"]) expect(r).not.toHaveProperty(k);
  });
  it("several at once, from the app as the build before T1087 sends its tray", async () => {
    register();
    const now = await revs(), two = ["D-T1m", "L-T6"].map(id => ({ id, text: (APPROVALS as any)[id], rev: now[id] }));
    expect((await press({ kind: "answers", answers: two, tray: true }, "app")).status).toBe(200);
    expect(answers()).toEqual({ "D-T1m": "Merge", "L-T6": "Good" });
  });
  it("whatever the key file is, and whatever an older page still sends with it", async () => {
    register(); fs.chmodSync(keyed, 0o666);
    expect((await answer("D-T1m", "Merge")).status).toBe(200);
    fs.rmSync(keyed);
    expect((await press({ kind: "answer", id: "L-T6", text: "Good", rev: (await revs())["L-T6"], unsigned: "cancelled", signed: { payload: "{}" } })).status).toBe(200);
    expect(JSON.stringify(rows())).not.toMatch(/signed|payload/);
  });
});

it("an app built before T1087 hears that no press needs a key, whatever it asks", async () => {
  register();
  for (const who of ["app", "laptop"]) for (const body of [{ kind: "answer", id: "D-T1m", text: "Merge" }, { kind: "task", text: "x", agent: "codex" }])
    expect(await ask("POST", "touch", from[who]!, body)).toMatchObject({ status: 200, json: { ok: true, touch: false } });
  expect([answers(), rows()]).toEqual([{}, []]);
  expect((await ask("GET", "press-keys", from.app!)).json).toMatchObject({ state: "ok", open: [] });
  expect((await ask("POST", "press-keys", from.app!, { id: "a", name: "iPhone app", alg: -7, publicKey: "AAAA" })).status).toBe(403);
});

describe("what a press is still refused for", () => {
  it("there is no confirm any more", async () => {
    register();
    expect((await press({ kind: "confirm", items: ["x"] })).status).toBe(400);
    expect(rows()).toEqual([]);
  });
  it("an approval of a question that changed since it was shown; one that approves nothing goes", async () => {
    const was = await revs(), sent = (id: string) => ({ kind: "answer", id, text: (APPROVALS as any)[id], rev: was[id] }), refused = { status: 400, json: { error: "The question has changed since this page showed it: read it again, then answer" } };
    // its words, its commit, a look's commit or picture, what a prompt runs, and a go past a worker's allowance or a reviewer by name, which nothing on the question says it is (T1086)
    for (const [id, over] of [["D-T1m", { q: "One finding is left open." }], ["D-T1m", { head: "f".repeat(10) }], ["L-T6", { verifiedAt: "f".repeat(10) }], ["L-T6", { screenshot: "/tmp/other.png" }], ["perm-eng1-5", { commands: ["rm y"] }], ["D-floor", { q: "2% is left." }], ["D-T8rev", { q: "Codex has read it twice." }]] as const) {
      put(data("decisions.json"), Object.fromEntries(Object.entries(QUEUE).map(([k, l]) => [k, l.map(x => (x.id === id ? { ...x, ...over } : x))])));
      for (const who of ["laptop", "phone", "app"]) expect([id, over, await press(sent(id), who)]).toMatchObject([id, over, refused]);
      // all it was sent with stays too
      expect(await press({ kind: "answers", answers: [{ id: "D-T2q", text: "Blue" }, sent(id)] })).toMatchObject(refused);
      expect((await press({ kind: "answer", id: "D-T1m", text: "Hold", rev: was["D-T1m"] })).status).toBe(200);
      for (const [no, text] of [["D-floor", "Not now"], ["D-T8rev", "Neither"]] as const) for (const who of ["laptop", "phone", "app"]) expect([id, no, who, (await press({ kind: "answer", id: no, text, rev: was[no] }, who)).status]).toEqual([id, no, who, 200]);
      fs.rmSync(data("decisions-answers.json"));
      expect((await answer(id, sent(id).text)).status).toBe(200);
      fs.rmSync(data("decisions-answers.json"));
    }
  });
  it("what a question replaces, or sends back, changed since it was shown", async () => {
    const back = { id: "D-T5s", title: "The review", q: "Gaps.", options: ["Send it back: the rim", "Stop"], sendBack: "T5", supersedes: "D-T5r" };
    const show = (over: object, r: object = {}) => put(data("decisions.json"), { ...QUEUE, decide: [...QUEUE.decide.map(d => (d.id === "D-T5r" ? { ...d, ...r } : d)), { ...back, ...over }] });
    show({}, { supersedes: "D-T5q" });
    const sent = { kind: "answer", id: "D-T5s", text: "Send it back: the rim", rev: (await revs())["D-T5s"] };
    for (const [over, r] of [[{ sendBack: "T6" }, { supersedes: "D-T5q" }], [{ supersedes: "D-T3s" }, { supersedes: "D-T5q" }], [{}, { supersedes: "D-T3s" }]] as object[][]) {
      show(over!, r);
      expect(await press(sent)).toMatchObject({ status: 400, json: { error: expect.stringContaining("has changed") } });
    }
    show({}, { supersedes: "D-T5q" });
    expect((await press(sent)).status).toBe(200);
  });
  it("an approval from the app that doesn't say which wording it showed", async () => {
    const bare = { kind: "answer", id: "D-T1m", text: "Merge" };
    expect((await press(bare, "app")).status).toBe(400);
    expect((await press({ ...bare, text: "Hold" }, "app")).status).toBe(200);
    expect((await press(bare)).status).toBe(200);
  });
  it("one on a question that is gone, and one sent twice is applied once", async () => {
    const sent = { kind: "answer", id: "D-T1m", text: "Merge", rev: (await revs())["D-T1m"] };
    const twice = () => ask("POST", "action", { ...from.laptop!, "x-board-press": "0a1b2c3d-0000-4000-8000-000000000001" }, sent);
    expect([(await twice()).status, (await twice()).status]).toEqual([200, 200]);
    expect(rows().filter((r: any) => r.status === "accepted")).toHaveLength(1);
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    expect((await press(sent)).status).toBe(400);
  });
});

it("a new key is shown on /keys with the command that saves it, and counts for nothing until then", async () => {
  const { id, name, alg, publicKey } = passkey("ES256", from.laptop!.origin).entry, origin = from.laptop!.origin!;
  const offer = (body: object, headers = from.laptop!) => ask("POST", "press-keys", headers, body), shown = async (save: string) => (await ask("GET", `press-keys?save=${encodeURIComponent(save)}`, from.laptop!)).json;
  const got = await offer({ id, name, alg, publicKey, origin: "https://evil.example", kind: "app", board: BOARD });
  // its code is worked out from the key alone, the same on the page that made it, and only a ticked one is in the command
  const code = await codeOf({ id: id!, publicKey });
  expect(got.json).toEqual({ ok: true, state: "none", keys: [], waiting: [{ id, name, origin, code }] });
  expect((await shown("0000 0000 0000 0000")).command).toBeUndefined();
  // it can't be swapped for another under its id, nor pushed out by more
  expect((await offer({ id, name, alg, publicKey: passkey("ES256", origin).entry.publicKey })).status).toBe(400);
  const more = async () => { const e = passkey("ES256", origin).entry; return (await offer({ id: e.id, name: "Mine", alg: e.alg, publicKey: e.publicKey })).status; };
  for (const status of [200, 200, 200, 200, 400]) expect(await more()).toBe(status);
  const { command, waiting } = await shown(code);
  expect(waiting.length).toBe(5);
  put(keyed, /<<'EOF'[^\n]*\n([\s\S]*)\nEOF/.exec(command)![1]!); fs.chmodSync(keyed, 0o644);
  expect(JSON.parse(fs.readFileSync(keyed, "utf8")).keys).toEqual([{ id, name, origin, alg, publicKey }]);
  expect(await shown("")).toMatchObject({ state: "ok", keys: [{ id, name, origin, code }] });
  for (const bad of [{ name: "x'\nEOF" }, { publicKey: "AAAA" }, { alg: -257 }, { id: "a b" }]) expect((await offer({ id, name, alg, publicKey, ...bad })).status, JSON.stringify(bad)).toBe(400);
  expect((await offer({ id, name, alg, publicKey }, { ...from.laptop!, origin: "https://evil.example" })).status).toBe(403);
});
