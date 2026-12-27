// T1072 (D-T1070order): a release plan never holds up a finished card. The landing queue doesn't read the plan, so a card
// planned for a later version lands in the next round, one an older Ringmaster left waiting for a release too. And the
// plan follows what landed (core/release.mjs settle): a landed line is in the version whose tag will hold it.
// `ringmaster merge`'s side is in test/pr-merge.test.ts.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1072-"));
const repo = dir + "/proj", state = dir + "/state", data = repo + "/.ringmaster";
for (const key of Object.keys(process.env)) if (key.startsWith("RINGMASTER_")) delete process.env[key];
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(data + "/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true", landingStuckMins: 1 }));
execFileSync("git", ["init", "-q", "-b", "main", repo]);
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const commit = (f: string, body: string, msg: string) => { fs.writeFileSync(path.join(repo, f), body); git("add", f); git("commit", "-qm", msg); };
fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
commit("a.txt", "one\n", "start");
const start = git("rev-parse", "HEAD");

const S = await import("../core/suite.mjs");
const { autoPlan, goPlan, releaseState, versionLines } = await import("../core/release.mjs");
const { landingLine } = await import("../core/landing-line.mjs");
const { waitingNow } = await import("../core/board/landed.mjs");

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const plan = (v: object[]) => fs.writeFileSync(data + "/releases.json", JSON.stringify(v));
const queue = (...cards: object[]) => fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards));
const rounds = () => S.readRounds(state + "/landing-rounds.jsonl");
function card(branch: string, code: string, more: object = {}) {
  git("checkout", "-q", "-B", branch, "main");
  commit(`${code}.txt`, `${code}\n`, `${code}: ${branch}`);
  git("checkout", "-q", "main");
  return { branch, id: null, args: [branch, "--fix"], codes: [code], at: ago(90), ...more };
}
/** One round, every check and run passing: the branches landed and what it said. */
async function round() {
  const landed: string[] = [], said: string[] = [];
  await S.round((l: string) => said.push(l), {
    checkOf: (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` }),
    run: () => ({ state: "green", code: 0, text: "" }),
    ff: (b: { branch: string }[]) => { for (const x of b) { landed.push(x.branch); S.dropHeld(x.branch); } return { ok: true, landed }; },
    wake: () => {},
  });
  return { landed, said: said.join("\n") };
}

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", start);
  fs.rmSync(state, { recursive: true, force: true });
  fs.mkdirSync(state);
  plan([{ version: "v0.1.0", items: ["T1"], status: "planned" }, { version: "v0.2.0", items: ["T2"], status: "planned" }]);
});

describe("a round of the landing queue with v0.1.0 open and untagged", () => {
  it("takes the card planned in v0.2.0 beside the others, with no word about a release", async () => {
    queue(card("fix/t2-x", "T2"), card("fix/t1-x", "T1"), card("fix/t3-x", "T3"));
    const r = await round();
    expect(r.landed).toEqual(["fix/t2-x", "fix/t1-x", "fix/t3-x"]);
    expect(r.said).not.toMatch(/release|v0\.\d/);
    expect(S.readHeld()).toEqual([]);
  });

  it.each([
    ["waiting for a release", { waiting: { on: "release", versions: ["v0.1.0"], since: ago(80) } }],
    ["waiting for its base's release", { waiting: { on: "release", versions: ["v0.1.0"], card: "T9", since: ago(80) } }],
    ["behind a card that waited for one", { waiting: { on: "card", card: "T9", versions: ["v0.1.0"], since: ago(80) } }],
    ["rung as a card with no number", { uncoded: true, names: ["ACT3"], waiting: { on: "checks", since: ago(80), rung: true } }],
  ])("lands an entry the older version left %s", async (_, old) => {
    queue(card("fix/t2-x", "T2", old));
    expect(landingLine({}, S.readHeld())).toContain("Landing: T2 waits for its PR's checks or the next round");
    expect((await round()).landed).toEqual(["fix/t2-x"]);
    expect(S.readHeld()).toEqual([]);
  });

  it("the old wait ends in the log at that round, so its minutes stay out of go to main", async () => {
    const c = card("fix/t2-x", "T2", { waiting: { on: "release", versions: ["v0.1.0"], since: ago(80) } });
    fs.writeFileSync(state + "/landing-rounds.jsonl", JSON.stringify({ kind: "wait", at: ago(80), code: "T2", branch: c.branch, on: "release", versions: ["v0.1.0"], since: ago(80) }) + "\n");
    queue(c);
    await round();
    expect(rounds().filter((l: { kind: string }) => l.kind === "wait").map((l: { on: string }) => l.on)).toEqual(["release", "pc"]);
    expect(Math.round(S.releaseMins(rounds(), c.branch, c.at, Date.now()))).toBe(80);
  });

  it("until that round, the old wait counts as waiting like any other", () => {
    queue(card("fix/t2-x", "T2", { waiting: { on: "release", versions: ["v0.1.0"], since: ago(80) } }));
    expect(waitingNow(S.readHeld(), 60).cards).toMatchObject([{ code: "T2", on: "release" }]);
    // no advice fits a wait the next round clears by itself, so it rings nobody
    expect(S.ringStuck()).toEqual([]);
  });
});

describe("the plan follows what landed", () => {
  type V = { version: string; items: string[]; status: string; [k: string]: unknown };
  const L = (text: string) => ({ text, release: null as string | null });
  const tags = [{ tag: "v0.3.0" }];
  const v = (version: string, items: string[], status = "planned", more: object = {}): V => ({ version, items, status, ...more });
  const items = (p: V[]) => p.map(x => [x.version, x.items]);
  const lines = [L("Early (T2)"), L("First (T1)")];

  it("a landed card planned in v2 moves to v1, one not landed stays, a second plan changes nothing, the go lists it once", () => {
    const p = autoPlan(lines, tags, [v("v0.4.0", ["T1"]), v("v0.5.0", ["T2", "T3"])]);
    expect(items(p)).toEqual([["v0.4.0", ["T1", "T2"]], ["v0.5.0", ["T3"]]]);
    expect(autoPlan(lines, tags, p)).toEqual(p);
    expect(releaseState(lines, tags, p).versions.map((x: { lines: { text: string }[]; pending: string[] }) => [x.lines.length, x.pending])).toEqual([[2, []], [0, ["T3"]]]);
    const g = goPlan(lines, tags, p, "v0.4.0", ".", "go");
    expect(items(g.plan)).toEqual([["v0.4.0", ["T1", "T2"]], ["v0.5.0", ["T3"]]]);
    expect(versionLines(g.plan[0], lines)).toEqual(["First (T1)", "Early (T2)"]);
    expect(versionLines(g.plan[1], lines)).toEqual([]);
  });
  it("a later version whose cards have all landed goes, and the rest are renumbered", () => {
    const p = autoPlan(lines, tags, [v("v0.4.0", ["T1"]), v("v0.5.0", ["T2"]), v("v0.6.0", ["T3"])]);
    expect(items(p)).toEqual([["v0.4.0", ["T1", "T2"]], ["v0.5.0", ["T3"]]]);
  });
  it.each([["ready", {}], ["releasing", { go: "g" }]])("never into a version already %s: into the next planned one, as an unplanned line", (_, more) => {
    const first = v("v0.4.0", ["T1"], "ready", { at: "x", ...more });
    const three = [L("Unplanned (T4)"), ...lines];
    expect(items(autoPlan(three, tags, [first, v("v0.5.0", ["T9"]), v("v0.6.0", ["T2", "T3"])]))).toEqual([["v0.4.0", ["T1"]], ["v0.5.0", ["T9", "T2", "T4"]], ["v0.6.0", ["T3"]]]);
    // the only planned version is the next one: it stays there
    expect(items(autoPlan(lines, tags, [first, v("v0.5.0", ["T2"])]))).toEqual([["v0.4.0", ["T1"]], ["v0.5.0", ["T2"]]]);
  });
  it("into the version held open (Keep adding), as an unplanned line", () => {
    expect(items(autoPlan(lines, tags, [v("v0.4.0", ["T8"], "planned", { held: "h" }), v("v0.5.0", ["T2"])]))).toEqual([["v0.4.0", ["T8", "T2", "T1"]]]);
  });
  it("a card named in two versions, or two codes of one line in two, is in one", () => {
    expect(items(autoPlan(lines, tags, [v("v0.4.0", ["T1", "T2"]), v("v0.5.0", ["T2"])]))).toEqual([["v0.4.0", ["T1", "T2"]]]);
    // already in the ready version's cut: not planned again after it
    expect(items(autoPlan(lines, tags, [v("v0.4.0", ["T1", "T2"], "ready", { at: "x" }), v("v0.5.0", ["T2", "T3"])]))).toEqual([["v0.4.0", ["T1", "T2"]], ["v0.5.0", ["T3"]]]);
    const both = [L("Batch (T5, T6)")];
    const p = autoPlan(both, tags, [v("v0.4.0", ["T5"]), v("v0.5.0", ["T6"])]);
    expect(items(p)).toEqual([["v0.4.0", ["T5", "T6"]]]);
    expect(versionLines(p[0]!, both)).toEqual(["Batch (T5, T6)"]);
  });
  it("moved work counts in the next version's number: a feature makes a planned patch a minor", () => {
    const p = autoPlan([L("Early (T2)"), L("Fix: small (T1)")], tags, [v("v0.3.1", ["T1"]), v("v0.4.0", ["T2", "T3"])]);
    expect(items(p)).toEqual([["v0.4.0", ["T1", "T2"]], ["v0.5.0", ["T3"]]]);
  });

  it("ringmaster release plan, as each merge runs it, moves it; a second run leaves the file as it is", () => {
    const release = () => {
      const r = spawnSync("node", [path.resolve(__dirname, "../core/release.mjs"), "plan"], { cwd: repo, encoding: "utf8", env: { ...process.env, RINGMASTER_CLAUDE_PROJECTS: dir + "/claude" } });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout;
    };
    const file = () => fs.readFileSync(data + "/releases.json", "utf8");
    fs.writeFileSync(data + "/team-status.json", JSON.stringify({ people: [], done: ["Early (T2)", "First (T1)"] }));
    plan([v("v0.1.0", ["T1"]), v("v0.2.0", ["T2", "T3"])]);
    expect(release()).toContain("v0.1.0 planned: 2 done");
    const once = file();
    expect(items(JSON.parse(once))).toEqual([["v0.1.0", ["T1", "T2"]], ["v0.2.0", ["T3"]]]);
    release();
    expect(file()).toBe(once);
  });
});
