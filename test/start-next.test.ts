// The queued cards that can start now are started by code (core/start-next.mjs), where the PM used to be rung with the
// commands (T664, D-T116): at each landing and on the watchdog's tick. A card starts by itself with a number, a brief
// and a tier; the PM is rung once for one that can't. Run against a scratch project, with the commands it would run
// recorded, not run; the landing round's own call is checked with a faked start.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CORE, data, env, state, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** startNext() in a node of its own: what it said, and the commands it ran (each answered as `answers` says, else ok). */
function start(answers: Record<string, string> = {}) {
  const r = spawnSync("node", ["--input-type=module", "-e", `import { startNext } from ${JSON.stringify(CORE + "/start-next.mjs")}; const no = ${JSON.stringify(answers)}, ran = [];
    const said = startNext({ exec: a => { ran.push(a.join(" ")); const why = no[a[0]]; return { ok: !why, said: why ?? "" }; } }); process.stdout.write(JSON.stringify({ said, ran }));`], { env: env(), encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout) as { said: string[]; ran: string[] };
}
const rings = () => {
  const f = state + "/bell.jsonl";
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
};
const pool = (n: number) => write(data("settings.json"), { pool: n });
const board = (people: Record<string, unknown>[]) => write(data("team-status.json"), { updated: new Date().toISOString(), people, done: [] });
const taken = (...cards: Record<string, unknown>[]) => write(data("taken.json"), cards);
const queue = (...items: Record<string, unknown>[]) => write(data("next.json"), items);
const brief = (id: string, tier = "L") => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\n${tier ? `Tier: ${tier}\n\n` : ""}Touches: src/${id}.ts\n`);
const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: ago(100), category: "feature", ...extra });
const after = (id: string, blocker: string) => card(id, { hold: { reason: `needs ${blocker}'s code`, after: [blocker], at: ago(60) } });
const ONE_BUSY = [{ who: "PM" }, { who: "eng1", now: "T50: one" }];
const FULL = [{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2", now: "T51: two" }];
const team = (id: string, more = "") => `team auto feature/${id.toLowerCase()}-x ${data(`tasks/${id}-x.md`)}${more}`;

describe("queued cards that can start are started", () => {
  it("a started card the designer resumed with no one on it starts again on a free member, once; a paused one doesn't", () => {
    pool(2); board(ONE_BUSY); brief("T640"); brief("T641"); queue();
    taken({ id: "T640", text: "x", at: ago(300), tier: "L", start: { at: ago(1), branch: "feature/t640-old" } }, { id: "T641", text: "y", at: ago(300), tier: "L", paused: { at: ago(5), why: "later" } });
    const r = start();
    expect(r.ran).toEqual([`team auto feature/t640-old ${data("tasks/T640-x.md")}`]);
    expect(r.said).toEqual(["T640: started again on feature/t640-old"]);
    expect(start()).toEqual({ said: [], ran: [] });
    board(FULL); taken({ id: "T640", text: "x", at: ago(300), tier: "L", start: { at: ago(1) } });
    expect(start()).toEqual({ said: ["T640: resumed, and waits for a free member"], ran: [] });
    expect(rings()).toEqual([]);
    taken();
  });
  it("a card with a brief and a tier, and a member free: taken at that tier and started on a branch named for its brief", () => {
    pool(2); board(ONE_BUSY); brief("T660"); queue(card("T660"));
    const r = start();
    expect(r.ran).toEqual(["next take T660 --tier L", team("T660")]);
    expect(r.said).toEqual(["T660: started on feature/t660-x"]);
    expect(rings()).toEqual([]);
  });
  it("the queued card's own tier comes before its brief's", () => {
    pool(2); board(ONE_BUSY); brief("T660", "V"); queue(card("T660", { tier: "H" }));
    expect(start().ran[0]).toBe("next take T660 --tier H");
  });
  it("the brief's tier may be a word: visual is V", () => {
    pool(2); board(ONE_BUSY); write(data("tasks/T660-x.md"), "# T660: x\n\nTier: visual\n"); queue(card("T660"));
    expect(start().ran[0]).toBe("next take T660 --tier V");
    write(data("tasks/T660-x.md"), "# T660: x\n\nTier:\n\nSmall fix to the legend\n"); // an empty line takes no word from below
    expect(start().ran).toEqual([]);
  });
  it("an empty queue, or the pool full: nothing", () => {
    pool(2); board(ONE_BUSY);
    expect(start()).toEqual({ said: [], ran: [] });
    board(FULL); brief("T660"); queue(card("T660"));
    expect(start()).toEqual({ said: [], ran: [] });
    expect(rings()).toEqual([]);
  });
  it("a card held after another starts once that one is merged, from main; while it still runs, it waits", () => {
    pool(2); board(ONE_BUSY); brief("T660"); queue(after("T660", "T657"));
    taken({ id: "T657", text: "x", at: ago(120) });
    expect(start().ran).toEqual([]);
    taken({ id: "T657", text: "x", at: ago(120), finished: { at: ago(1) } });
    expect(start().ran).toEqual(["next take T660 --tier L", team("T660")]);
  });
  it("one whose blocker is done and not merged is built on the blocker's branch", () => {
    pool(2); board(ONE_BUSY); brief("T660"); queue(after("T660", "T657"));
    taken({ id: "T657", text: "x", at: ago(120) });
    write(data("inbox/eng5.jsonl"), JSON.stringify({ at: ago(30), kind: "done", text: "T657 done", hash: "abc12345", branch: "feature/t657-base" }) + "\n");
    const r = start();
    expect(r.ran[1]).toBe(team("T660", " --base feature/t657-base"));
    expect(r.said).toEqual(["T660: started on feature/t660-x, built on feature/t657-base"]);
  });
  it("as many as members are free, in queue order", () => {
    pool(2); board(ONE_BUSY); brief("T660"); brief("T661"); queue(card("T660"), card("T661"));
    expect(start().ran).toEqual(["next take T660 --tier L", team("T660")]);
    pool(3);
    expect(start().ran).toHaveLength(4);
  });
  it("no brief, or a brief with no tier: the PM is rung once with what is missing, and nothing is taken", () => {
    pool(3); board(ONE_BUSY); brief("T661", ""); queue(card("T660"), card("T661"));
    const r = start();
    expect(r.ran).toEqual([]);
    expect(rings().map(b => b.text)).toEqual([expect.stringContaining("T660 can start, but not by itself: it has no brief"), expect.stringContaining('T661 can start, but not by itself: its brief T661-x.md has no tier. Add a line "Tier: small"')]);
    start();
    expect(rings()).toHaveLength(2);
    brief("T661");
    expect(start().ran).toEqual(["next take T661 --tier L", team("T661")]);
    expect(rings()).toHaveLength(2);
  });
  it("a take that is refused starts no member; a member that doesn't start rings with the command", () => {
    pool(2); board(ONE_BUSY); brief("T660"); queue(card("T660"));
    expect(start({ next: "the harness line is full" }).ran).toEqual(["next take T660 --tier L"]);
    expect(rings()[0].text).toContain("its take was refused: the harness line is full");
    expect(start({ team: "eng2's worktree isn't clean" }).ran).toHaveLength(2);
    expect(rings()[1].text).toMatch(/it was taken, but its member didn't start: eng2's worktree isn't clean\. Start it: ringmaster team auto feature\/t660-x /);
  });
  it("--dry says what it would do and runs nothing", () => {
    pool(2); board(ONE_BUSY); brief("T660"); queue(card("T660"), card("T661"));
    const r = spawnSync("node", [`${CORE}/start-next.mjs`, "--dry"], { env: env(), encoding: "utf8" });
    expect(r.stdout).toContain("T660: would start: ringmaster next take T660 --tier L, then ringmaster team auto feature/t660-x");
    expect(rings()).toEqual([]);
    expect(JSON.parse(fs.readFileSync(data("next.json"), "utf8"))).toHaveLength(2);
  });
});

// the round's own call, in this process as t517-landing.test.ts runs a round: a scratch project of its own
const own = fs.mkdtempSync(path.join(os.tmpdir(), "t664-"));
const proj = own + "/proj", ownState = own + "/state";
process.env.RINGMASTER_PROJECT = proj;
process.env.RINGMASTER_STATE = ownState;
process.env.RINGMASTER_CONFIG = own + "/machine.json";
fs.mkdirSync(proj + "/.ringmaster", { recursive: true });
fs.writeFileSync(proj + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true" }));
fs.writeFileSync(proj + "/.gitignore", ".ringmaster/\n");
const git = (...a: string[]) => execFileSync("git", ["-C", proj, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
execFileSync("git", ["init", "-q", "-b", "main", proj]);
git("add", "-A"); git("commit", "-qm", "start");
afterAll(() => fs.rmSync(own, { recursive: true, force: true }));
const S = await import("../core/suite.mjs");
function branch(b: string, code: string) {
  git("checkout", "-q", "-b", b, "main");
  fs.writeFileSync(`${proj}/${b}.txt`, `${code}\n`); git("add", "-A"); git("commit", "-qm", `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: null, args: [b, "--fix"], codes: [code], at: new Date().toISOString() };
}
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
const green = () => ({ state: "green", code: 0, text: "" });
const quiet = () => {};

describe("the landing round's start of what it freed", () => {
  it("a green round calls it once, with every landed code; a red one doesn't", async () => {
    fs.mkdirSync(ownState, { recursive: true });
    fs.writeFileSync(ownState + "/held-merges.json", JSON.stringify([branch("a1", "T1"), branch("b1", "T2")]));
    const calls: string[][] = [];
    await S.round(quiet, { checkOf: ok, run: green, ff: (batch: { codes: string[] }[]) => ({ ok: true, landed: batch.flatMap(x => x.codes) }), wake: (l: string[]) => { calls.push(l); return true; } });
    expect(calls).toEqual([["T1", "T2"]]);
    fs.writeFileSync(ownState + "/held-merges.json", JSON.stringify([branch("c1", "T3")]));
    const red = () => ({ state: "red", code: 1, text: " FAIL  test/x.test.ts > it\n Test Files  1 failed | 3 passed" });
    await S.round(quiet, { checkOf: ok, run: red, ff: () => ({ ok: true, landed: ["T3"] }), wake: (l: string[]) => { calls.push(l); return true; } });
    expect(calls).toEqual([["T1", "T2"]]);
  });

  it("a wake that throws doesn't undo the landing", async () => {
    fs.rmSync(ownState, { recursive: true, force: true });
    fs.mkdirSync(ownState, { recursive: true });
    fs.writeFileSync(ownState + "/held-merges.json", JSON.stringify([branch("d1", "T4")]));
    const said: string[] = [];
    await S.round((l: string) => said.push(l), { checkOf: ok, run: green, ff: () => ({ ok: true, landed: ["T4"] }), wake: () => { throw new Error("boom"); } });
    expect(JSON.parse(fs.readFileSync(ownState + "/landing.json", "utf8")).last.landed).toEqual(["T4"]);
    expect(said).toContain("landing: couldn't check the queue for a card to start: boom");
  });
});
