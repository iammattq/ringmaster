// T516: `ringmaster heavy <label> --kind bench --later` returns at once (queueLater: a record and a detached waiter);
// the waiter runs it when it can (the PC down: again later, never the laptop) and posts its numbers on the card's thread.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { queueLater, resultLine, waiter, ownLines, startWaiter } from "../core/bench-later.mjs";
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
  const queue = async () => {
    await queueLater({ label: "fps", cmd: ["node", "x"], out: null, limit: null }, repo, { project: "", branch: "t318-fps", start: () => {}, now: new Date(Date.now() - 30 * 60_000) });
    return path.join(dir, "state/benches", records()[0]);
  };
  it("waits while the PC is down (75) and a dropped link (76), then posts its numbers on the card's thread", async () => {
    const file = await queue();
    const codes = [75, 76, 75];
    const said: [string, string][] = [];
    const run = async (rec: any, resultFile: string) => {
      const code = codes.shift();
      if (code !== undefined) return { code, output: "ringmaster heavy: the pc isn't answering\n" };
      fs.writeFileSync(resultFile, JSON.stringify({ code: 0, runSecs: 125, at: new Date().toISOString() }));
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
    await waiter(file, { speak, run: async (_r: any, rf: string) => { fs.writeFileSync(rf, JSON.stringify({ code: 1, runSecs: 3 })); return { code: 1, output: "Error: no gpu\n" }; } });
    expect(said[0]).toMatch(/^Bench fps \(exit 1\): Error: no gpu, ran/);
    expect(await waiter(file, { speak, run: async () => ({ code: 2, output: "ringmaster heavy: no command\nbad args\n" }) })).toBe(1);
    expect(said[1]).toContain("Bench fps: didn't run: heavy exited 2 without running it. Last lines: bad args.");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).state).toBe("failed");
  });
  it("a lost link's times line (code 76) isn't a result: it runs again", async () => {
    const file = await queue();
    const said: string[] = [];
    let n = 0;
    const run = async (_r: any, rf: string) => { fs.writeFileSync(rf, JSON.stringify({ code: n++ ? 0 : 76, runSecs: 60 })); return { code: n > 1 ? 0 : 76, output: "fps 60\n" }; };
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
      fs.writeFileSync(rf, JSON.stringify({ code: 0, runSecs: 1 }));
      return { code: 0, output: "ok\n" };
    };
    expect(await waiter(file, { run, speak: (_p: any, _i: string, t: string) => (said.push(t), "") })).toBe(0);
    expect(said[0]).toMatch(/^Bench fps: ok/);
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
  const heavy = (v: string) => `import fs from "node:fs";\nconsole.log("heavy ${v}");\nfs.writeFileSync(process.env.HEAVY_RESULT, JSON.stringify({ code: 0, runSecs: 1, at: new Date().toISOString() }));\n`;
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
