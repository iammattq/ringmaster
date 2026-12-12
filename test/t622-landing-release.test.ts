// T622: a landing survives a Ringmaster update. On 2026-12-12 sync's prune removed the release a landing ran from;
// `merge.mjs _ff` failed with "Cannot find module", the board said "Node.js v26.12.0", and the next round's `--check`
// failed the same way and dropped every queued card as a guard refusal. (1) the prune keeps a live landing's release
// (its landing.lock's pid); (2) a failed merge.mjs says its real error line; (3) a crash keeps the cards queued and rings
// the PM once, and only a guard's refusal drops a card.
// A round runs as t595-landing-tidy.test.ts runs it: the real queue, chain and git, its PC run faked.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t622-"));
const repo = dir + "/proj", state = dir + "/state";
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json"; // no machine's projects: the bell is the state's (bellFile)
fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true" }));
execFileSync("git", ["init", "-q", "-b", "main", repo]);

const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const put = (f: string, body: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const commit = (f: string, body: string, msg: string) => { put(path.join(repo, f), body); git("add", f); git("commit", "-qm", msg); return git("rev-parse", "HEAD"); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
commit("a.txt", "one\n", "start");

const S = await import("../core/suite.mjs");
const D = await import("../core/doorbell-check.mjs");
const { landingLine } = await import("../core/landing-line.mjs");
const boardLine = () => landingLine(read(state + "/landing.json"), held());

function card(b: string, code: string, file: string) {
  git("checkout", "-q", "-b", b, "main");
  commit(file, `${code}\n`, `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: null, args: [b, "--fix"], codes: [code], at: new Date().toISOString() };
}
const queue = (cards: object[]) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards)); };
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
const green = () => ({ state: "green", code: 0, text: "" });
const quiet = () => {};

// the morning's output: node's loader failing on the pruned release's merge.mjs, ending in its version line
const GONE = dir + "/h/releases/6237d7ea46/core/merge.mjs";
const missing = () => spawnSync("node", [GONE, "_ff"], { encoding: "utf8" });

let n = 0;
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "main"));
  fs.rmSync(state, { recursive: true, force: true });
  n++;
});

describe("(2) the real error line (mergeFailure)", () => {
  it("a missing merge.mjs: the 'Cannot find module' line, not the trailing Node.js version, and it's a crash", () => {
    const r = missing();
    expect(r.status).not.toBe(0);
    expect(r.stderr.trim().split("\n").pop()).toMatch(/^Node\.js v\d/); // what the board showed
    const f = S.mergeFailure(r);
    expect(f.crash).toBe(true);
    expect(f.why).toContain("Cannot find module");
    expect(f.why).toContain(GONE);
    expect(f.why).not.toMatch(/Node\.js v\d/);
  });

  it("a guard's Stop line is a refusal, its reason without the prefix; a throw is a crash, said by its error line", () => {
    expect(S.mergeFailure({ status: 1, stderr: "a warning\nringmaster merge stopped at guard: T1 has no review\n" })).toEqual({ why: "guard: T1 has no review", crash: false });
    const r = spawnSync("node", ["-e", "throw new TypeError('x is not a function')"], { encoding: "utf8" });
    expect(S.mergeFailure(r)).toEqual({ why: "TypeError: x is not a function", crash: true });
  });

  it("a timeout, a signal and a start that failed are crashes that say so; a blank stderr says the exit", () => {
    const t = spawnSync("node", ["-e", "setTimeout(() => {}, 5000)"], { encoding: "utf8", timeout: 200 });
    expect(S.mergeFailure(t, 120)).toEqual({ why: "it ran past its limit of 120 s and was stopped", crash: true });
    const k = spawnSync("sh", ["-c", "kill -9 $$"], { encoding: "utf8" });
    expect(S.mergeFailure(k)).toEqual({ why: "it was killed by SIGKILL", crash: true });
    const e = spawnSync("no-such-command-t622", [], { encoding: "utf8" });
    expect(S.mergeFailure(e)).toMatchObject({ crash: true, why: expect.stringMatching(/^it didn't start \(.*ENOENT/) });
    // a signal mid-guard is still a crash: the Stop line alone isn't trusted when the process was killed
    expect(S.mergeFailure({ status: null, signal: "SIGTERM", stderr: "ringmaster merge stopped at guard: x\n" }).crash).toBe(true);
    expect(S.mergeFailure({ status: 7, stderr: "\n\n" })).toEqual({ why: "it exited 7 and said nothing", crash: true });
  });

  it("the real check and fast-forward, on a merge.mjs that's gone: crashes, with the real line", () => {
    const a = card(`a${n}`, "T1", "c1.txt");
    const c = S.check(a, GONE);
    expect(c).toMatchObject({ crash: true });
    expect(c.why).toMatch(/^its merge check failed: Error: Cannot find module/);
    fs.mkdirSync(state, { recursive: true }); // merge.lock's folder, as a round has made it
    const f = S.fastForward([a], "fp", GONE);
    expect(f).toMatchObject({ ok: false, crash: true, again: false });
    expect(f.why).toMatch(/^its fast-forward failed: Error: Cannot find module/);
  });
});

describe("(3) a crash keeps the cards queued and rings once; a guard's refusal still drops", () => {
  it("a crash on --check: every card stays queued, waiting on the landing (no stuck ring); the PM is rung once over rounds", async () => {
    const a = card(`a${n}`, "T1", "d1.txt"), b = card(`b${n}`, "T2", "d2.txt");
    queue([a, b]);
    const crash = (h: { branch: string }) => S.check(h, GONE);
    for (let i = 0; i < 3; i++) await S.round(quiet, { checkOf: crash, run: green, ff: () => { throw new Error("no ff on a crash"); } });
    expect(held().map((h: { branch: string }) => h.branch)).toEqual([a.branch, b.branch]);
    for (const h of held()) expect(h.waiting).toMatchObject({ on: "landing", rung: true });
    const rung = bell();
    expect(rung).toHaveLength(1);
    expect(rung[0].text).toContain("Cannot find module");
    expect(rung[0].text).not.toMatch(/Node\.js v\d|left the landing queue/);
    expect(rung[0].text).toContain(`${S.heldName(a)}, ${S.heldName(b)} stay in the landing queue`);
    expect(S.ringStuck(Date.now() + 5 * 3600_000)).toEqual([]);
    // the board's line names the real error while they wait (PM review 1)
    expect(boardLine()).toMatch(/^Landing: T1, T2 \(its merge check failed: Error: Cannot find module '.*merge\.mjs'\)$/);
    // the check works again (the release is back): they're checked and land; a later crash rings anew
    const landed: string[][] = [];
    await S.round(quiet, { checkOf: ok, run: green, ff: (batch: { codes: string[] }[]) => { landed.push(batch.flatMap(x => x.codes)); return { ok: true, landed: batch.flatMap(x => x.codes) }; } });
    expect(landed).toEqual([["T1", "T2"]]);
    expect(read(state + "/landing.json").checkCrashed).toBeUndefined();
  });

  it("a crash on _ff: the green batch stays queued and the PM is rung once with the real line, never 'Node.js'", async () => {
    const a = card(`a${n}`, "T1", "e1.txt"), b = card(`b${n}`, "T2", "e2.txt");
    queue([a, b]);
    const ff = (batch: { branch: string }[], fp: string) => S.fastForward(batch, fp, GONE);
    for (let i = 0; i < 3; i++) await S.round(quiet, { checkOf: ok, run: green, ff });
    expect(held().map((h: { branch: string }) => h.branch)).toEqual([a.branch, b.branch]);
    const rung = bell();
    expect(rung).toHaveLength(1);
    expect(rung[0].text).toContain("tested green, but landing failed: its fast-forward failed: Error: Cannot find module");
    expect(rung[0].text).not.toMatch(/Node\.js v\d/);
    expect(read(state + "/landing.json").last.why).toMatch(/Cannot find module/);
    // the board's line names the real error while the batch waits (PM review 1), never the Node.js line
    expect(boardLine()).toMatch(/^Landing: T1, T2 \(its fast-forward failed: Error: Cannot find module '.*merge\.mjs'\)$/);
  });

  it("a guard's refusal on --check still drops the card and rings it, as before", async () => {
    const a = card(`a${n}`, "T1", "f1.txt"), b = card(`b${n}`, "T2", "f2.txt");
    queue([a, b]);
    // a refusing guard, through the real check: a merge.mjs that stops as merge.mjs's Stop does
    const guard = dir + `/guard${n}.mjs`;
    fs.writeFileSync(guard, `console.error("ringmaster merge stopped at guard: ${a.branch} has no review"); process.exit(1);\n`);
    const checkOf = (h: { branch: string }) => (h.branch === a.branch ? S.check(h, guard) : { crash: true, why: "its merge check failed: Error: boom" });
    await S.round(quiet, { checkOf, run: green, ff: () => { throw new Error("nothing ready"); } });
    expect(held().map((h: { branch: string }) => h.branch)).toEqual([b.branch]);
    const texts = bell().map((x: { text: string }) => x.text);
    expect(texts.some((t: string) => t.includes("left the landing queue: its merge's guard refuses it now: guard: " + a.branch + " has no review"))).toBe(true);
    expect(texts.some((t: string) => t.includes("Error: boom") && t.includes(S.heldName(b)))).toBe(true);
  });
});

describe("(1) sync's prune keeps a live landing's release", () => {
  const OLD = ["a0a0a0a0a0", "a1a1a1a1a1", "a2a2a2a2a2", "a3a3a3a3a3", "a4a4a4a4a4", "a5a5a5a5a5"];
  const h = dir + "/h";
  const releases = () => fs.readdirSync(h + "/releases").filter(f => !f.startsWith("."));
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: h, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_STATE_ROOT: dir + "/states" };
  };
  const prune = () => spawnSync(ROOT + "/bin/ringmaster", ["__prune"], { env: env(), encoding: "utf8" });

  it("keeps the release a running landing runner was started from, and removes it once the runner is gone", async () => {
    fs.rmSync(h, { recursive: true, force: true });
    const t = Date.now() / 1000 - 3600;
    OLD.forEach((x, i) => { put(`${h}/releases/${x}/core/x`, ""); fs.utimesSync(`${h}/releases/${x}`, t + i, t + i); });
    // the runner as kickLanding starts it: node <release>/core/suite.mjs _land, its pid in landing.lock
    put(`${h}/releases/a0a0a0a0a0/core/suite.mjs`, "setTimeout(() => {}, 60_000);\n");
    put(`${h}/releases/b0b0b0b0b0/core/x`, "");
    fs.symlinkSync("releases/b0b0b0b0b0", h + "/current");
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: [repo] }));
    const runner = spawn("node", [`${h}/releases/a0a0a0a0a0/core/suite.mjs`, "_land"], { stdio: "ignore" });
    try {
      put(state + "/landing.lock", JSON.stringify({ pid: runner.pid, at: new Date().toISOString() }));
      for (let i = 0; i < 50 && !D.landingsInUse([repo]).length; i++) await new Promise(r => setTimeout(r, 20)); // its exec seen
      expect(D.landingsInUse([repo])).toEqual(["a0a0a0a0a0"]);
      const r = prune();
      expect(r.status, r.stderr).toBe(0);
      // the five newest (b0, a2–a5) and a0 for the landing; a1 goes
      expect(releases().sort()).toEqual([...OLD.filter(x => x !== "a1a1a1a1a1"), "b0b0b0b0b0"].sort());
    } finally {
      runner.kill("SIGKILL");
      await new Promise(r => runner.once("exit", r));
    }
    // the lock left behind by the dead runner keeps nothing
    expect(D.landingsInUse([repo])).toEqual([]);
    expect(prune().status).toBe(0);
    expect(releases().sort()).toEqual([...OLD.slice(2), "b0b0b0b0b0"].sort());
  });

  it("a lock whose pid is another process now, a zombie, or no pid at all names no release", () => {
    put(state + "/landing.lock", JSON.stringify({ pid: 4242 }));
    const args = `node ${h}/releases/c0c0c0c0c0/core/suite.mjs _land`;
    expect(D.landingsInUse([], () => ({ args, state: "S" }))).toEqual(["c0c0c0c0c0"]);
    expect(D.landingsInUse([], () => ({ args: "vim notes.txt", state: "S" }))).toEqual([]);
    expect(D.landingsInUse([], () => ({ args, state: "Z" }))).toEqual([]);
    expect(D.landingsInUse([], () => null)).toEqual([]);
    put(state + "/landing.lock", JSON.stringify({ at: "x" }));
    expect(D.landingsInUse([], () => ({ args, state: "S" }))).toEqual([]);
  });
});
