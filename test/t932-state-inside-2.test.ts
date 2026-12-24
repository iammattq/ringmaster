// T932: the board's other state files stay inside their folder, as its alert files do (T911): none is written through a
// link that leads outside, the push keys first. And a registered project whose name isn't one folder's is refused when it
// is registered, and said once and skipped wherever the registry is read, so it stops nothing else.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t932-")));
const states = dir + "/states", away = dir + "/away", machineFile = dir + "/machine.json";
const roots = { bad: dir + "/work/bad", good: dir + "/work/good", loose: dir + "/work/loose" };
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const text = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
// the bad one first, so whatever stops at it never reaches the others; "loose" isn't registered
put(machineFile, { projects: [roots.bad, roots.good] });
Object.assign(process.env, { RINGMASTER_STATE_ROOT: states, RINGMASTER_CONFIG: machineFile, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_ASKER: "off", RINGMASTER_NOTIFY: "off" });

const { subscribe, subscriptions, unsubscribe, vapidKeys } = await import("../core/board/push.mjs");
const { apply, applyOnce, markViewed, pressedBefore, pruneViewed, itemStamp } = await import("../core/board/actions.mjs");
const { projectPaths, stateFor } = await import("../core/paths.mjs");
const { appendState, copyState, stateFile, writeState } = await import("../core/queue-lib.mjs");
const { projects } = await import("../core/board/state.mjs");
const { appendHistory, collector, historyReading, machine } = await import("../core/board/usage-collect.mjs");
const { registrySessions, rowsScanner } = await import("../core/board/usage-days.mjs");
const { recordWithdrawal } = await import("../core/withdraw.mjs");
const { offBoard } = await import("../core/answer.mjs");
const { askRestart, forceRestart, forceStopped, healRestart, healStarted, recordPm } = await import("../core/pm-restart.mjs");
// @ts-ignore: plain ES modules
const { askPrep, macCheck } = await import("../core/release.mjs");
const { boardHandovers, countHandover } = await import("../core/metrics-events.mjs");
const { doorbellsInUse, landingsInUse } = await import("../core/doorbell-check.mjs");
// @ts-ignore
const { dryRun } = await import("../core/flaky.mjs");
// @ts-ignore
const { runningChecks } = await import("../core/setup/running.mjs");

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const MINE = '{"mine":true}\n';
const config = (root: string, name: string) => put(root + "/.ringmaster/config.json", { name });
beforeEach(() => {
  for (const d of [states, away, dir + "/work"]) fs.rmSync(d, { recursive: true, force: true });
  for (const d of [states, away]) fs.mkdirSync(d);
  put(away + "/mine", MINE);
  config(roots.bad, "../x"); config(roots.good, "good"); config(roots.loose, "loose");
});
/** Puts a link to a file outside at `f`: one that is there, or none. */
const plant = (f: string, to = away + "/mine") => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.rmSync(f, { force: true }); fs.symlinkSync(to, f); };
/** Nothing outside was written, and nothing added. */
const untouched = () => { expect(fs.readdirSync(away)).toEqual(["mine"]); expect(text(away + "/mine")).toBe(MINE); };
/** What `write` threw, "" for nothing. */
const threw = (write: () => unknown) => { try { write(); return ""; } catch (e) { return (e as Error).message; } };
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
const mode = (f: string) => fs.statSync(f).mode & 0o777;

describe("a state file's place", () => {
  const state = states + "/good";

  it.each(["../x.json", "a/b.json", "/x.json", "..", ".", ""])("is a name in its folder, not %j", (name) => {
    expect(threw(() => stateFile(state, name))).toMatch(/not a state file's name/);
    expect(threw(() => writeState(state, name, {}))).toMatch(/not a state file's name/);
    expect(fs.readdirSync(states)).toEqual([]);
  });

  it("is added to through a link that stays inside the folder, and no other", () => {
    put(state + "/old.jsonl", "1\n"); plant(state + "/in.jsonl", state + "/old.jsonl"); plant(state + "/out.jsonl");
    appendState(state, "in.jsonl", "2\n");
    expect(text(state + "/old.jsonl")).toBe("1\n2\n");
    expect(threw(() => appendState(state, "out.jsonl", "2\n"))).toMatch(/link/);
    untouched();
  });

  it("is copied with its permissions, and not through a link put there after the check", () => {
    put(state + "/a.json", "1"); fs.chmodSync(state + "/a.json", 0o600);
    copyState(state, "a.json", "b.json");
    expect([text(state + "/b.json"), mode(state + "/b.json")]).toEqual(["1", 0o600]);
    const real = fs.openSync;
    const open = vi.spyOn(fs, "openSync").mockImplementation(((f: string, ...rest: [any]) => { if (f === state + "/a.json") plant(f); return real(f, ...rest); }) as typeof fs.openSync);
    expect(threw(() => copyState(state, "a.json", "b.json"))).toMatch(/ELOOP/);
    open.mockRestore();
    expect(text(state + "/b.json")).toBe("1");
    untouched();
  });

  it("isn't copied from outside: an unreadable presses.json that is a link leading there", () => {
    const err = quiet();
    put(away + "/mine", "not JSON"); plant(state + "/presses.json");
    expect(applyOnce(roots.good, { kind: "todo", text: "A shade" }, { designer: true }, "press-0001")).toBeTruthy();
    expect(fs.existsSync(state + "/presses.json.unreadable")).toBe(false);
    expect(text(away + "/mine")).toBe("not JSON");
    err.mockRestore();
  });
});

describe("the push keys and subscriptions", () => {
  const push = states + "/.push";
  const sub = (n = 1) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: "abc", auth: "def" } });
  const made = () => ({ publicKey: "pub", privateKey: "secret" });

  it("are written for the user alone, the folder too", () => {
    expect(vapidKeys(push, made)).toEqual(made());
    expect(subscribe(push, sub())).toBe("");
    expect(subscriptions(push)).toHaveLength(1);
    expect([mode(push), mode(push + "/vapid.json"), mode(push + "/subscriptions.json")]).toEqual([0o700, 0o600, 0o600]);
    expect(fs.readdirSync(push).sort()).toEqual(["subscriptions.json", "vapid.json"]);
  });

  it("make the state root for the user alone too, on a machine without one", () => {
    fs.rmSync(states, { recursive: true });
    expect(subscribe(push, sub())).toBe("");
    expect([mode(states), mode(push)]).toEqual([0o700, 0o700]);
  });

  it.each([["to a file", "mine"], ["to nothing", "none"]])("aren't written over a link leading outside, %s", (_w, to) => {
    const err = quiet();
    plant(push + "/vapid.json", `${away}/${to}`); plant(push + "/subscriptions.json", `${away}/${to}`);
    expect(threw(() => vapidKeys(push, made))).toMatch(/link/);
    expect(subscribe(push, sub())).toMatch(/couldn't save/); // a refusal, not a throw: the server's handler has no catch
    untouched();
    expect(fs.lstatSync(push + "/vapid.json").isSymbolicLink()).toBe(true);
    err.mockRestore();
  });

  it("aren't written in a folder that is a link leading outside", () => {
    plant(push, away);
    expect(threw(() => vapidKeys(push, made))).toMatch(/link/);
    expect(subscribe(push, sub())).toMatch(/couldn't save/);
    untouched();
  });

  it("aren't dropped through one either, and dropping never throws", () => {
    const err = quiet();
    put(away + "/subs", JSON.stringify([sub()]));
    plant(push + "/subscriptions.json", away + "/subs");
    expect(unsubscribe(push, sub().endpoint)).toMatch(/couldn't save/);
    expect(read(away + "/subs")).toHaveLength(1);
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it("the board says so when one can't be dropped, as when it can't be kept", async () => {
    const err = quiet();
    const { start } = await import("../core/board/server.mjs");
    const pushLib = { generateVAPIDKeys: () => ({ publicKey: "pub", privateKey: "priv" }), sendNotification: async () => {} };
    const s = await start({ port: 0, dist: dir + "/dist", senders: [], pushLib });
    const post = async (what: string, body: unknown) => {
      const r = await fetch(`http://127.0.0.1:${s.port}/api/push/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, ...(await r.json()) };
    };
    try {
      put(away + "/subs", JSON.stringify([sub()]));
      plant(push + "/subscriptions.json", away + "/subs");
      // the reason names folders: for the log, not the page
      const no = { status: 400, ok: false, error: "the board couldn't save that (refused): its log says why" };
      expect(await post("subscribe", { subscription: sub() })).toEqual(no);
      expect(await post("unsubscribe", { endpoint: sub().endpoint })).toEqual(no);
      expect(err.mock.calls.flat().filter(l => String(l).includes(push) && /link/.test(l))).toHaveLength(2);
      expect(read(away + "/subs")).toHaveLength(1);
      fs.rmSync(push + "/subscriptions.json");
      expect(await post("subscribe", { subscription: sub() })).toEqual({ status: 200, ok: true });
      expect(await post("unsubscribe", { endpoint: sub().endpoint })).toEqual({ status: 200, ok: true });
      expect(subscriptions(push)).toEqual([]);
    } finally { await s.close(); err.mockRestore(); }
  });

  it("are still written when the whole state root is a link", () => {
    fs.rmSync(dir + "/root-link", { force: true }); fs.symlinkSync(states, dir + "/root-link");
    expect(subscribe(dir + "/root-link/.push", sub())).toBe("");
    expect(subscriptions(push)).toHaveLength(1);
  });
});

describe("the board's actions", () => {
  const p = projectPaths(roots.good), state = states + "/good";
  const item = { id: "D-1", q: "Which?", options: ["A", "B"] }, look = { id: "L-1", what: "The lamp", for: "D-1", screenshot: "a.png" };
  const queue = { decide: [item], look: [look], run: [] };
  const pair = { kind: "answers", answers: [{ id: "L-1", text: "Needs work: darker" }] };
  beforeEach(() => { put(p.queue, queue); put(p.answers, {}); put(p.todo, [{ id: "T1", at: "2026-12-01T10:00:00Z", text: "A lamp" }]); put(p.next, []); });

  it("don't write the viewed items through a link, nor stop the board over one", () => {
    plant(state + "/viewed.json");
    expect(markViewed(p, ["D-1"])).toMatch(/link/);
    // an item that has left the queue is dropped from the file at each poll
    put(away + "/mine", JSON.stringify({ items: [{ id: "gone", stamp: "x" }, { id: "D-1", stamp: itemStamp(item) }] }));
    const was = text(away + "/mine");
    expect([...pruneViewed(p, queue).keys()]).toEqual(["D-1"]);
    expect(text(away + "/mine")).toBe(was);
    expect(fs.readdirSync(away)).toEqual(["mine"]);
  });

  it("don't keep a press through a link, and don't apply it", () => {
    put(away + "/mine", { presses: [] });
    const was = text(away + "/mine"), err = quiet();
    plant(state + "/presses.json");
    expect(applyOnce(roots.good, { kind: "todo", text: "A shade" }, {}, "press-0001")).toMatch(/log says why.*nothing was done/);
    expect(err.mock.calls.flat().join("\n")).toMatch(/presses\.json is a link/);
    err.mockRestore();
    expect(text(away + "/mine")).toBe(was);
    expect(read(p.todo)).toHaveLength(1);
  });

  it.each([["to a file", "mine"], ["to nothing", "none"]])("don't copy unreadable presses over a link leading outside, %s", (_w, to) => {
    const err = quiet();
    put(state + "/presses.json", "not json");
    plant(state + "/presses.json.unreadable", `${away}/${to}`);
    for (let i = 0; i < 2; i++) expect(pressedBefore(roots.good, "press-0001", { kind: "todo" })).toMatch(/couldn't read/);
    expect(text(state + "/presses.json")).toBe("not json"); // the only copy of it
    expect(err.mock.calls.flat().join("\n")).toMatch(/nor set aside.*link/);
    untouched();
    err.mockRestore();
  });

  it("still copy unreadable presses aside, over an older copy too", () => {
    const err = quiet();
    for (const words of ["not json", "nor this"]) {
      put(state + "/presses.json", words);
      pressedBefore(roots.good, "press-0001", { kind: "todo" });
      expect(text(state + "/presses.json.unreadable")).toBe(words);
    }
    expect(fs.readdirSync(state).sort()).toEqual(["presses.json", "presses.json.unreadable"]);
    err.mockRestore();
  });

  it.each(["bell-cleared.json", "parked-answers.json"])("do nothing at all when %s is a link leading outside", (f) => {
    plant(`${state}/${f}`);
    const was = [text(p.queue), text(p.answers)];
    expect(apply(roots.good, pair)).toMatch(/link/);
    expect([text(p.queue), text(p.answers)]).toEqual(was);
    expect(text(p.bell)).toBeNull();
    untouched();
  });

  it("do nothing at all when the state folder is a link leading outside", () => {
    plant(state, away);
    const was = text(p.queue);
    expect(apply(roots.good, pair)).toMatch(/link/);
    expect(text(p.queue)).toBe(was);
    untouched();
  });

  it("don't ring an unregistered project's bell through a link, and leave its card where it was", () => {
    const l = projectPaths(roots.loose);
    put(l.todo, [{ id: "T1", at: "2026-12-01T10:00:00Z", text: "A lamp" }]);
    plant(states + "/loose/bell.jsonl");
    expect(apply(roots.loose, { kind: "start", id: "T1" }, { designer: true })).toMatch(/link/);
    expect(read(l.todo)).toHaveLength(1);
    untouched();
    fs.rmSync(states + "/loose/bell.jsonl");
    expect(apply(roots.loose, { kind: "start", id: "T1" }, { designer: true })).toBe("");
    expect(JSON.parse(text(states + "/loose/bell.jsonl")!)).toMatchObject({ kind: "start", id: "T1" });
  });

  it("still go through with no link, the state folder made when missing", () => {
    expect(apply(roots.good, pair)).toBe("");
    expect(read(p.queue).decide).toEqual([]);
    expect(read(state + "/bell-cleared.json")).toEqual(["D-1"]);
  });
});

describe("the usage files", () => {
  const NOW = new Date(2026, 11, 5, 15).getTime();
  const reading = historyReading([{ label: "Weekly (7-day)", percent: 0.5, resetsAt: "" }]);

  it("don't add to the history through a link", () => {
    const log = vi.fn();
    for (const to of ["mine", "none"]) {
      plant(states + "/usage-history.jsonl", `${away}/${to}`);
      expect(appendHistory(states + "/usage-history.jsonl", "claude", reading, null, { at: NOW, log })).toBeNull();
    }
    expect(log).toHaveBeenCalledTimes(2);
    untouched();
  });

  it("don't keep Claude's limits through a link", async () => {
    const home = dir + "/empty-home", log = vi.fn();
    plant(states + "/usage-claude.json");
    // a link where the temporary file goes, on its own, was followed too
    const c = collector({
      m: machine({ platform: "linux", env: {}, home }), now: () => NOW, log, cacheFile: states + "/usage-claude.json", find: () => null, findGemini: () => null,
      readFile: async () => JSON.stringify({ claudeAiOauth: { accessToken: "t", expiresAt: NOW + 3_600_000, rateLimitTier: "", subscriptionType: "max" } }),
      fetch: async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ seven_day: { utilization: 70, resets_at: "2026-12-09T00:00:00Z" } }) }) as unknown as Response,
    } as any);
    await c.ready(); c.stop();
    untouched();
    expect(fs.lstatSync(states + "/usage-claude.json").isSymbolicLink()).toBe(true);
    expect(log.mock.calls.flat().join("\n")).toMatch(/couldn't save Claude's limits.*link/);
    expect(text(states + "/usage-history.jsonl")).toContain('"claude"');
  });

  const home = dir + "/home", days = states + "/usage-days";
  const scanner = (log = vi.fn()) => rowsScanner({ projects: [{ name: "good", root: roots.good }], m: machine({ platform: "linux", env: {}, home }), dir: days, tmp: "/tmpx", claudeTmp: "/tmpx/claude-1000", log } as any);
  beforeEach(() => {
    const at = new Date(2026, 11, 5, 12);
    put(`${home}/.claude/projects/-work-good/aaaaaaaa-0000-4000-8000-000000000001.jsonl`, JSON.stringify({ type: "assistant", timestamp: at.toISOString(), message: { id: "m1", model: "claude-opus-5-6", usage: { input_tokens: 1, output_tokens: 2 } } }) + "\n");
    fs.utimesSync(`${home}/.claude/projects/-work-good/aaaaaaaa-0000-4000-8000-000000000001.jsonl`, at, at);
  });

  it("don't write a day's rows through a link; the rest of the scan goes on", async () => {
    const log = vi.fn();
    plant(days + "/2026-12-05.json", away + "/none");
    expect((await scanner(log).scan(NOW)).wrote).toBe(0);
    untouched();
    expect(log.mock.calls.flat().join("\n")).toMatch(/2026-12-05/);
    expect(fs.lstatSync(days + "/cursor.json").isFile()).toBe(true);
  });

  it.each([["to nothing", "none"], ["to a file that isn't a day's", "mine"]])("write that day's rows at a later scan, once it isn't a link (%s), a restart between them or not", async (_w, to) => {
    const row = async (s: ReturnType<typeof scanner>) => { const r = await s.scan(NOW); return [r.read, r.wrote, read(days + "/2026-12-05.json").rows.map((x: any) => [x.session.slice(0, 8), x.tokens.output])]; };
    for (const restart of [false, true]) {
      fs.rmSync(days, { recursive: true, force: true });
      plant(days + "/2026-12-05.json", `${away}/${to}`);
      const s = scanner();
      await s.scan(NOW); await s.scan(NOW);
      untouched();
      fs.rmSync(days + "/2026-12-05.json");
      expect(await row(restart ? scanner() : s)).toEqual([0, 1, [["aaaaaaaa", 2]]]);
      expect(Object.keys(read(days + "/cursor.json"))).toEqual(["files"]);
    }
  });

  it("keep no rows for a day the cursor names that isn't a date", async () => {
    put(states + "/x.json", { rows: [] });
    put(days + "/cursor.json", { files: {}, owed: { "../x": [["k", { agent: "claude" }]] } });
    const log = vi.fn();
    await scanner(log).scan(NOW);
    expect(log).not.toHaveBeenCalled();
    expect(Object.keys(read(days + "/cursor.json"))).toEqual(["files"]);
    expect(read(states + "/x.json")).toEqual({ rows: [] });
  });

  it("write no rows at all when the folder, or the cursor, is a link leading outside", async () => {
    plant(days, away);
    await expect(scanner().scan(NOW)).rejects.toThrow(/link/);
    untouched();
    fs.rmSync(days);
    plant(days + "/cursor.json");
    await expect(scanner().scan(NOW)).rejects.toThrow(/link/);
    untouched();
    expect(fs.readdirSync(days)).toEqual(["cursor.json"]); // counted later, once, when it can be kept
  });
});

describe("the files the board, the PM's commands and the watchdog share", () => {
  const state = states + "/good";

  it("a withdrawal and a cleared answer aren't written through a link", () => {
    plant(state + "/bell-cleared.json");
    expect(threw(() => recordWithdrawal({ state, data: dir + "/data" }, "D-1", {}, "why"))).toMatch(/link/);
    const files = { queue: dir + "/q.json", answers: dir + "/a.json", answerImages: dir + "/i.json", state, project: roots.good };
    put(files.queue, "as it was");
    expect(threw(() => offBoard(files, { decide: [{ id: "D-1" }] }, {}, "decide", "D-1"))).toMatch(/link/);
    expect(text(files.queue)).toBe("as it was");
    fs.rmSync(state + "/bell-cleared.json");
    put(away + "/mine", { "D-1": { text: "Go" } });
    const was = text(away + "/mine");
    plant(state + "/parked-answers.json");
    expect(threw(() => offBoard(files, { decide: [{ id: "D-1" }] }, {}, "decide", "D-1"))).toMatch(/link/);
    expect([text(files.queue), text(away + "/mine")]).toEqual(["as it was", was]);
  });

  /** A command of the PM's in the good project, its state folder `state`. */
  const run = (script: string, ...args: string[]) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|HEAVY)_/.test(k)));
    return spawnSync("node", [`${ROOT}/core/${script}`, ...args], { cwd: roots.good, encoding: "utf8", env: { ...env, RINGMASTER_PROJECT: roots.good, RINGMASTER_STATE: state, RINGMASTER_STATE_ROOT: states, RINGMASTER_CONFIG: machineFile } as any });
  };
  const p = projectPaths(roots.good);

  it("ringmaster withdraw and ringmaster answer change nothing when their file is a link leading outside", () => {
    put(p.queue, { decide: [{ id: "D-1", q: "Which?" }], look: [], run: [] }); put(p.answers, {}); put(p.ledger, "# Decided\n");
    plant(state + "/bell-cleared.json");
    const was = [text(p.queue), text(p.ledger)];
    const w = run("withdraw.mjs", "D-1", "not needed");
    expect([w.status, w.stderr]).toEqual([1, expect.stringMatching(/link/)]);
    const a = run("answer.mjs", "D-1", "A");
    expect(a.status).not.toBe(0);
    expect(a.stderr).toMatch(/link/);
    expect([text(p.queue), text(p.ledger)]).toEqual(was);
    untouched();
  });

  it.each(["parked-answers.json", "bell-cleared.json"])("a merge stops before it lands when its approval couldn't be cleared after: %s a link leading outside", (f) => {
    put(p.queue, { decide: [{ id: "D-1", q: "Merge it?", branch: "feature/t1-lamp" }], look: [], run: [] }); put(p.answers, { "D-1": "Merge" });
    const code = `const { mergeAnswers } = await import(${JSON.stringify(ROOT + "/core/answer.mjs")}); mergeAnswers(null, "feature/t2-rug"); console.log("nothing to clear"); mergeAnswers("D-1", "feature/t1-lamp"); console.log("collected");`;
    const collect = () => spawnSync("node", ["--input-type=module", "-e", code], { cwd: roots.good, encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: roots.good, RINGMASTER_STATE: state } as any });
    expect(collect().stdout).toBe("nothing to clear\ncollected\n");
    plant(`${state}/${f}`);
    const r = collect();
    expect([r.status, r.stdout]).toEqual([1, "nothing to clear\n"]);
    expect(r.stderr).toMatch(/link/);
    untouched();
  });

  it.each(["parked-answers.json", "bell-rung.json", "bell-pending.json"])("ringmaster answer --hold parks nothing when %s is a link leading outside", (f) => {
    put(p.queue, { decide: [{ id: "D-1", q: "Which?" }], look: [], run: [] }); put(p.answers, { "D-1": "A" });
    plant(`${state}/${f}`);
    const r = run("answer.mjs", "--hold", "D-1", "waits on a check");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/link/);
    expect(fs.readdirSync(state)).toEqual([f]);
    untouched();
  });

  it("a restart's record isn't, and no PM is ended when it can't be kept", async () => {
    plant(state + "/pm-restart.json");
    for (const write of [() => askRestart(state), () => forceStopped(state, new Error("x")), () => healStarted(state, true)]) expect(threw(write)).toMatch(/link/);
    const kill = vi.fn(), world = { now: () => 1, sleep: async () => {}, kill, alive: () => true, run: async () => ({ status: 0 }), mtime: () => 0, paste: async () => true };
    const o = { state, project: roots.good, name: "good", pid: 1, start: "1", path: "", terminal: "t", ringmaster: "r", fresh: () => true, handoff: "h" };
    await expect(forceRestart(o as any, world as any)).rejects.toThrow(/link/);
    await expect(healRestart({ ...o, gone: false, tmux: { server: "s", session: "s" } } as any, world as any)).rejects.toThrow(/link/);
    expect(kill).not.toHaveBeenCalled();
    untouched();
  });

  it("the PM's own record isn't", () => {
    plant(state + "/pm.json");
    expect(threw(() => recordPm(state, process.pid, "/bin"))).toMatch(/link/);
    untouched();
  });

  it("a release's ask isn't, and no Mac run starts when its record can't be kept", () => {
    plant(state + "/release-prep.json"); plant(state + "/mac-runs.json");
    expect(threw(() => askPrep(state, { count: 1, latest: "" }, { version: "v0.0.1", count: 1 }))).toMatch(/link/);
    const git = (...a: string[]) => spawnSync("git", ["-C", roots.good, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    const cfg = { name: "good", publicRepo: "https://github.com/o/n", devRemote: "https://github.com/o/n-dev" };
    put(roots.good + "/.ringmaster/config.json", cfg);
    put(roots.good + "/.github/workflows/mac-install.yml", "name: Mac install\n");
    git("add", "-A"); git("commit", "-q", "-m", "the release (T1)");
    const start = vi.fn(() => ({ at: "2026-12-01T10:00:00Z", repo: "o/n-dev", branch: "b" }));
    expect(threw(() => macCheck({ p: { ...p, config: cfg }, v: { version: "v0.0.1", items: [] }, lines: [], state, start }))).toMatch(/link/);
    expect(start).not.toHaveBeenCalled();
    untouched();
  });

  it("the board's handovers aren't counted through a link, and counting never throws", () => {
    plant(states + "/board-handovers.json");
    expect(threw(countHandover)).toBe("");
    untouched();
    fs.rmSync(states + "/board-handovers.json");
    countHandover(); countHandover();
    expect(boardHandovers()).toBe(2);
    expect(mode(states + "/board-handovers.json")).toBe(0o600);
  });
});

describe("a project whose name isn't a folder's", () => {
  const p = projectPaths(roots.bad);
  /** `code` in a process of its own, for what it prints. */
  const node = (code: string) => spawnSync("node", ["--input-type=module", "-e", code], { cwd: ROOT, encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: roots.good } });
  const at = (f: string) => JSON.stringify(`${ROOT}/core/${f}`);

  it("isn't registered: ringmaster init changes nothing, by its flag, its folder's config or register", () => {
    const fresh = dir + "/work/fresh", cfg = dir + "/fresh-machine.json";
    const run = (script: string, ...args: string[]) => spawnSync("node", [`${ROOT}/core/${script}`, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: fresh, RINGMASTER_CONFIG: cfg } });
    fs.mkdirSync(fresh, { recursive: true });
    const flag = run("init.mjs", "--name", "../x");
    expect([flag.status, flag.stderr]).toEqual([2, expect.stringMatching(/"\.\.\/x".*name/)]);
    expect(fs.readdirSync(fresh)).toEqual([]);
    config(fresh, "a/b");
    for (const r of [run("init.mjs"), run("machine.mjs", "register", fresh)]) expect([r.status, r.stderr]).toEqual([2, expect.stringMatching(/"a\/b".*name/)]);
    expect(fs.readdirSync(fresh + "/.ringmaster")).toEqual(["config.json"]);
    expect(fs.existsSync(cfg)).toBe(false);
    config(fresh, "fresh");
    expect(run("machine.mjs", "register", fresh).status).toBe(0);
    expect(read(cfg).projects).toEqual([fresh]);
  });

  it("is left out when the board loads the registry, the others kept", () => {
    const err = quiet();
    expect(projects()).toEqual([{ name: "good", root: roots.good }]);
    err.mockRestore();
  });

  it("is said once, whatever reads the registry and however often", () => {
    const r = node(`const s = await import(${at("board/state.mjs")}), f = await import(${at("flaky.mjs")}), u = await import(${at("board/usage-days.mjs")});
      for (let i = 0; i < 3; i++) { s.projects(); await f.dryRun(); u.registrySessions([{ name: "../x", root: ${JSON.stringify(roots.bad)} }]); }`);
    expect(r.status, r.stderr).toBe(0);
    const said = r.stderr.trim().split("\n");
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(roots.bad);
    expect(said[0]).toContain('"../x"');
  });

  it.each([
    ["a paired answer", { kind: "answers", answers: [{ id: "L-1", text: "Needs work: darker" }] }],
    ["a start", { kind: "start", id: "T1" }], ["a to-do", { kind: "todo", text: "A shade" }], ["viewed", { kind: "viewed", ids: ["D-1"] }],
  ])("takes no action from the board (%s): refused, nothing changed", (_w, a) => {
    put(p.queue, { decide: [{ id: "D-1", q: "Which?" }], look: [{ id: "L-1", what: "The lamp", for: "D-1" }], run: [] }); put(p.answers, {});
    put(p.todo, [{ id: "T1", at: "2026-12-01T10:00:00Z", text: "A lamp" }]);
    const all = () => fs.readdirSync(p.data).sort().map(f => [f, fs.statSync(`${p.data}/${f}`).isFile() ? text(`${p.data}/${f}`) : "folder"]);
    const was = all();
    for (const id of [undefined, "press-0001"]) {
      const got = [pressedBefore(roots.bad, id, a) ?? applyOnce(roots.bad, a, { designer: true }, id), apply(roots.bad, a, { designer: true })];
      for (const why of got) expect(why).toMatch(/"\.\.\/x".*name/);
    }
    expect(all()).toEqual(was);
    expect(fs.existsSync(dir + "/x")).toBe(false);
  });

  it("doesn't stop the flaky dry run", async () => {
    const err = quiet();
    expect((await dryRun([roots.bad, roots.good])).map((r: any) => r.name)).toEqual(["good"]);
    err.mockRestore();
  });

  // as before T932: left out quietly, sync would remove the release its PM or landing runs from
  it("isn't left out of the releases in use: the list can't be read, so sync removes none", () => {
    put(states + "/good/doorbell.json", { version: "abc123" });
    for (const list of [doorbellsInUse, landingsInUse]) expect(threw(() => list([roots.good, roots.bad]))).toMatch(/"\.\.\/x"/);
  });

  it("stops neither doctor nor setup's running checks", async () => {
    const r = node(`process.env.RINGMASTER_BOARD_PORT = "1"; const { gather } = await import(${at("doctor.mjs")}); console.log("\\n" + JSON.stringify((await gather()).doorbells.map(d => d.name)));`);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout.trim().split("\n").at(-1)!)).toEqual(["good"]);
    expect(r.stderr).toContain('"../x"');
    const checks = runningChecks({ machine: { projects: [roots.bad, roots.good] }, read: () => null, env: {}, platform: "linux" }).filter((c: any) => c.id.startsWith("doorbell:"));
    const got = await Promise.all(checks.map((c: any) => c.run()));
    expect(got.map((g: any) => g.state)).toEqual(["fail", "warn"]);
    expect(got[0].why).toMatch(/"\.\.\/x".*name/);
    expect(got[1].found).toBe("no PM seen yet");
  });

  it("stops no usage rows: the others' sessions are read", async () => {
    const err = quiet();
    put(states + "/good/sessions.json", { history: { eng1: [{ session: "s1", task: "t" }] } });
    const list = [{ name: "../x", root: roots.bad }, { name: "good", root: roots.good }];
    expect(registrySessions(list).get("s1")).toMatchObject({ project: "good", member: "eng1" });
    const s = rowsScanner({ projects: list, m: machine({ platform: "linux", env: {}, home: dir + "/none" }), dir: states + "/usage-days", tmp: "/tmpx", claudeTmp: "/tmpx/claude-1000" } as any);
    expect(await s.scan()).toMatchObject({ read: 0 });
    err.mockRestore();
  });

  it("is still refused by stateFor itself", () => { expect(() => stateFor("../x")).toThrow(/project name/); });
});
