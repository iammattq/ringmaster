// T762 (D-landpause): `ringmaster suite pause "<why>"` / `resume`. A pause stops a running round's PC job through
// heavy's own stop (SIGTERM) and the runner ends the round "paused" (no unrun, no incident); while paused nothing starts
// (the check-in's kick, a dead runner's revive), a go still queues its card, the queued cards wait on the pause (never
// rung stuck) and the board's line says so; resume starts a round. `ringmaster commit` warns while a round runs and a
// committed path is outside fingerprintIgnore. Fixtures only: a scratch repo, stubbed PC runs, a fake runner and heavy.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t762-"));
const repo = dir + "/proj", state = dir + "/state", origin = dir + "/origin.git";
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
const CONFIG = { name: "proj", dataDir: ".ringmaster", suite: "true", landing: true, fingerprintIgnore: ["docs"] };
fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
const config = (c: object) => fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify(c));
config(CONFIG);
fs.writeFileSync(dir + "/machine.json", "{}");
execFileSync("git", ["init", "-q", "-b", "main", repo]);
execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);

const GIT_ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const put = (f: string, body: string) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), body); };
const commit = (f: string, body: string, msg: string) => { put(f, body); git("add", f); git("commit", "-qm", msg); return git("rev-parse", "HEAD"); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
commit("a.txt", "one\n", "start");
git("remote", "add", "origin", origin);
git("push", "-q", "origin", "main");
const START = git("rev-parse", "main");

const S = await import("../core/suite.mjs");
const { landingLine } = await import("../core/landing-line.mjs");

function card(b: string, code: string, file: string) {
  git("checkout", "-q", "-b", b, "main");
  commit(file, `${code}\n`, `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: `L-${code}`, args: [b, `L-${code}`, "--expect", "Good"], answers: { [`L-${code}`]: "Good" }, codes: [code], on: "landing", at: new Date().toISOString() };
}
const queue = (cards: object[]) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards)); };
const heldRaw = () => fs.readFileSync(state + "/held-merges.json", "utf8");
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const landing = () => read(state + "/landing.json");
const setLanding = (l: object) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/landing.json", JSON.stringify(l)); };
const jsonl = () => (fs.existsSync(state + "/landing-rounds.jsonl") ? fs.readFileSync(state + "/landing-rounds.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
const rounds = () => jsonl().filter(l => l.kind === "round");
const incidents = () => { const f = repo + "/.ringmaster/metrics/events.jsonl"; return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(l => l.includes('"incident"')) : []; };
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8") : "");
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
const quiet = () => {};
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (why = "nothing lands until T648") => S.pause(why, { by: "pm-proj", say: quiet, stop: () => "no round was running" });
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, ...GIT_ENV, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_PR_NO_WATCH: "1", HEAVY_LOCK_DIR: dir + "/locks", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", ...extra };
}
const PM = { RINGMASTER_PM: "1" };
const cli = (script: string, args: string[], extra: Record<string, string> = {}) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };

// A fake runner (its command line `…/suite.mjs _land`, as runnerLive looks for) with a fake heavy child: the heavy
// writes pc-stopped on SIGTERM (heavy's own stop: its ssh ends, the PC side stops) unless told to ignore it; the runner
// ends once its heavy does, as the real one does when its run returns and it meets the pause.
const fake = dir + "/fake";
fs.mkdirSync(fake, { recursive: true });
fs.writeFileSync(fake + "/suite.mjs", `import { spawn } from "node:child_process"; import fs from "node:fs";
setTimeout(() => {
const kid = spawn("node", [${JSON.stringify(fake + "/heavy.mjs")}, "landing T1", ...(process.env.STUBBORN ? ["stubborn"] : [])], { stdio: "ignore" });
fs.writeFileSync(${JSON.stringify(fake)} + "/heavy.pid", String(kid.pid));
kid.on("exit", (code, sig) => { fs.writeFileSync(${JSON.stringify(fake)} + "/runner-saw", String(code ?? sig)); process.exit(0); });
}, Number(process.env.LATE || 0));
`);
fs.writeFileSync(fake + "/heavy.mjs", `import fs from "node:fs";
process.on("SIGTERM", () => { if (process.argv.includes("stubborn")) return; fs.writeFileSync(${JSON.stringify(fake)} + "/pc-stopped", ""); process.exit(143); });
setInterval(() => {}, 1000);
`);
let runner: ChildProcess | null = null;
async function startRunner(extra: Record<string, string> = {}, { wait = true } = {}) {
  for (const f of ["heavy.pid", "pc-stopped", "runner-saw"]) fs.rmSync(`${fake}/${f}`, { force: true });
  runner = spawn("node", [fake + "/suite.mjs", "_land"], { stdio: "ignore", env: { ...process.env, ...extra } });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(state + "/landing.lock", JSON.stringify({ pid: runner.pid, at: new Date().toISOString() }));
  if (!wait) return { runner: runner.pid!, heavy: 0 };
  for (let i = 0; i < 100 && !fs.existsSync(fake + "/heavy.pid"); i++) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 200)); // the heavy's handler in place
  return { runner: runner.pid!, heavy: Number(fs.readFileSync(fake + "/heavy.pid", "utf8")) };
}
const gone = async (pid: number) => { for (let i = 0; i < 100 && alive(pid); i++) await new Promise(r => setTimeout(r, 50)); return !alive(pid); };

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  config(CONFIG);
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", START);
  for (const b of git("branch", "--format=%(refname:short)").split("\n").filter(b => b && b !== "main")) git("branch", "-qD", b);
  fs.rmSync(state, { recursive: true, force: true });
  fs.rmSync(repo + "/.ringmaster/metrics", { recursive: true, force: true });
});
afterEach(() => { if (runner?.pid && alive(runner.pid)) runner.kill("SIGKILL"); runner = null; });

describe("pause stops a running round (T762 step 1)", () => {
  it("the CLI: heavy's own stop reaches the PC side, the runner ends, the queue and its answers stay, no incident", async () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    setLanding({ state: "running", cards: ["T1"], at: new Date().toISOString(), step: "whole suite" });
    const before = JSON.parse(heldRaw());
    const { runner: rp, heavy } = await startRunner();
    const r = cli("suite", ["pause", "nothing", "lands", "until", "T648"], { RINGMASTER_PM: "1" });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("landing: paused: nothing lands until T648; the running round ended (its PC job stopped)");
    expect(fs.existsSync(fake + "/pc-stopped")).toBe(true);
    expect(await gone(heavy)).toBe(true);
    expect(await gone(rp)).toBe(true);
    expect(landing().paused).toMatchObject({ why: "nothing lands until T648" });
    expect(landing().paused.at).toBeTruthy();
    // the entry itself, its answers and args, as they were; only what it waits on is the pause
    expect(held()).toHaveLength(1);
    const { waiting, ...rest } = held()[0];
    const { waiting: _w, ...was } = before[0];
    expect(rest).toEqual(was);
    expect(waiting.on).toBe("paused");
    expect(incidents()).toEqual([]);
    expect(rounds().map(l => l.outcome)).not.toContain("runner died");
  });

  it("a heavy that doesn't stop by itself is killed with what it started, after the grace", async () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    setLanding({ state: "running", cards: ["T1"], at: new Date().toISOString(), step: "whole suite" });
    const { runner: rp, heavy } = await startRunner({ STUBBORN: "1" });
    const words = S.stopRound({ graceMs: 500 });
    expect(words).toBe("the running round ended (its PC job stopped (killed after it didn't stop by itself))");
    expect(await gone(heavy)).toBe(true);
    expect(await gone(rp)).toBe(true);
    expect(fs.existsSync(fake + "/pc-stopped")).toBe(false);
  });

  it("a heavy the runner starts after the pause began is stopped too (the list is read again while waiting)", async () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    setLanding({ state: "running", cards: ["T1"], at: new Date().toISOString(), step: "whole suite" });
    const { runner: rp } = await startRunner({ LATE: "800" }, { wait: false });
    await new Promise(r => setTimeout(r, 200));
    expect(fs.existsSync(fake + "/heavy.pid")).toBe(false);
    const words = S.stopRound({ graceMs: 5000 });
    expect(words).toBe("the running round ended (its PC job stopped)");
    expect(await gone(rp)).toBe(true);
    expect(await gone(Number(fs.readFileSync(fake + "/heavy.pid", "utf8")))).toBe(true);
  });

  it("the runner meets the pause after its run: the round ends 'paused', not unrun; nothing lands, no unrun count, no ring", async () => {
    const h = card("feature/t1-a", "T1", "b.txt");
    queue([h]);
    let calls = 0;
    // the pause arrives while the whole suite runs; heavy's stop makes the run unrun (taken: the PC had it)
    const run = () => { calls++; pause(); return { state: "unrun", why: "heavy stopped (SIGTERM)", taken: true, code: 143, text: "" }; };
    const ff = () => { throw new Error("no fast-forward while paused"); };
    expect(await S.round(quiet, { checkOf: ok, run, ff, wake: () => false, plan: [] })).toBe(false);
    expect(calls).toBe(1);
    expect(rounds().at(-1)).toMatchObject({ outcome: "paused", cards: [{ code: "T1" }] });
    expect(rounds().at(-1).why).toContain("nothing lands until T648");
    expect(landing()).toMatchObject({ state: "idle", cards: [] });
    expect(held()[0].unrun).toBeUndefined();
    expect(held()[0].waiting.on).toBe("paused");
    expect(git("rev-parse", "main")).toBe(START);
    expect(bell()).toBe("");
    expect(incidents()).toEqual([]);
  });

  it("paused before the fast-forward: a green batch doesn't land", async () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    const run = () => { pause(); return { state: "green", code: 0, text: "" }; };
    let ffs = 0;
    expect(await S.round(quiet, { checkOf: ok, run, ff: () => { ffs++; return { ok: true }; }, wake: () => false, plan: [] })).toBe(false);
    expect(ffs).toBe(0);
    expect(rounds().at(-1).outcome).toBe("paused");
  });
});

describe("while paused (T762 step 2)", () => {
  it("the check-in starts nothing: no runner kicked, no round, no PC run (main red's rerun neither)", async () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    setLanding({ state: "idle", mainRed: { fp: "x", files: ["test/a.test.ts"], at: new Date().toISOString() } });
    pause();
    expect(S.kickLanding()).toBe(false);
    expect(fs.existsSync(state + "/landing.lock")).toBe(false);
    let calls = 0;
    expect(await S.round(quiet, { checkOf: ok, run: () => { calls++; return { state: "green", code: 0, text: "" }; }, wake: () => false, plan: [] })).toBe(false);
    expect(calls).toBe(0);
    // the same pause again logs nothing new
    const n = rounds().length;
    await S.round(quiet, { checkOf: ok, run: () => { calls++; return { state: "green", code: 0, text: "" }; }, wake: () => false, plan: [] });
    expect(rounds().length).toBe(n);
  });

  it("a runner gone after the pause stopped its round isn't a death: no 'runner died', no incident", async () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    setLanding({ state: "running", cards: ["T1"], at: new Date().toISOString(), step: "whole suite" });
    const { runner: rp, heavy } = await startRunner();
    pause();
    expect(landing().paused.round).toBe(landing().at);
    process.kill(heavy, "SIGKILL");
    expect(await gone(rp)).toBe(true);
    expect(S.reviveLanding()).toBe(true);
    expect(landing().state).toBe("idle");
    expect(rounds().map(l => l.outcome)).toEqual(["paused"]);
    expect(incidents()).toEqual([]);
  });

  it("a runner that died before the pause came is still a death: 'runner died' and its incident", () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    setLanding({ state: "running", cards: ["T1"], at: new Date().toISOString(), step: "whole suite" });
    fs.writeFileSync(state + "/landing.lock", JSON.stringify({ pid: 999999 }));
    pause();
    expect(landing().paused.round).toBeUndefined();
    expect(S.reviveLanding()).toBe(true);
    expect(rounds().map(l => l.outcome)).toEqual(["runner died"]);
    expect(incidents()).toHaveLength(1);
    expect(landing().paused.why).toBe("nothing lands until T648");
  });

  it("a card waiting on the pause never rings 'waited in the landing queue', however long", () => {
    const h = card("feature/t1-a", "T1", "b.txt");
    queue([{ ...h, waiting: { on: "pc", since: "2026-01-01T00:00:00.000Z" } }]);
    pause();
    expect(held()[0].waiting.on).toBe("paused");
    expect(S.ringStuck(Date.now() + 86_400_000)).toEqual([]);
    expect(bell()).toBe("");
  });

  it("status and the board's line: 'Landing paused: <why> · N cards wait', over main red too", () => {
    const a = card("feature/t1-a", "T1", "b.txt"), b = card("feature/t2-b", "T2", "c.txt");
    queue([a, { ...b, back: { at: "x", why: "y", head: "z" } }, card("feature/t3-c", "T3", "d.txt")]);
    setLanding({ state: "idle", mainRed: { fp: "x", files: ["test/a.test.ts"], at: "t" } });
    pause();
    expect(landingLine(landing(), held())).toBe("Landing paused: nothing lands until T648 · 2 cards wait");
    expect(landingLine({ paused: { why: "hold" } }, [a])).toBe("Landing paused: hold · 1 card waits");
    // a round still finishing its step: the pause shows
    expect(landingLine({ ...landing(), state: "running", cards: ["T1"], at: new Date().toISOString() }, held())).toMatch(/^Landing paused: /);
    const r = cli("suite", ["status"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Landing paused: nothing lands until T648 · 2 cards wait: paused by pm-proj");
    expect(r.out).toContain("no round starts until ringmaster suite resume");
  });

  it("a Good still queues its card (no direct merge) and says it lands after resume", () => {
    const b = "feature/t9-dock";
    git("checkout", "-q", "-b", b, "main");
    commit("dock.txt", "dock\n", "T9 step 1: the dock");
    git("checkout", "-q", "main");
    const dec = repo + "/.ringmaster";
    fs.writeFileSync(dec + "/decisions.json", JSON.stringify({ decide: [], look: [{ id: "L-T9", title: "The dock (T9)", what: "open it", kind: "feature", branch: b, verifiedAt: git("rev-parse", b).slice(0, 10) }], run: [] }));
    fs.writeFileSync(dec + "/decisions-answers.json", JSON.stringify({ "L-T9": "Good" }));
    fs.writeFileSync(dec + "/team-status.json", JSON.stringify({ updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] }));
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(state + "/reviewed.json", JSON.stringify({ [b]: { head: git("rev-parse", b), at: new Date().toISOString() } }));
    pause();
    const r = cli("merge", [b, "L-T9"]);
    expect(r.code, `${r.out}\n${r.err}`).toBe(0);
    expect(r.out).toContain(`${b} joins the landing queue (1 waiting)`);
    expect(r.out).toContain("(landing is paused: nothing lands until T648; it lands after ringmaster suite resume)");
    expect(git("rev-parse", "main")).toBe(START);
    expect(held().map((h: { branch: string }) => h.branch)).toEqual([b]);
    expect(held()[0].waiting.on).toBe("paused");
    expect(fs.existsSync(state + "/landing.lock")).toBe(false);
  });
});

describe("resume, and the refusals (T762 step 3)", () => {
  it("resume clears the pause and starts a round; twice is a plain no-op, as is pausing twice", async () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    const p1 = cli("suite", ["pause", "hold it"], PM);
    expect(p1.out).toContain("landing: paused: hold it; no round was running");
    const p2 = cli("suite", ["pause", "again"], PM);
    expect(p2.code).toBe(0);
    expect(p2.out).toMatch(/^landing: already paused \(landing paused by .* hold it\); nothing changed$/);
    expect(landing().paused.why).toBe("hold it");
    const r = cli("suite", ["resume"], PM);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("landing: resumed");
    expect(r.out).toContain("the runner starts a round");
    expect(landing().paused).toBeUndefined();
    const lock = read(state + "/landing.lock");
    expect(lock.pid).toBeGreaterThan(0);
    expect(await gone(lock.pid)).toBe(true);
    expect(rounds().length).toBeGreaterThan(0);
    expect(rounds().at(-1).outcome).not.toBe("paused");
    const again = cli("suite", ["resume"], PM);
    expect(again.code).toBe(0);
    expect(again.out).toBe("landing: not paused; nothing changed");
  });

  it("both refuse with landing off; pause needs its why", () => {
    config({ ...CONFIG, landing: false });
    for (const args of [["pause", "x"], ["resume"]]) {
      const r = cli("suite", args, PM);
      expect(r.code).toBe(1);
      expect(r.err).toMatch(/^landing: landing is off here: there is no queue to (pause|resume)/);
    }
    expect(fs.existsSync(state + "/landing.json")).toBe(false);
    config(CONFIG);
    expect(cli("suite", ["pause"], PM).code).toBe(2);
  });

  it("only the PM: a member's pause or resume is refused and changes nothing", () => {
    queue([card("feature/t1-a", "T1", "b.txt")]);
    for (const args of [["pause", "x"], ["resume"]]) {
      const r = cli("suite", args);
      expect(r.code).toBe(2);
      expect(r.err).toBe(`Only the PM can ${args[0]} the landing queue.`);
    }
    expect(fs.existsSync(state + "/landing.json")).toBe(false);
    pause();
    expect(cli("suite", ["resume"]).code).toBe(2);
    expect(landing().paused.why).toBe("nothing lands until T648");
  });
});

describe("ringmaster commit during a running round (T762 step 4)", () => {
  const commitCli = (msg: string, ...files: string[]) => spawnSync("bash", [CORE + "/pm-commit.sh", msg, ...files], { cwd: repo, env: { ...env(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", TMPDIR: dir }, encoding: "utf8" });
  const WARN = /ringmaster commit: a landing round is running \(T1\) and (.*) (is|are) outside fingerprintIgnore: the round's green result won't land and the batch will run again on the new main/;

  it("warns naming only the paths outside fingerprintIgnore; the commit still goes through", async () => {
    setLanding({ state: "running", cards: ["T1"], at: new Date().toISOString(), step: "whole suite" });
    await startRunner();
    put("docs/board.md", "x\n"); put("src/a.ts", "a\n");
    const r = commitCli("board and code", "docs/board.md", "src/a.ts");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr.match(WARN)?.[1]).toBe("src/a.ts");
    expect(r.stderr.split("\n").filter(l => WARN.test(l))).toHaveLength(1);
    expect(git("show", "origin/main:src/a.ts")).toBe("a");
  });

  it("no warning for board-only paths, or with no round running", async () => {
    setLanding({ state: "running", cards: ["T1"], at: new Date().toISOString(), step: "whole suite" });
    await startRunner();
    put("docs/board.md", "y\n");
    const board = commitCli("board", "docs/board.md");
    expect(board.status, board.stderr).toBe(0);
    expect(board.stderr).not.toMatch(WARN);
    runner!.kill("SIGKILL");
    await gone(runner!.pid!);
    put("src/a.ts", "b\n");
    const idle = commitCli("code", "src/a.ts");
    expect(idle.status, idle.stderr).toBe(0);
    expect(idle.stderr).not.toContain("landing round");
    expect(S.commitWarning(["src/a.ts"], { landing: { state: "idle" }, live: () => true, ignore: [] })).toBeNull();
    expect(S.commitWarning(["./src/a.ts", "docs/x"], { landing: { state: "running", cards: ["T1"] }, live: () => true, ignore: ["docs"] })).toMatch(/\(T1\) and src\/a\.ts is outside/);
  });
});
