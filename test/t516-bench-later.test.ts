// T516: `ringmaster heavy <label> --kind bench --later` returns at once (queueLater: a record and a detached waiter);
// the waiter runs it when it can (the PC down: again later, never the laptop) and posts its numbers on the card's thread.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { heavyE2E } from "./helpers/heavy-e2e";
// @ts-ignore
import { KEEP_DAYS, START_MIN, noteInbox, outdated, pruneBenches, queueLater, recoverBenches, resultLine, waiter, ownLines, startWaiter, waiterRuns } from "../core/bench-later.mjs";
// @ts-ignore
import { heavyRuns, laptopRefusal } from "../core/tool-guard.mjs";

let dir: string, repo: string;
const keep: Record<string, string | undefined> = {};
const ENV = ["HEAVY_STATE", "HEAVY_LATER_RETRY_MS", "HEAVY_COMMIT"];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t516-later-"));
  for (const k of ENV) keep[k] = process.env[k];
  process.env.HEAVY_STATE = dir + "/state";
  process.env.HEAVY_LATER_RETRY_MS = "10";
  delete process.env.HEAVY_COMMIT;
  repo = dir + "/repo";
  fs.mkdirSync(repo + "/bench", { recursive: true });
  const g = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "ignore" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@t"); g("config", "user.name", "t");
  fs.writeFileSync(repo + "/a.txt", "a\n"); g("add", "-A"); g("commit", "-q", "-m", "a");
});
afterEach(() => {
  for (const k of ENV) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; }
  fs.rmSync(dir, { recursive: true, force: true });
});
const records = () => fs.readdirSync(dir + "/state/benches").filter((f) => /^T\d+-\d+-\d+\.json$/.test(f));
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, "state/benches", f), "utf8"));

describe("queueLater", () => {
  const o = { label: "fps", kind: "bench", later: true, cmd: ["node", "bench/fps.mjs"], out: null, limit: null };
  it("writes the record with the working tree's snapshot, starts the waiter and returns 0 at once", async () => {
    fs.writeFileSync(repo + "/a.txt", "changed\n"); // uncommitted: the snapshot has it
    const started: string[] = [];
    const code = await queueLater({ ...o }, repo, { cwd: repo + "/bench", project: "", branch: "t318-fps", start: (f: string) => started.push(f), now: new Date("2026-12-06T20:00:00") });
    expect(code).toBe(0);
    const [f] = records();
    expect(started).toEqual([path.join(dir, "state/benches", f)]);
    const rec = read(f);
    expect(rec).toMatchObject({ card: "T318", label: "fps", cmd: ["node", "bench/fps.mjs"], cwd: repo + "/bench", cwdRel: "bench", branch: "t318-fps", state: "waiting", tries: 0 });
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
    expect(rec.commit).not.toBe(head);
    expect(execFileSync("git", ["show", `${rec.commit}:a.txt`], { cwd: repo, encoding: "utf8" })).toBe("changed\n");
  });
  it("--card names the thread; no card (or a bad one) is refused before anything is queued", async () => {
    const start = () => { throw new Error("started"); };
    expect(await queueLater({ ...o }, repo, { project: "", branch: "scratch", start })).toBe(2);
    expect(await queueLater({ ...o, card: "nope" }, repo, { project: "", branch: "scratch", start })).toBe(2);
    expect(await queueLater({ ...o }, "", { project: "", branch: "t318-x", start })).toBe(2);
    expect(fs.existsSync(dir + "/state/benches")).toBe(false);
    expect(await queueLater({ ...o, card: "T316" }, repo, { project: "", branch: "scratch", start: () => {} })).toBe(0);
    expect(read(records()[0]).card).toBe("T316");
  });
});

describe("the waiter", () => {
  // The half-hour wait below must never straddle the local closing minute.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 14, 23, 45)); });
  afterEach(() => { vi.useRealTimers(); });
  const queue = async () => {
    await queueLater({ label: "fps", cmd: ["node", "x"], out: null, limit: null }, repo, { project: "", branch: "t318-fps", start: () => {}, now: new Date(Date.now() - 30 * 60_000) });
    return path.join(dir, "state/benches", records().sort().at(-1)!);
  };
  it("waits while the PC is down (75) and a dropped link (76), then posts its numbers on the card's thread", async () => {
    const file = await queue();
    const codes = [75, 76, 75];
    const said: [string, string][] = [];
    const run = async (rec: any, resultFile: string) => {
      const code = codes.shift();
      if (code !== undefined) return { code, output: "ringmaster heavy: the pc isn't answering\n" };
      fs.writeFileSync(resultFile, JSON.stringify({ ran: true, code: 0, runSecs: 125, at: new Date().toISOString() }));
      return { code: 0, output: "ringmaster heavy: the pc is empty; this bench has it whole\nwarming up\nfps p50 61.2\nfps p1 48.0\n" };
    };
    expect(await waiter(file, { run, speak: (_p: any, id: string, text: string) => { said.push([id, text]); return ""; } })).toBe(0);
    expect(said).toHaveLength(1);
    expect(said[0][0]).toBe("T318");
    expect(said[0][1]).toMatch(/^Bench fps: warming up · fps p50 61\.2 · fps p1 48\.0, ran 2m05s, waited (2[6-9]|30) min$/);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ state: "posted", tries: 4 });
  });
  it("posts a failed run too (its exit), and says so when it couldn't run at all", async () => {
    const file = await queue();
    const said: string[] = [];
    const speak = (_p: any, _id: string, text: string) => { said.push(text); return ""; };
    await waiter(file, { speak, run: async (_r: any, rf: string) => { fs.writeFileSync(rf, JSON.stringify({ ran: true, code: 1, runSecs: 3 })); return { code: 1, output: "Error: no gpu\n" }; } });
    expect(said[0]).toMatch(/^Bench fps \(exit 1\): Error: no gpu, ran/);
    vi.setSystemTime(Date.now() + 1);
    const second = await queue();
    expect(await waiter(second, { speak, run: async () => ({ code: 2, output: "ringmaster heavy: no command\nbad args\n" }) })).toBe(1);
    expect(said[1]).toContain("Bench fps: didn't run: heavy exited 2 without running it. Last lines: bad args.");
    expect(JSON.parse(fs.readFileSync(second, "utf8")).state).toBe("failed");
  });
  it("a lost link's result (ran: false) isn't a result: it runs again", async () => {
    const file = await queue();
    const said: string[] = [];
    let n = 0;
    const run = async (_r: any, rf: string) => { fs.writeFileSync(rf, JSON.stringify(n++ ? { ran: true, code: 0, runSecs: 60 } : { ran: false, why: "the link to the PC dropped" })); return { code: n > 1 ? 0 : 76, output: "fps 60\n" }; };
    expect(await waiter(file, { run, speak: (_p: any, _i: string, t: string) => (said.push(t), "") })).toBe(0);
    expect(n).toBe(2);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^Bench fps: fps 60, ran 1m00s/);
  });
  it("a down PC (75) starts the dropped links over: drops on either side of a night off don't add up", async () => {
    const file = await queue();
    const codes = [76, 76, 75, 76, 76, 75, 76, 76];
    const said: string[] = [];
    const run = async (_r: any, rf: string) => {
      const code = codes.shift();
      if (code !== undefined) return { code, output: "" };
      fs.writeFileSync(rf, JSON.stringify({ ran: true, code: 0, runSecs: 1 }));
      return { code: 0, output: "ok\n" };
    };
    expect(await waiter(file, { run, speak: (_p: any, _i: string, t: string) => (said.push(t), "") })).toBe(0);
    expect(said[0]).toMatch(/^Bench fps: ok/);
  });
  it("is dropped, with a line on the thread, once its branch changed the code it was queued on; a guide or a merge of main isn't that", async () => {
    const g = (...x: string[]) => execFileSync("git", x, { cwd: repo, stdio: "pipe", encoding: "utf8" }).trim();
    const add = (f: string) => { fs.writeFileSync(path.join(repo, f), `${f} ${Date.now()}\n`); g("add", f); g("commit", "-q", "-m", f); };
    g("branch", "t318-fps");
    const rec = { card: "T318", project: repo, branch: "t318-fps", commit: g("rev-parse", "HEAD") };
    add("main.txt");
    g("checkout", "-q", "t318-fps"); add("notes.md"); g("merge", "-q", "--no-edit", "main");
    expect(outdated(rec)).toBe("");
    add("a.txt");
    expect(outdated(rec)).toBe("t318-fps has changed a.txt since it was queued");
    const file = await queue(), said: string[] = [];
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ...rec }));
    expect(await waiter(file, { run: async () => { throw new Error("ran"); }, speak: (_p: any, _i: string, x: string) => (said.push(x), "") })).toBe(1);
    expect(said[0]).toMatch(/^Bench fps dropped: t318-fps has changed a\.txt since it was queued/);
  });
  it("waits its turn, and steps aside for a waiting job twice at most", async () => {
    process.env.HEAVY_LATER_LOOK_MS = "5";
    const file = await queue(), said: string[] = [];
    let turns = 0, runs = 0;
    const run = async (_r: any, rf: string, _c: any, _n: any, _f: any, stop: () => string) => {
      runs++;
      fs.writeFileSync(rf + ".dispatch", "{}"); // it runs on the PC
      if (stop()) return { code: 143, output: "" };
      fs.writeFileSync(rf, JSON.stringify({ ran: true, code: 0, runSecs: 60 }));
      return { code: 0, output: "fps 60\n" };
    };
    try { expect(await waiter(file, { run, next: () => (turns++ < 2 ? "/another.json" : file), busy: () => true, speak: (_p: any, _i: string, x: string) => (said.push(x), "") })).toBe(0); }
    finally { delete process.env.HEAVY_LATER_LOOK_MS; }
    expect(runs).toBe(3);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).yields).toBe(2);
    expect(said).toHaveLength(1);
  });
  it("gives up after LOST_MAX dropped links", async () => {
    const file = await queue();
    const said: string[] = [];
    expect(await waiter(file, { speak: (_p: any, _i: string, t: string) => (said.push(t), ""), run: async () => ({ code: 76, output: "" }) })).toBe(1);
    expect(said[0]).toContain("its link to the PC dropped 3 times");
  });
});

describe("resultLine and ownLines", () => {
  it("keeps the job's last 6 lines, not heavy's own", () => {
    expect(ownLines("ringmaster heavy: x\non pc: y\n a \n\nb\n")).toEqual([" a", "b"]);
    const rec = { label: "perf", queuedAt: "2026-12-06T20:00:00" };
    const out = Array.from({ length: 9 }, (_, i) => `l${i}`).join("\n");
    expect(resultLine(rec, { code: 0, runSecs: 600, at: "2026-12-06T23:10:00" }, out)).toBe("Bench perf: l3 · l4 · l5 · l6 · l7 · l8, ran 10m00s, waited 180 min");
  });
});

describe("the tool guard reads heavy's switches (T516)", () => {
  it("--later, --close-pc and --card are heavy's, not the command", () => {
    const [h] = heavyRuns("ringmaster heavy fps --kind bench --later --card T318 node bench/fps.mjs");
    expect(h).toMatchObject({ kind: "bench", later: true, card: "T318" });
    expect(h.cmd).toBe("node bench/fps.mjs");
    const [c] = heavyRuns("ringmaster heavy fps --kind bench --close-pc --on pc node bench/fps.mjs");
    expect(c).toMatchObject({ closePc: true, on: "pc" });
    expect(c.cmd).toBe("node bench/fps.mjs");
  });
  it("a member's --later bench runs on the PC, so its command isn't judged as the laptop's", () => {
    expect(laptopRefusal("ringmaster heavy fps --kind bench --later pnpm test", "", {}, false, true)).toBeFalsy();
  });
});

describe("startWaiter: a unit of its own, so closing the member doesn't end it (T516 round 1)", () => {
  it("goes through systemd-run --user as ringmaster-bench-<id>, --collect, its output appended to the log, the env it needs passed", () => {
    const runner = dir + "/systemd-run";
    fs.writeFileSync(runner, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${dir}/runner-args"\n`, { mode: 0o755 });
    const file = dir + "/state/benches/T318-1-2.json";
    expect(startWaiter(file, { systemdRun: runner, env: { HEAVY_STATE: dir + "/state", PATH: "/bin", SECRET_TOKEN: "x" } })).toBe("unit ringmaster-bench-T318-1-2");
    const args = fs.readFileSync(dir + "/runner-args", "utf8").trim().split("\n");
    expect(args.slice(0, 5)).toEqual(["--user", "--unit", "ringmaster-bench-T318-1-2", "--collect", "--quiet"]);
    expect(args).toContain(`StandardOutput=append:${dir}/state/benches/T318-1-2.log`);
    expect(args).toContain(`--setenv=HEAVY_STATE=${dir}/state`);
    expect(args).toContain("--setenv=PATH=/bin");
    expect(args.join(" ")).not.toContain("SECRET_TOKEN");
    expect(args.slice(-3)).toEqual([expect.stringMatching(/core\/bench-later\.mjs$/), "run", file]);
  });
  it("with no systemd-run, a detached process instead", () => {
    // no record at the path, so the detached waiter just says so and ends
    fs.mkdirSync(dir + "/state/benches", { recursive: true });
    expect(startWaiter(dir + "/state/benches/T1-1-1.json", { systemdRun: dir + "/no-such-runner" })).toBe("detached");
  });
});

describe("the waiter runs the code it was queued with, not the worktree's (T516 round 2)", () => {
  // a slot reused for another card switches the queuing worktree's branch while the bench waits
  const heavy = (v: string) => `import fs from "node:fs";\nconsole.log("heavy ${v}");\nfs.writeFileSync(process.env.HEAVY_RESULT, JSON.stringify({ ran: true, code: 0, runSecs: 1, at: new Date().toISOString() }));\n`;
  it("queue, switch the worktree's branch: the waiter starts from the copy, runs the copy's heavy, then removes the copy", async () => {
    const g = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "ignore" });
    fs.mkdirSync(repo + "/core");
    fs.writeFileSync(repo + "/core/heavy.mjs", heavy("queued")); fs.writeFileSync(repo + "/core/bench-later.mjs", "");
    g("add", "-A"); g("commit", "-q", "-m", "queued");
    g("checkout", "-q", "-b", "t519-other"); fs.writeFileSync(repo + "/core/heavy.mjs", heavy("other card")); g("commit", "-qam", "other");
    g("checkout", "-q", "main");
    const runner = dir + "/systemd-run";
    fs.writeFileSync(runner, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${dir}/runner-args"\n`, { mode: 0o755 });
    const start = (f: string) => startWaiter(f, { systemdRun: runner, env: {} });
    expect(await queueLater({ label: "fps", cmd: ["node", "x"], out: null, limit: null }, repo, { cwd: repo, project: "", branch: "t516-x", start, here: repo + "/core" })).toBe(0);
    const [f] = records();
    const file = path.join(dir, "state/benches", f);
    const copy = path.join(dir, "state/benches", f.replace(/\.json$/, ""), "core");
    expect(read(f).code).toBe(copy);
    expect(fs.readFileSync(dir + "/runner-args", "utf8").trim().split("\n").slice(-3)).toEqual([copy + "/bench-later.mjs", "run", file]);
    g("checkout", "-q", "t519-other"); // the slot now runs another card
    const said: string[] = [];
    expect(await waiter(file, { speak: (_p: any, _i: string, t: string) => (said.push(t), "") })).toBe(0);
    expect(said[0]).toContain("heavy queued");
    expect(said[0]).not.toContain("other card");
    expect(fs.existsSync(path.dirname(copy))).toBe(false);
    expect(read(f).state).toBe("posted");
  });
  it("a failed bench removes its copy too", async () => {
    await queueLater({ label: "fps", cmd: ["node", "x"], out: null, limit: null }, repo, { project: "", branch: "t318-fps", start: () => {} });
    const [f] = records();
    expect(fs.existsSync(read(f).code + "/heavy.mjs")).toBe(true);
    expect(await waiter(path.join(dir, "state/benches", f), { speak: () => "", run: async () => ({ code: 2, output: "" }) })).toBe(1);
    expect(fs.existsSync(path.join(dir, "state/benches", f.replace(/\.json$/, "")))).toBe(false);
  });
});

describe("T518: the PM hears, the folder stays tidy, an old record still runs", () => {
  const benches = () => dir + "/state/benches";
  it("a bench's line goes to the PM's inbox too: a progress line in inbox/bench.jsonl, not led by the card's code", () => {
    const project = dir + "/proj";
    noteInbox({ project, card: "T318" }, "Bench fps: p50 61, ran 2m05s, waited 30 min", "", new Date("2026-12-06T21:00:00Z"));
    noteInbox({ project, card: "T318" }, "Bench fps: p50 61", "T318 isn't a card on the board");
    noteInbox({ project: "", card: "T318" }, "nowhere"); // no project: nothing written, nothing thrown
    const lines = fs.readFileSync(project + "/.ringmaster/inbox/bench.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines[0]).toEqual({ at: "2026-12-06T21:00:00.000Z", kind: "progress", text: "Bench fps: p50 61, ran 2m05s, waited 30 min (on T318's thread)" });
    expect(lines[1].text).toBe("Bench fps: p50 61 (couldn't post it on T318's thread: T318 isn't a card on the board)");
  });

  it("pruneBenches: old finished records go whole; a dead waiter's record is ended and its copy removed; live and young ones stay", () => {
    const now = Date.now(), day = 86_400_000;
    fs.mkdirSync(benches(), { recursive: true });
    const make = (id: string, state: string, ageMs: number, copy = true) => {
      const f = path.join(benches(), `${id}.json`);
      fs.writeFileSync(f, JSON.stringify({ id, state, card: id.split("-")[0], label: "fps", project: dir + "/proj" }));
      fs.writeFileSync(path.join(benches(), `${id}.log`), "log");
      fs.writeFileSync(path.join(benches(), `${id}.result.json`), "{}");
      if (copy) { fs.mkdirSync(path.join(benches(), id, "core"), { recursive: true }); fs.writeFileSync(path.join(benches(), id, "core", "heavy.mjs"), ""); }
      const t = new Date(now - ageMs); fs.utimesSync(f, t, t);
      if (copy) fs.utimesSync(path.join(benches(), id), t, t);
    };
    make("T1-old", "posted", (KEEP_DAYS + 1) * day, false);
    make("T2-oldfail", "failed", (KEEP_DAYS + 2) * day);
    make("T3-recent", "posted", 2 * day); // a copy left by a killed waiter's finally: the copy goes, the record stays
    make("T4-dead", "waiting", (START_MIN + 5) * 60_000);
    make("T5-live", "waiting", 3 * day);
    make("T6-starting", "waiting", 60_000);
    fs.mkdirSync(path.join(benches(), "T7-orphan", "core"), { recursive: true }); // a copy with no record (a queue that died)
    const t = new Date(now - (START_MIN + 1) * 60_000); fs.utimesSync(path.join(benches(), "T7-orphan"), t, t);
    fs.mkdirSync(path.join(benches(), "T8-copying", "core"), { recursive: true }); // being copied right now
    // T528: a log and a result with no record beside them go after KEEP_DAYS; younger ones stay
    const orphan = (n: string, ageMs: number) => { const f = path.join(benches(), n); fs.writeFileSync(f, "x"); const t = new Date(now - ageMs); fs.utimesSync(f, t, t); };
    orphan("T9-gone.log", (KEEP_DAYS + 1) * day); orphan("T9-gone.result.json", (KEEP_DAYS + 1) * day);
    orphan("T10-young.log", 2 * day); orphan("T10-young.result.json", 2 * day);
    const runs = (f: string) => f.endsWith("T5-live.json");
    const did = pruneBenches({ dir: benches(), now, runs });
    expect(did.removed.sort()).toEqual(["T1-old", "T2-oldfail"]);
    expect(did.ended).toEqual(["T4-dead"]);
    expect(did.copies.sort()).toEqual(["T3-recent", "T4-dead", "T7-orphan"]);
    expect(did.orphans.sort()).toEqual(["T9-gone.log", "T9-gone.result.json"]);
    expect(fs.readdirSync(benches()).sort()).toEqual([
      "T10-young.log", "T10-young.result.json",
      "T3-recent.json", "T3-recent.log", "T3-recent.result.json",
      "T4-dead.json", "T4-dead.log", "T4-dead.result.json",
      "T5-live", "T5-live.json", "T5-live.log", "T5-live.result.json",
      "T6-starting", "T6-starting.json", "T6-starting.log", "T6-starting.result.json",
      "T8-copying",
    ]);
    expect(JSON.parse(fs.readFileSync(path.join(benches(), "T4-dead.json"), "utf8"))).toMatchObject({ state: "failed", posted: expect.stringContaining("Queue it again") });
    // T528: the PM hears of the lost bench, and only of it: one progress line in inbox/bench.jsonl naming its card
    const told = fs.readFileSync(dir + "/proj/.ringmaster/inbox/bench.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ kind: "progress", text: expect.stringMatching(/^Bench fps: lost: the copied core is gone.*Queue it again.*T4/) });
    // a second tidy finds it already failed: no second line
    pruneBenches({ dir: benches(), now, runs });
    expect(fs.readFileSync(dir + "/proj/.ringmaster/inbox/bench.jsonl", "utf8").trim().split("\n")).toHaveLength(1);
  });

  it("waiterRuns finds a waiter by its command line in /proc", () => {
    const proc = dir + "/proc";
    const at = (pid: string, argv: string[]) => { fs.mkdirSync(`${proc}/${pid}`, { recursive: true }); fs.writeFileSync(`${proc}/${pid}/cmdline`, argv.join("\0") + "\0"); };
    at("12", ["/usr/bin/node", "/s/benches/T1-1-1/core/bench-later.mjs", "run", "/s/benches/T1-1-1.json"]);
    at("13", ["bash", "-c", "cat /s/benches/T2-1-1.json"]);
    fs.mkdirSync(`${proc}/self`, { recursive: true });
    expect(waiterRuns("/s/benches/T1-1-1.json", proc)).toBe(true);
    expect(waiterRuns("/s/benches/T2-1-1.json", proc)).toBe(false);
    expect(waiterRuns("/s/x.json", dir + "/no-proc")).toBe(true); // nothing to read: nothing swept on a guess
  });

  it("queueing tidies first; a copy that fails partway leaves nothing behind and queues nothing", async () => {
    const pruned: string[] = [];
    const o = { label: "fps", cmd: ["node", "x"], out: null, limit: null };
    expect(await queueLater({ ...o }, repo, { project: "", branch: "t318-fps", start: () => {}, prune: ({ dir: d }: { dir: string }) => pruned.push(d) })).toBe(0);
    expect(pruned).toEqual([benches()]);
    const here = dir + "/core-src";
    fs.mkdirSync(here); fs.writeFileSync(here + "/a.mjs", "a"); fs.writeFileSync(here + "/b.mjs", "b"); fs.chmodSync(here + "/b.mjs", 0);
    const before = fs.readdirSync(benches()).sort();
    try {
      expect(await queueLater({ ...o }, repo, { project: "", branch: "t318-fps", start: () => { throw new Error("started"); }, here })).toBe(1);
    } finally { fs.chmodSync(here + "/b.mjs", 0o644); }
    expect(fs.readdirSync(benches()).sort()).toEqual(before);
  });

  it("an old record with no copied core (queued before the copy): its waiter starts from this core/, and nothing is removed", async () => {
    fs.mkdirSync(benches(), { recursive: true });
    const file = path.join(benches(), "T318-1-1.json");
    fs.writeFileSync(file, JSON.stringify({ id: "T318-1-1", card: "T318", label: "fps", cmd: ["node", "x"], cwd: repo, cwdRel: "", project: "", commit: "x", branch: "t318-fps", queuedAt: new Date().toISOString(), state: "waiting", tries: 0 }));
    fs.mkdirSync(path.join(benches(), "T318-1-1", "keep"), { recursive: true }); // a folder by its name that isn't its copy
    const runner = dir + "/systemd-run";
    fs.writeFileSync(runner, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${dir}/runner-args"\n`, { mode: 0o755 });
    startWaiter(file, { systemdRun: runner, env: {} });
    expect(fs.readFileSync(dir + "/runner-args", "utf8").trim().split("\n").slice(-3)).toEqual([path.resolve(__dirname, "../core/bench-later.mjs"), "run", file]);
    const said: string[] = [];
    expect(await waiter(file, { speak: (_p: any, _i: string, t: string) => (said.push(t), ""), run: async (_r: any, rf: string) => { fs.writeFileSync(rf, JSON.stringify({ ran: true, code: 0, runSecs: 1 })); return { code: 0, output: "fps 60\n" }; } })).toBe(0);
    expect(said[0]).toMatch(/^Bench fps: fps 60/);
    expect(fs.existsSync(path.join(benches(), "T318-1-1", "keep"))).toBe(true);
  });
});

describe("--later end to end (T518): the real heavy, its BENCH_BUSY retry, the real say onto the card's thread", () => {
  const h = heavyE2E();
  it("queues, waits out a PC busy with a job from elsewhere once, runs, posts on T9's thread and the PM's inbox", { timeout: 90_000 }, async () => {
    const { dir: d, laptop, home } = h.paths();
    // the card: a brief on the board, a branch naming it
    fs.mkdirSync(laptop + "/.ringmaster/tasks", { recursive: true });
    fs.writeFileSync(laptop + "/.ringmaster/tasks/T9-perf.md", "# T9: perf\n");
    h.sh(laptop, "git", "checkout", "-q", "-b", "t9-perf");
    fs.writeFileSync(laptop + "/bench.sh", 'echo "fps p50 61.2"\n');
    // the unit runner records its args and starts nothing: the test runs the waiter itself
    fs.writeFileSync(d + "/systemd-run", `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${d}/runner-args"\n`, { mode: 0o755 });
    // Keep this retry test inside the allowed window at any hour, including across midnight.
    const hour = new Date().getHours();
    const clock = (offset: number) => String((hour + offset + 24) % 24).padStart(2, "0") + ":00";
    const benchLaterHours = `${clock(-2)}-${clock(3)}`;
    fs.writeFileSync(d + "/machine.json", JSON.stringify({ benchLaterHours }));
    const e = h.env({ BENCH_LATER_SYSTEMD_RUN: d + "/systemd-run", HEAVY_BENCH_RETRY_MS: "2000", HEAVY_LATER_RETRY_MS: "200" });
    delete (e as any).TEST_WORKERS;
    const q = h.heavy(["perf", "--kind", "bench", "--later", "bash", "bench.sh"], { BENCH_LATER_SYSTEMD_RUN: d + "/systemd-run" });
    expect(q.code).toBe(0);
    expect(q.out).toContain(benchLaterHours);
    expect(q.out).toContain("its numbers go on T9's thread");
    const args = fs.readFileSync(d + "/runner-args", "utf8").trim().split("\n");
    const [waiterJs, run, record] = args.slice(-3);
    expect(run).toBe("run");
    // The first unit never started. Recover the real queued snapshot and run
    // the replacement from the same copied core after the startup grace.
    fs.utimesSync(record, 0, 0);
    const starts: string[] = [];
    recoverBenches({ dir: path.dirname(record), runs: () => false, start: (file: string) => starts.push(file) });
    expect(starts).toEqual([record]);
    const marker = record.replace(/\.json$/, ".result.json.dispatch");
    // a job from elsewhere holds the PC's one slot: the bench's PC side finds it busy and lets go (BENCH_BUSY) once
    fs.mkdirSync(home + "/.heavy-slots", { recursive: true });
    fs.writeFileSync(home + "/.heavy-slots/0.who", "ci job\n");
    const other = spawn("flock", [home + "/.heavy-slots/0.lock", "sleep", "60"], { stdio: "ignore", detached: true });
    await new Promise((r) => setTimeout(r, 300));
    const w = spawn(process.execPath, [waiterJs, run, record], { cwd: laptop, env: e });
    let out = "";
    w.stdout.on("data", (b) => (out += b)); w.stderr.on("data", (b) => (out += b));
    const ended = new Promise<number | null>((r) => w.on("exit", r));
    try {
      const t = Date.now() + 60_000;
      const until = async (ready: () => boolean) => {
        while (!ready()) {
          if (Date.now() > t) throw new Error("timed out waiting for BENCH_BUSY:\n" + out);
          await new Promise(r => setTimeout(r, 50));
        }
      };
      await until(() => out.includes("this bench is waiting for the pc to be empty"));
      expect(JSON.parse(fs.readFileSync(marker, "utf8"))).toMatchObject({ pc: "pc-host", token: expect.stringMatching(/^[a-f0-9]{24}$/) });
      await until(() => out.includes("this bench lets its slots go and waits again"));
      // The remote message precedes ssh exit. Observe cleanup during heavy's
      // own backoff, while the first waiter attempt still owns the run.
      await until(() => !fs.existsSync(marker));
      expect(fs.existsSync(marker)).toBe(false);
      expect(JSON.parse(fs.readFileSync(record, "utf8")).tries).toBe(1);
    } finally { try { process.kill(-other.pid!); } catch {} }
    expect(await ended).toBe(0);
    expect(out).toContain("the pc is empty; this bench has it whole");
    const thread = fs.readFileSync(laptop + "/.ringmaster/card-chats/T9.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(thread).toHaveLength(1);
    expect(thread[0]).toMatchObject({ from: "pm", text: expect.stringMatching(/^Bench perf: fps p50 61\.2, ran \S+, waited \d+ min$/) });
    const inbox = JSON.parse(fs.readFileSync(laptop + "/.ringmaster/inbox/bench.jsonl", "utf8").trim());
    expect(inbox).toMatchObject({ kind: "progress", text: `${thread[0].text} (on T9's thread)` });
    expect(JSON.parse(fs.readFileSync(record, "utf8"))).toMatchObject({ state: "posted", card: "T9", branch: "t9-perf" });
    expect(fs.existsSync(record.replace(/\.json$/, ""))).toBe(false); // its copy of core/ went with it
  });
});
