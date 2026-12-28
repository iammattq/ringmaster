// T769: a suite or repeat job on the PC that prints nothing for 5 minutes is stopped there with the time limit's exit
// (124), and heavy names the test file still running; a parked member's stalled PC job rings the PM once. heavy end to
// end with ssh stubbed (test/helpers/heavy-e2e.ts) and a short silence; the watchdog and the check-in as their CLIs run.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { JOB_LIMIT, silentLimit, testProgress } from "../core/heavy.mjs";
import { CORE, data, dir as proj, env, read, write } from "./helpers/harness";
import { fakeClaude } from "./helpers/fake-claude";
import { heavyE2E } from "./helpers/heavy-e2e";

describe("silentLimit", () => {
  it("5 minutes for a suite or repeat job; none for the others, --limit none or a machine that sets 0", () => {
    expect(silentLimit("suite", null, JOB_LIMIT)).toEqual({ secs: 300, words: "5 min" });
    expect(silentLimit("repeat", 45, JOB_LIMIT)).toEqual({ secs: 300, words: "5 min" });
    for (const k of ["capture", "bench", "build", null]) expect(silentLimit(k, null, JOB_LIMIT)).toBeNull();
    expect(silentLimit("suite", "none", JOB_LIMIT)).toBeNull();
    expect(silentLimit("suite", null, { ...JOB_LIMIT, silentMin: 0 })).toBeNull();
    expect(silentLimit("suite", null, { ...JOB_LIMIT, silentMin: 12 })).toEqual({ secs: 720, words: "12 min" });
  });
});

describe("testProgress: the files a run hasn't finished, from vitest's output", () => {
  const after = (cmd: string[], out: string, all: string[] = [], err = "") => { const p = testProgress(cmd); p.read(out); p.read(err, "err"); return p.lines(() => all); };
  const named = ["env", "TEST_ALL=1", "pnpm", "exec", "vitest", "run", "test/a.test.ts", "./test/b.test.ts", "test/c.test.tsx"];

  it("the named files less the finished ones, colours, project names and failures aside", () => {
    expect(after(named, "\x1b[32m ✓\x1b[39m test/a.test.ts \x1b[2m(3 tests)\x1b[22m 9ms\n ❯ |unit| test/c.test.tsx (2 tests | 1 failed) 12ms\n     × says so 4ms\n")).toEqual(["still running: test/b.test.ts (2 files finished)"]);
    expect(after(named, " ✓ test/a.test.ts (1 test) 9ms\n")).toEqual(["not finished (running or still to start): test/b.test.ts, test/c.test.tsx (1 file finished)"]);
    expect(after(["sh", "-c", "pnpm exec vitest run 'test/a.test.ts'"], "")).toEqual(["still running: test/a.test.ts (0 files finished)"]);
  });

  it("a file whose tests have logged, or ended one by one (verbose), is told from one still to start", () => {
    expect(after(named, " ✓ test/a.test.ts (1 test) 9ms\nstdout | test/b.test.ts > loops\nround 1\n")).toEqual(["started and not finished: test/b.test.ts (1 file finished)", "named and not finished: test/c.test.tsx"]);
    const ticks = Array.from({ length: 12 }, (_, i) => ` ✓ test/f${i}.test.ts > one > two 3ms\n`).join("");
    expect(after(["pnpm", "test"], ticks)).toEqual(["a test ended in, latest first (the verbose reporter doesn't say when a file is done): test/f11.test.ts, test/f10.test.ts, test/f9.test.ts, test/f8.test.ts, test/f7.test.ts, test/f6.test.ts, test/f5.test.ts, test/f4.test.ts and 4 more"]);
    expect(after(named, " ✓ test/a.test.ts > one 3ms\n ✓ test/c.test.tsx > one 3ms\n")[0]).toBe("no test ended yet in: test/b.test.ts");
    expect(after(["pnpm", "test"], "", [], "stderr | test/b.test.ts > loops\n")).toEqual(["started and not finished: test/b.test.ts (0 files finished)"]);
  });

  it("starts over at each run of a repeat job", () => {
    const one = " RUN  v5.1.1 /x\n\n ✓ test/a.test.ts (1 test) 9ms\n";
    expect(after(["sh", "-c", "for i in 1 2; do npx vitest run test/a.test.ts; done"], one + " RUN  v5.1.1 /x\n\n")).toEqual(["still running: test/a.test.ts (0 files finished)"]);
    expect(after(["sh", "-c", "for i in 1 2; do npx vitest run test/a.test.ts; done"], one)).toEqual(["every test file the command names had finished (1 file finished)"]);
  });

  it("with no file named: what's left of the repo's test files when few, else what the output does give", () => {
    const out = " ✓ test/a.test.ts (1 test) 9ms\n";
    expect(after(["pnpm", "test"], out, ["test/a.test.ts", "test/z.test.ts"])).toEqual(["not finished, of the repo's test files (the run may leave some out): test/z.test.ts (1 file finished)"]);
    expect(after(["pnpm", "test"], out, Array.from({ length: 40 }, (_, i) => `test/f${i}.test.ts`))).toEqual(["the output doesn't name the file still running: 1 file finished, the last test/a.test.ts. Name the files in the command to see which one it is"]);
  });

  it("reads a line that comes in pieces", () => {
    const p = testProgress(named);
    for (const c of " ✓ test/a.test.ts (3 tests) 9ms\n") p.read(c);
    expect(p.lines()[0]).toContain("test/b.test.ts, test/c.test.tsx (1 file finished)");
  });
});

describe("a silent PC test job, end to end", () => {
  const h = heavyE2E();
  let dir: string, laptop: string, home: string;
  beforeEach(() => {
    ({ dir, laptop, home } = h.paths());
    // 3 seconds stand for the 5 minutes
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ pcJobLimit: { silentMin: 0.05 } }));
  });
  const free = (f: string) => spawnSync("flock", ["-n", f, "true"]).status === 0;
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const cards = () => { const d = dir + "/locks/heavy-jobs"; return fs.existsSync(d) ? fs.readdirSync(d).map((f) => JSON.parse(fs.readFileSync(`${d}/${f}`, "utf8"))) : []; };

  it("a looping job is stopped, its slots freed, exit 124, and its running file named", { timeout: 40_000 }, () => {
    fs.writeFileSync(laptop + "/loop.sh", 'echo $$ > "$HOME/pid"\necho " ✓ test/a.test.ts (3 tests) 9ms"\nwhile :; do sleep 0.05; done\n');
    const t = Date.now();
    const r = h.heavy(["t769", "--kind", "suite", "--on", "pc", "bash", "loop.sh", "test/a.test.ts", "test/b.test.ts"]);
    expect(r.code).toBe(124);
    expect(Date.now() - t).toBeLessThan(25_000);
    expect(r.out).toContain(" ✓ test/a.test.ts (3 tests) 9ms");
    expect(r.err).toContain("ringmaster heavy: stopped too if it prints nothing for 3 s");
    expect(r.err).toContain("ringmaster heavy: stopped after 3 s with no output, so it is likely stuck. The PC side is stopped and its slot free. Nothing runs it again on its own.");
    expect(r.err).toContain("ringmaster heavy: still running: test/b.test.ts (1 file finished)");
    expect(alive(Number(fs.readFileSync(home + "/pid", "utf8")))).toBe(false);
    expect(free(home + "/.heavy-slots/0.lock")).toBe(true);
    expect(free(dir + "/locks/heavy-pc.lock")).toBe(true);
    expect(cards()).toEqual([expect.objectContaining({ label: "t769", state: "limit", limit: "stopped after 3 s with no output", silent: true, silentSecs: 3, startedAt: expect.any(String), outAt: expect.any(String) })]);
    expect(JSON.parse(fs.readFileSync(dir + "/state/heavy-times.jsonl", "utf8").trim())).toMatchObject({ label: "t769", code: 124 });
  });

  it("a job that keeps printing runs past it, on either stream, and keeps its own exit code and all its output", { timeout: 40_000 }, () => {
    fs.writeFileSync(laptop + "/chatty.sh", 'for i in 1 2 3 4; do sleep 1; echo "tick $i"; done; for i in 5 6 7 8; do sleep 1; echo "tick $i" >&2; done\nhead -c 300000 /dev/zero | tr "\\0" x; echo; echo last\nexit 3\n');
    const r = h.heavy(["t769", "--kind", "repeat", "--on", "pc", "bash", "chatty.sh"]);
    expect(r.code).toBe(3);
    expect(r.out).toContain("tick 4");
    expect(r.out.match(/x{300000}\nlast\n/)).not.toBeNull();
    expect(r.err).toContain("tick 8");
    expect(r.err).not.toContain("with no output");
    expect(cards()).toEqual([]);
  });

  it("a slow reader gets all of it, and one that has gone doesn't change the job's exit", { timeout: 40_000 }, () => {
    fs.writeFileSync(laptop + "/big.sh", 'head -c 3000000 /dev/zero | tr "\\0" x; echo; echo last\nexit 3\n');
    const via = (reader: string) => spawnSync("bash", ["-c", `"$0" heavy t769 --kind suite --on pc bash big.sh 2>/dev/null | ${reader}; echo "exit \${PIPESTATUS[0]}"`, path.resolve(__dirname, "../bin/ringmaster")], { cwd: laptop, env: h.env() as NodeJS.ProcessEnv, encoding: "utf8" }).stdout;
    const all = via("(sleep 4; tail -c 200)");
    expect(all).toContain("x\nlast\n");
    expect(all).toMatch(/on the pc \(exit 3\).*\nexit 3\n$/);
    expect(via("head -c 10 >/dev/null")).toBe("exit 3\n");
  });

  /** A reader that takes nothing: it goes once the file $1 is there (heavy has ended), or after `secs`. */
  const idle = (secs: number) => `timeout ${secs} bash -c 'until [ -e "$0" ]; do sleep 0.1; done' "$1"`;
  it("a reader that takes nothing doesn't keep heavy up once the job has ended", { timeout: 40_000 }, () => {
    // small enough for the job to end: past RELAY_MAX it would be held back until the reader goes
    fs.writeFileSync(laptop + "/big.sh", 'head -c 700000 /dev/zero | tr "\\0" x\n');
    // the reader never reads, and goes once heavy has ended, or 15 s in; heavy itself is timed
    const r = spawnSync("bash", ["-c", `exec 3>&1; { "$0" heavy t769 --kind suite --on pc bash big.sh 2>/dev/null; echo "exit $? after $SECONDS" >&3; touch "$1"; } | ${idle(15)}`, path.resolve(__dirname, "../bin/ringmaster"), home + "/ended"], { cwd: laptop, env: h.env({ HEAVY_READER_MS: "500" }) as NodeJS.ProcessEnv, encoding: "utf8" });
    const [, code, secs] = /^exit (\d+) after (\d+)\n$/.exec(r.stdout) ?? [];
    expect(code).toBe("0");
    expect(Number(secs)).toBeLessThan(10);
    expect(cards()).toEqual([]);
  });

  it("a job held back by a reader that takes nothing is stopped too, and its slot freed", { timeout: 40_000 }, () => {
    fs.writeFileSync(laptop + "/big.sh", 'head -c 5000000 /dev/zero | tr "\\0" x\n');
    const r = spawnSync("bash", ["-c", `exec 3>&1; { "$0" heavy t769 --kind suite --on pc bash big.sh 2>&3; echo "exit $? after $SECONDS" >&3; touch "$1"; } | ${idle(25)}`, path.resolve(__dirname, "../bin/ringmaster"), home + "/ended"], { cwd: laptop, env: h.env({ HEAVY_READER_MS: "500" }) as NodeJS.ProcessEnv, encoding: "utf8" });
    expect(r.stdout).toContain("held back because nothing reads its output here");
    const [, code, secs] = /^exit (\d+) after (\d+)$/m.exec(r.stdout) ?? [];
    expect(code).toBe("124");
    expect(Number(secs)).toBeLessThan(20);
  });

  it("the same with both streams in one pipe, the output on stderr", { timeout: 40_000 }, () => {
    fs.writeFileSync(laptop + "/big.sh", 'head -c 5000000 /dev/zero | tr "\\0" x >&2\n');
    const r = spawnSync("bash", ["-c", `exec 3>&1; { "$0" heavy t769 --kind suite --on pc bash big.sh 2>&1; echo "exit $? after $SECONDS" >&3; touch "$1"; } | ${idle(25)}`, path.resolve(__dirname, "../bin/ringmaster"), home + "/ended"], { cwd: laptop, env: h.env({ HEAVY_READER_MS: "500" }) as NodeJS.ProcessEnv, encoding: "utf8" });
    const [, code, secs] = /^exit (\d+) after (\d+)$/m.exec(r.stdout) ?? [];
    expect(code).toBe("124");
    expect(Number(secs)).toBeLessThan(20);
    expect(free(home + "/.heavy-slots/0.lock")).toBe(true);
  });

  it("a job that writes the end line itself and then hangs is still stopped", { timeout: 40_000 }, () => {
    // the token is in the PC script's text: a parent's command line, a few up
    fs.writeFileSync(laptop + "/forge.sh", `p=$PPID; t=
for i in 1 2 3 4 5 6; do
  [ -n "$t" ] || t=$(grep -ao 'starting the job [a-f0-9]\\{24\\}' /proc/$p/cmdline | head -1 | grep -o '[a-f0-9]*$')
  p=$(ps -o ppid= -p $p | tr -d ' ')
done
printf '\\nringmaster heavy: the job ended %s rc=0\\n' "$t" >&2
sleep 30
`);
    const r = h.heavy(["t769", "--kind", "suite", "--on", "pc", "--limit", "0.4", "bash", "forge.sh"]);
    expect(r.err).toMatch(/the job ended [a-f0-9]{24} rc=0/);
    expect(r.code).toBe(124);
    expect(r.err).toContain("stopped after 3 s with no output");
  });

  it("an install that prints the start mark's words and then goes quiet doesn't start the clock", { timeout: 40_000 }, () => {
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: 'echo "ringmaster heavy: starting the job"; sleep 6' } }));
    for (const d of ["proj", "proj-1"]) fs.rmSync(`${home}/${d}/.git/heavy-lockfile`);
    const r = h.heavy(["t769", "--kind", "suite", "--on", "pc", "bash", "-c", "echo ran; exit 3"]);
    expect(r.err).toContain("installing (the lockfile changed)");
    expect(r.out).toContain("ran\n");
    expect(r.code).toBe(3);
  });

  it("goes quiet right after a burst on stderr that comes with the start mark: still stopped", { timeout: 40_000 }, () => {
    fs.writeFileSync(laptop + "/burst.sh", 'head -c 60000 /dev/zero | tr "\\0" y >&2; echo >&2\nwhile :; do sleep 0.05; done\n');
    const r = h.heavy(["t769", "--kind", "suite", "--on", "pc", "--limit", "0.4", "bash", "burst.sh", "test/b.test.ts"]);
    expect(r.code).toBe(124);
    expect(r.err).toContain("stopped after 3 s with no output");
  });

  it("a quiet build, and a quiet suite with --limit none, are left alone", { timeout: 60_000 }, () => {
    fs.writeFileSync(laptop + "/quiet.sh", "sleep 4.5\n");
    for (const how of [["--kind", "build"], ["--kind", "suite", "--limit", "none"]]) {
      const r = h.heavy(["t769", ...how, "--on", "pc", "bash", "quiet.sh"]);
      expect(r.code).toBe(0);
      expect(r.err).not.toContain("prints nothing for");
    }
  });
});

describe("a parked member's stalled PC job", () => {
  let live: ReturnType<typeof spawn> | null = null;
  afterEach(() => { live?.kill(); live = null; });
  const started = new Date(Date.now() - 30 * 60000).toISOString();
  const ago = (mins: number) => new Date(Date.now() - mins * 60000).toISOString();
  const tree = () => {
    const t = path.join(proj, "eng1");
    fs.mkdirSync(t);
    execFileSync("git", ["-C", t, "init", "-q", "-b", "work"]);
    execFileSync("git", ["-C", t, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"]);
    return t;
  };
  const board = (t: string, o: Record<string, unknown> = { park: "held until T50 merges", parkSince: ago(60) }) =>
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng1", tree: t, now: "T96: a task", ...o }], done: [] });
  const card = (t: string, fields: Record<string, unknown>) => {
    live ??= spawn("sleep", ["60"], { stdio: "ignore" });
    write(`${proj}/locks/heavy-jobs/${live.pid}.json`, { tree: t, label: "t96-suite", kind: "suite", machine: "pc", state: "running", since: started, startedAt: started, limitSecs: 3600, silentSecs: 300, outAt: ago(0), ...fields });
  };
  const e = (extra: Record<string, string> = {}) => env({ HEAVY_LOCK_DIR: proj + "/locks", ...extra });
  const tick = (extra: Record<string, string> = {}) => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: e(extra), stdio: "pipe" }); return read(data("watch.json")); };
  const pm = (w: { pm?: { id: string; title: string; what: string }[] }) => (w.pm ?? []).filter(r => r.id.startsWith("J-"));

  it("rings the PM once, naming the member and the job, off the designer's board; a healthy one stays quiet", () => {
    const t = tree();
    board(t);
    card(t, {});
    expect(pm(tick())).toEqual([]);
    card(t, { outAt: ago(9) });
    const w = tick();
    expect(pm(w)).toHaveLength(1);
    expect(pm(w)[0].title).toBe("eng1 is parked and its PC job t96-suite stalled");
    expect(pm(w)[0].what).toContain("its suite job t96-suite on the PC has printed nothing for 9 min and is still running");
    expect(w.runs).toEqual([]);
    // heavy stops it: the same alarm, by the same id and title, so the check-in doesn't ring again; nor after a new park
    card(t, { state: "limit", limit: "stopped after 5 min with no output", silent: true, since: ago(0) });
    const ended = pm(tick())[0];
    expect([ended.id, ended.title]).toEqual([pm(w)[0].id, pm(w)[0].title]);
    expect(ended.what).toContain("was stopped after 5 min with no output. Nothing runs it again on its own: its output names the test file it was on");
    board(t, {});
    expect(pm(tick()).map((r) => r.id)).toEqual([ended.id]);
    // a tick that can't see the jobs keeps it
    expect(pm(tick({ SESSIONS_SEES: "0" })).map((r) => r.id)).toEqual([ended.id]);
    // its next job takes the card down, and the alarm with it
    card(t, {});
    expect(pm(tick())).toEqual([]);
  });

  it("rings for a job past its time limit, of any kind", () => {
    const t = tree();
    board(t);
    card(t, { kind: "bench", silentSecs: undefined, outAt: undefined, startedAt: ago(70) });
    expect(pm(tick())[0].what).toContain("its bench job t96-suite on the PC is past its 60 min limit and still running");
  });

  it("not for a job waiting for its slot, one stopped before the park, or a member who isn't parked", () => {
    const t = tree();
    board(t);
    card(t, { startedAt: undefined, outAt: undefined, silentSecs: undefined, limitSecs: undefined, since: ago(170) });
    expect(pm(tick())).toEqual([]);
    card(t, { state: "limit", limit: "stopped after 5 min with no output", silent: true, since: ago(90) });
    expect(pm(tick())).toEqual([]);
    board(t, {});
    card(t, { state: "limit", limit: "stopped after 5 min with no output", silent: true, since: ago(1) });
    expect(pm(tick())).toEqual([]);
  });

  it("a member waiting on the designer counts as parked, from when the item was asked", async () => {
    const t = tree();
    board(t, {});
    fakeClaude(proj);
    const claude = spawn(proj + "/claude", ["60"], { cwd: t, stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 100));
      write(data("decisions.json"), { decide: [{ id: "D-T96", q: "T96: which one?", asked: ago(60) }], look: [], run: [] });
      card(t, { state: "limit", limit: "stopped after 5 min with no output", silent: true, since: ago(90) });
      expect(pm(tick())).toEqual([]);
      card(t, { outAt: ago(9) });
      const w = tick();
      expect(pm(w)).toHaveLength(1);
      expect(pm(w)[0].what).toContain("eng1 is parked (waiting on the designer: D-T96), and its suite job t96-suite on the PC has printed nothing for 9 min");
      expect(w.runs).toEqual([]);
    } finally { claude.kill(); }
  });

  it("the check-in gives it to the PM as one alarm line", () => {
    const t = tree();
    board(t);
    const checkin = () => spawnSync("node", [CORE + "/checkin.mjs"], { env: e(), encoding: "utf8" }).stdout;
    card(t, {});
    tick(); checkin();
    card(t, { outAt: ago(9) });
    tick();
    expect(checkin()).toContain("alarm: eng1 is parked and its PC job t96-suite stalled");
    tick();
    expect(checkin()).not.toContain("t96-suite stalled");
  });
});
