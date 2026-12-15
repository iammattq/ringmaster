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
const { landingLine, landingProgress, SHOWN_MS } = await import("../core/landing-line.mjs");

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
const jsonl = () => (fs.existsSync(state + "/landing-rounds.jsonl") ? fs.readFileSync(state + "/landing-rounds.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
const rounds = () => jsonl().filter(l => l.kind === "round");
const waits = () => jsonl().filter(l => l.kind === "wait");
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
/** A fake PC run: `red(files, commit)` says which test files fail at that commit (none: green). Records each call. */
function pc(red: (commit: string, cmd: string) => string[] = () => []) {
  const calls: { label: string; cmd: string; commit: string }[] = [];
  const run = (label: string, cmd: string, commit: string) => {
    calls.push({ label, cmd, commit });
    const failed = red(commit, cmd);
    if (!failed.length) return { state: "green", code: 0, text: cmd.split(" ").filter(w => w.endsWith(".test.ts")).map(f => ` ✓ ${f} (1 test)`).join("\n") };
    return { state: "red", code: 1, text: `${failed.map(f => ` FAIL  ${f} > it`).join("\n")}\n Test Files  ${failed.length} failed | 3 passed` };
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
    expect(held().find((h: { branch: string }) => h.branch === b.branch).back).toMatchObject({ why: expect.stringMatching(/conflicts with main in a\.txt: merge main into it \(don't rebase/) });
    expect(landing()).toMatchObject({ state: "idle", last: { landed: ["T1", "T3"], back: [] } });
    expect(landing()).not.toHaveProperty("stepAt");
    expect(landing()).not.toHaveProperty("stepAbout");
    expect(rounds().at(-1).roundAt).toBe(landing().at);
    // the same code again (a board commit aside): no second run
    const again = pc();
    await S.round(quiet, { checkOf: (h: { branch: string }) => (h.branch === b.branch ? { pending: true } : ok(h)), run: again.run, ff: () => ({ ok: true }) });
    expect(again.calls).toEqual([]);
  });

  it("uses the whole suite estimate for both main checks when no failed files were named", async () => {
    queue([card(`a${n}`, "T1", "b1.txt")]);
    S.logRound({ cards: held(), outcome: "landed", runs: [{ step: "whole suite", secs: 540, verdict: "green" }] });
    const steps: [string, number][] = [];
    await S.round(quiet, { checkOf: ok, run: () => {
      const { step, stepAbout } = landing();
      steps.push([step, stepAbout]);
      return { state: "red", code: 1, text: "suite failed" };
    } });
    expect(steps).toEqual([["whole suite", 540], ["main alone", 540], ["main alone again", 540]]);
  });

  it("red: the failed files rerun once; still red, each card alone; only the culprit goes back, the rest land next", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const steps: any[] = [];
    const { calls, run } = pc(commit => {
      steps.push(landingProgress(landing()));
      return has(commit, "b2.txt") ? ["test/b.test.ts"] : [];
    });
    let landed: string[] = [];
    const ff = (batch: { codes: string[] }[]) => { landed = batch.flatMap(x => x.codes); return { ok: true, landed }; };
    const more = await S.round(quiet, { checkOf: ok, run, ff });
    expect(calls.map(c => c.label)).toEqual(["landing T1, T2", "landing rerun T1, T2", "landing T1 alone", "landing T2 alone"]);
    expect(steps.map(x => x.step)).toEqual(["whole suite", "rerun", "finding which card", "finding which card"]);
    for (const x of steps) {
      expect(x.at).toBe(steps[0].at);
      expect(Date.parse(x.stepAt)).toBeGreaterThanOrEqual(Date.parse(x.at));
      expect(x.stepAbout).toBeNull(); // first round, no history even for the later steps
    }
    expect(landingProgress(landing())).toBeUndefined();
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

  // T530: a run of the round that didn't run to its end (heavy's verdict unrun) ends the round unrun
  const unrunOn = (label: RegExp, red: (commit: string) => string[]) => {
    const base = pc((commit) => red(commit));
    const calls = base.calls;
    const run = (l: string, cmd: string, commit: string) => (label.test(l) ? (calls.push({ label: l, cmd, commit }), { state: "unrun", taken: true, why: "the link to the PC dropped", code: 76, text: "" }) : base.run(l, cmd, commit));
    return { calls, run };
  };
  const bellText = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8") : "");

  it("a culprit run that didn't run to its end ends the round unrun: no card counted innocent, none sent back (T530)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const { calls, run } = unrunOn(/T2 alone/, commit => (has(commit, "b2.txt") ? ["test/x.test.ts"] : []));
    let ffd = false;
    expect(await S.round(quiet, { checkOf: ok, run, ff: () => { ffd = true; return { ok: true }; } })).toBe(false);
    expect(calls.map(c => c.label)).toEqual(["landing T1, T2", "landing rerun T1, T2", "landing T1 alone", "landing T2 alone"]);
    expect(ffd).toBe(false);
    expect(held().map((h: { back?: object }) => h.back)).toEqual([undefined, undefined]);
    expect(landing().last).toMatchObject({ landed: [], back: [], waiting: ["T1", "T2"], why: "T2's own run didn't run: the link to the PC dropped" });
    expect(bellText()).not.toContain("didn't land");
  });

  it("a rerun that didn't run to its end ends the round unrun: a one-card batch isn't sent back (T530)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const { calls, run } = unrunOn(/rerun/, () => ["test/x.test.ts"]);
    expect(await S.round(quiet, { checkOf: ok, run, ff: () => { throw new Error("no"); } })).toBe(false);
    expect(calls.map(c => c.label)).toEqual(["landing T1", "landing rerun T1"]);
    expect(held()[0].back).toBeUndefined();
    expect(landing().last).toMatchObject({ landed: [], back: [], why: "the rerun of the failed files didn't run: the link to the PC dropped" });
    expect(bellText()).toBe("");
    // the whole suite ran both times, yet the rerun never did: the second round still rings (self-review, T530)
    expect(await S.round(quiet, { checkOf: ok, run, ff: () => { throw new Error("no"); } })).toBe(false);
    expect(bellText().match(/twice in a row/g)).toHaveLength(1);
    expect(bellText()).toContain("the rerun of the failed files didn't run");
    expect(held()[0]).toMatchObject({ unrun: { n: 2, rung: true } });
  });

  it("unrun twice in a row at the same head rings the PM once; a run that ran starts the count over (T530)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const unrun = () => ({ state: "unrun", taken: true, why: "the PC side ended (exit 7) without the command's end", code: 7, text: "" });
    const ff = () => { throw new Error("no"); };
    await S.round(quiet, { checkOf: ok, run: unrun, ff });
    expect(bellText()).toBe("");
    await S.round(quiet, { checkOf: ok, run: unrun, ff });
    expect(bellText().match(/twice in a row/g)).toHaveLength(1);
    expect(bellText()).toContain("the whole suite didn't run: the PC side ended (exit 7)");
    await S.round(quiet, { checkOf: ok, run: unrun, ff });
    expect(bellText().match(/twice in a row/g)).toHaveLength(1);
    expect(held()[0]).toMatchObject({ unrun: { head: git("rev-parse", a.branch), n: 3, rung: true } });
    expect(held()[0].back).toBeUndefined();
    // a red run in between: the count starts over
    await S.round(quiet, { checkOf: ok, run: pc(() => ["test/x.test.ts"]).run, ff });
    expect(held()[0].unrun).toBeUndefined();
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

  it("a pass is kept for the command that passed: the same code under a changed suite command runs again (T526)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const { calls, run } = pc();
    const ff = () => ({ ok: true });
    await S.round(quiet, { checkOf: ok, run, ff, cmd: "pnpm lint && pnpm test" });
    expect(calls.map(c => c.cmd)).toEqual(["pnpm lint && pnpm test"]);
    // the same code and command (the fake ff moved nothing): no second run
    await S.round(quiet, { checkOf: ok, run, ff, cmd: "pnpm lint && pnpm test" });
    expect(calls).toHaveLength(1);
    // the suite command changed: the old pass doesn't stand for it
    await S.round(quiet, { checkOf: ok, run, ff, cmd: "pnpm lint && pnpm test:all" });
    expect(calls.map(c => c.cmd)).toEqual(["pnpm lint && pnpm test", "pnpm lint && pnpm test:all"]);
    // and both passes are kept, each for its own command
    const fp = S.fingerprint(git("rev-parse", "refs/landing/tip"));
    expect(S.hasPassed(fp, "pnpm lint && pnpm test")).toBe(true);
    expect(S.hasPassed(fp, "pnpm lint && pnpm test:all")).toBe(true);
    expect(S.hasPassed(fp, "pnpm test")).toBe(false);
    expect(S.hasPassed(fp)).toBe(false); // the config's own command ("true") never ran on it
  });

  it("a pass written before the command was part of the key (a bare fingerprint) stands for no command: that code runs once more", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const fp = S.fingerprint(S.chain("main", [{ ...a, ...ok(a) }]).tip);
    fs.writeFileSync(state + "/landing-passed.json", JSON.stringify([fp]));
    expect(S.hasPassed(fp)).toBe(false);
    const { calls, run } = pc();
    await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: true }) });
    expect(calls).toHaveLength(1);
    expect(S.hasPassed(fp)).toBe(true);
  });

  it("unrun (the PC didn't take it): nothing lands, the cards stay queued, and no round of it rings (T530 ruling)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const run = () => ({ state: "unrun", taken: false, why: "the PC didn't take it", code: 75, text: "" });
    for (let i = 0; i < 3; i++) expect(await S.round(quiet, { checkOf: ok, run, ff: () => { throw new Error("no"); } })).toBe(false);
    expect(held()).toHaveLength(2);
    expect(held().map((h: { unrun?: object }) => h.unrun)).toEqual([undefined, undefined]);
    expect(landing().last).toMatchObject({ landed: [], waiting: ["T1", "T2"] });
    expect(bellText()).toBe("");
  });

  it("green but its fast-forward's guard refuses: rings the PM once with the reason, the cards stay queued, and land on a later round with no new run (T578)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const { calls, run } = pc();
    const why = "guard: the main checkout has uncommitted changes to tracked files: RELEASED, deno.lock";
    const refuse = () => ({ ok: false, why, again: false });
    // two rounds refused the same way (the check-in retries each time): one ring, naming the cards, the reason and what to do
    expect(await S.round(quiet, { checkOf: ok, run, ff: refuse })).toBe(false);
    expect(await S.round(quiet, { checkOf: ok, run, ff: refuse })).toBe(false);
    expect(calls).toHaveLength(1); // the second round found the fingerprint passed
    const rings = bellText().trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
    expect(rings).toHaveLength(1);
    expect(rings[0].text).toContain(`${S.heldName(a)}, ${S.heldName(b)} tested green but didn't land`);
    expect(rings[0].text).toContain(`the main checkout (${repo}) has uncommitted changes to tracked files: RELEASED, deno.lock. Clean or commit the files it names; `);
    expect(rings[0].text.match(/main checkout/g)).toHaveLength(1); // said once (T591)
    expect(rings[0].text).toContain("usually no new run. Nothing to send back.");
    expect(held().map((h: { branch: string }) => h.branch)).toEqual([a.branch, b.branch]);
    expect(held().some((h: { back?: object }) => h.back)).toBe(false);
    // T582: the same refusal on the second round is logged once too, and the cards wait on the checkout, already rung
    expect(rounds().filter(l => l.outcome === "tested green but not landed")).toHaveLength(1);
    expect(held().map((h: { waiting: object }) => h.waiting)).toEqual([expect.objectContaining({ on: "checkout", rung: true }), expect.objectContaining({ on: "checkout", rung: true })]);
    expect(S.ringStuck(Date.now() + 10 * 3600_000)).toEqual([]);
    // a different reason rings (and is logged) again; a guard line that says what to do gets no second advice, and no
    // "merge again" (T582: the cards land by themselves)
    const other = "guard: the merge changes files that have local changes in the main checkout: docs/x.md; commit, move or discard them, then merge again";
    await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: false, why: other, again: false }) });
    const second = bellText().trim().split("\n");
    expect(second).toHaveLength(2);
    const text = JSON.parse(second[1]).text;
    expect(text).toContain(`local changes in the main checkout (${repo}): docs/x.md; commit, move or discard them; no need`);
    expect(text.match(/main checkout/g)).toHaveLength(1); // said once (T591 item 4)
    expect(text).toContain("no need to merge again: the cards stay queued and land on the next round, usually no new run. Nothing to send back.");
    expect(text).not.toContain("Clean or commit");
    expect(text).not.toMatch(/, then merge again/);
    expect(rounds().filter(l => l.outcome === "tested green but not landed")).toHaveLength(2);
    // the cause gone: the next round lands both, still with no new run
    let landed: string[] = [];
    await S.round(quiet, { checkOf: ok, run, ff: (batch: { codes: string[] }[]) => { landed = batch.flatMap(x => x.codes); return { ok: true, landed }; } });
    expect(landed).toEqual(["T1", "T2"]);
    expect(calls).toHaveLength(1);
    expect(waits().map(w => w.on)).toEqual(["pc", "pc", "checkout", "checkout", "landed", "landed"]);
  });

  it("a standing refusal and then a new run (main moved to other code): the cards wait on the run again, and on the laptop when the suite runs there (T582)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const { calls, run } = pc();
    const why = "guard: the main checkout has uncommitted changes to tracked files: x.txt";
    await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: false, why, again: false }) });
    expect(held()[0].waiting).toMatchObject({ on: "checkout", rung: true });
    commit("other.txt", "other\n", "main moves");
    process.env.RINGMASTER_SUITE_ON = "laptop";
    try { await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: false, why: "land: main moved", again: true }) }); }
    finally { delete process.env.RINGMASTER_SUITE_ON; }
    expect(calls).toHaveLength(2);
    expect(held()[0].waiting).toEqual({ on: "laptop", since: expect.any(String) });
    expect(waits().map(w => w.on)).toEqual(["pc", "checkout", "laptop"]);
  });

  it("a card waiting on a standing refusal that falls past the cap waits on the PC again, so a real stall still rings (T591 item 1)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const { calls, run } = pc();
    await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: false, why: "guard: the main checkout has uncommitted changes to tracked files: x.txt", again: false }) });
    expect(held().map((h: { waiting: object }) => h.waiting)).toEqual([expect.objectContaining({ on: "checkout", rung: true }), expect.objectContaining({ on: "checkout", rung: true })]);
    // the cap drops to one: T1 runs alone and lands; T2, past the cap, waits on the PC with a fresh, unrung wait
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ ...landing(), cap: 1 }));
    await S.round(quiet, { checkOf: ok, run, ff: (batch: { codes: string[] }[]) => ({ ok: true, landed: batch.flatMap(x => x.codes) }) });
    expect(calls).toHaveLength(2);
    const t2 = () => held().find((h: { branch: string }) => h.branch === b.branch);
    expect(t2().waiting).toEqual({ on: "pc", since: expect.any(String) });
    expect(S.ringStuck(Date.now() + 2 * 3600_000).map((h: { branch: string }) => h.branch)).toContain(b.branch);
  });

  it("the checkout on another branch: the ring says to check out main, not to clean files, and names the main checkout once (T591 item 3)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const { run } = pc();
    await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: false, why: "land: the main checkout is on dev, not main: nothing landed", again: false }) });
    const text = JSON.parse(bellText().trim()).text;
    expect(text).toContain(`${S.heldName(a)} tested green but didn't land: the main checkout (${repo}) is on dev, not main: nothing landed. Check out main there; the cards stay queued`);
    expect(text).not.toContain("Clean or commit");
    expect(text.match(/main checkout/g)).toHaveLength(1);
    expect(held()[0].waiting).toMatchObject({ on: "checkout", rung: true });
  });

  it("checkoutRefusal (merge.mjs) knows each refusal _ff gives for the main checkout, and nothing else (T582)", async () => {
    const { checkoutRefusal, CHECKOUT_REFUSALS } = await import("../core/merge.mjs");
    expect(CHECKOUT_REFUSALS).toHaveLength(3);
    for (const why of [
      "guard: the main checkout has a merge in progress (MERGE_HEAD abc): finish it or abort it by hand, then merge again",
      "guard: the main checkout has staged changes, which git merge won't run over: a; commit or unstage them, then merge again",
      "guard: the main checkout has uncommitted changes to tracked files: a",
      "guard: the merge changes files that have local changes in the main checkout: a; commit, move or discard them, then merge again",
      "land: the main checkout is on dev, not main: nothing landed",
    ]) expect(checkoutRefusal(why), why).toBe(true);
    for (const why of ["exit null", "land: git merge --ff-only failed: x; nothing landed", "guard: x can't be compared with main (y): a branch with no history in common with main isn't merged. Nothing was merged", "land: main moved", undefined])
      expect(checkoutRefusal(why), String(why)).toBe(false);
  });

  it("green but the landing itself failed (a timeout, a crash): rings 'landing failed', not the checkout's advice (T578 review 1)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const { run } = pc();
    await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: false, why: "exit null", again: false }) });
    const text = JSON.parse(bellText().trim()).text;
    expect(text).toContain(`${S.heldName(a)} tested green, but landing failed: exit null`);
    expect(text).not.toContain("Clean or commit");
    expect(held()).toHaveLength(1);
  });

  it("green but main moved (an Again): no ring, the batch runs again (T578)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const { run } = pc();
    expect(await S.round(quiet, { checkOf: ok, run, ff: () => ({ ok: false, why: "land: main moved", again: true }) })).toBe(true);
    expect(bellText()).toBe("");
  });
});

describe("a release from before T517 leaves the queue alone (T529)", () => {
  // What that release (38b2de28a3, core/suite.mjs runHeld) picked from held-merges.json to run `ringmaster merge` on:
  // on green, every entry with no `on` ("held while main was red"); when a PR's checks passed, its `on: "checks"` entry.
  // It needed `id` too (its readHeld), so the cards here have one.
  const oldRelease = () => held().filter((h: { branch?: string; id?: string; args?: unknown; on?: string }) => h?.branch && h?.id && Array.isArray(h.args) && (!h.on || h.on === "checks"));

  it("a go's entry isn't one its red hold or its check hold would merge", () => {
    S.holdMerge({ branch: "t1-x", id: "D-T1m", args: ["t1-x", "D-T1m", "--expect", "Merge"], answers: { "D-T1m": "Merge" }, codes: ["T1"] });
    expect(held()).toHaveLength(1);
    expect(oldRelease()).toEqual([]);
  });

  it("2026-12-06: a card queued with no mark, main green without it: marked before its suite starts, and never the old route's while it's tested", async () => {
    const h = { ...card(`p${n}`, "T1", "t1.txt"), id: "D-T1m", args: ["t1-x", "D-T1m", "--expect", "Merge"] };
    queue([h]);
    expect(oldRelease()).toHaveLength(1); // the entry as T517 wrote it: the old route would merge it
    const during: object[][] = [];
    const run = (label: string, cmd: string, commit: string) => { during.push(oldRelease()); return pc().run(label, cmd, commit); };
    const landed: string[] = [];
    await S.round(quiet, { checkOf: ok, run, ff: (batch: { codes: string[] }[]) => { during.push(oldRelease()); landed.push(...batch.flatMap(x => x.codes)); return { ok: true, landed }; } });
    expect(during).toHaveLength(2); // at the whole suite, then at the fast-forward
    expect(during).toEqual([[], []]);
    expect(landed).toEqual(["T1"]); // the landing queue's own route still lands it
  });

  it("a card sent back keeps the mark, and so does the queue after a later go", async () => {
    queue([{ ...card(`q${n}`, "T1", "t.test.ts"), id: "D-T1m" }]);
    // red with the card only (T532: main alone passes, so the card is the one sent back)
    await S.round(quiet, { checkOf: ok, run: pc(c => (has(c, "t.test.ts") ? ["t.test.ts"] : [])).run, ff: () => { throw new Error("no"); } });
    expect(held()[0].back).toBeTruthy();
    expect(oldRelease()).toEqual([]);
    queue([{ branch: "old", id: "D-old", args: ["old", "D-old"] }]);
    S.holdMerge({ branch: "new", id: "D-new", args: ["new", "D-new"] });
    expect(held().map((x: { on: string }) => x.on)).toEqual(["landing", "landing"]);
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

});

describe("a landed card whose merge stops partway (T526)", () => {
  it("names the step that stopped and leaves the rest to the PM; never a second merge or the designer's land --direct", async () => {
    const { stoppedLine } = await import("../core/merge.mjs");
    const line = stoppedLine("feature/t50-dock", "0123456789abcdef", "answer: ringmaster answer L-T50 failed: no such item (the merge stands at 0123456789)");
    expect(line).toBe("land: feature/t50-dock is on main at 0123456789, but its merge stopped at its answer step (answer: ringmaster answer L-T50 failed: no such item (the merge stands at 0123456789)). Its code has landed, so don't merge it again: the PM fixes what stopped that step, then runs it and the steps after it (in the merge's order: answer, done, release, sync, conflict notices, close)");
    expect(stoppedLine("b", "0123456789ab", "release: ringmaster release plan failed: x (the merge, answer and done line stand)")).toContain("stopped at its release step");
    expect(stoppedLine("b", "0123456789ab", "Something With No Step")).toContain("stopped at a later step (Something With No Step)");
    for (const l of [line, stoppedLine("b", "0123456789ab", "x")]) expect(l).not.toMatch(/--direct|by hand|ringmaster land/);
  });
});

describe("the board's landing line (T517 step 8)", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  it("paused on a broken main (T532): says so, the files and how many cards wait; a sent-back card isn't counted", () => {
    const mainRed = { fp: "f", files: ["test/a.test.ts", "test/b.test.ts"], at: ago(30) };
    expect(landingLine({ state: "idle", mainRed, last: { at: ago(30), landed: [], back: [], why: "main fails" } }, [{ branch: "fix/t2", codes: ["T2"] }, { branch: "fix/t3", codes: ["T3"] }, { branch: "fix/t4", codes: ["T4"], back: { why: "x" } }], now)).toBe("Landing paused: main fails test/a.test.ts, test/b.test.ts · 2 cards wait");
    expect(landingLine({ state: "idle", mainRed: { ...mainRed, files: [] } }, [{ branch: "fix/t2", codes: ["T2"] }], now)).toBe("Landing paused: main fails the whole suite · 1 card waits");
    // the round that finds main's code changed runs as usual
    expect(landingLine({ state: "running", mainRed, cards: ["T2"], at: ago(1) }, [], now)).toBe("Landing: T2 · 1 min");
  });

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

it("estimates each landing step from recent completed runs of that step", () => {
  const rounds = [
    { kind: "round", cards: [1], runs: [{ step: "whole suite", secs: 100 }] },
    { kind: "round", cards: [1, 2], runs: [{ step: "whole suite", secs: 200 }, { step: "rerun", secs: 10 },
      { step: "T1 alone", secs: 5 }, { step: "T2 alone", secs: 7 }, { step: "main alone", secs: 9 }] },
    { kind: "round", cards: [1], runs: [{ step: "whole suite", secs: 1, verdict: "unrun" }] },
  ];
  expect(S.stepSecs("whole suite", 2, rounds)).toBeCloseTo(355 / 2.25);
  expect(S.stepSecs("rerun", 2, rounds)).toBe(10);
  expect(S.stepSecs("finding which card", 3, rounds)).toBe(18);
  expect(S.stepSecs("main alone", 2, rounds)).toBeCloseTo(9);
  expect(S.stepSecs("whole suite", 1, [], () => [])).toBeNull();
  const heavy = (label: string, secs: number) => ({ label, secs, machine: "pc", kind: "suite", code: 0 });
  expect(S.stepSecs("whole suite", 1, [], () => [heavy("landing T1", 123), heavy("landing rerun T1", 5), heavy("landing T1 alone", 6)])).toBe(123);
});

it("ignores a step clock and estimate left by a previous round", () => {
  const at = "2026-12-13T12:00:00Z";
  expect(landingProgress({ state: "running", cards: ["T1"], at, about: 120,
    stepAt: "2026-12-13T11:59:00Z", stepAbout: 5 })).toMatchObject({ stepAt: at, stepAbout: 120 });
});

it("excludes pre-round checks and PC time from landing estimates", () => {
  const old = { kind: "round", cards: [1], outcome: "landed", started: "2026-12-13T12:00:00Z",
    at: "2026-12-13T12:03:07Z", runs: [{ step: "whole suite", secs: 60 }] };
  expect(S.stepSecs("landing", 1, [old, { ...old, roundAt: "2026-12-13T12:02:00Z" }])).toBeCloseTo(7);
});
