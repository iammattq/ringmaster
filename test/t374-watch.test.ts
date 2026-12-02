// T374 (D-T374): each change names the number it should lower (a brief's `Watch:` line); the merge keeps it with the
// change, and a week on the check-in compares it per merged card, the week before against the week after, ringing the
// PM once when it got worse. core/metrics-events.mjs (the signals, the line), core/metrics.mjs (the comparison),
// core/checkin.mjs (the ring), core/merge.mjs (the watch event), core/new-task.mjs (the warning).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WATCH_SIGNALS, dueWatches, parseSignal, readWatch } from "../core/metrics-events.mjs";
import { changeRows, changesOf, signalIn, watchResult, watchWords } from "../core/metrics.mjs";
import { RINGS, newSince } from "../core/checkin.mjs";
import { smallDone } from "../core/brief-checks.mjs";

const CORE = path.resolve(__dirname, "..", "core");
const DAY = 86_400_000;
const M = Date.parse("2026-11-10T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
/** `n` events of `kind` (with `extra`) spread over the day `d` days from the merge (negative: before). */
const evs = (n: number, d: number, kind: string, extra: Record<string, unknown> = {}) =>
  Array.from({ length: n }, (_, i) => ({ at: iso(M + d * DAY + (i + 1) * 60_000), kind, ...extra }));
/** `n` merges of one card each, on day `d` from the merge. */
const merges = (n: number, d: number, from = 1) =>
  Array.from({ length: n }, (_, i) => ({ hash: `h${d}-${i}`, at: iso(M + d * DAY + (i + 1) * 3_600_000), codes: [`T${from + i}`] }));
const seed = { at: "2026-11-01T00:00:00.000Z", kind: "back", why: "review" };
const change = { code: "T99", signal: "back conflict", merged: iso(M) };
const after = M + 8 * DAY;

describe("the signals and the Watch line", () => {
  it("reads one or two signals from the line above Settled:, each in its plain form", () => {
    expect(readWatch("# T1\n\nWatch: back conflict, Refused gate-chain\n\nSettled: x")).toEqual({ signals: ["back conflict", "refused gate-chain"], bad: [] });
    expect(readWatch("**Watch:** `check minutes`; rerun-pass\nSettled:")).toEqual({ signals: ["check minutes", "rerun-pass"], bad: [] });
    expect(readWatch("Target: x\n\nSettled:\n- Watch: back")).toBeNull();
    expect(readWatch("Target: x")).toBeNull();
  });

  it("reads Watch: inside a one-paragraph S brief, up to the next field; smallDone stops at it", () => {
    const s = "# T5: x\n\nFix the bell in core/bell.mjs. Done = the touched test passes. Watch: back conflict. Touches: core/bell.mjs\n\nSettled:\n";
    expect(readWatch(s)).toEqual({ signals: ["back conflict"], bad: [] });
    expect(smallDone(s)).toBe("Done = the touched test passes.");
    expect(readWatch("Fix it. Watch: refused gate-chain, back Done = it works")).toEqual({ signals: ["refused gate-chain", "back"], bad: [] });
    // a mention after Settled: isn't the brief's own
    expect(readWatch("Fix it.\nSettled:\n- x. Watch: back")).toBeNull();
  });

  it("names the words that are no signal; the template's placeholder is neither", () => {
    expect(readWatch("Watch: back sideways, incident main-red, faster merges\nSettled:")).toEqual({ signals: ["incident main-red"], bad: ["back sideways", "faster merges"] });
    expect(readWatch("Watch: <the number this change should lower, one or two signals (refused <rule>, back <why>)>\nSettled:")).toEqual({ signals: [], bad: [] });
  });

  it("takes each signal's word only from its own list", () => {
    for (const s of ["refused", "back", "back designer", "check minutes", "rerun-pass", "repair harness", "repair board", "incident", "incident pm-stuck", "answered minutes", "refused pm-runs-checks"]) expect(parseSignal(s)).toBe(s);
    for (const s of ["refused nothing", "repair code", "check", "minutes", "rerun-pass now", ""]) expect(parseSignal(s)).toBeNull();
    expect(Object.keys(WATCH_SIGNALS)).toEqual(["refused", "back", "check minutes", "rerun-pass", "repair", "incident", "answered minutes"]);
  });

  it("is due once a change's week is up, until its result is kept", () => {
    const events = [{ at: iso(M), kind: "watch", code: "T99", signals: ["back", "incident"], merged: iso(M) }, { at: iso(M + DAY), kind: "watch", code: "T98", signals: ["back"], merged: iso(M + DAY) }];
    expect(dueWatches(events, M + 6 * DAY)).toEqual([]);
    expect(dueWatches(events, M + 7 * DAY).map(d => `${d.code} ${d.signal}`)).toEqual(["T99 back", "T99 incident"]);
    expect(dueWatches([...events, { kind: "watch-result", code: "T99", signal: "back" }], M + 9 * DAY).map(d => `${d.code} ${d.signal}`)).toEqual(["T99 incident", "T98 back"]);
  });
});

describe("the comparison, per merged card", () => {
  it("waits until the week after is over", () => {
    expect(watchResult(change, { events: [], merges: [] }, M + 3 * DAY)).toMatchObject({ result: "waiting", due: iso(M + 7 * DAY) });
  });

  it("reads better, same and worse from the rates, within 20% being same", () => {
    const src = (b: number, a: number) => ({ events: [seed, ...evs(b, -3, "back", { why: "conflict" }), ...evs(a, 3, "back", { why: "conflict" })], merges: [...merges(10, -2), ...merges(10, 2, 20)] });
    expect(watchResult(change, src(25, 10), after)).toMatchObject({ result: "better", before: { events: 25, cards: 10, rate: 2.5 }, after: { events: 10, cards: 10, rate: 1 } });
    expect(watchResult(change, src(20, 24), after).result).toBe("same");
    expect(watchResult(change, src(20, 16), after).result).toBe("same");
    expect(watchResult(change, src(10, 18), after)).toMatchObject({ result: "worse", before: { rate: 1 }, after: { rate: 1.8 } });
  });

  it("reads same when the rate moved only because the card count did", () => {
    const src = { events: [seed, ...evs(12, -3, "back", { why: "conflict" }), ...evs(36, 3, "back", { why: "conflict" })], merges: [...merges(4, -2), ...merges(12, 2, 20)] };
    const r = watchResult(change, src, after);
    expect(r).toMatchObject({ result: "same", before: { events: 12, cards: 4, rate: 3 }, after: { events: 36, cards: 12, rate: 3 } });
  });

  it("reads too few under 10 events in either week, with no card in a week, or before the signal was recorded", () => {
    const cards = [...merges(5, -2), ...merges(5, 2, 20)];
    const back = (b: number, a: number) => ({ events: [seed, ...evs(b, -3, "back", { why: "conflict" }), ...evs(a, 3, "back", { why: "conflict" })], merges: cards });
    expect(watchResult(change, back(9, 40), after)).toMatchObject({ result: "too few", why: "9 events in the week before, under 10" });
    expect(watchResult(change, back(40, 9), after)).toMatchObject({ result: "too few", why: "9 events in the week after, under 10" });
    // none before, some after: the week before is under the bar too
    expect(watchResult(change, back(0, 12), after)).toMatchObject({ result: "too few", why: "0 events in the week before, under 10" });
    expect(watchResult(change, back(10, 10), after).result).toBe("same");
    expect(watchResult(change, { events: [seed, ...evs(9, -3, "back", { why: "conflict" })], merges: merges(5, -2) }, after)).toMatchObject({ result: "too few", why: "no card merged in a week" });
    // the first back with a why came after the week before began: its 0 there is no count
    const late = { events: [...evs(1, -2, "back", { why: "review" }), ...evs(9, 3, "back", { why: "conflict" })], merges: cards };
    expect(watchResult(change, late, after)).toMatchObject({ result: "too few", why: expect.stringMatching(/^not recorded before 2026-11-08/) });
    // bare `back` was recorded (an old back has no why)
    expect(watchResult({ ...change, signal: "back" }, { events: [{ at: "2026-11-01T00:00:00.000Z", kind: "back" }, ...evs(10, -3, "back"), ...evs(18, 3, "back")], merges: cards }, after).result).toBe("worse");
  });

  it("leaves the change's own merge out of both weeks", () => {
    const src = { events: [seed, ...evs(5, -3, "back", { why: "conflict" }), ...evs(5, 3, "back", { why: "conflict" })], merges: [{ hash: "own", at: iso(M), codes: ["T99"] }, ...merges(5, -2), ...merges(5, 2, 20)] };
    expect(watchResult(change, src, after)).toMatchObject({ before: { cards: 5 }, after: { cards: 5 } });
  });

  it("counts each signal from its own source", () => {
    const all = () => true;
    const src = {
      events: [
        ...evs(2, 1, "refused", { rule: "gate-chain" }), ...evs(1, 1, "refused", { rule: "laptop-slot" }),
        ...evs(2, 1, "repair", { area: "board" }), ...evs(1, 1, "repair", { area: "harness" }),
        ...evs(1, 1, "incident", { what: "main red: x" }), ...evs(1, 1, "incident", { what: "W-eng1: silent" }),
        { at: iso(M + DAY), kind: "answered", asked: iso(M + DAY - 10 * 60_000), answered: iso(M + DAY) },
        { at: iso(M + DAY), kind: "answered", asked: iso(M + DAY - 30 * 60_000), answered: iso(M + DAY) },
        { at: iso(M + DAY), kind: "answered", asked: iso(M + DAY - 60 * 60_000), answered: iso(M + DAY) },
      ],
      runs: [
        { at: iso(M + DAY), kind: "suite", secs: 120, code: 0 }, { at: iso(M + DAY), kind: "capture", secs: 600, code: 0 },
        { at: iso(M + DAY + 1), kind: "repeat", runSecs: 60, secs: 90, code: 1, tree: "t1", cmd: "x" }, { at: iso(M + DAY + 2), kind: "repeat", runSecs: 60, code: 0, tree: "t1", cmd: "x" },
      ],
    };
    expect(signalIn("refused", src, all)).toMatchObject({ events: 3 });
    expect(signalIn("refused gate-chain", src, all)).toMatchObject({ events: 2 });
    expect(signalIn("repair board", src, all)).toMatchObject({ events: 2 });
    expect(signalIn("incident main-red", src, all)).toMatchObject({ events: 1 });
    expect(signalIn("incident member-alarm", src, all)).toMatchObject({ events: 1 });
    expect(signalIn("answered minutes", src, all)).toMatchObject({ events: 3, value: 30 });
    // captures aren't checks; a run's own runSecs before its secs (which holds its wait)
    expect(signalIn("check minutes", src, all)).toMatchObject({ events: 3, value: 4 });
    expect(signalIn("rerun-pass", src, all)).toMatchObject({ events: 1 });
  });

  it("shows card time and PM replies per card beside the result", () => {
    const src = {
      events: [seed, ...evs(10, -3, "back", { why: "conflict" }), ...evs(10, 3, "back", { why: "conflict" })],
      merges: [{ hash: "a", at: iso(M - 2 * DAY), codes: ["T1"] }, { hash: "b", at: iso(M + 2 * DAY), codes: ["T2"] }],
      agents: [{ at: iso(M - 2 * DAY - 4 * 3_600_000), event: "slot-task", branch: "feature/t1-x" }, { at: iso(M + 2 * DAY - 6 * 3_600_000), event: "slot-task", branch: "feature/t2-y" }],
      pmLines: [1, 2, 3].map(i => ({ type: "assistant", timestamp: iso(M + DAY + i), message: { id: `m${i}`, model: "claude-opus-5-5", usage: {} } })),
    };
    const r = watchResult(change, src, after);
    expect(r).toMatchObject({ result: "same", cardHours: { before: 4, after: 6 }, pmReplies: { before: 0, after: 3 } });
    expect(watchWords(r)).toBe("T99 back conflict: same, 10/card before (10 in 1 card), 10/card after (10 in 1 card); card time 4 h → 6 h; PM replies 0 → 3 per card");
    // card time unknown: said so, with no unit
    expect(watchWords({ ...r, cardHours: { before: null, after: null } })).toContain("; card time not known; PM replies");
    expect(watchWords({ ...r, cardHours: { before: null, after: 6 } })).toContain("; card time not known → 6 h;");
  });

  it("lists a release's changes with their results, kept or worked out now, and the cards with no Watch line", () => {
    const w = { version: "v1", from: iso(M - 30 * DAY), to: iso(M + DAY), items: ["T99", "T98", "T97"] };
    const src = {
      lines: [{ text: "The thing (T99, D1, eng1)" }, { text: "Fix: the other (T98, eng2)" }, { text: "More (T97, eng3)" }],
      events: [
        { at: iso(M), kind: "watch", code: "T99", signals: ["back conflict"], merged: iso(M) },
        { at: iso(M), kind: "watch", code: "T98", signals: ["incident"], merged: iso(M) },
        { at: iso(after), kind: "watch-result", code: "T99", signal: "back conflict", result: "worse", before: { events: 2, cards: 4, rate: 0.5 }, after: { events: 9, cards: 4, rate: 2.25 }, cardHours: { before: 3, after: 3 }, pmReplies: { before: 20, after: 21 } },
      ],
      merges: [],
    };
    const rows = changeRows(changesOf(w, src, M + 2 * DAY));
    expect(rows).toEqual([
      "T99 back conflict: worse, 0.5/card before (2 in 4 cards), 2.25/card after (9 in 4 cards); card time 3 h → 3 h; PM replies 20 → 21 per card",
      "T98 incident: still waiting (its week is up 2026-11-17)",
      "no Watch line: T97",
    ]);
  });
});

describe("the check-in rings once for a worse result", () => {
  let dir: string, repo: string, state: string;
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
    return { ...e, RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false",
      RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_GH: "false" };
  };
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const write = (file: string, v: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v)); };
  const git = (when: string, ...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  /** A merge on main of card `code` at `when`. */
  const mergeAt = (code: string, when: string) => {
    git(when, "checkout", "-q", "-b", `b-${code}`, "main");
    git(when, "commit", "-q", "--allow-empty", "-m", `${code}: work`);
    git(when, "checkout", "-q", "main");
    git(when, "merge", "-q", "--no-ff", "-m", `Merge b-${code}: the ${code} card (${code})`, `b-${code}`);
  };
  const checkin = (...a: string[]) => spawnSync("node", [`${CORE}/checkin.mjs`, ...a], { env: env(), encoding: "utf8", cwd: repo });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t374-"));
    repo = dir + "/proj"; state = dir + "/state";
    fs.mkdirSync(state, { recursive: true });
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    git(iso(M - 20 * DAY), "add", "-A");
    git(iso(M - 20 * DAY), "commit", "-qm", "start");
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(data("decisions-answers.json"), {});
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    for (let i = 0; i < 4; i++) mergeAt(`T${10 + i}`, iso(M - 3 * DAY + i * 3_600_000));
    for (let i = 0; i < 4; i++) mergeAt(`T${20 + i}`, iso(M + 3 * DAY + i * 3_600_000));
    const events = [
      { at: iso(M), kind: "watch", code: "T99", signals: ["back conflict", "incident"], merged: iso(M) },
      seed, ...evs(10, -2, "back", { why: "conflict" }), ...evs(40, 2, "back", { why: "conflict" }),
      { at: "2026-11-01T00:00:00.000Z", kind: "incident", what: "main red: old" }, ...evs(12, -2, "incident", { what: "main red: x" }), ...evs(12, 2, "incident", { what: "main red: y" }),
    ];
    write(data("metrics/events.jsonl"), events.map(e => JSON.stringify(e)).join("\n") + "\n");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("rings with the worse one, keeps both results, and says nothing of them again", () => {
    const r = checkin("--ring");
    expect(r.stderr).toBe("");
    const out = r.stdout.trim().split("\n");
    expect(out[0]).toMatch(/^new: watch: T99 back conflict: worse/);
    expect(out[1]).toMatch(/^watch: T99 back conflict: worse, 2\.5\/card before \(10 in 4 cards\), 10\/card after \(40 in 4 cards\); card time not known; PM replies 0 → 0 per card$/);
    expect(out.some(l => /incident/.test(l))).toBe(false);
    const kept = fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "watch-result");
    expect(kept.map(e => `${e.code} ${e.signal} ${e.result}`)).toEqual(["T99 back conflict worse", "T99 incident same"]);
    expect(checkin("--ring").stdout.trim()).toBe("");
    expect(checkin().stdout).not.toMatch(/watch:/);
  });

  it("rings a worse line by itself (RINGS), untimed so it counts as new", () => {
    const l = "watch: T99 back: worse, 1/card before (4 in 4 cards), 2/card after (8 in 4 cards)";
    expect(RINGS.test(l)).toBe(true);
    expect(newSince([l], new Map(), Date.now())).toEqual([l]);
  });
});

describe("the merge keeps a brief's Watch signal with the change", () => {
  let dir: string, repo: string, state: string;
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
    return { ...e, RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks",
      RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PM: "1",
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  };
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const write = (file: string, v: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
  const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
  const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "watch"); } catch { return []; } };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t374m-"));
    repo = dir + "/proj"; state = dir + "/state";
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(dir + "/machine.json", {});
    write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
    write(data("decisions-answers.json"), { D1: "Merge" });
    write(data("team-status.json"), { updated: "t", people: [{ who: "PM" }], done: [] });
    write(path.join(repo, "app.txt"), "one\n");
    gitIn(repo, "add", "-A"); gitIn(repo, "commit", "-qm", "start");
    const tree = dir + "/team/eng1";
    gitIn(repo, "worktree", "add", "-q", "-b", "feature/t65-merge", tree, "main");
    write(path.join(tree, "app.txt"), "ONE\n");
    gitIn(tree, "commit", "-qam", "T65: the change");
    write(data("decisions.json"), { decide: [{ id: "D1", title: "Merge: the merge (T65)", q: "Merge T65?", rec: "Merge", kind: "feature", branch: "feature/t65-merge", head: gitIn(tree, "rev-parse", "--short=10", "HEAD") }], look: [], run: [] });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const merge = () => spawnSync("node", [`${CORE}/merge.mjs`, "feature/t65-merge", "D1"], { env: env(), encoding: "utf8", cwd: repo });

  it("logs a watch event at the merge commit's time, and says when it's compared", () => {
    write(data("tasks/T65-merge.md"), "# T65: x\n\nTarget: y\n\nWatch: back conflict, incident, quicker\n\nDone = z\n\nStop if: never\n\nSettled: none\n");
    const r = merge();
    expect(r.status).toBe(0);
    const at = gitIn(repo, "show", "-s", "--format=%aI", "main");
    const day = new Date(Date.parse(at) + 7 * DAY).toISOString().slice(0, 10);
    expect(r.stdout).toContain(`watch: T65 watches back conflict, incident; T65's Watch line names no signal in "quicker" (left out); compared on ${day}`);
    expect(events()).toEqual([expect.objectContaining({ kind: "watch", code: "T65", signals: ["back conflict", "incident"], merged: new Date(at).toISOString(), merge: gitIn(repo, "rev-parse", "--short=10", "main") })]);
  });

  it("logs nothing for a brief with no Watch line", () => {
    write(data("tasks/T65-merge.md"), "# T65: x\n\nTarget: y\n\nDone = z\n\nStop if: never\n\nSettled: none\n");
    const r = merge();
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("watch:");
    expect(events()).toEqual([]);
  });
});

describe("new-task warns on a harness or logic brief with no Watch line", () => {
  let dir: string, repo: string;
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json" };
  };
  const body = (touches: string, extra = "") => `Target: x\n\nTouches: ${touches}\n\n${extra}Done = y\n\nStop if: z\n`;
  const run = (id: string, input: string) => spawnSync("node", [`${CORE}/new-task.mjs`, id, "x", "X", "--body", "-"], { env: env(), encoding: "utf8", input });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t374n-"));
    repo = dir + "/proj";
    fs.mkdirSync(path.join(repo, ".ringmaster"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".ringmaster", "config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
    fs.writeFileSync(path.join(repo, "tsconfig.json"), "{}");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("warns, writing the brief, when Touches names a harness path", () => {
    const r = run("T1", body("core/next.mjs, test/"));
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/is a harness or logic brief with no Watch line: add "Watch: <signal>" above Settled:/);
    expect(fs.existsSync(path.join(repo, ".ringmaster/tasks/T1-x.md"))).toBe(true);
  });

  it("warns for a taken L card, and on a word that names no signal; not for a filled line or a product brief", () => {
    fs.writeFileSync(path.join(repo, ".ringmaster/taken.json"), JSON.stringify([{ id: "T2", text: "x", tier: "L" }]));
    expect(run("T2", body("src/app.ts")).stderr).toContain("no Watch line");
    expect(run("T3", body("core/next.mjs", "Watch: back faster\n\n")).stderr).toContain(`Watch line names no signal in "back faster"`);
    expect(run("T4", body("core/next.mjs", "Watch: back conflict\n\n")).stderr).toBe("");
    expect(run("T5", body("board/src/App.tsx")).stderr).toBe("");
  });
});
