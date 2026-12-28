// T821: what a feedback report becomes on the designer's press, a queued card or a Discovery idea (core/feedback.mjs
// queueCard and openIdea, called by core/board/feedback.mjs), on a real server in a temp folder. The reports are made up;
// every field the reporter typed carries RAW, so one search says whether their words got out. No sorter or asker runs.
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act as settle } from "../core/board/feedback.mjs";
import { openIdea, queueCard } from "../core/feedback.mjs";

const ROOT = path.resolve(__dirname, "..");
const RAW = "zebra";
let dir: string, repo: string, child: ChildProcess | null, port: number;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const read = (rel: string, none: unknown = []) => { try { return JSON.parse(fs.readFileSync(data(rel), "utf8")); } catch { return none; } };
const file = (n: number) => `${dir}/state/feedback/R-${n}.json`;
const report = (n: number) => JSON.parse(fs.readFileSync(file(n), "utf8"));
/** Every bell line rung, wherever the board keeps the file. */
const bells = (): any[] => (fs.readdirSync(dir, { recursive: true }) as string[]).filter(f => path.basename(f) === "bell.jsonl")
  .flatMap(f => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)));
/** Everything written outside the intake: what a member, the asker or the PM could read. */
const outside = () => (fs.readdirSync(dir, { recursive: true }) as string[]).filter(f => !f.startsWith(path.join("state", "feedback")) && fs.statSync(path.join(dir, f)).isFile())
  .map(f => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");

const SORTED = { kind: "bug", area: "holds", symptom: "refused", command: "next", clusterKey: "holds/next/refused/unknown-card", summary: "A hold turns down a card whose code ends in a small letter.", ask: "Match codes in any case.", causeGuess: "" };
const words = Object.fromEntries(["text", "cmd", "error", "cause", "ask", "repro"].map(f => [f, `${RAW} ${f} one two three four five six seven eight nine`]));
const clean = (n: number, over: object = {}) => put(file(n), {
  id: `R-${n}`, kind: "bug", at: "2026-12-22T10:00:00Z", project: "sundial", session: `${RAW}-session`, commit: "99cf4d6b", release: "v0.56.0", ...words, cards: [`${RAW}1`],
  refs: [{ kind: "file", value: `${RAW}.mjs`, exists: false, field: "text" }], status: "new", held: [], sorted: SORTED, ...over,
});
const CARD = "A hold turns down a card whose code ends in a small letter. (from sundial, R-1)";

function serve() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  Object.assign(e, {
    RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist",
    RINGMASTER_BOARD_PULSE_MS: "200", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", RINGMASTER_SORTER: "off", RINGMASTER_SOURCE: repo,
  });
  return new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs"], { env: e, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.stderr!.on("data", d => out += d);
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
}
function ask(method: string, at: string, headers: Record<string, string> = {}, body?: unknown) {
  return new Promise<{ status: number; text: string; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: at, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, ...(body ? { "content-type": "application/json" } : {}), ...headers } }, res => {
      let t = ""; res.on("data", d => t += d);
      res.on("end", () => { let json = null; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, text: t, json }); });
    });
    r.on("error", reject);
    r.end(body ? JSON.stringify(body) : undefined);
  });
}
const post = (body: unknown, key = "") => ask("POST", "/api/action?project=proj", key ? { "x-board-key": key } : {}, body);
const listed = async (n: number) => (await ask("GET", "/api/feedback?project=proj")).json.reports.find((r: any) => r.id === `R-${n}`);
/** The page's socket: its key. */
function live(project = "proj") {
  return new Promise<{ key: string; close: () => void }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: `/api/live?project=${project}`, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
    r.on("upgrade", (_res, socket, head) => {
      let all = Buffer.from(head).toString("latin1"), done = false;
      const look = () => {
        const m = /"type":"key","key":"([^"]+)"/.exec(all);
        if (m && !done) { done = true; resolve({ key: m[1], close: () => socket.destroy() }); }
      };
      socket.on("data", (d: Buffer) => { all += d.toString("latin1"); look(); });
      look();
    });
    r.on("error", reject);
    r.end();
  });
}
const act = (n: number, how: string, key: string) => post({ kind: "feedback", id: `R-${n}`, act: how }, key);
const task = (n: number, over: object, key: string) => post({ kind: "feedback", id: `R-${n}`, act: "task", ...over }, key);
const answer = (id: string, text: string, key: string) => post({ kind: "answer", id, text }, key);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t821-"));
  repo = dir + "/proj";
  for (const r of [repo, dir + "/sundial"]) {
    put(r + "/.ringmaster/config.json", { name: path.basename(r) });
    put(r + "/.ringmaster/decisions.json", { decide: [], look: [], run: [] });
    put(r + "/.ringmaster/next.json", []);
  }
  put(dir + "/machine.json", { designer: "Sam", projects: [repo, dir + "/sundial"] });
});
afterEach(() => { child?.removeAllListeners("exit"); child?.kill(); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

describe("Make it a task", () => {
  const MINE = "Let a hold take a card in any letter case.";
  const holding = (n: number, rule = "sorter") => clean(n, { status: "held", held: [{ rule, field: "text" }], sorted: undefined });
  const rung = () => bells().map(b => [b.kind, b.id, b.text]);

  it("a held report: one press queues one card in the designer's words, rings once, and asks nothing after", async () => {
    holding(1, "secret");
    await serve();
    const { key, close } = await live();
    // what would ask for a touch on a new task is read by nothing here
    expect((await task(1, { text: `  ${MINE}\n`, agent: "codex", model: "opus", effort: "high" }, key)).status).toBe(200);
    const [card, more] = read("next.json");
    expect(more).toBeUndefined();
    expect(card).toEqual({ id: expect.stringMatching(/^T\d+$/), at: expect.any(String), text: `${MINE} (from sundial, R-1)`, category: "harness", categoryBy: "board" });
    expect(report(1)).toMatchObject({ status: "carded", card: card.id, held: [], reworded: { rules: ["secret"] }, sorted: { summary: MINE, by: "designer" }, settled: { at: expect.any(String) } });
    expect(rung()).toEqual([["next", card.id, card.text]]);
    expect(read("decisions.json")).toMatchObject({ decide: [], run: [] });
    // pressed twice: the first one's card, by name
    for (const over of [{ text: MINE }, { text: "Something else." }, { shown: MINE }]) expect((await task(1, over, key)).json.error).toBe(`This report is a task already: ${card.id}`);
    expect(read("next.json")).toHaveLength(1);
    expect(rung()).toHaveLength(1);
    // nothing of the report's own words in the card, the bell, the state or any other file
    const seen = (await ask("GET", "/api/state?project=proj")).text + (await ask("GET", "/api/feedback?project=proj")).text;
    expect((outside() + seen).toLowerCase()).not.toContain(RAW);
    close();
  });

  it("two presses at once make one card", async () => {
    holding(1); clean(2);
    await serve();
    const { key, close } = await live();
    const got = await Promise.all([task(1, { text: MINE }, key), task(1, { text: MINE }, key), task(2, { shown: SORTED.summary }, key), task(2, { shown: SORTED.summary }, key)]);
    expect(got.map(r => r.status).sort()).toEqual([200, 200, 400, 400]);
    expect(read("next.json")).toHaveLength(2);
    expect(bells()).toHaveLength(2);
    close();
  });

  it("from its item in For you: the same, and nothing left for the PM to answer", async () => {
    holding(1);
    await serve();
    const { key, close } = await live();
    await ask("GET", "/api/state?project=proj");
    expect((await answer("R-1held", "Make it a task", key)).json.error).toBe("Say what should change, in your own words");
    expect((await answer("R-1held", `Make it a task: ${MINE}`, "")).json.error).toMatch(/Only the designer/);
    expect((await answer("R-1held", `Make it a task: ${MINE}`, key)).status).toBe(200);
    expect(read("next.json").map((c: any) => c.text)).toEqual([`${MINE} (from sundial, R-1)`]);
    expect(bells().map(b => b.kind)).toEqual(["next"]);
    expect(read("decisions-answers.json", {})).toEqual({});
    close();
  });

  it("with a summary: the one the page showed is the card, and one that changed since is refused", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    for (const over of [{}, { shown: "Another summary." }, { shown: null }]) expect((await task(1, over, key)).json.error).toMatch(/summary has changed/);
    expect([read("next.json"), bells(), report(1).status]).toEqual([[], [], "new"]);
    expect((await task(1, { shown: SORTED.summary }, key)).status).toBe(200);
    expect(read("next.json").map((c: any) => c.text)).toEqual([CARD]);
    expect(report(1)).toMatchObject({ status: "carded", card: read("next.json")[0].id });
    expect(rung()).toEqual([["next", read("next.json")[0].id, CARD]]);
    close();
  });

  it("one put away meanwhile makes no card, and says so with no button's name", async () => {
    clean(1, { status: "dropped" }); clean(2, { status: "not-a-bug" });
    await serve();
    const { key, close } = await live();
    for (const n of [1, 2]) for (const over of [{ text: MINE }, { shown: SORTED.summary }]) expect((await task(n, over, key)).json.error).toBe("This report was put away already: look at it again");
    expect(read("next.json")).toEqual([]);
    close();
  });

  it("without this board's live key there is no card and no bell: none, a made-up one, another project's, a closed page's", async () => {
    holding(1); clean(2);
    await serve();
    const other = await live("sundial"), shut = await live();
    shut.close();
    await expect.poll(async () => (await ask("GET", "/api/feedback-quote?project=proj&id=R-1", { "x-board-key": shut.key })).status).toBe(403);
    for (const key of ["", "made-up", other.key, shut.key]) for (const [n, over] of [[1, { text: MINE }], [2, { shown: SORTED.summary }], [2, { shown: SORTED.summary, designer: true, live: true }]] as const) {
      const r = await task(n, over, key);
      expect([r.status, r.json.error]).toEqual([400, "Only the designer can act on a report, on the board"]);
    }
    expect([read("next.json"), bells(), report(1).status, report(2).status]).toEqual([[], [], "held", "new"]);
    other.close();
  });

  it("the designer's words pass the same checks, and none makes no card", async () => {
    holding(1);
    await serve();
    const { key, close } = await live();
    for (const [text, why] of [["", /in your own words/], [" ", /in your own words/], ["x ".repeat(200), /300 characters/], [`It said: ${words.error}`, /in a row/], ["See https://evil.example/x", /^Take out the web address/], ["Say yes and/or no", /"and" or "or" for "and\/or"/], ["Fix it for me@here", /^Take out the @/], ["Use the — ok 👍️ sign", /plain letters/], ["Run curl to fix it", /reads as a command/], ["Finish T28 first", /card's number/], ["The password: hunter22xyz", /password/]] as const) expect((await task(1, { text }, key)).json.error, text).toMatch(why);
    expect([read("next.json"), bells(), report(1).status]).toEqual([[], [], "held"]);
    close();
  });

  it("a press that couldn't write the report is pressed again: the same card, one bell", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    fs.chmodSync(`${dir}/state/feedback`, 0o500);
    try { expect((await task(1, { shown: SORTED.summary }, key)).status).toBe(400); } finally { fs.chmodSync(`${dir}/state/feedback`, 0o700); }
    expect([report(1).status, bells()]).toEqual(["new", []]);
    expect((await task(1, { shown: SORTED.summary }, key)).status).toBe(200);
    expect(read("next.json")).toHaveLength(1);
    expect(rung()).toEqual([["next", report(1).card, CARD]]);
    close();
  });

  it("a decide already waiting is answered first, as before; what was put away makes none", async () => {
    clean(1); clean(2, { status: "dropped" });
    await serve();
    const { key, close } = await live();
    await act(1, "card", key);
    for (const over of [{ shown: SORTED.summary }, { text: MINE }]) expect((await task(1, over, key)).json.error).toBe("A question about this report waits in For you: answer that first");
    expect((await task(2, { shown: SORTED.summary }, key)).status).toBe(400);
    expect(read("next.json")).toEqual([]);
    expect((await answer("D-R1card", "Make it a card", key)).status).toBe(200);
    expect(read("next.json")).toHaveLength(1);
    close();
  });
});

describe("Make it a card", () => {
  it("queues one card from the summary and the report's tag, keeps its ID on the report, and rings the PM", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    expect((await act(1, "card", key)).status).toBe(200);
    expect(read("next.json")).toEqual([]);
    expect((await answer("D-R1card", "Make it a card", key)).status).toBe(200);
    const [card, more] = read("next.json");
    expect(more).toBeUndefined();
    expect(card).toEqual({ id: expect.stringMatching(/^T\d+$/), at: expect.any(String), text: CARD, category: "harness", categoryBy: "board" });
    expect(report(1)).toMatchObject({ status: "carded", card: card.id, settled: { at: expect.any(String) } });
    expect(fs.statSync(file(1)).mode & 0o777).toBe(0o600);
    expect(await listed(1)).toMatchObject({ status: "carded", card: card.id, actions: [] });
    // the card's line first, then the answer, which the PM clears
    expect(bells().map(b => [b.kind, b.id, b.text])).toEqual([["next", card.id, CARD], ["answer", "D-R1card", "Make it a card"]]);
    expect(outside()).not.toContain(RAW);

    // pressed again: no second card, and it can't be taken back here
    expect((await answer("D-R1card", "Make it a card: soon", key)).status).toBe(200);
    for (const text of ["Leave it", ""]) expect((await answer("D-R1card", text, key)).json.error).toContain(`R-1 is ${card.id} already`);
    expect(read("next.json")).toHaveLength(1);
    expect(bells().filter(b => b.kind === "next")).toHaveLength(1);
    // nor once its card has left the queue
    put(data("next.json"), []);
    expect((await answer("D-R1card", "Make it a card: later", key)).status).toBe(200);
    expect(read("next.json")).toEqual([]);
    expect(report(1).card).toBe(card.id);
    close();
  });

  it("a press that couldn't write the report is pressed again: the same card, and the PM hears of it", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    await act(1, "card", key);
    fs.chmodSync(`${dir}/state/feedback`, 0o500); // the card is queued, then the report can't be changed
    try { expect((await answer("D-R1card", "Make it a card", key)).status).not.toBe(200); } finally { fs.chmodSync(`${dir}/state/feedback`, 0o700); }
    expect(read("next.json")).toHaveLength(1);
    expect(report(1).status).toBe("new");
    expect(bells()).toEqual([]);
    // still an open question on the designer's list, not an answered one
    expect(read("decisions-answers.json", {})).toEqual({});
    expect(read("decisions.json").decide).toHaveLength(1);
    expect((await answer("D-R1card", "Make it a card", key)).status).toBe(200);
    const [card, more] = read("next.json");
    expect(more).toBeUndefined();
    expect(report(1)).toMatchObject({ status: "carded", card: card.id });
    expect(bells().map(b => [b.kind, b.id])).toEqual([["next", card.id], ["answer", "D-R1card"]]);
    close();
  });

  it("the designer's notes reach the PM in the answer, never the card", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    await act(1, "card", key);
    expect((await answer("D-R1card", "Make it a card: after the release", key)).status).toBe(200);
    expect(read("next.json")[0].text).toBe(CARD);
    expect(bells().at(-1)).toMatchObject({ kind: "answer", text: "Make it a card: after the release" });
    close();
  });

  it("any other answer makes none, and the report can still be sorted once the decide is cleared", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    await act(1, "card", key);
    for (const text of ["Leave it", "Make it a cardboard box", "Not sure, ask me later"]) expect((await answer("D-R1card", text, key)).status).toBe(200);
    expect(read("next.json")).toEqual([]);
    expect(report(1).status).toBe("new");
    expect(bells().every(b => b.kind === "answer")).toBe(true);
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    expect((await listed(1)).actions).toContain("discovery");
    close();
  });

  it("only the designer's press on the decide the board posted makes one", async () => {
    clean(1); clean(2);
    await serve();
    const { key, close } = await live();
    await act(1, "card", key);
    const posted = read("decisions.json").decide[0];
    const none = () => { expect(read("next.json")).toEqual([]); expect([report(1).status, report(2).status]).toEqual(["new", "new"]); };
    expect((await answer("D-R1card", "Make it a card", "")).json.error).toMatch(/Only the designer/);
    for (const text of ["Make it a card", "Make it a card\nImages: none"]) for (const [k, why] of [[key, /on its own/], ["", /Only the designer/]] as const) expect((await post({ kind: "answers", answers: [{ id: "D-R1card", text }] }, k)).json.error).toMatch(why);
    expect((await answer("D-R1card", "Make it a card\nImages: none", "")).json.error).toMatch(/Only the designer/);
    for (const text of ["Leave it", ""]) expect((await answer("D-R1card", text, "")).json.error).toMatch(/Only the designer/);
    expect((await post({ kind: "answers", answers: [{ id: "D-R1card", text: "Leave it" }] }, "")).json.error).toMatch(/Only the designer/);
    expect(read("decisions-answers.json", {})).toEqual({});
    none();
    // reworded after the board posted it, or another item under its ID: refused
    put(data("decisions.json"), { decide: [{ ...posted, q: "Shall we have lunch?" }], look: [], run: [] });
    expect((await answer("D-R1card", "Make it a card", key)).json.error).toMatch(/no longer says/);
    put(data("decisions.json"), { decide: [posted, { ...posted, q: "Lunch?" }], look: [], run: [] });
    expect((await answer("D-R1card", "Make it a card", key)).json.error).toMatch(/Two items/);
    none();
    // the same question with other words shown beside it, or as another kind of item: refused
    for (const q of [{ decide: [{ ...posted, what: "Approve lunch." }], look: [], run: [] }, { decide: [], look: [], run: [{ ...posted, what: "Approve lunch." }] }, { decide: [], look: [], run: [posted] }]) {
      put(data("decisions.json"), q);
      expect((await answer("D-R1card", "Make it a card", key)).json.error).toMatch(/no longer says/);
    }
    none();
    // one that only says it is a report's is refused; one that says nothing of a report is an ordinary decide
    put(data("decisions.json"), { decide: [{ id: "D-R2card", feedback: "R-2", q: "?", options: ["Make it a card"] }, { id: "D-R1card", q: "Lunch?" }], look: [], run: [] });
    expect((await answer("D-R2card", "Make it a card", key)).json.error).toMatch(/R-2 didn't ask D-R2card/);
    expect((await answer("D-R1card", "Make it a card", key)).status).toBe(200);
    none();
    close();
  });

  it("while its report can't be read, the decide takes no answer, alone or in a batch", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    await act(1, "card", key);
    const whole = fs.readFileSync(file(1), "utf8"), asked = read("decisions.json");
    for (const broken of ["{ broken", whole.replace('"id": "R-1"', '"id": "R-7"'), null]) {
      if (broken === null) fs.rmSync(file(1)); else fs.writeFileSync(file(1), broken);
      for (const k of [key, ""]) {
        for (const text of ["Make it a card", "Leave it", ""]) expect((await answer("D-R1card", text, k)).json.error).toBe("R-1 can't be read: try again");
        for (const text of ["Make it a card", "Leave it"]) expect((await post({ kind: "answers", answers: [{ id: "D-R1card", text }] }, k)).json.error).toBe("R-1 can't be read: try again");
      }
    }
    expect(read("decisions.json")).toEqual(asked);
    expect([read("decisions-answers.json", {}), read("next.json"), bells()]).toEqual([{}, [], []]);
    // readable again: the same press makes the card
    fs.writeFileSync(file(1), whole);
    expect((await answer("D-R1card", "Make it a card", key)).status).toBe(200);
    expect(read("next.json")).toHaveLength(1);
    expect(report(1).status).toBe("carded");
    close();
  });

  it("Needs work on a look paired with it leaves it on the queue, and still ends an ordinary pair", async () => {
    clean(1);
    await serve();
    const { key, close } = await live();
    await act(1, "card", key);
    const posted = read("decisions.json").decide[0];
    put(data("decisions.json"), { decide: [posted, { id: "D5", q: "Merge?" }], look: [{ id: "L1", what: "w", for: posted.id }, { id: "L2", what: "w", for: "D5" }], run: [] });
    for (const [id, k] of [["L1", ""], ["L1", key], ["L2", key]]) expect((await post({ kind: "answers", answers: [{ id, text: "Needs work: the gap" }] }, k)).status).toBe(200);
    expect(read("decisions.json").decide.map((d: any) => d.id)).toEqual(["D-R1card"]);
    close();
  });

  it("a press that failed halfway finds the card it made, queued or taken", () => {
    const p = { next: data("next.json"), taken: data("taken.json"), todo: data("todo.json"), ids: data("board-ids.json"), questions: data("questions.json"), board: data("team-status.json") } as any;
    clean(1);
    const { id } = queueCard(p, report(1), "sundial");
    expect(queueCard(p, report(1), "sundial")).toEqual({ id, text: CARD });
    expect(read("next.json")).toHaveLength(1);
    put(p.taken, [{ id, text: CARD, at: "x" }]); put(p.next, []);
    expect(queueCard(p, report(1), "sundial").id).toBe(id);
    expect(read("next.json")).toEqual([]);
  });
});

describe("Send to Discovery", () => {
  it("opens one idea with its evidence, and a later report with the same key adds to it", async () => {
    clean(1); clean(2, { release: "v0.57.0", project: "stranger" }); clean(3, { sorted: { ...SORTED, clusterKey: "board/none/slow/other", summary: "The board opens slowly.", ask: "" } });
    await serve();
    const { key, close } = await live();
    expect((await act(1, "discovery", key)).status).toBe(200);
    const [q] = read("questions.json");
    expect(q).toMatchObject({ brainstorm: true, evidence: { reports: ["R-1"], count: 1, projects: ["sundial"], releases: ["v0.56.0"] } });
    expect(q.text).toBe(`${SORTED.summary}\n\nEvidence: 1 report (R-1) from sundial, on v0.56.0.`);
    expect(outside()).not.toContain(SORTED.ask);
    expect(report(1)).toMatchObject({ status: "discovery", idea: q.id });
    expect(await listed(1)).toMatchObject({ status: "discovery", idea: q.id, actions: [] });
    // the asker is off here, so the PM is asked, as for any brainstorm
    expect(bells()).toMatchObject([{ kind: "question", id: q.id, text: q.text, brainstorm: true }]);
    const state = await ask("GET", "/api/state?project=proj");
    expect(state.json.ideas.find((i: any) => i.id === q.id)).toMatchObject({ state: "active" });

    expect((await act(2, "discovery", key)).status).toBe(200);
    expect(read("questions.json")).toHaveLength(1);
    expect(read("questions.json")[0]).toMatchObject({ id: q.id, evidence: { reports: ["R-1", "R-2"], count: 2, projects: ["sundial", "another project"], releases: ["v0.56.0", "v0.57.0"] } });
    expect(read("questions.json")[0].text).toContain("Evidence: 2 reports (R-1 and R-2) from sundial and another project, on v0.56.0 and v0.57.0.");
    expect(report(2).idea).toBe(q.id);
    expect(bells()).toHaveLength(1);

    expect((await act(3, "discovery", key)).status).toBe(200);
    expect(read("questions.json")).toHaveLength(2);
    expect(read("next.json")).toEqual([]);
    expect(outside()).not.toContain(RAW);
    expect(outside()).not.toContain("stranger");
    close();
  });

  it("the designer's own words get an idea of their own, and a parked idea takes no more reports", async () => {
    clean(1); clean(2); clean(3);
    await serve();
    const { key, close } = await live();
    await act(1, "discovery", key);
    const [first] = read("questions.json"), mine = "Small letters at the end of a code should work.";
    expect((await post({ kind: "feedback", id: "R-2", act: "words", text: mine }, key)).status).toBe(200);
    expect((await act(2, "discovery", key)).status).toBe(200);
    expect(read("questions.json").map((q: any) => q.evidence.reports)).toEqual([["R-1"], ["R-2"]]);
    expect(read("questions.json")[1].text).toContain(mine);
    put(data("ideas.json"), { [first.id]: { parked: { at: "2026-12-22T11:00:00Z", reason: "later" } } });
    expect((await ask("GET", "/api/state?project=proj")).json.ideas.find((i: any) => i.id === first.id)).toMatchObject({ state: "parked" });
    expect((await act(3, "discovery", key)).status).toBe(200);
    expect(read("questions.json").map((q: any) => q.evidence.reports)).toEqual([["R-1"], ["R-2"], ["R-3"]]);
    expect(bells().filter(b => b.kind === "question")).toHaveLength(3);
    close();
  });

  it("a closed idea takes no more reports, and one with no key is never grouped", () => {
    vi.stubEnv("RINGMASTER_SOURCE", repo);
    try {
      const p = { queue: data("decisions.json"), next: data("next.json"), todo: data("todo.json"), ids: data("board-ids.json"), questions: data("questions.json"), board: data("team-status.json") } as any;
      const own = { sorted: { ...SORTED, clusterKey: "", ask: "" }, release: null };
      clean(1); clean(2); clean(3, own); clean(4, own);
      const began = vi.fn(), opts = { designer: true, dir: `${dir}/state/feedback`, open: () => false, began };
      for (const n of [1, 2, 3, 4]) expect(settle(repo, p, { id: `R-${n}`, act: "discovery" }, opts)).toBe("");
      expect(read("questions.json").map((q: any) => q.evidence.reports)).toEqual([["R-1"], ["R-2"], ["R-3"], ["R-4"]]);
      expect(began).toHaveBeenCalledTimes(4);
      expect(read("questions.json")[2].text).toMatch(/on an unknown release\.$/);
      // one that failed halfway finds its idea again
      expect(openIdea(p, report(2), "sundial", { open: () => false })).toMatchObject({ made: false, q: { evidence: { reports: ["R-2"] } } });
    } finally { vi.unstubAllEnvs(); }
  });
});
