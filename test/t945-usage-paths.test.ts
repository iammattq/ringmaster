// T945 (T932's safety review, points 5 and 6): the usage counter reads no file outside its folder, whatever day its cursor
// names and wherever a day's file links to; and what the board says of an action it refused names no file by its whole
// path: the detail is in the board's log.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t945-")));
const states = dir + "/states", away = dir + "/away", machineFile = dir + "/machine.json", root = dir + "/work/good", bad = dir + "/work/bad";
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
put(machineFile, { projects: [root] });
Object.assign(process.env, { RINGMASTER_STATE_ROOT: states, RINGMASTER_CONFIG: machineFile, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_ASKER: "off", RINGMASTER_NOTIFY: "off" });

const { apply, applyOnce, markViewed, pageWords, pressedBefore, replyFor } = await import("../core/board/actions.mjs");
const { projectPaths } = await import("../core/paths.mjs");
const { machine } = await import("../core/board/usage-collect.mjs");
const { rowsScanner } = await import("../core/board/usage-days.mjs");

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  for (const d of [states, away, dir + "/work", dir + "/home"]) fs.rmSync(d, { recursive: true, force: true });
  for (const d of [states, away]) fs.mkdirSync(d);
  put(root + "/.ringmaster/config.json", { name: "good" }); put(bad + "/.ringmaster/config.json", { name: "../x" });
});
const plant = (f: string, to: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.symlinkSync(to, f); };

describe("the usage counter", () => {
  const NOW = new Date(2026, 11, 5, 15).getTime(), days = states + "/usage-days", session = "aaaaaaaa-0000-4000-8000-000000000001";
  const log = `${dir}/home/.claude/projects/-work-good/${session}.jsonl`;
  const scanner = (said = vi.fn()) => rowsScanner({ projects: [{ name: "good", root }], m: machine({ platform: "linux", env: {}, home: dir + "/home" }), dir: days, tmp: "/tmpx", claudeTmp: "/tmpx/claude-1000", log: said } as any);
  /** The files a scan looked for or read that lie outside the usage folder, but for the logs it counts. */
  const scanned = async (s: ReturnType<typeof scanner>) => {
    const at: string[] = [];
    const real = (f: unknown) => { try { return fs.realpathSync.native(String(f)); } catch { return path.resolve(String(f)); } };
    const spies = (["existsSync", "readFileSync", "openSync"] as const).map(k => {
      const was = fs[k] as (...a: any[]) => any;
      return vi.spyOn(fs, k).mockImplementation(((...a: any[]) => { if (typeof a[0] === "string") at.push(real(a[0])); return was(...a); }) as any);
    });
    try { await s.scan(NOW); } finally { spies.forEach(x => x.mockRestore()); }
    return at.filter(f => (f.startsWith(states + "/") && !f.startsWith(days + "/") && !f.startsWith(states + "/good")) || f.startsWith(away + "/"));
  };
  beforeEach(() => {
    const at = new Date(2026, 11, 5, 12);
    put(log, JSON.stringify({ type: "assistant", timestamp: at.toISOString(), message: { id: "m1", model: "claude-opus-5-6", usage: { input_tokens: 1, output_tokens: 2 } } }) + "\n");
    fs.utimesSync(log, at, at);
  });

  it.each(["../x", "../../away/x", "2026-12-05/../../x"])("reads nothing for a day a cursor's entry names that isn't a date: %s", async (day) => {
    const theirs = JSON.stringify({ v: 1, rows: [] }), said = vi.fn();
    put(states + "/x.json", theirs); put(away + "/x.json", theirs);
    fs.mkdirSync(days + "/2026-12-05", { recursive: true });
    const count = { tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, cost: 0, slots: [1], replies: 1, ctx: { 0: 1 } };
    // longer than the log is now: read again from its start, so each day the entry counted in is brought up to date
    put(days + "/cursor.json", { files: { [log]: { agent: "claude", size: 1e6, mtime: 1, offset: 1e6, session, model: null, project: "good", member: "pm", card: null, recent: [], counts: { [day]: { "claude-opus-5-6": count } }, folder: "-work-good" } } });
    const s = scanner(said);
    expect(await scanned(s)).toEqual([]);
    expect(said.mock.calls.flat().join("\n")).toMatch(/isn't a date/);
    expect([states, away].map(d => fs.readFileSync(d + "/x.json", "utf8"))).toEqual([theirs, theirs]);
    // the real day is written, and the odd one isn't kept to be tried again
    expect(read(days + "/2026-12-05.json").rows.map((r: any) => r.tokens.output)).toEqual([2]);
    expect(Object.keys(read(days + "/cursor.json"))).toEqual(["files"]);
    expect(Object.keys(read(days + "/cursor.json").files[log].counts)).toEqual(["2026-12-05"]);
  });

  it("leaves a day's file that links outside unread, and writes that day once it doesn't", async () => {
    const theirs = JSON.stringify({ v: 1, rows: [{ day: "2026-12-05", agent: "claude", session: "theirs", model: "m" }] }), said = vi.fn();
    put(away + "/theirs.json", theirs);
    plant(days + "/2026-12-05.json", away + "/theirs.json");
    const s = scanner(said);
    expect(await scanned(s)).toEqual([]);
    expect(said.mock.calls.flat().join("\n")).toMatch(/2026-12-05 not written: .*link/);
    expect(fs.readFileSync(away + "/theirs.json", "utf8")).toBe(theirs);
    expect(Object.keys(read(days + "/cursor.json").owed)).toEqual(["2026-12-05"]);
    fs.rmSync(days + "/2026-12-05.json");
    await s.scan(NOW);
    expect(read(days + "/2026-12-05.json").rows.map((r: any) => r.session)).toEqual([session]);
  });

  it("nor today's, when nothing was counted today", async () => {
    fs.rmSync(log);
    put(away + "/theirs.json", { v: 1, rows: [] });
    plant(days + "/2026-12-05.json", away + "/theirs.json");
    expect(await scanned(scanner())).toEqual([]);
  });

  it("still follows a day's file that is a link inside the folder", async () => {
    put(days + "/kept.json", { v: 1, rows: [] });
    plant(days + "/2026-12-05.json", days + "/kept.json");
    await scanner().scan(NOW);
    expect(read(days + "/2026-12-05.json").rows).toHaveLength(1);
  });
});

describe("a refused action", () => {
  const p = projectPaths(root), state = states + "/good";
  let err: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    put(p.queue, { decide: [{ id: "D-1", q: "Which?", options: ["A", "B"] }], look: [], run: [] }); put(p.answers, {}); put(p.todo, []); put(p.next, []);
    err = vi.spyOn(console, "error").mockImplementation(() => {});
    return () => err.mockRestore();
  });
  const logged = () => err.mock.calls.flat().join("\n");
  /** The reply says why with no path or temporary file's name, and the log has the detail. */
  const hides = (why: string, detail: RegExp) => {
    expect(why).toBeTruthy();
    expect(why).not.toContain(dir); expect(why).not.toMatch(/\/\w+\/|\.tmp/);
    expect(logged()).toMatch(detail);
  };
  const todo = { kind: "todo", text: "A shade" };

  it("for a state file that links outside: says it's a link, not where", () => {
    plant(state + "/bell-cleared.json", away + "/x");
    const why = apply(root, todo);
    hides(why, /bell-cleared\.json is a link/);
    expect(why).toMatch(/link.*nothing was done/);
  });

  it("for a state folder that can't be looked at: gives the code", () => {
    plant(state, state); // a link to itself: ELOOP
    const why = apply(root, todo);
    expect(why).toMatch(/nothing was done/);
    hides(why, /good/);
  });

  it.each([undefined, "press-0001"])("for a file that can't be written (press ID %s)", (id) => {
    fs.rmSync(p.todo); fs.mkdirSync(p.todo);
    const why = applyOnce(root, todo, {}, id);
    hides(why, /todo\.json/);
    expect(why).toMatch(/^bad action: .*\(E[A-Z]+\)/);
    if (id) expect(pressedBefore(root, id, todo)).toBe(why); // and in the same words when it's sent again
  });

  it("for the queue's lock when it isn't a folder", () => {
    put(p.data + "/.queue-lock", "");
    hides(applyOnce(root, todo, {}), /\.queue-lock/);
  });

  it("for the viewed items", () => {
    plant(state + "/viewed.json", away + "/x");
    const why = markViewed(p, ["D-1"]);
    hides(why, /viewed\.json is a link/);
    expect(why).toMatch(/^can't save it: .*link/);
    fs.rmSync(state + "/viewed.json"); fs.mkdirSync(state + "/viewed.json");
    expect(markViewed(p, ["D-1"])).toMatch(/^can't save it: .*\(E[A-Z]+\)/);
  });

  it("for a rule whose document can't be read", () => {
    const real = fs.lstatSync;
    const no = vi.spyOn(fs, "lstatSync").mockImplementation(((f: string, ...rest: any[]) => {
      if (String(f).endsWith("/knowledge")) throw Object.assign(new Error(`EACCES: permission denied, lstat '${f}'`), { code: "EACCES", syscall: "lstat", path: f });
      return (real as any)(f, ...rest);
    }) as any);
    const why = apply(root, { ...todo, passage: { doc: "light", rule: "lamp-first" } });
    no.mockRestore();
    hides(why, /EACCES.*knowledge/);
    expect(why).toMatch(/document/);
    // what we say ourselves stays as it is
    expect(apply(root, { ...todo, passage: { doc: "light", rule: "lamp-first" } })).toMatch(/there is no document light/);
  });

  it("for a project whose name isn't a folder's: names it, not where it is", () => {
    for (const why of [apply(bad, todo), pressedBefore(bad, "press-0001", todo)]) {
      expect(why).toMatch(/"\.\.\/x".*name.*Nothing was done/);
      expect(why).not.toContain(dir);
    }
    put(bad + "/.ringmaster/config.json", { name: dir + "/x" }); // a name that is a path itself
    expect(apply(bad, todo)).toMatch(/^A path can't be the project's name.*Nothing was done/);
  });

  it("over HTTP: the browser's reply has no path in it", async () => {
    const { start } = await import("../core/board/server.mjs");
    const s = await start({ port: 0, dist: dir + "/dist", senders: [] } as any);
    const post = async (a: unknown) => {
      const r = await fetch(`http://127.0.0.1:${s.port}/api/action?project=good`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(a) });
      return { status: r.status, error: (await r.json()).error as string };
    };
    try {
      plant(state + "/parked-answers.json", away + "/x");
      const link = await post(todo);
      expect(link.status).toBe(400);
      hides(link.error, /parked-answers\.json/);
      fs.rmSync(state + "/parked-answers.json");
      fs.rmSync(p.todo); fs.mkdirSync(p.todo);
      const folder = await post(todo);
      expect(folder.status).toBe(400);
      hides(folder.error, /todo\.json/);
    } finally { await s.close(); }
  });
});

describe("what the page hears of a failure", () => {
  const said = "the board couldn't do it", heard = (e: unknown) => { const log = vi.fn(); return [pageWords(e, said, log), log.mock.calls.length]; };
  const failure = (message: string, more = {}) => Object.assign(new Error(message), more);

  it.each([
    "the next release is v1.2.0, not v1.1.0", "Timed out waiting for the answer lock. Try again.",
    "v1.2.0's Mac run is still going: https://github.com/o/n/actions/runs/12. The check-in says when it passes", "there is no document light in knowledge/documents",
    "eng2 is on another card now: its held notes ride the next send-back on feature/t1-x, today and/or tomorrow",
  ])("our own sentence, as it is: %s", (words) => { expect(heard(failure(words))).toEqual([words, 0]); expect(heard(words)).toEqual([words, 0]); });

  it.each([
    ["a file error, with its code", failure("ENOSPC: no space left on device, write", { code: "ENOSPC", syscall: "write" }), "(ENOSPC): the board's log says why"],
    ["a code we don't know, without it", failure("no /etc/x", { code: "secret /home/me" }), ": the board's log says why"],
    ["a command that failed", failure("Command failed: git rev-parse", { status: 128 }), ": the board's log says why"],
    ["a slip in the code", new TypeError("x is undefined"), ": the board's log says why"],
    ["a sentence of ours naming a path", failure("Could not lock the queue: /home/me/p/.queue-lock isn't a folder"), ": the board's log says why"],
    ["a quoted path", failure("fatal: '/home/me/p' isn't a repository"), ": the board's log says why"],
    ["a path with a space in it", "The note didn't reach eng2: no /Private Data/me/config.json", ": the board's log says why"],
    ["a path one folder deep", failure("can't use /secret"), ": the board's log says why"],
    ["a Windows path", failure("can't use C:\\Users\\me"), ": the board's log says why"],
    ["a file's address", "at file:///home/me/p/core/reply.mjs:12", ": the board's log says why"],
    ["a crash in a command's output", "The note didn't reach eng2: Error: x\n    at main (/home/me/p/core/reply.mjs:3:1)", ": the board's log says why"],
  ])("else only that it failed: %s", (_w, e, end) => { expect(heard(e)).toEqual([`${said}${end.startsWith("(") ? " " : ""}${end}`, 1]); });

  it("logs the detail on one line, with no terminal codes in it", () => {
    const log = vi.fn();
    pageWords("\u001b[2J\u009b1mno\r\n/a/b\u0007", said, log);
    expect(log.mock.calls).toEqual([[`board: ${said}:  [2J 1mno /a/b `]]);
  });

  it.each([
    ["a crash", "node:internal/modules/cjs/loader:1\nError: Cannot find module './x'"],
    ["a failed command", "fatal: -C/home/me/p"],
    ["its own words with a path", "ringmaster reply: cannot access Ringmaster state (/home/me/.local/state): EROFS"],
    ["nothing", ""],
  ])("of `ringmaster reply`, only what it says itself: not %s", (_w, out) => {
    const log = vi.fn();
    expect(replyFor({} as any, () => ({ ok: false, out }), log)([])).toEqual({ ok: false, out: "the board's log says why" });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it.each([
    [false, "ringmaster reply: eng2's assignment changed or is busy. Check the current card and thread. Nothing recorded."],
    [false, "Recorded in .ringmaster/inbox/eng2.jsonl, but not resumed: eng2's Claude has exited"], [true, "sent to /home/me"],
  ])("and those as they are (ok: %s): %s", (ok, out) => {
    const log = vi.fn();
    expect(replyFor({} as any, () => ({ ok, out }), log)([])).toEqual({ ok, out });
    expect(log).not.toHaveBeenCalled();
  });

  const recorded = "Recorded in .ringmaster/inbox/eng2.jsonl, but";
  it.each([
    ["can't be resumed", `${recorded} not resumed: eng2's Claude has exited and no conversation of eng2's is recorded for feature/x. This resumes one by hand:`, "  RESUME=<session id> ringmaster team eng2 feature/x - (claude --resume in /home/me/p-team/eng2 lists them)"],
    ["fails to start", `${recorded} resuming eng2 failed:`, "fatal: -C/home/me/p\naccount me"],
  ])("still says the notes were recorded when the builder %s, and only the log has the rest", (_w, first, rest) => {
    const log = vi.fn();
    expect(replyFor({} as any, () => ({ ok: false, out: `${first}\n${rest}` }), log)([])).toEqual({ ok: false, out: `${first} the board's log has the rest` });
    expect(log.mock.calls.flat().join()).toContain(rest.split("\n")[0].trim());
  });

  it("says a refusal's first line when it has more under it", () => {
    const log = vi.fn();
    expect(replyFor({} as any, () => ({ ok: false, out: "ringmaster reply: not sent.\nat /home/me/p" }), log)([]).out).toBe("ringmaster reply: not sent. (the board's log has the rest)");
    expect(log).toHaveBeenCalledTimes(1);
  });
});
