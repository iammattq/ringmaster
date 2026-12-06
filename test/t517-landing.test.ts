// T517: the landing queue (core/suite.mjs): the fingerprint and what it leaves out (fingerprintIgnore), the scratch
// merge (chain: merge commits onto main, the card's own head as the second parent, never rebased), one round of the
// runner with its PC run, guard and fast-forward faked (green lands, a conflict or the culprit of a red is sent back, a
// flake lands, no single culprit halves the batch, a tree already green runs nothing), and the board's landing line.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t517-"));
const repo = dir + "/proj", state = dir + "/state";
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json"; // no machine's projects: the bell is the state's (bellFile)
fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true" }));
execFileSync("git", ["init", "-q", "-b", "main", repo]);

const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const put = (f: string, body: string) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), body); };
const commit = (f: string, body: string, msg: string) => { put(f, body); git("add", f); git("commit", "-qm", msg); return git("rev-parse", "HEAD"); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
commit("a.txt", "one\n", "start");

const S = await import("../core/suite.mjs");
const { landingLine, SHOWN_MS } = await import("../core/landing-line.mjs");

/** Branch `b` off main's start with `file` changed; queued as card `code`. */
function card(b: string, code: string, file: string, body = `${code}\n`) {
  git("checkout", "-q", "-b", b, "main");
  commit(file, body, `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: null, args: [b, "--fix"], codes: [code], at: new Date().toISOString() };
}
const queue = (cards: object[]) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards)); };
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const landing = () => read(state + "/landing.json");
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
/** A fake PC run: `red(files, commit)` says which test files fail at that commit (none: green). Records each call. */
function pc(red: (commit: string, cmd: string) => string[] = () => []) {
  const calls: { label: string; cmd: string; commit: string }[] = [];
  const run = (label: string, cmd: string, commit: string) => {
    calls.push({ label, cmd, commit });
    const failed = red(commit, cmd);
    if (!failed.length) return { code: 0, text: cmd.split(" ").filter(w => w.endsWith(".test.ts")).map(f => ` ✓ ${f} (1 test)`).join("\n"), stderr: "" };
    return { code: 1, text: `${failed.map(f => ` FAIL  ${f} > it`).join("\n")}\n Test Files  ${failed.length} failed | 3 passed`, stderr: "" };
  };
  return { calls, run };
}
const has = (commit: string, file: string) => git("ls-tree", "-r", "--name-only", commit).split("\n").includes(file);
const quiet = () => {};

let n = 0;
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "main"));
  fs.rmSync(state, { recursive: true, force: true });
  n++;
});

describe("the fingerprint and fingerprintIgnore (T517 step 5)", () => {
  it("an entry leaves out a path and all under it; * and ** glob; a later ! keeps one", () => {
    const ig = ["docs/tasks", "docs/*.json", "!docs/tasks/_template.md", "board/**/status"];
    expect(S.ignored("docs/tasks/T1.md", ig)).toBe(true);
    expect(S.ignored("docs/tasks", ig)).toBe(true);
    expect(S.ignored("docs/tasks-old/T1.md", ig)).toBe(false);
    expect(S.ignored("docs/tasks/_template.md", ig)).toBe(false);
    expect(S.ignored("docs/team-status.json", ig)).toBe(true);
    expect(S.ignored("docs/specs/a.json", ig)).toBe(false);
    expect(S.ignored("board/x/y/status/a", ig)).toBe(true);
    expect(S.ignored("src/a.ts", [])).toBe(false);
  });

  it("a board commit leaves it as it was; a code commit changes it", () => {
    const ig = ["docs/tasks"];
    const before = S.fingerprint("main", ig);
    commit("docs/tasks/T1.md", "brief\n", "board");
    expect(S.fingerprint("main", ig)).toBe(before);
    expect(S.fingerprint("main", [])).not.toBe(before);
    commit("src/a.ts", "x\n", "code");
    expect(S.fingerprint("main", ig)).not.toBe(before);
  });

  it("a fingerprintIgnore that isn't a list of paths is refused; none set is none ignored", () => {
    expect(S.ignoreOf({})).toEqual([]);
    expect(() => S.ignoreOf({ fingerprintIgnore: "docs" })).toThrow(/give a list of paths/);
    expect(() => S.ignoreOf({ fingerprintIgnore: [""] })).toThrow(/give a list of paths/);
    expect(() => S.landingOn({ landing: "yes" })).toThrow(/give true/);
    expect(S.landingOn({ devRemote: "https://x" })).toBe(true);
    expect(S.landingOn({ devRemote: "https://x", landing: false })).toBe(false);
    expect(S.landingOn({})).toBe(false);
  });
});

describe("the scratch merge (T517 steps 2 and 6b)", () => {
  it("merges each card onto main as it is (its head the second parent), leaves out one that conflicts, and moves no branch", () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "a.txt", "theirs\n"), c = card(`c${n}`, "T3", "b3.txt");
    commit("a.txt", "main moved\n", "main");
    const heads = [a, b, c].map(h => git("rev-parse", h.branch));
    const { tip, merged, conflicts } = S.chain("main", [a, b, c].map(h => ({ ...h, ...ok(h) })));
    expect(merged.map((m: { card: { branch: string } }) => m.card.branch)).toEqual([a.branch, c.branch]);
    expect(conflicts.map((x: { card: { branch: string }; files: string[] }) => [x.card.branch, x.files])).toEqual([[b.branch, ["a.txt"]]]);
    expect(git("rev-parse", `${tip}^2`)).toBe(heads[2]);
    expect(git("rev-parse", `${tip}^1^2`)).toBe(heads[0]);
    expect(git("rev-parse", `${tip}^1^1`)).toBe(git("rev-parse", "main"));
    expect([a, b, c].map(h => git("rev-parse", h.branch))).toEqual(heads);
    expect(git("rev-parse", "main")).not.toBe(tip);
  });
});

describe("a round of the runner (T517 steps 2 to 5)", () => {
  it("green: one whole run for the batch, then the fast-forward; a conflict is sent back, the go standing", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "a.txt", "theirs\n"), c = card(`c${n}`, "T3", "b3.txt");
    commit("a.txt", "main moved\n", "main");
    queue([a, b, c]);
    const { calls, run } = pc();
    const ff: { codes: string[] }[] = [];
    await S.round(quiet, { checkOf: ok, run, ff: (batch: { codes: string[] }[]) => { ff.push(...batch); return { ok: true, landed: batch.flatMap(x => x.codes) }; } });
    expect(calls.map(c => c.label)).toEqual(["landing T1, T3"]);
    expect(ff.map(x => x.codes[0])).toEqual(["T1", "T3"]);
    expect(held().find((h: { branch: string }) => h.branch === b.branch).back).toMatchObject({ why: expect.stringMatching(/conflicts with main .* in a\.txt: merge main into it \(don't rebase/) });
    expect(landing()).toMatchObject({ state: "idle", last: { landed: ["T1", "T3"], back: [] } });
    // the same code again (a board commit aside): no second run
    const again = pc();
    await S.round(quiet, { checkOf: (h: { branch: string }) => (h.branch === b.branch ? { pending: true } : ok(h)), run: again.run, ff: () => ({ ok: true }) });
    expect(again.calls).toEqual([]);
  });

  it("red: the failed files rerun once; still red, each card alone; only the culprit goes back, the rest land next", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const { calls, run } = pc(commit => (has(commit, "b2.txt") ? ["test/b.test.ts"] : []));
    let landed: string[] = [];
    const ff = (batch: { codes: string[] }[]) => { landed = batch.flatMap(x => x.codes); return { ok: true, landed }; };
    const more = await S.round(quiet, { checkOf: ok, run, ff });
    expect(calls.map(c => c.label)).toEqual(["landing T1, T2", "landing rerun T1, T2", "landing T1 alone", "landing T2 alone"]);
    expect(calls[1].cmd).toContain("test/b.test.ts");
    expect(landed).toEqual([]);
    expect(held().find((h: { branch: string }) => h.branch === b.branch).back.why).toBe("1 test file failed (test/b.test.ts) with it on main");
    expect(landing().last).toMatchObject({ landed: [], back: [{ code: "T2", why: "1 test file failed (test/b.test.ts)" }] });
    expect(more).toBe(true);
    // the next round: T1 alone, green; T2 waits for its fix
    await S.round(quiet, { checkOf: ok, run, ff });
    expect(landed).toEqual(["T1"]);
  });

  it("a flake (green on the rerun) lands and is logged", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    let first = true;
    const { calls, run } = pc(() => (first ? ((first = false), ["test/f.test.ts"]) : []));
    let landed: string[] = [];
    await S.round(quiet, { checkOf: ok, run, ff: (batch: { codes: string[] }[]) => { landed = batch.flatMap(x => x.codes); return { ok: true, landed }; } });
    expect(calls).toHaveLength(2);
    expect(landed).toEqual(["T1"]);
    expect(landing().last).toMatchObject({ landed: ["T1"], flake: ["test/f.test.ts"] });
    expect(fs.readFileSync(state + "/pr-reruns.jsonl", "utf8")).toContain('"green":true');
  });

  it("red with no single culprit (each card passes alone): nothing lands, nothing goes back, the next round takes half", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const { run } = pc(commit => (has(commit, "b1.txt") && has(commit, "b2.txt") ? ["test/x.test.ts"] : []));
    let ffd = false;
    expect(await S.round(quiet, { checkOf: ok, run, ff: () => { ffd = true; return { ok: true }; } })).toBe(true);
    expect(ffd).toBe(false);
    expect(held().some((h: { back?: object }) => h.back)).toBe(false);
    expect(landing()).toMatchObject({ cap: 1, last: { split: ["T1", "T2"] } });
  });

  it("a card whose checks still run waits; one whose PR checks failed goes back; a refused guard leaves the queue", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt"), c = card(`c${n}`, "T3", "b3.txt");
    queue([a, b, c]);
    const { calls, run } = pc();
    const checkOf = (h: { branch: string }) => (h.branch === a.branch ? { pending: true } : h.branch === b.branch ? { back: true, why: "failed Test suite" } : { why: "guard: the designer changed the answer" });
    expect(await S.round(quiet, { checkOf, run, ff: () => ({ ok: true }) })).toBe(false);
    expect(calls).toEqual([]);
    expect(held().map((h: { branch: string; back?: { why: string } }) => [h.branch, h.back?.why])).toEqual([[a.branch, undefined], [b.branch, "failed Test suite"]]);
    expect(fs.readFileSync(state + "/bell.jsonl", "utf8")).toContain("left the landing queue: its merge's guard refuses it now: guard: the designer changed the answer");
  });

  it("unrun (the PC didn't take it): nothing lands, the cards stay queued", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const run = () => ({ code: 1, text: "", stderr: "ringmaster heavy: asked for the pc, but pc off" });
    expect(await S.round(quiet, { checkOf: ok, run, ff: () => { throw new Error("no"); } })).toBe(false);
    expect(held()).toHaveLength(1);
    expect(landing().last).toMatchObject({ landed: [], waiting: ["T1"] });
  });
});

describe("the queue's file is never written over (T517 self-review)", () => {
  it("goes added from several processes at once all stay queued (held.lock)", async () => {
    const { spawn } = await import("node:child_process");
    const one = (i: number) => new Promise<number>(res => {
      const code = `import("${path.resolve("core/suite.mjs")}").then(S => { for (let k = 0; k < 10; k++) S.holdMerge({ branch: "b${i}-" + k, args: ["x"] }); })`;
      spawn(process.execPath, ["-e", code], { env: { ...process.env }, stdio: "inherit" }).on("exit", c => res(c ?? 1));
    });
    expect(await Promise.all([0, 1, 2, 3].map(one))).toEqual([0, 0, 0, 0]);
    expect(held()).toHaveLength(40);
    expect(fs.existsSync(state + "/held.lock")).toBe(false);
  });

  it("a lock left by a crashed holder (older than 30 s) is taken over", () => {
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(state + "/held.lock", "");
    const old = (Date.now() - 60_000) / 1000;
    fs.utimesSync(state + "/held.lock", old, old);
    S.holdMerge({ branch: "late", args: ["x"] });
    expect(held().map((h: { branch: string }) => h.branch)).toEqual(["late"]);
  });

  it("a killed run (no exit code) blames no card: unrun", () => {
    expect(S.suiteState(null, "")).toEqual({ state: "unrun", why: "the run was killed before it finished" });
    expect(S.suiteState(1, "")).toEqual({ state: "red" });
  });
});

describe("the board's landing line (T517 step 8)", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  it("says what runs, what landed and what went back, in plain words", () => {
    expect(landingLine({ state: "running", cards: ["T310", "T311", "T313"], at: ago(6), about: 660 }, [], now)).toBe("Landing: T310, T311, T313 tested together · 6 of about 11 min");
    expect(landingLine({ state: "running", cards: ["T310"], at: ago(2), step: "rerun" }, [], now)).toBe("Landing: T310 (rerun) · 2 min");
    expect(landingLine({ state: "idle", last: { at: ago(5), landed: ["T310", "T313"], back: [{ code: "T311", why: "2 test files failed (a, b)" }] } }, [], now)).toBe("Landed T310, T313 · T311 sent back: 2 test files failed (a, b)");
    expect(landingLine({ state: "idle", last: { at: ago(5), landed: ["T1"], back: [] } }, [{ branch: "fix/t2", codes: ["T2"] }], now)).toBe("Landed T1 · waiting: T2 waits for its PR's checks or the next round");
    expect(landingLine({ state: "idle" }, [{ branch: "fix/t2", codes: ["T2"], back: { why: "it conflicts" } }], now)).toBe("T2 sent back: it conflicts");
  });
  it("nothing when the queue is empty and no round ended in the last two hours", () => {
    expect(landingLine(null, [], now)).toBe("");
    expect(landingLine({ state: "idle", last: { at: new Date(now - SHOWN_MS - 1).toISOString(), landed: ["T1"] } }, [], now)).toBe("");
  });
});
