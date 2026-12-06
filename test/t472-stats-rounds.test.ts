// T472: each time a card's stats are worked out, one more line of <data>/stats/<ID>.rounds.jsonl: report.sh's done,
// the merge that finishes a card with stats (a detached `stats.mjs snap`), and `ringmaster stats rounds` for merged cards.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { appendRound, rounds, roundsKeep, teamSessions, transcriptDir } from "../core/stats.mjs";
// @ts-expect-error plain .mjs
import { readStats } from "../core/board/completed.mjs";
import { removeScratch } from "./helpers/scratch-leftovers";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t472-")); });
afterEach(() => removeScratch(dir), 45_000);

/** Transcript lines at `base` + s seconds: ringmaster team's opening prompt for `brief`, then replies. */
const lines = (base: number, brief: string, replies: number[]) => [
  { type: "custom-title", customTitle: "proj-eng1" },
  { type: "user", timestamp: new Date(base).toISOString(), message: { role: "user", content: `You are proj-eng1 (eng1 on the board) on the proj team. You are in your own git worktree on branch feature/x. Read /h/playbook/MEMBER.md (your role), then /p/private/tasks/${brief} (your task).` } },
  ...replies.map((s, i) => ({ type: "assistant", timestamp: new Date(base + s * 1000).toISOString(), message: { id: `m${i}`, model: "claude-opus-5-5", role: "assistant", usage: { input_tokens: 10, output_tokens: 100 } } })),
];
const put = (root: string, tree: string, id: string, ls: unknown[]) => {
  const d = transcriptDir(tree, root);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(`${d}/${id}.jsonl`, ls.map(l => JSON.stringify(l)).join("\n") + "\n");
};
const jsonl = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
function cleanEnv(extra: Record<string, string>) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, ...extra };
}
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();

describe("rounds at done and snap (steps 1-2)", () => {
  let repo: string, tree: string, statsDir: string, env: Record<string, string>;
  const start = Date.now() - 3600_000;
  beforeEach(() => {
    repo = dir + "/proj"; tree = dir + "/team/eng1"; statsDir = repo + "/.ringmaster/stats";
    fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
    fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", teamDir: dir + "/team" }));
    fs.writeFileSync(repo + "/.ringmaster/team-status.json", JSON.stringify({ people: [{ who: "eng1", now: "T9: the thing", tree }], done: [] }));
    gitIn(repo, "init", "-q", "-b", "main"); gitIn(repo, "commit", "-q", "--allow-empty", "-m", "x");
    gitIn(repo, "worktree", "add", "-q", tree, "-b", "feature/x");
    env = cleanEnv({ RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json" });
  });
  const stats = (...a: string[]) => spawnSync("node", [CORE + "/stats.mjs", ...a], { cwd: tree, env, encoding: "utf8" });

  it("done writes <ID>.json as before and appends the same object; readStats ignores the rounds file", () => {
    put(dir + "/projects", tree, "a", lines(start, "T9-thing.md", [60, 120]));
    const one = stats("done", "eng1", "T9: first round");
    expect(one.status).toBe(0);
    expect(one.stdout).toMatch(/^stats: T9 /);
    const first = JSON.parse(fs.readFileSync(statsDir + "/T9.json", "utf8"));
    // a later transcript line, then the second done
    put(dir + "/projects", tree, "a", lines(start, "T9-thing.md", [60, 120, 1800]));
    expect(stats("done", "eng1", "T9: review fixes").status).toBe(0);
    const second = JSON.parse(fs.readFileSync(statsDir + "/T9.json", "utf8"));
    const r = jsonl(statsDir + "/T9.rounds.jsonl");
    expect(r).toEqual([first, second]);
    expect(Date.parse(r[1].to)).toBeGreaterThan(Date.parse(r[0].to));
    expect(r[1].cost).toBeGreaterThanOrEqual(r[0].cost);
    expect(r[1].tokens.output).toBe(300);
    expect(r.map(s => s.source)).toEqual(["done", "done"]);
    expect(readStats(statsDir)).toEqual({ T9: second });
  });

  it("a round that can't be kept says so, and leaves <ID>.json and the exit as they are", () => {
    put(dir + "/projects", tree, "a", lines(start, "T9-thing.md", [60]));
    fs.mkdirSync(statsDir + "/T9.rounds.jsonl", { recursive: true }); // a folder: the append fails
    const r = stats("done", "eng1", "T9: done");
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^stats: round not kept: .*EISDIR/m);
    expect(r.stdout).toMatch(/^stats: T9 /m);
    expect(JSON.parse(fs.readFileSync(statsDir + "/T9.json", "utf8")).id).toBe("T9");
  });

  it("snap counts a session for the card its done lines name, as backfill does (a misnamed brief)", () => {
    // eng1 was handed T46's brief, but its done lines are MP1's
    put(dir + "/projects", tree, "a", lines(start, "T46-member-pool.md", [60, 120, 600]));
    fs.mkdirSync(repo + "/.ringmaster/inbox", { recursive: true });
    fs.writeFileSync(repo + "/.ringmaster/inbox/eng1.jsonl", JSON.stringify({ at: new Date(start + 200_000).toISOString(), kind: "done", text: "MP1: the pool" }) + "\n");
    const until = new Date().toISOString();
    expect(stats("snap", "MP1", "--until", until).status).toBe(0);
    expect(jsonl(statsDir + "/MP1.rounds.jsonl")).toMatchObject([{ id: "MP1", source: "merge", members: ["eng1"], tokens: { output: 300 } }]);
    const t46 = stats("snap", "T46", "--until", until);
    expect(t46.stdout).toContain("no member session was handed it");
    expect(fs.existsSync(statsDir + "/T46.rounds.jsonl")).toBe(false);
  });

  it("snap appends a merge round and leaves <ID>.json byte for byte; a card with no session appends nothing", () => {
    put(dir + "/projects", tree, "a", lines(start, "T9-thing.md", [60, 120]));
    expect(stats("done", "eng1", "T9: done").status).toBe(0);
    const before = fs.readFileSync(statsDir + "/T9.json");
    put(dir + "/projects", tree, "a", lines(start, "T9-thing.md", [60, 120, 900]));
    const until = new Date().toISOString();
    const s = stats("snap", "T9", "--source", "merge", "--until", until);
    expect(s.status).toBe(0);
    expect(fs.readFileSync(statsDir + "/T9.json")).toEqual(before);
    const r = jsonl(statsDir + "/T9.rounds.jsonl");
    expect(r.map(x => x.source)).toEqual(["done", "merge"]);
    expect(r[1].to).toBe(until);
    expect(r[1].tokens.output).toBe(300);
    const none = stats("snap", "T4", "--source", "merge", "--until", until);
    expect(none.status).toBe(0);
    expect(none.stdout).toContain("no member session was handed it");
    expect(fs.existsSync(statsDir + "/T4.rounds.jsonl")).toBe(false);
  });
});

describe("appends at once", () => {
  it("four processes appending large rounds together lose and interleave nothing", async () => {
    const statsDir = dir + "/stats";
    const script = `import { appendRound } from ${JSON.stringify(CORE + "/stats.mjs")};
      const w = process.argv[1]; for (let i = 0; i < 200; i++) appendRound(${JSON.stringify(statsDir)}, { id: "T9", w, i, pad: "x".repeat(8000) });`;
    await Promise.all([0, 1, 2, 3].map(w => new Promise<void>((ok, no) => {
      const p = spawn("node", ["--input-type=module", "-e", script, String(w)], { stdio: "inherit" });
      p.on("exit", c => (c === 0 ? ok() : no(new Error(`exit ${c}`))));
    })));
    const r = jsonl(statsDir + "/T9.rounds.jsonl");
    expect(r.length).toBe(800);
    for (const w of ["0", "1", "2", "3"]) expect(r.filter(x => x.w === w).map(x => x.i)).toEqual([...Array(200).keys()]);
  });
});

describe("stats rounds: the backfill (step 4)", () => {
  const T0 = Date.parse("2026-11-23T05:00:00.000Z");
  const at = (s: number) => new Date(T0 + s * 1000).toISOString();
  it("a round per done and one at the finish, growing; a card with a rounds file is skipped; --dry writes nothing", () => {
    const root = dir + "/projects";
    put(root, "/p/team/eng1", "a", lines(T0, "T9-thing.md", [60, 400, 1000]));
    put(root, "/p/team/eng2", "b", lines(T0, "T7-other.md", [60]));
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", [
      { at: at(300), kind: "done", text: "T9: first round" }, { at: at(800), kind: "done", text: "T9 review fixes" }, { at: at(900), kind: "progress", text: "T9: later" },
    ].map(l => JSON.stringify(l)).join("\n") + "\n");
    const statsDir = dir + "/stats";
    fs.mkdirSync(statsDir);
    // T7's file already has its finish (the merge's snap): nothing is missing
    fs.writeFileSync(statsDir + "/T7.rounds.jsonl", "{\"mine\":1,\"source\":\"merge\",\"to\":\"" + at(1200) + "\"}\n");
    const taken = [{ id: "T9", finished: { by: "merge", at: at(1200) } }, { id: "T7", finished: { by: "merge", at: at(1200) } }];
    const base = { codes: ["T9", "T7", "T37"], statsDir, inboxDir: dir + "/inbox", taken };
    const args = { ...base, all: teamSessions({ team: "/p/team", root, keep: roundsKeep(base) }) };
    const dry = rounds({ ...args, dry: true });
    expect(fs.existsSync(statsDir + "/T9.rounds.jsonl")).toBe(false);
    expect(dry.wrote.map((w: { id: string }) => w.id)).toEqual(["T9"]);
    expect(dry.kept).toEqual(["T7"]);
    expect(dry.missed).toEqual([{ id: "T37", why: expect.stringContaining("no member session") }]);
    expect(dry.wrote[0].after).toBe(true);
    // the tail after the last done is one $0.002 reply: work, not rework
    expect(dry.wrote[0].rework).toBeNull();
    const r = rounds(args);
    const out = jsonl(statsDir + "/T9.rounds.jsonl");
    expect(out.map(s => [s.source, s.to, s.tokens.output])).toEqual([["backfill", at(300), 100], ["backfill", at(800), 200], ["merge", at(1200), 300]]);
    expect(out.every(s => s.from === at(0))).toBe(true);
    expect(r.wrote[0].rounds).toEqual(out);
    expect(fs.readFileSync(statsDir + "/T7.rounds.jsonl", "utf8")).toBe("{\"mine\":1,\"source\":\"merge\",\"to\":\"" + at(1200) + "\"}\n");
    // run again: every card now has its file
    expect(rounds(args).wrote).toEqual([]);
  });

  it("no finish line when the card finished at or before its last done, and no work after", () => {
    const root = dir + "/projects";
    put(root, "/p/team/eng1", "a", lines(T0, "T9-thing.md", [60]));
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", JSON.stringify({ at: at(300), kind: "done", text: "T9: done" }) + "\n");
    const r = rounds({ codes: ["T9"], statsDir: dir + "/stats", inboxDir: dir + "/inbox", taken: [{ id: "T9", finished: { by: "merge", at: at(200) } }], all: teamSessions({ team: "/p/team", root }), dry: true });
    expect(r.wrote[0].rounds.map((s: { source: string }) => s.source)).toEqual(["backfill"]);
    expect(r.wrote[0].after).toBe(false);
    expect(r.wrote[0].rework).toBeNull();
  });

  it("rework after the last done: over $0.50 or 5 active minutes added after it", () => {
    const root = dir + "/projects";
    // after the done at 300: replies every minute to 960 (11 active min, cheap) for T9; one big reply for T8
    put(root, "/p/team/eng1", "a", lines(T0, "T9-thing.md", [60, ...Array.from({ length: 12 }, (_, i) => 300 + 60 * (i + 1))]));
    const big = lines(T0, "T8-big.md", [60]);
    big.push({ type: "assistant", timestamp: at(400), message: { id: "big", model: "claude-opus-5-5", role: "assistant", usage: { input_tokens: 0, output_tokens: 50_000 } } } as never);
    put(root, "/p/team/eng2", "b", big);
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", JSON.stringify({ at: at(300), kind: "done", text: "T9: done" }) + "\n");
    fs.writeFileSync(dir + "/inbox/eng2.jsonl", JSON.stringify({ at: at(300), kind: "done", text: "T8: done" }) + "\n");
    const fin = { by: "merge", at: at(1100) };
    const r = rounds({ codes: ["T9", "T8"], statsDir: dir + "/stats", inboxDir: dir + "/inbox", taken: [{ id: "T9", finished: fin }, { id: "T8", finished: fin }], all: teamSessions({ team: "/p/team", root }), dry: true });
    const by = Object.fromEntries(r.wrote.map((w: { id: string }) => [w.id, w]));
    expect(by.T9.rework).toMatchObject({ activeMs: 660_000 });
    expect(by.T8.rework.cost).toBeCloseTo(1, 6); // 50k output × $20/M
    expect(by.T8.rework.activeMs).toBe(0);
  });
});

describe("stats rounds: filling in and in progress (review round 1)", () => {
  const T0 = Date.parse("2026-11-23T05:00:00.000Z");
  const at = (s: number) => new Date(T0 + s * 1000).toISOString();
  const setup = (dones: [string, number][]) => {
    put(dir + "/projects", "/p/team/eng1", "a", lines(T0, "T9-thing.md", [60, 400, 1000, 1900]));
    fs.mkdirSync(dir + "/inbox", { recursive: true });
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", dones.map(([text, t]) => JSON.stringify({ at: at(t), kind: "done", text })).join("\n") + "\n");
    return { statsDir: dir + "/stats", inboxDir: dir + "/inbox" };
  };
  const all = (base: { codes: string[]; open?: string[]; statsDir: string; inboxDir: string }) => teamSessions({ team: "/p/team", root: dir + "/projects", keep: roundsKeep(base) });

  it("a card with two old dones and one new round ends with three lines in order, the old line untouched; a second run adds nothing", () => {
    const paths = setup([["T9: first", 300], ["T9: fixes", 800], ["T9: again", 1950]]);
    // the round T472's done wrote at the third done: its `to` a few seconds after the inbox line
    fs.mkdirSync(paths.statsDir);
    const mine = JSON.stringify({ v: 1, id: "T9", source: "done", to: at(1955), tokens: { input: 0, output: 1, cacheWrite: 0, cacheRead: 0 }, cost: 1, activeMs: 0 }) + "\n";
    fs.writeFileSync(paths.statsDir + "/T9.rounds.jsonl", mine);
    const base = { codes: ["T9"], ...paths };
    const dry = rounds({ ...base, all: all(base), dry: true });
    expect(dry.wrote.map((w: { filled: number }) => w.filled)).toEqual([2]);
    expect(fs.readFileSync(paths.statsDir + "/T9.rounds.jsonl", "utf8")).toBe(mine);
    rounds({ ...base, all: all(base) });
    const text = fs.readFileSync(paths.statsDir + "/T9.rounds.jsonl", "utf8");
    expect(text.endsWith(mine)).toBe(true);
    const out = jsonl(paths.statsDir + "/T9.rounds.jsonl");
    expect(out.map(s => [s.source, s.to])).toEqual([["backfill", at(300)], ["backfill", at(800)], ["done", at(1955)]]);
    const again = rounds({ ...base, all: all(base) });
    expect(again).toMatchObject({ wrote: [], kept: ["T9"] });
    expect(fs.readFileSync(paths.statsDir + "/T9.rounds.jsonl", "utf8")).toBe(text);
  });

  it("a file a merge started gets every earlier done, one just before the merge too: a merge round never stands for a done", () => {
    const paths = setup([["T9: first", 300], ["T9: fixes", 950]]);
    fs.mkdirSync(paths.statsDir);
    const merge = JSON.stringify({ v: 1, id: "T9", source: "merge", to: at(1000), tokens: { input: 0, output: 1, cacheWrite: 0, cacheRead: 0 }, cost: 1, activeMs: 0 }) + "\n";
    fs.writeFileSync(paths.statsDir + "/T9.rounds.jsonl", merge);
    const base = { codes: ["T9"], ...paths, taken: [{ id: "T9", finished: { by: "merge", at: at(1000) } }] };
    rounds({ ...base, all: all(base) });
    expect(jsonl(paths.statsDir + "/T9.rounds.jsonl").map(s => [s.source, s.to])).toEqual([["backfill", at(300)], ["backfill", at(950)], ["merge", at(1000)]]);
    expect(fs.readFileSync(paths.statsDir + "/T9.rounds.jsonl", "utf8").endsWith(merge)).toBe(true);
  });

  it("a run cut off part-way is completed by the next: the later dones and the finish go in after the prefix", () => {
    const paths = setup([["T9: first", 300], ["T9: fixes", 800]]);
    const base = { codes: ["T9"], ...paths, taken: [{ id: "T9", finished: { by: "merge", at: at(1950) } }] };
    // the first run wrote only T9's first round
    const full = rounds({ ...base, all: all(base), dry: true }).wrote[0].rounds;
    fs.mkdirSync(paths.statsDir);
    const prefix = JSON.stringify(full[0]) + "\n";
    fs.writeFileSync(paths.statsDir + "/T9.rounds.jsonl", prefix);
    const r = rounds({ ...base, all: all(base) });
    expect(r.wrote[0]).toMatchObject({ added: 2, filled: 2 });
    const text = fs.readFileSync(paths.statsDir + "/T9.rounds.jsonl", "utf8");
    expect(text.startsWith(prefix)).toBe(true);
    expect(jsonl(paths.statsDir + "/T9.rounds.jsonl").map(s => [s.source, s.to])).toEqual([["backfill", at(300)], ["backfill", at(800)], ["merge", at(1950)]]);
    expect(rounds({ ...base, all: all(base) })).toMatchObject({ wrote: [], kept: ["T9"] });
    expect(fs.readFileSync(paths.statsDir + "/T9.rounds.jsonl", "utf8")).toBe(text);
  });

  it("a done in the last two minutes is left for its own round", () => {
    const paths = setup([["T9: first", 300]]);
    const base = { codes: ["T9"], ...paths };
    const r = rounds({ ...base, all: all(base), dry: true, now: new Date(Date.parse(at(300)) + 60_000) });
    expect(r).toMatchObject({ wrote: [], missed: [] });
    expect(rounds({ ...base, all: all(base), dry: true, now: new Date(Date.parse(at(300)) + 180_000) }).wrote[0].added).toBe(1);
  });

  it("covers in-progress cards: their dones, no finish round; one with no done is left alone, not listed", () => {
    const paths = setup([["T9: first", 300], ["T9: fixes", 800]]);
    const base = { codes: [], open: ["T9", "T44"], ...paths };
    const r = rounds({ ...base, all: all(base), taken: [{ id: "T9" }, { id: "T44" }] });
    expect(r.wrote.map((w: { id: string }) => w.id)).toEqual(["T9"]);
    expect(r.missed).toEqual([]);
    expect(jsonl(paths.statsDir + "/T9.rounds.jsonl").map(s => [s.source, s.to])).toEqual([["backfill", at(300)], ["backfill", at(800)]]);
  });

  it("rework counts exactly 5 active minutes after the last done", () => {
    // the done round: lines at 0 and 60 (60 s active); after it, a line a minute from 360 to 660: 300 s more
    put(dir + "/projects", "/p/team/eng1", "a", lines(T0, "T9-thing.md", [60, 360, 420, 480, 540, 600, 660]));
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", JSON.stringify({ at: at(300), kind: "done", text: "T9: done" }) + "\n");
    const r = rounds({ codes: ["T9"], statsDir: dir + "/stats", inboxDir: dir + "/inbox", taken: [{ id: "T9", finished: { by: "merge", at: at(1100) } }], all: teamSessions({ team: "/p/team", root: dir + "/projects" }), dry: true });
    expect(r.wrote[0].rework).toMatchObject({ activeMs: 300_000 });
    expect(r.wrote[0].rework.cost).toBeLessThan(0.5);
  });

  it("rework is null when a round's cost is unknown, never a diff against $0", () => {
    const unpriced = lines(T0, "T9-thing.md", [60]);
    for (let i = 1; i <= 12; i++) unpriced.push({ type: "assistant", timestamp: at(300 + 60 * i), message: { id: `n${i}`, model: "claude-new-9", role: "assistant", usage: { input_tokens: 10, output_tokens: 100 } } } as never);
    put(dir + "/projects", "/p/team/eng1", "a", unpriced);
    fs.mkdirSync(dir + "/inbox");
    fs.writeFileSync(dir + "/inbox/eng1.jsonl", JSON.stringify({ at: at(300), kind: "done", text: "T9: done" }) + "\n");
    const r = rounds({ codes: ["T9"], statsDir: dir + "/stats", inboxDir: dir + "/inbox", taken: [{ id: "T9", finished: { by: "merge", at: at(1100) } }], all: teamSessions({ team: "/p/team", root: dir + "/projects" }), dry: true });
    expect(r.wrote[0].rounds.at(-1).cost).toBeNull();
    expect(r.wrote[0].after).toBe(true);
    expect(r.wrote[0].rework).toBeNull();
  });
});

describe("the merge's round (step 3)", () => {
  let repo: string, state: string, team: string;
  const env = () => cleanEnv({ RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks",
    RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PM: "1",
    RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const write = (file: string, v: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
  /** A scratch project (as merge-datadir's) with eng1's T65 branch, an answered merge decide and T65 taken; merged. */
  function merge(withStats: boolean) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t472m-"));
    repo = dir + "/proj"; state = dir + "/state"; team = dir + "/proj-team";
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(dir + "/machine.json", {});
    write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    write(data("config.json"), { name: "proj", suite: "true" });
    write(data("decisions-answers.json"), {});
    write(path.join(repo, "app.txt"), "one\n");
    gitIn(repo, "add", "-A"); gitIn(repo, "commit", "-qm", "start");
    const tree = path.join(team, "eng1");
    gitIn(repo, "worktree", "add", "-q", "-b", "feature/t65-merge", tree, "main");
    write(path.join(tree, "app.txt"), "ONE\n"); gitIn(tree, "add", "app.txt"); gitIn(tree, "commit", "-qm", "T65: the change");
    const head = gitIn(tree, "rev-parse", "--short=10", "HEAD");
    write(data("team-status.json"), { updated: "t", people: [{ who: "PM" }, { who: "eng1", tree, now: "T65: the merge" }], done: [] });
    write(data("taken.json"), [{ id: "T65", text: "the merge", at: "t" }]);
    write(data("decisions.json"), { decide: [{ id: "D346", title: "Merge: the merge (T65)", q: "Merge T65?", rec: "Merge", kind: "feature", branch: "feature/t65-merge", head }], look: [], run: [] });
    write(data("decisions-answers.json"), { D346: "Merge" });
    put(dir + "/projects", tree, "a", lines(Date.now() - 3600_000, "T65-merge.md", [60, 120]));
    if (withStats) write(data("stats/T65.json"), { v: 1, id: "T65", mine: 1 });
    const r = spawnSync("node", [`${CORE}/merge.mjs`, "feature/t65-merge", "D346"], { env: env(), encoding: "utf8", cwd: repo });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), dir };
  }
  const norm = (s: string) => s.replace(/\b[0-9a-f]{7,40}\b/g, "<sha>").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<iso>").replace(/\/tmp\/ringmaster-t472m-[^/\s]+/g, "<dir>");
  async function waitFor(file: string, ms = 15_000) {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise(ok => setTimeout(ok, 100))) if (fs.existsSync(file) && fs.readFileSync(file, "utf8").endsWith("\n")) return true;
    return false;
  }

  it("with stats, a merge round lands soon after and <ID>.json stays; without, nothing; the merge says the same", async () => {
    const outer = dir;
    const no = merge(false);
    expect(no.code).toBe(0);
    await new Promise(ok => setTimeout(ok, 1500));
    expect(fs.existsSync(data("stats/T65.rounds.jsonl"))).toBe(false);
    const noDir = dir;
    const yes = merge(true);
    expect(yes.code).toBe(0);
    expect(yes.err).toBe(no.err);
    expect(norm(yes.out)).toBe(norm(no.out));
    expect(await waitFor(data("stats/T65.rounds.jsonl"))).toBe(true);
    const r = jsonl(data("stats/T65.rounds.jsonl"));
    expect(r).toMatchObject([{ id: "T65", source: "merge", members: ["eng1"], tokens: { output: 200 } }]);
    expect(JSON.parse(fs.readFileSync(data("stats/T65.json"), "utf8"))).toEqual({ v: 1, id: "T65", mine: 1 });
    removeScratch(noDir); removeScratch(dir);
    dir = outer;
  }, 60_000);
});
