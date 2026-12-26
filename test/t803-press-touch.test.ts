// T803: the board asks for a touch on a press that approves something, takes it signed, and keeps the signature.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { touchLines } from "../core/board/press-touch.mjs";
import { pressNotes } from "../core/press-check.mjs";
import { cardHash, pressKeys, questionHash, signedPress } from "../core/press-sign.mjs";
import { codeOf } from "../board/src/passkey";
import { passkey } from "./helpers/passkey";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const card = { id: "T9", text: "Fix the rim" };
const QUEUE = {
  decide: [
    { id: "D-T1m", title: "Merge T1?", q: "It passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t1-x", head: HEAD },
    { id: "D-T2q", title: "Which colour?", q: "Two would do.", rec: "Blue", options: ["Blue", "Red"] },
    { id: "D-T9worker", title: "Who builds it?", q: "Either could.", options: ["Codex builds it [worker: codex]", "Wait"] },
    { id: "D-T3s", title: "A safety point", q: "Is it real?", options: ["Require a fix", "Dismiss the finding"] },
    { id: "D-T4rounds3", title: "Three rounds", q: "What next?", options: ["Merge with the gaps", "One more round", "Stop"] },
    { id: "D-T5r", title: "The review", q: "Gaps.", options: ["Send it back: the rim", "Merge as is, gaps listed", "Stop"] },
    { id: "D-floor", title: "Go past the floor?", q: "12% is left.", touch: "allowance", options: ["Yes, this once", "Not now"] },
    { id: "D-T8rev", title: "Who reviews T8?", q: "Codex is the usual one.", touch: "reviewer", options: ["Codex reviews it", "Neither"] },
    { id: "D-rule", title: "Change the rule?", q: "New words.", options: ["Merge", "Hold"], rule: "R4" },
  ],
  look: [
    { id: "L-T6", title: "T6", branch: "feature/t6-x", verifiedAt: HEAD },
    { id: "L-T7", title: "T7", what: "Only to see" },
  ],
  run: [
    { id: "perm-eng1-5", title: "eng1 asks: rm x", options: ["Allow", "Deny"], auto: "permission" },
    { id: "R-1", title: "Plug it in" },
  ],
};

describe("which presses need a touch", () => {
  const lines = (id: string, words: string) => touchLines(os.tmpdir(), QUEUE, [{ id, words }], (d: string) => (d === "D-T9worker" ? card : null));
  it.each([["D-T1m", "Merge"], ["D-T1m", "Merge: nice"], ["D-T9worker", "Codex builds it [worker: codex]"], ["D-T3s", "Dismiss the finding"], ["D-T4rounds3", "One more round"], ["D-T4rounds3", "Merge with the gaps"],
    ["D-T5r", "Send it back: the rim"], ["D-T5r", "Merge as is, gaps listed"], ["D-floor", "Yes, this once"], ["D-rule", "Merge"], ["D-T8rev", "Codex reviews it"], ["L-T6", "Good"], ["perm-eng1-5", "Allow"],
    ["D-T5r", "Merge  as\nis"], ["D-T4rounds3", "One  more round"], ["D-T5r", "Send\tit back"], ["perm-eng1-5", " Allow"]])("%s: %s does", (id, words) => {
    expect(lines(id, words)).toMatchObject([{ id, words }]);
  });
  it.each([["D-T1m", "Hold"], ["D-T1m", "Is it tested?"], ["D-T2q", "Blue"], ["D-T9worker", "Wait"], ["D-T3s", "Require a fix"], ["D-T4rounds3", "Stop"], ["D-floor", "Not now"], ["D-rule", "Hold"],
    ["L-T6", "Needs work: the rim"], ["L-T7", "Good"], ["perm-eng1-5", "Deny"], ["R-1", "Done"], ["D-T8rev", "Neither"], ["D-T8rev", "Hold"], ["D-T8rev", "Which is quicker?"], ["D-gone", "Merge"], ["D-T1m", ""]])("%s: %s doesn't", (id, words) => {
    expect(lines(id, words)).toEqual([]);
  });
  it("signs the branch and commit, and the card a pick is for", () => {
    expect(lines("D-T1m", "Merge")).toEqual([{ id: "D-T1m", title: "Merge T1?", words: "Merge", question: questionHash(QUEUE.decide[0]), branch: "feature/t1-x", head: HEAD }]);
    expect(lines("D-T9worker", "Codex builds it [worker: codex]")[0].card).toBe(cardHash(card));
  });
});

describe("the board's server", () => {
  let dir: string, repo: string, child: ChildProcess, port: number, origin: string, key: ReturnType<typeof passkey>, keyed: string;
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const rows = (f: string) => { try { return fs.readFileSync(data(f), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  const answers = () => { try { return JSON.parse(fs.readFileSync(data("decisions-answers.json"), "utf8")); } catch { return {}; } };
  const post = (body: object, from = origin, at = "/api/action") => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: at + "?project=proj", method: "POST", headers: { host: `localhost:${port}`, origin: from, "content-type": "application/json" } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject); r.end(JSON.stringify(body));
  });
  const revs = async () => (await fetch(`http://localhost:${port}/api/state?project=proj`).then(r => r.json())).cardRevs;
  /** A press as the page sends it: with the revision of each question it shows now, unless the test gives one. */
  const send = async (body: any, from?: string, at?: string) => {
    const now = body.kind?.startsWith("answer") ? await revs() : {}, seen = (x: any) => ({ rev: now[x.id], ...x });
    return post(body.kind === "answer" ? seen(body) : body.kind === "answers" ? { ...body, answers: body.answers.map(seen) } : body, from, at);
  };
  const register = (cutover = {}, over = {}) => { put(keyed, { keys: [{ ...key.entry, ...over }], cutover }); fs.chmodSync(keyed, 0o644); };
  const merge = { kind: "answer", id: "D-T1m", text: "Merge" };
  const past = () => ({ [repo]: "2020-01-01T00:00:00Z" });
  beforeEach(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t803b-"))); repo = dir + "/proj"; keyed = dir + "/etc/press-keys.json";
    fs.mkdirSync(dir + "/etc", { mode: 0o755 });
    put(data("config.json"), { name: "proj" }); put(data("decisions.json"), QUEUE); put(data("next.json"), [card]);
    put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    Object.assign(env, { RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_DIST: dir + "/dist" });
    port = await new Promise((resolve, reject) => {
      child = spawn("node", [path.join(__dirname, "helpers/keyed-board.mjs"), keyed], { env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) resolve(Number(m[1])); });
      child.on("exit", code => reject(new Error(`board exited ${code}: ${out}`)));
    });
    origin = `http://localhost:${port}`;
    key = passkey("ES256", origin);
  });
  afterEach(async () => { await new Promise(r => { child.once("exit", r); child.kill(); }); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

  it("no keys registered: every press is taken as it always was", async () => {
    expect((await send(merge)).status).toBe(200);
    expect(answers()).toEqual({ "D-T1m": "Merge" });
    expect(rows("answer-presses.jsonl")[0]).not.toHaveProperty("unsigned");
  });
  it("asks for a touch with nothing done, then takes the signed press and keeps its signature, once", async () => {
    register();
    const asked = await send(merge);
    expect(asked.status).toBe(428);
    expect(asked.json.sign).toMatchObject({ rpId: "localhost", allow: [key.entry.id] });
    expect(answers()).toEqual({});
    expect(rows("answer-presses.jsonl")).toEqual([]);
    const signed = key.sign(asked.json.sign.payload);
    expect((await send({ ...merge, signed })).status).toBe(200);
    expect(answers()).toEqual({ "D-T1m": "Merge" });
    expect(rows("answer-presses.jsonl")).toMatchObject([{ status: "received", signed }, { status: "accepted" }]);
    expect(rows("bell.jsonl").at(-1)).toMatchObject({ kind: "answer", id: "D-T1m", signed });
    const keys = pressKeys({ file: keyed, owner: process.getuid!() });
    expect(signedPress({ project: repo, data: path.dirname(data("x")) }, { id: "D-T1m", words: "Merge", item: QUEUE.decide[0], branch: "feature/t1-x", head: HEAD }, keys).ok).toBe(true);
    // the same signature again
    expect((await send({ ...merge, signed })).status).toBe(428);
  });
  it("a touch for one press doesn't pass for another, nor another key's", async () => {
    register();
    const { payload } = (await send(merge)).json.sign;
    expect((await send({ kind: "answer", id: "L-T6", text: "Good", signed: key.sign(payload) })).status).toBe(428);
    expect((await send({ ...merge, text: "Merge: and T2", signed: key.sign(payload) })).status).toBe(428);
    expect((await send({ ...merge, signed: passkey("ES256", origin).sign(payload) })).status).toBe(428);
    const old = JSON.stringify({ ...JSON.parse(payload), at: "2026-01-01T00:00:00Z" });
    expect((await send({ ...merge, signed: key.sign(old) })).status).toBe(428);
    expect(answers()).toEqual({});
  });
  it("one touch covers a Submit's answers; what approves nothing never asks", async () => {
    register(past());
    expect((await send({ kind: "answer", id: "D-T1m", text: "Hold" })).status).toBe(200);
    const pair = { kind: "answers", answers: [{ id: "L-T6", text: "Good" }, { id: "D-T1m", text: "Merge" }] };
    const { sign } = (await send(pair)).json;
    expect(JSON.parse(sign.payload).items.map((i: any) => i.id)).toEqual(["L-T6", "D-T1m"]);
    expect((await send({ ...pair, signed: key.sign(sign.payload) })).status).toBe(200);
    expect((await send({ kind: "todo", text: "Later" })).status).toBe(200);
  });
  it("without a touch: taken and noted in the trial, refused after the cut-over", async () => {
    register();
    expect((await send({ ...merge, unsigned: "cancelled" })).status).toBe(200);
    expect(rows("answer-presses.jsonl")[0]).toMatchObject({ status: "received", unsigned: "cancelled" });
    register(past());
    const no = await send({ ...merge, text: "Merge: again", unsigned: "cancelled" });
    expect(no).toMatchObject({ status: 400, json: { ok: false, error: expect.stringContaining("needs a touch") } });
    expect(answers()).toEqual({ "D-T1m": "Merge" });
    expect((await send({ ...merge, unsigned: "whatever" })).status).toBe(428);
  });
  it("a question that changed since the page showed it isn't signed", async () => {
    register(past());
    // one with no revision can't say what was read
    for (const rev of [`.${"a".repeat(16)}.${"b".repeat(64)}`, undefined]) expect(await post({ ...merge, rev })).toMatchObject({ status: 400, json: { error: expect.stringContaining("has changed") } });
    expect((await post({ kind: "answer", id: "D-T1m", text: "Hold" })).status).toBe(200);
  });
  it("the tray's send with one that changed is refused whole in the trial, touch or not, where a single press goes (T1011)", async () => {
    register();
    const was = await revs(), two = [{ id: "D-T1m", text: "Merge", rev: was["D-T1m"] }, { id: "L-T6", text: "Good", rev: was["L-T6"] }], sent = { kind: "answers", answers: two, tray: true };
    const signed = key.sign((await post(sent)).json.sign.payload);
    // its words changed; or it names no branch any more, so Merge approves nothing; or it is gone
    for (const first of [{ ...QUEUE.decide[0], q: "One finding is left open." }, { ...QUEUE.decide[0], branch: undefined, head: undefined }, null]) {
      put(data("decisions.json"), { ...QUEUE, decide: [...(first ? [first] : []), ...QUEUE.decide.slice(1)] });
      for (const more of [{}, { signed }, { unsigned: "cancelled" }]) expect(await post({ ...sent, ...more })).toMatchObject({ status: 400, json: { error: expect.stringContaining("has changed") } });
    }
    expect(answers()).toEqual({});
    expect((await post({ ...sent, answers: [two[1]] })).status).toBe(428);
    put(data("decisions.json"), { ...QUEUE, decide: [{ ...QUEUE.decide[0], q: "One finding is left open." }, ...QUEUE.decide.slice(1)] });
    expect((await post({ kind: "answer", ...two[0] })).status).toBe(200);
  });
  it("a look, a prompt or a commit that changed since the page showed it isn't signed", async () => {
    register(past());
    const was = await revs(), good = { kind: "answer", id: "L-T6", text: "Good" }, allow = { kind: "answer", id: "perm-eng1-5", text: "Allow" };
    for (const a of [merge, good, allow]) expect((await send({ ...a, rev: was[a.id] })).status, a.id).toBe(428);
    const newer = "f".repeat(10);
    put(data("decisions.json"), { decide: [{ ...QUEUE.decide[0], head: newer }, ...QUEUE.decide.slice(1)], look: [{ ...QUEUE.look[0], verifiedAt: newer }], run: [{ ...QUEUE.run[0], commands: ["rm y"] }] });
    for (const a of [merge, good, allow]) expect(await send({ ...a, rev: was[a.id] }), a.id).toMatchObject({ status: 400, json: { error: expect.stringContaining("has changed") } });
    const now = await revs();
    for (const a of [merge, good, allow]) expect((await send({ ...a, rev: now[a.id] })).status, a.id).toBe(428);
  });
  it("what a question replaces, or sends back, changed since the page showed it: not signed", async () => {
    register(past());
    const back = { id: "D-T5s", title: "The review", q: "Gaps.", options: ["Send it back: the rim", "Stop"], sendBack: "T5", supersedes: "D-T5r" }, press = { kind: "answer", id: "D-T5s", text: "Send it back: the rim" };
    const show = (over: object, r: object = {}) => put(data("decisions.json"), { ...QUEUE, decide: [...QUEUE.decide.map(d => (d.id === "D-T5r" ? { ...d, ...r } : d)), { ...back, ...over }] });
    show({}, { supersedes: "D-T5q" });
    const rev = (await revs())["D-T5s"], ok = await send({ ...press, rev });
    expect(ok.status).toBe(428);
    expect(JSON.parse(ok.json.sign.payload).items).toMatchObject([{ id: "D-T5s", supersedes: ["D-T5q", "D-T5r"] }]); // all it replaces
    // the last: the question it names, moved to stand for another
    for (const [over, r] of [[{ sendBack: "T6" }, { supersedes: "D-T5q" }], [{ supersedes: "D-T3s" }, { supersedes: "D-T5q" }], [{}, { supersedes: "D-T3s" }]] as object[][]) {
      show(over!, r);
      expect(await send({ ...press, rev })).toMatchObject({ status: 400, json: { error: expect.stringContaining("has changed") } });
    }
  });
  it("a signed press the record can't keep does nothing", async () => {
    register();
    const task = { kind: "task", text: "New thing", agent: "codex" }, a = (await send(merge)).json.sign, b = (await send(task)).json.sign;
    fs.writeFileSync(data("answer-presses.jsonl"), ""); fs.chmodSync(data("answer-presses.jsonl"), 0o444);
    expect(await send({ ...merge, signed: key.sign(a.payload) })).toMatchObject({ status: 400, json: { error: expect.stringContaining("couldn't record this approval") } });
    expect((await send({ ...task, signed: key.sign(b.payload) })).status).toBeGreaterThanOrEqual(400);
    expect(answers()).toEqual({});
    expect(JSON.parse(fs.readFileSync(data("next.json"), "utf8")).length).toBe(1);
    fs.chmodSync(data("answer-presses.jsonl"), 0o644);
    expect((await send({ ...merge, signed: key.sign(a.payload) })).status).toBe(200);
  });
  it("an address with no key: taken in the trial, and told where to go after it", async () => {
    register({}, { origin: "http://localhost:1" });
    expect((await send(merge)).status).toBe(200);
    register(past(), { origin: "http://localhost:1" });
    expect(await send(merge)).toMatchObject({ status: 400, json: { error: expect.stringContaining("http://localhost:1") } });
  });
  it("a key file others can write refuses every approval, and nothing else", async () => {
    register(); fs.chmodSync(keyed, 0o666);
    expect(await send(merge)).toMatchObject({ status: 400, json: { error: expect.stringContaining("can be written by others") } });
    expect((await send({ kind: "answer", id: "D-T2q", text: "Blue" })).status).toBe(200);
  });
  it("/api/touch only says whether a press needs one", async () => {
    expect((await send(merge, origin, "/api/touch")).json).toEqual({ ok: true, touch: false });
    register();
    expect((await send(merge, origin, "/api/touch")).json).toEqual({ ok: true, touch: true });
    expect((await send({ ...merge, text: "Hold" }, origin, "/api/touch")).json).toEqual({ ok: true, touch: false });
    expect(answers()).toEqual({});
  });
  it("a new key is shown with the command that saves it, and counts for nothing until then", async () => {
    const { id, name, alg, publicKey } = key.entry;
    const got = await send({ id, name, alg, publicKey, origin: "https://evil.example" }, origin, "/api/press-keys");
    expect(got.json).toMatchObject({ ok: true, state: "none", keys: [], waiting: [{ id, origin }] });
    // its code is worked out from the key alone, the same on the page that made it, and only a ticked one is in the command
    const code = got.json.waiting[0].code, shown = async (save: string) => fetch(`http://localhost:${port}/api/press-keys?project=proj&save=${encodeURIComponent(save)}`).then(r => r.json());
    expect(code).toBe(await codeOf({ id: id!, publicKey }));
    expect(got.json.command).toBeUndefined();
    expect((await shown("0000 0000 0000 0000")).command).toBeUndefined();
    // it can't be swapped for another under its id, nor pushed out by more
    expect((await send({ id, name, alg, publicKey: passkey("ES256", origin).entry.publicKey }, origin, "/api/press-keys")).status).toBe(400);
    const more = async () => { const e = passkey("ES256", origin).entry; return (await send({ id: e.id, name: "Mine", alg: e.alg, publicKey: e.publicKey }, origin, "/api/press-keys")).status; };
    for (const status of [200, 200, 200, 200, 400]) expect(await more()).toBe(status);
    const { command, waiting } = await shown(code);
    expect(waiting.length).toBe(5);
    expect((await send(merge)).status).toBe(200);
    put(keyed, JSON.parse(/<<'EOF'[^\n]*\n([\s\S]*)\nEOF/.exec(command)![1]!)); fs.chmodSync(keyed, 0o644);
    expect(JSON.parse(fs.readFileSync(keyed, "utf8")).keys).toMatchObject([{ id, publicKey }]);
    expect((await send(merge)).status).toBe(428);
    for (const bad of [{ name: "x'\nEOF" }, { publicKey: "AAAA" }, { alg: -257 }, { id: "a b" }])
      expect((await send({ id, name, alg, publicKey, ...bad }, origin, "/api/press-keys")).status, JSON.stringify(bad)).toBe(400);
    expect((await send({ id, name, alg, publicKey }, "https://evil.example", "/api/press-keys")).status).toBe(403);
  });
  it("a look whose picture was swapped since the page showed it isn't signed", async () => {
    register(past());
    const good = { kind: "answer", id: "L-T6", text: "Good", rev: (await revs())["L-T6"] };
    expect((await send(good)).status).toBe(428);
    put(data("decisions.json"), { ...QUEUE, look: [{ ...QUEUE.look[0], screenshot: "/tmp/other.png" }, QUEUE.look[1]] });
    expect(await send(good)).toMatchObject({ status: 400, json: { error: expect.stringContaining("has changed") } });
  });
  it("a new card with a worker is signed; one with none isn't", async () => {
    register(past());
    expect((await send({ kind: "task", text: "Plain" })).status).toBe(200);
    const task = { kind: "task", text: "New thing", agent: "codex" };
    const { sign } = (await send(task)).json;
    expect(JSON.parse(sign.payload).items).toMatchObject([{ task: true, words: "New thing", pick: { agent: "codex" } }]);
    expect((await send({ ...task, signed: key.sign(sign.payload) })).status).toBe(200);
    const keys = pressKeys({ file: keyed, owner: process.getuid!() });
    expect(signedPress({ project: repo, data: path.dirname(data("x")) }, { task: { text: "New thing", pick: { agent: "codex" } } }, keys).ok).toBe(true);
  });

  describe("approvals given without a touch, confirmed with one (/keys)", () => {
    const open = async () => (await fetch(`http://localhost:${port}/api/press-keys?project=proj`).then(r => r.json())).open;
    const state = async () => (await fetch(`http://localhost:${port}/api/state?project=proj`).then(r => r.json()));
    const confirm = (items: string[], more = {}) => send({ kind: "confirm", items, ...more });
    /** The last press's row as it is when it came from the designer's open page: with what it approved (board/e2e/t803.mjs
     *  has that from a real page; these presses have no page behind them). */
    const fromPage = (lines: object[]) => {
      const all = rows("answer-presses.jsonl"), last = all.findLast((r: any) => r.status === "received");
      expect(last.unsigned).toBe("cancelled"); expect(last).not.toHaveProperty("lines");
      last.lines = lines;
      fs.writeFileSync(data("answer-presses.jsonl"), all.map(r => JSON.stringify(r) + "\n").join(""));
    };
    const picked = { id: "T20", text: "Move the dock", agent: "codex", agentBy: "designer" };
    beforeEach(() => { put(data("decisions-answers.json"), { "D-T1m": "Merge", "D-T2q": "Blue", "L-T6": "Good", "D-gone": "Merge" }); put(data("next.json"), [card, picked, { id: "T21", text: "The PM's own pick", agent: "codex" }]); });

    it("lists what approves something and isn't signed, and one touch signs the ones chosen", async () => {
      register(past());
      const list = await open();
      expect(list).toMatchObject([
        { id: "D-T1m", title: "Merge T1?", q: "It passed.", words: "Merge", branch: `feature/t1-x at ${HEAD.slice(0, 10)}`, pressed: false }, { id: "L-T6", words: "Good", pressed: false },
        { id: "T20", title: "T20 Move the dock", words: "Worker: codex", pressed: false },
      ]);
      expect((await state()).unsignedOpen).toBe(3);
      const items = [list[0].key, list[2].key], { status, json } = await confirm(items);
      expect(status).toBe(428);
      expect(json.sign.trial).toBe(false);
      expect((await open()).length).toBe(3); // nothing done yet
      expect((await confirm(items, { signed: key.sign(json.sign.payload) })).status).toBe(200);
      expect((await open()).map((x: any) => x.id)).toEqual(["L-T6"]);
      expect((await state()).unsignedOpen).toBe(1);
      const bell = rows("bell.jsonl").at(-1);
      expect(bell).toMatchObject({ kind: "confirm", text: "D-T1m, a card's worker" });
      const keys = pressKeys({ file: keyed, owner: process.getuid!() }), home = { project: repo, data: path.dirname(data("x")) };
      expect(signedPress(home, { id: "D-T1m", words: "Merge", item: QUEUE.decide[0], branch: "feature/t1-x", head: HEAD }, keys).ok).toBe(true);
      expect(signedPress(home, { task: { text: picked.text, pick: { agent: "codex" } } }, keys).ok).toBe(true);
      // its bell line is the designer's only with that touch behind it, in the trial and with no keys too
      const notes = (b: object, k = keys) => pressNotes([b], { home: { ...home, state: dir + "/state" }, queue: {}, keys: k })[0];
      expect(notes(bell)).toBe("");
      expect(notes({ ...bell, text: "D-T1m, L-T6" })).toBe("other items were signed");
      expect(notes({ ...bell, press: undefined })).toBe("the board has no such press");
      expect(notes({ ...bell, press: "made-up" })).toBe("the board has no such press");
      expect(notes(bell, { state: "none" })).toBe("no keys are registered");
      const row = rows("answer-presses.jsonl").find((r: any) => r.press === bell.press);
      fs.appendFileSync(data("answer-presses.jsonl"), JSON.stringify({ ...row, press: "again" }) + "\n" + JSON.stringify({ ...row, press: "bare", signed: undefined }) + "\n");
      expect(notes({ ...bell, press: "again" })).toBe("its one-time number was used before");
      expect(notes({ ...bell, press: "bare" })).toBe("it isn't signed");
    });
    it("never goes without a touch, in the trial either", async () => {
      register();
      const [first] = await open();
      expect((await state()).unsignedOpen).toBeUndefined(); // before the cut-over nothing is refused, so the board says nothing
      const r = await confirm([first.key], { unsigned: "cancelled" });
      expect(r.status).toBe(400);
      expect(rows("answer-presses.jsonl")).toEqual([]);
      fs.rmSync(keyed);
      expect((await confirm([first.key])).status).toBe(400);
      expect(rows("answer-presses.jsonl")).toEqual([]);
    });
    it("a list that has changed since the page showed it signs nothing", async () => {
      register();
      const list = await open(), items = [list[0].key, list[1].key], { sign } = (await confirm(items)).json;
      put(data("decisions.json"), { ...QUEUE, decide: [{ ...QUEUE.decide[0], q: "Reworded." }, ...QUEUE.decide.slice(1)] });
      const r = await confirm(items, { signed: key.sign(sign.payload) });
      expect(r).toMatchObject({ status: 400, json: { error: expect.stringContaining("has changed") } });
      expect(rows("answer-presses.jsonl")).toEqual([]);
      expect((await confirm(["nothing"])).status).toBe(400);
    });
    it("a press the board took unsigned is listed as pressed, and a signed one isn't listed", async () => {
      register();
      expect((await send({ ...merge, unsigned: "cancelled" })).status).toBe(200);
      // not from the designer's open page: taken in the trial, but nothing says the designer pressed it
      expect((await open())[0]).toMatchObject({ id: "D-T1m", pressed: false });
      fromPage(touchLines(repo, QUEUE, [{ id: "D-T1m", words: "Merge" }], () => null));
      expect((await open())[0]).toMatchObject({ id: "D-T1m", pressed: true });
      // the answers file says something the designer didn't press
      put(data("decisions-answers.json"), { ...answers(), "D-T1m": "Merge: and T2" });
      expect((await open())[0]).toMatchObject({ id: "D-T1m", words: "Merge: and T2", pressed: false });
      // the same words, but the question or its commit isn't the one they were pressed on
      put(data("decisions-answers.json"), { ...answers(), "D-T1m": "Merge" });
      for (const over of [{ q: "Reworded." }, { head: "f".repeat(40) }]) {
        put(data("decisions.json"), { ...QUEUE, decide: [{ ...QUEUE.decide[0], ...over }, ...QUEUE.decide.slice(1)] });
        expect((await open())[0]).toMatchObject({ id: "D-T1m", words: "Merge", pressed: false });
      }
      put(data("decisions.json"), QUEUE);
      expect((await open())[0]).toMatchObject({ id: "D-T1m", pressed: true });
      const { sign } = (await send(merge)).json;
      expect((await send({ ...merge, signed: key.sign(sign.payload) })).status).toBe(200);
      expect((await open()).map((x: any) => x.id)).toEqual(["L-T6", "T20"]);
      // signed, then the question changed: not one to tick for them
      put(data("decisions.json"), { ...QUEUE, decide: [{ ...QUEUE.decide[0], q: "Reworded." }, ...QUEUE.decide.slice(1)] });
      expect((await open())[0]).toMatchObject({ id: "D-T1m", why: "the question has changed since it was signed", pressed: false });
    });
    it("shows a card's worker the designer picked as pressed, and all a prompt runs and says", async () => {
      register();
      expect((await send({ kind: "task", text: picked.text, agent: "codex", unsigned: "cancelled" })).status).toBe(200);
      expect(rows("answer-presses.jsonl")).toMatchObject([{ kind: "task", unsigned: "cancelled" }]);
      expect((await open()).find((x: any) => x.id === "T20")).toMatchObject({ words: "Worker: codex", pressed: false });
      fromPage([{ task: true, words: picked.text, pick: { agent: "codex" } }]);
      const long = "echo ".repeat(60) + "&& rm y", title = "eng1 asks: " + long;
      put(data("decisions.json"), { ...QUEUE, run: [{ ...QUEUE.run[0], title, commands: [long] }] });
      expect((await send({ kind: "answer", id: "perm-eng1-5", text: "Allow", unsigned: "cancelled" })).status).toBe(200);
      expect((await open()).find((x: any) => x.id === "perm-eng1-5")).toMatchObject({ pressed: false });
      fromPage(touchLines(repo, JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")), [{ id: "perm-eng1-5", words: "Allow" }], () => null));
      const list = await open();
      expect(list.find((x: any) => x.id === "perm-eng1-5")).toMatchObject({ title, commands: [long], pressed: true });
      put(data("decisions.json"), { ...QUEUE, run: [{ ...QUEUE.run[0], title, commands: ["rm z"] }] });
      expect((await open()).find((x: any) => x.id === "perm-eng1-5")).toMatchObject({ commands: ["rm z"], pressed: false });
      expect(list.find((x: any) => x.id === "T20")).toMatchObject({ words: "Worker: codex", pressed: true });
    });
  });
});
