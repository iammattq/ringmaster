// T1080: the PM's slips of v0.82.0. A tagged version names the PM review still to make until its file is there
// (point 5); a machine alarm that comes back no worse stays quiet for 3 hours (point 3); a card's
// line while its approval waits for the PM's turn to end (point 4); an approved card whose safety review its landed base
// left too old gets it read again by the harness, once, and keeps its approval and its place (point 2). Every command runs as the CLI runs it, against a scratch project, its git repo and its own state folder.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { goingCards, readState } from "../core/board/state.mjs";
import { statusLine } from "../core/board/status-line.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
function run(script: string, args: string[] = [], input = "") {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo, input });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t1080-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit("package.json", '{ "version": "0.6.0" }\n', "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1" }], done: ["Search (T1)"] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the PM's review of a tagged version", () => {
  const line = (v: string) => `review: the PM's review of ${v} is still to make, in tasks/reports/${v}-pm-review.md (ringmaster guide release)`;
  const last = (out: string) => out.split("\n").at(-1);
  function tag(v: string, item: string) {
    expect(run("release", ["plan", "next", item]).code).toBe(0);
    const ready = run("release", ["ready", v]);
    expect(ready.code, ready.err).toBe(0);
    git("tag", v);
    const r = run("release", ["tagged", v]);
    expect(r.code, r.err).toBe(0);
    return r.out;
  }

  it("tagged ends with it, and so does status", () => {
    expect(run("release", ["status"]).out).not.toContain("still to make");
    expect(last(tag("v0.1.0", "T1"))).toBe(line("v0.1.0"));
    expect(last(run("release", ["status"]).out)).toBe(line("v0.1.0"));
    expect(last(run("release").out)).toBe(line("v0.1.0"));
    expect(run("release", ["plan"]).out).not.toContain("still to make");
  });

  it("neither says it once the file is there", () => {
    write(data("tasks/reports/v0.1.0-pm-review.md"), "# v0.1.0\n");
    expect(tag("v0.1.0", "T1")).not.toContain("still to make");
    expect(run("release", ["status"]).out).not.toContain("still to make");
  });

  it("status names only the newest tagged version", () => {
    write(data("releases.json"), [{ version: "v0.9.0", items: [], status: "tagged" }, { version: "v0.10.0", items: [], status: "tagged" }, { version: "v0.11.0", items: [], status: "planned" }]);
    const { out } = run("release", ["status"]);
    expect(out).toContain(line("v0.10.0"));
    expect(out).not.toContain(line("v0.9.0"));
    write(data("tasks/reports/v0.10.0-pm-review.md"), "# v0.10.0\n");
    expect(run("release", ["status"]).out).not.toContain("still to make");
  });
});

// Point 3: the Stop check on the machine's own alarms, /tmp's and the laptop's load
describe("a machine alarm that comes back", () => {
  const TOLD = () => state + "/watch-told.json";
  const tmp = (level: number) => ({ id: "W-tmp", title: `/tmp is ${level}% full: clear some space`, level });
  const load = { id: "W-laptop-load", title: "Laptop pinned: load on 8 cores" };
  const silent = { id: "W-eng1", title: "eng1 silent 20 min: check its window" };
  /** One Stop of the PM's with these alarms up; whether each was raised. */
  function stop(runs: { id: string; title: string }[]) {
    write(data("watch.json"), { runs });
    const r = spawnSync("node", [`${CORE}/pm-guard.mjs`], { env: { ...env(), RINGMASTER_PM: "1" }, encoding: "utf8", cwd: repo, input: "{}" });
    return runs.map(x => (r.stdout + r.stderr).includes(x.title));
  }
  const reading = (load5: number) => write(state + "/laptop-load.json", { at: Date.now(), load1: load5, load5, cores: 8 });
  /** The last tellings, `hours` back. */
  function age(hours: number) {
    const told = JSON.parse(fs.readFileSync(TOLD(), "utf8"));
    for (const t of Object.values<{ at: string }>(told)) t.at = new Date(Date.now() - hours * 3_600_000).toISOString();
    write(TOLD(), told);
  }

  it("covers the PM's own list as it does the designer's, each with its what on one line, and not the two kinds told elsewhere (T1096)", () => {
    const what = "eng1 has a task (T9)\n  but hasn't done anything for 20 minutes. " + "x".repeat(1500);
    write(data("watch.json"), { runs: [{ id: "PC-down", title: "PC unreachable", what: "the designer's what" }, { id: "W-pm-prompt", title: "pm stuck" }],
      pm: [{ ...silent, what }, { ...load, what: "top: node" }, { id: "J-eng2-1-2", title: "eng2 is parked and its PC job stalled", what: "w" }, { id: "W-pr-x", title: "T1: checks passed", what: "w" }] });
    const stopped = () => { const r = spawnSync("node", [`${CORE}/pm-guard.mjs`], { env: { ...env(), RINGMASTER_PM: "1" }, encoding: "utf8", cwd: repo, input: "{}" }); return r.stdout + r.stderr; };
    const said = stopped();
    expect(said).toContain("eng1 silent 20 min: check its window. eng1 has a task (T9) but hasn't done anything for 20 minutes.");
    expect(said).toContain("…");
    expect(said).not.toContain("x".repeat(900));
    expect(said).toContain("Laptop pinned: load on 8 cores. top: node");
    expect(said).toContain("PC unreachable");
    for (const no of ["pm stuck", "eng2 is parked", "T1: checks passed", "the designer sees it there too"]) expect(said).not.toContain(no);
    expect(stopped()).not.toContain("The watchdog flags");
  });

  it("/tmp: quiet at the same measure, raised past the next band, then measured from that telling", () => {
    expect(stop([tmp(83)])).toEqual([true]);
    expect(stop([tmp(84)])).toEqual([false]); // the same spell
    expect(stop([])).toEqual([]);
    expect(stop([tmp(83)])).toEqual([false]);
    expect(stop([tmp(85)])).toEqual([false]);
    expect(stop([tmp(86)])).toEqual([true]); // worse while it's up, and this spell not told yet
    stop([]);
    expect(stop([tmp(88)])).toEqual([false]);
  });

  it("/tmp: told at 95% or more, it is raised each time it's back there", () => {
    expect(stop([tmp(95)])).toEqual([true]);
    expect(stop([tmp(100)])).toEqual([false]); // the same spell
    stop([]);
    expect(stop([tmp(100)])).toEqual([true]);
    stop([]);
    expect(stop([tmp(95)])).toEqual([true]);
    stop([]);
    expect(stop([tmp(94)])).toEqual([false]);
  });

  it("the laptop's load: quiet until it's a quarter higher", () => {
    reading(10);
    expect(stop([load])).toEqual([true]);
    stop([]);
    reading(12.4);
    expect(stop([load])).toEqual([false]);
    stop([]);
    reading(12.5);
    expect(stop([load])).toEqual([true]);
  });

  it("is raised again after 3 hours", () => {
    stop([tmp(83)]);
    stop([]);
    age(2.9);
    expect(stop([tmp(83)])).toEqual([false]);
    age(3.1);
    expect(stop([tmp(83)])).toEqual([true]);
  });

  it("a member's alarm is raised every spell, beside a quiet one", () => {
    expect(stop([silent, tmp(83)])).toEqual([true, true]);
    expect(stop([silent, tmp(83)])).toEqual([false, false]);
    stop([]);
    expect(stop([silent, tmp(83)])).toEqual([true, false]);
  });

  it("is raised when the record or a measure can't be read", () => {
    for (const broken of ["{ half", "7", "null", { "W-tmp": null }, { "W-tmp": { at: "soon", measure: 83 } }, { "W-tmp": { at: new Date().toISOString() } }]) {
      write(TOLD(), broken);
      expect(stop([tmp(83)]), JSON.stringify(broken)).toEqual([true]);
    }
    stop([]);
    expect(stop([{ id: "W-tmp", title: "/tmp is full" }])).toEqual([true]);
    expect(stop([load])).toEqual([true]);
    stop([]);
    expect(stop([load])).toEqual([true]); // no reading on either side
  });

  it("the list of ids an older version left is read as told", () => {
    write(TOLD(), ["W-tmp", "W-eng1"]);
    expect(stop([silent, tmp(83)])).toEqual([false, false]);
    stop([]);
    expect(stop([silent, tmp(83)])).toEqual([true, true]);
  });
});

// Point 4: "Approved · waiting for the PM · 2 min", from the doorbell's held acts
describe("an approval that waits for the PM's turn to end", () => {
  const NOW = Date.parse("2026-12-20T12:00:00.000Z"), ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
  const WORDS = "Approved · waiting for the PM · 2 min";
  const good = (over = {}) => ({ act: { kind: "merge", branch: "feature/t5-search", id: "L-T5", answers: [["L-T5", "Good"]], ...over }, at: ago(2) });
  const merge = { act: { kind: "merge", branch: "feature/t5-search", id: "D-T5m", answers: [["L-T5", "Good"], ["D-T5m", "Merge"]] }, at: ago(2) };
  /** T5's line and T6's on the board's own state, with `pending` in bell-pending.json (none for undefined). */
  function lines(pending?: unknown) {
    const f = process.env.RINGMASTER_STATE_ROOT, m = process.env.RINGMASTER_CONFIG;
    Object.assign(process.env, { RINGMASTER_STATE_ROOT: dir + "/states", RINGMASTER_CONFIG: dir + "/machine.json" });
    try {
      const file = dir + "/states/proj/bell-pending.json";
      fs.rmSync(file, { force: true });
      if (pending !== undefined) write(file, pending);
      const s = readState(repo, { readOnly: true });
      return ["T5", "T6"].map(code => statusLine({ code, who: "eng1" }, s, NOW)?.text.replace(/\u00a0/g, " ") ?? null);
    } finally {
      for (const [k, v] of [["RINGMASTER_STATE_ROOT", f], ["RINGMASTER_CONFIG", m]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
  beforeEach(() => {
    write(data("taken.json"), [{ id: "T5", text: "search", at: ago(90) }, { id: "T6", text: "tabs", at: ago(90) }]);
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T5", title: "Search (T5)", what: "look", branch: "feature/t5-search", asked: ago(20) }], run: [] });
    write(data("decisions-answers.json"), { "L-T5": "Good" });
  });

  it("shows on its card alone, for a Good and for a Merge", () => {
    const [, other] = lines();
    expect(lines([good()])).toEqual([WORDS, other]);
    write(data("decisions-answers.json"), { "L-T5": "Good", "D-T5m": "Merge" });
    expect(lines([merge])).toEqual([WORDS, other]);
  });

  it("goes when the answer is changed, taken back or cleared, before the doorbell takes its act off", () => {
    for (const given of [{ "L-T5": "Needs work: the tabs" }, { "L-T5": "" }, {}]) {
      write(data("decisions-answers.json"), given);
      expect(lines([good()])[0] ?? "", JSON.stringify(given)).not.toContain("Approved");
    }
    write(data("decisions-answers.json"), { "L-T5": "Good" }); // its decide's Merge was taken back
    expect(lines([merge])[0] ?? "").not.toContain("Approved");
  });

  it("isn't another card's that the title mentions", () => {
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T5", title: "Search follows T6's layout (T5)", what: "look", branch: "feature/t5-search", asked: ago(20) }], run: [] });
    const [, other] = lines();
    expect(lines([good()])).toEqual([WORDS, other]);
  });

  it("goes once the act has run, failed or been taken off", () => {
    const before = lines();
    expect(before[0] ?? "").not.toContain("Approved");
    const other = { act: { kind: "clear", id: "R-9", answers: [["R-9", "Done"]] }, at: ago(1) };
    expect(lines([good(), other])[0]).toBe(WORDS);
    expect(lines([other])).toEqual(before); // it ran, or failed: the doorbell takes it off and keeps the rest
    expect(lines([])).toEqual(before);
    lines([good()]);
    // taken off by hand: the PM parks the answer (core/answer.mjs)
    write(state + "/bell-pending.json", [good()]);
    const r = run("answer", ["--hold", "L-T5", "after the next release"]);
    expect(r.code, r.err).toBe(0);
    expect(lines(JSON.parse(fs.readFileSync(state + "/bell-pending.json", "utf8")))[0] ?? "").not.toContain("Approved");
  });

  it("an old or a broken file shows nothing and breaks nothing", () => {
    const before = lines();
    for (const f of ["{ half", "null", "7", {}, [null, 3, "x"], [{}], [{ act: null, at: ago(2) }], [{ act: { id: "L-T5" }, at: ago(2) }], [{ act: { id: "L-T5", answers: [null, "Good"] }, at: ago(2) }], [{ ...good(), at: "soon" }], [{ ...good(), at: undefined }]]) expect(lines(f), JSON.stringify(f)).toEqual(before);
  });

  it("names a look with no branch by its item, never a run's Done, and gives way to landing and merged", () => {
    const items = [{ id: "L-9", title: "The tabs (T6)" }, { id: "R-9", title: "Restart it (T6)" }], codes = ["T5", "T6"];
    expect(goingCards([{ act: { kind: "clear", id: "L-9", answers: [["L-9", "Good"]] }, at: ago(2) }], items, codes, { "L-9": "Good" })).toEqual({ T6: ago(2) });
    expect(goingCards([{ act: { kind: "clear", id: "R-9", answers: [["R-9", "Done"]] }, at: ago(2) }], items, codes, { "R-9": "Done" })).toEqual({});
    const at = (stage: string) => statusLine({ code: "T5" }, { next: [], progress: { stages: { T5: { stage } }, facts: { T5: { going: ago(2) } } } } as any, NOW)?.text;
    expect(at("landing")).toBe("Approved · landing");
    expect(at("merged")).toBeUndefined();
    expect(at("you")?.replace(/\u00a0/g, " ")).toBe(WORDS);
  });
});

describe("an approved card's safety review once its base has landed", () => {
  const T2 = "feature/t2-card", D2 = "D-T2-merge";
  const more = () => ({ RINGMASTER_SUITE_ON: "laptop", HEAVY_LOCK_DIR: dir + "/locks", RINGMASTER_MERGE_NO_SYNC: "1", CLAUDE_BIN: dir + "/claude" });
  const node = (script: string, args: string[], extra: Record<string, string> = {}, cwd = repo) => {
    const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: { ...env(), ...more(), ...extra }, encoding: "utf8", cwd });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const text = (f: string) => { try { return fs.readFileSync(f, "utf8").trim(); } catch { return ""; } };
  const rows = () => text(data("security-reviews.jsonl")).split("\n").filter(Boolean).map(l => JSON.parse(l));
  /** How often the reviewer was started. */
  const reads = () => text(dir + "/reads").split("\n").filter(Boolean).length;
  const bells = () => text(state + "/bell.jsonl").split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(b => b.kind === "held-merge").map(b => b.text as string);
  const until = async (ok: () => unknown, what: string) => {
    for (let i = 0; i < 300; i++) { if (ok()) return; await new Promise(r => setTimeout(r, 100)); }
    throw new Error(`never: ${what}\n${text(state + "/security-reruns.log")}`);
  };
  const says = (result: string) => write(dir + "/out.json", { is_error: false, total_cost_usd: 1, duration_ms: 10, result });
  const hold = (on: boolean) => (on ? write(dir + "/hold", "") : fs.rmSync(dir + "/hold", { force: true }));
  const check = () => node("merge", [T2, D2, "--expect", "Merge", "--check"]);
  const tree = () => dir + "/t2";
  const head = () => git("rev-parse", T2);
  const verdict = (...v: string[]) => node("security-review", ["T2", "--verdict", head(), ...v], { RINGMASTER_PM: "1" }, tree());
  const held = () => JSON.parse(text(state + "/held-merges.json") || "[]") as Record<string, unknown>[];
  /** What the approval is made of: the question, its answer and the queue's own entry for the card, but for what it waits on. */
  const approval = () => ({ q: text(data("decisions.json")), a: text(data("decisions-answers.json")), held: held().map(({ waiting, ...h }) => h) });
  const land = () => { expect(git("merge", "--no-ff", "-m", "Merge T1", "feature/t1-base")).toBeTruthy(); };
  const runner = () => until(() => !fs.existsSync(state + "/landing.lock"), "the landing queue's runner ended");
  const READING = "guard: T2's safety review is being read again, since its base landed";

  /** T2, built on T1: it takes out a guard T1 brought, which its review, against main before T1, can't show. */
  beforeEach(() => {
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", landing: true });
    write(data("taken.json"), [{ id: "T1", tier: "L", agent: "claude" }, { id: "T2", tier: "L", agent: "claude" }]);
    git("checkout", "-qb", "feature/t1-base");
    commit("core/permission.mjs", "a guard", "T1 step 1: a guard");
    git("checkout", "-qb", T2);
    git("rm", "-q", "core/permission.mjs");
    commit("core/merge.mjs", "a change", "T2 step 1: a change, and no guard");
    git("checkout", "-q", "main");
    git("worktree", "add", "-q", tree(), T2);
    says("No high-confidence vulnerabilities found.");
    write(dir + "/claude", `#!/bin/sh\necho read >> "${dir}/reads"\ni=0\nwhile [ -e "${dir}/hold" ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done\n[ -e "${dir}/broken" ] && { echo "the reviewer broke" >&2; exit 3; }\ncat "${dir}/out.json"\n`);
    fs.chmodSync(dir + "/claude", 0o755);
  });
  afterEach(async () => {
    hold(false);
    // a run still going would write into the folder being removed
    await until(() => !fs.existsSync(state + "/security-going") || !fs.readdirSync(state + "/security-going").length, "every review ended");
  });
  /** T2 as the queue finds it: reviewed, given its verdict and answered Merge. */
  function approved(v: string[] | null = ["clear", "no way round it"]) {
    const r = node("security-review", ["T2"], {}, tree());
    expect(r.code, r.err).toBe(0);
    if (v) { const x = verdict(...v); expect(x.code, x.err).toBe(0); }
    write(data("decisions.json"), { decide: [{ id: D2, title: "Merge the change (T2)", branch: T2, head: head(), kind: "feature", options: ["Merge", "Send back"] }], look: [], run: [] });
    write(data("decisions-answers.json"), { [D2]: "Merge" });
  }

  it("is read again once, rings once, and the card lands on the same approval after the verdict", async () => {
    approved();
    land();
    hold(true);
    const go = node("merge", [T2, D2]);
    expect(go.code, go.err).toBe(0);
    expect(go.out).toContain(`${READING}. The card waits in the landing queue until then`);
    await runner();
    await until(() => reads() === 2, "the second review started");
    const before = approval();
    expect(before.held).toHaveLength(1);
    expect(held()[0].waiting).toMatchObject({ on: "safety" });
    // more rounds, and two checks side by side, start no other
    expect(node("suite", ["_land"]).code).toBe(0);
    for (const c of await Promise.all([1, 2].map(() => new Promise<number | null>(done => spawn("node", [`${CORE}/merge.mjs`, T2, D2, "--expect", "Merge", "--check"], { env: { ...env(), ...more() }, cwd: repo, stdio: "ignore" }).on("close", done))))) expect(c).toBe(4);
    expect(bells()).toEqual([]);
    hold(false);
    await until(() => bells().length, "the ring");
    expect(rows()).toHaveLength(2);
    expect(rows()[1]).toMatchObject({ id: "T2", branch: T2, head: head(), base: git("rev-parse", "feature/t1-base"), findings: 0 });
    expect(bells()[0]).toContain(`T2's base landed, so its safety review was read again at ${head().slice(0, 10)}: 0 findings (0 new)`);
    expect(bells()[0]).toContain("T2 keeps its approval and its place");
    expect(bells()[0]).toContain(`cd ${tree()} && ringmaster security-review T2 --verdict ${head()} "<clear, confirmed or disputed>" "<why>"`);
    // no findings is no verdict: it waits for the PM's
    expect(node("suite", ["_land"]).code).toBe(0);
    const waits = check();
    expect(waits.code).toBe(4);
    expect(waits.err).toContain("was read again after its base landed and waits for the PM's verdict");
    node("checkin", []);
    await runner();
    expect(approval()).toEqual(before);
    expect(reads()).toBe(2);
    expect(bells()).toHaveLength(1);
    expect(verdict("clear", "the guard moved, nothing is open").code).toBe(0);
    expect(node("suite", ["_land"]).code).toBe(0);
    expect(held()).toEqual([]);
    expect(git("branch", "--merged", "main")).toContain(T2);
    expect(JSON.parse(text(data("decisions.json"))).decide).toEqual([]);
    expect(reads()).toBe(2);
  }, 90_000);

  it("is read again too when the branch had merged main in, so its new base doesn't hold the old one", async () => {
    // main's own commit is the older one: git then names T1's tip as the base once T1 has landed
    write(path.join(repo, "notes.md"), "main's own");
    git("add", "notes.md");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "main's own change"], { env: { ...process.env, GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z" }, stdio: "pipe" });
    git("-C", tree(), "merge", "-q", "--no-edit", "main");
    const was = git("merge-base", "main", T2);
    approved();
    land();
    const base = git("merge-base", "main", T2);
    expect(base).toBe(git("rev-parse", "feature/t1-base"));
    expect(spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", was, base]).status).toBe(1);
    const first = check();
    expect(first.code, first.err).toBe(4);
    await until(() => bells().length, "the ring");
    expect(rows().map(r => r.base)).toEqual([was, base]);
    expect(reads()).toBe(2);
  }, 60_000);

  it("two first checks at the same moment start one", async () => {
    approved();
    land();
    hold(true);
    const codes = await Promise.all([1, 2, 3].map(() => new Promise<number | null>(done => spawn("node", [`${CORE}/merge.mjs`, T2, D2, "--expect", "Merge", "--check"], { env: { ...env(), ...more() }, cwd: repo, stdio: "ignore" }).on("close", done))));
    expect(codes).toEqual([4, 4, 4]);
    await until(() => reads() === 2, "the second review started");
    hold(false);
    await until(() => bells().length, "the ring");
    expect(reads()).toBe(2);
    expect(bells()).toHaveLength(1);
  }, 60_000);

  it("a run that fails, or finds something, rings with that and starts no second one", async () => {
    approved();
    land();
    write(dir + "/broken", "");
    expect(check().code).toBe(4);
    await until(() => bells().length, "the ring");
    expect(bells()[0]).toContain("was started again and failed: claude review failed (exit 3): the reviewer broke");
    expect(bells()[0]).toContain(`Next: cd ${tree()} && ringmaster security-review T2, then cd ${tree()} && ringmaster security-review T2 --verdict ${head()}`);
    const waits = check();
    expect(waits.code).toBe(4);
    expect(waits.err).toContain("couldn't be read again after its base landed (claude review failed");
    expect(reads()).toBe(2);
    // by hand, as the ring says: its verdict is what the card waits for then
    fs.rmSync(dir + "/broken");
    says("# Vuln 1: core/merge.mjs:1\nThe guard is gone.");
    expect(node("security-review", ["T2"], {}, tree()).code).toBe(0);
    expect(check().err).toContain("waits for the PM's verdict");
    expect(verdict("confirmed", "the guard must stay").code).toBe(0);
    const no = check();
    expect(no.code).toBe(1); // a confirmed finding stops it, as before
    expect(no.err).toContain("confirmed unfixed security finding");
    expect(bells()).toHaveLength(1);
  }, 60_000);

  it("rings its findings with the verdict command", async () => {
    approved();
    land();
    says("# Vuln 1: core/merge.mjs:1\nThe guard is gone.");
    expect(check().code).toBe(4);
    await until(() => bells().length, "the ring");
    expect(bells()[0]).toMatch(/: 1 finding \(1 new\), in .*T2-security\.md\. .*--verdict/);
  }, 60_000);

  it("a card read again by hand, before anything noted its base's landing, waits for the verdict too", async () => {
    approved();
    land();
    expect(node("security-review", ["T2"], {}, tree()).code).toBe(0);
    const waits = check();
    expect(waits.code, waits.err).toBe(4);
    expect(waits.err).toContain("was read again after its base landed and waits for the PM's verdict");
    expect(fs.existsSync(state + "/security-reruns")).toBe(false);
    expect(verdict("clear", "the guard moved, nothing is open").code).toBe(0);
    expect(check().code).toBe(0);
    expect(reads()).toBe(2);
  }, 60_000);

  it("a run whose base moved on before it began still rings once, and its card waits for the verdict", async () => {
    approved();
    // the note is for a base another landing has already replaced when the run starts
    const base = git("rev-parse", "main"), key = createHash("sha256").update(`${T2}:${head()}:${base}`).digest("hex");
    land();
    write(`${state}/security-reruns/${key}.json`, { id: "T2", branch: T2, head: head(), base, at: new Date().toISOString() });
    hold(true);
    const child = spawn("node", [`${CORE}/security-review.mjs`, "T2", "--rerun", T2, head(), base], { env: { ...env(), ...more() }, cwd: repo, stdio: "ignore" });
    const ended = new Promise(done => child.on("close", done));
    await until(() => reads() === 2, "the run started");
    expect(check().err).toContain(READING); // notes it for the base it does read
    hold(false);
    expect(await ended).toBe(0);
    node("checkin", []);
    expect(bells()).toHaveLength(1);
    const waits = check();
    expect(waits.code, waits.err).toBe(4);
    expect(waits.err).toContain("waits for the PM's verdict");
    expect(reads()).toBe(2);
  }, 60_000);

  it("a card sent back while it is read isn't said to keep its place", async () => {
    approved();
    land();
    hold(true);
    expect(check().code).toBe(4); // checked by hand: no queue holds it
    await until(() => reads() === 2, "the second review started");
    write(data("decisions-answers.json"), { [D2]: "Send back" });
    hold(false);
    await until(() => bells().length, "the ring");
    expect(bells()[0]).toContain("T2 isn't in the landing queue: if its approval still stands, merge it again after the verdict");
    expect(bells()[0]).not.toContain("keeps its approval");
  }, 60_000);

  it("a head whose dispute was dismissed can't be read again: rung once, saying what to do, and it stays queued", async () => {
    approved();
    // as the PM's disputed verdict leaves it, its question answered Dismiss the finding
    const [f] = fs.readdirSync(state + "/security-verdicts"), v = JSON.parse(text(`${state}/security-verdicts/${f}`));
    write(`${state}/security-verdicts/${f}`, { ...v, verdict: "disputed", decide: "D-T2security" });
    const q = JSON.parse(text(data("decisions.json")));
    write(data("decisions.json"), { ...q, decide: [...q.decide, { id: "D-T2security", title: "A point (T2)", options: ["Dismiss the finding", "Require a fix"] }] });
    write(data("decisions-answers.json"), { [D2]: "Merge", "D-T2security": "Dismiss the finding" });
    land();
    expect(check().code).toBe(4);
    await until(() => bells().length, "the ring");
    expect(bells()[0]).toContain(`this head has a disputed verdict, so it can't be read again. Merge main into ${T2}, then review the new head`);
    expect(check().code).toBe(4);
    expect(bells()).toHaveLength(1);
    expect(reads()).toBe(1); // no reviewer was started
  }, 60_000);

  it("a run whose process died is rung by the check-in, once", async () => {
    approved();
    land();
    hold(true);
    expect(check().code).toBe(4);
    await until(() => reads() === 2, "the second review started");
    const [f] = fs.readdirSync(state + "/security-reruns").filter(x => x.endsWith(".json"));
    const { pid } = JSON.parse(text(`${state}/security-reruns/${f}`));
    process.kill(pid, "SIGKILL");
    hold(false);
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, "the run died");
    node("checkin", []);
    node("checkin", []);
    expect(bells()).toHaveLength(1);
    expect(bells()[0]).toContain("was started again and failed: it stopped before its end");
    fs.rmSync(state + "/security-going", { recursive: true, force: true });
  }, 60_000);

  it("a review going by hand is the one it waits for", async () => {
    approved();
    land();
    hold(true);
    const hand = spawn("node", [`${CORE}/security-review.mjs`, "T2"], { env: { ...env(), ...more() }, cwd: tree(), stdio: "ignore" });
    const ended = new Promise(done => hand.on("close", done));
    await until(() => reads() === 2, "the review by hand started");
    const waits = check();
    expect(waits.code, waits.err).toBe(4);
    expect(waits.err).toContain(READING);
    hold(false);
    await ended;
    expect(reads()).toBe(2);
    expect(bells()).toHaveLength(1);
    expect(check().err).toContain("waits for the PM's verdict");
  }, 60_000);

  it("starts nothing for a card that isn't approved, a moved head, a missing first review or a confirmed finding", async () => {
    const refused = (words: string) => {
      const r = check();
      expect(r.code, r.err).toBe(1);
      expect(r.err).toContain(words);
      expect(fs.existsSync(state + "/security-reruns")).toBe(false);
    };
    approved(["confirmed", "the guard must stay"]);
    land();
    refused("missing claude security review");
    fs.rmSync(state + "/security-verdicts", { recursive: true });
    refused("missing claude security review"); // read, with no verdict yet
    write(data("decisions-answers.json"), { [D2]: "Send back" });
    refused("Send back");
    write(data("decisions-answers.json"), { [D2]: "Merge" });
    const kept = text(data("security-reviews.jsonl"));
    fs.rmSync(data("security-reviews.jsonl"));
    refused("missing claude security review");
    write(data("security-reviews.jsonl"), kept + "\n");
    write(tree() + "/core/merge.mjs", "another change");
    execFileSync("git", ["-C", tree(), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "T2 step 2: more"]);
    refused("has moved since its head was recorded");
    // approved again at that head, which no review has read
    write(data("decisions.json"), { decide: [{ id: D2, title: "Merge the change (T2)", branch: T2, head: head(), kind: "feature" }], look: [], run: [] });
    refused("missing claude security review");
    expect(reads()).toBe(1);
  }, 60_000);

  it("more of its base landing during the run: the ring says it is read once more by itself, and it is", async () => {
    // a part of T2's own branch that can land first: it brings a second guard, which T2 then takes out
    fs.writeFileSync(tree() + "/core/stack.mjs", "another guard");
    const on = (...a: string[]) => execFileSync("git", ["-C", tree(), "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" });
    on("add", "core/stack.mjs");
    on("commit", "-qm", "T2 step 2: another guard");
    const part = head();
    on("rm", "-q", "core/stack.mjs");
    on("commit", "-qm", "T2 step 3: without it");
    approved();
    land();
    hold(true);
    const go = node("merge", [T2, D2]);
    expect(go.code, go.err).toBe(0);
    await runner();
    await until(() => reads() === 2, "the second review started");
    git("merge", "--no-ff", "-m", "Merge a part of T2", part);
    hold(false);
    await until(() => bells().length, "the first ring");
    expect(bells()[0]).toContain("More of what it is built on landed meanwhile, so it must be read once more. The landing queue starts that by itself, and you are rung when it ends");
    expect(bells()[0]).not.toContain("ringmaster security-review");
    expect(node("suite", ["_land"]).code).toBe(0);
    await until(() => bells().length > 1, "the second ring");
    expect(rows().map(r => r.base).slice(1)).toEqual([git("rev-parse", "feature/t1-base"), part]);
    expect(bells()[1]).toContain(`T2 keeps its approval and its place. Read it, then give your verdict: cd ${tree()} && ringmaster security-review T2 --verdict ${head()}`);
    expect(verdict("clear", "both guards moved, nothing is open").code).toBe(0);
    expect(node("suite", ["_land"]).code).toBe(0);
    expect(held()).toEqual([]);
    expect(reads()).toBe(3);
  }, 90_000);

  it("another card lands while one waits for its safety review, and changes nothing for it", async () => {
    const T3 = "feature/t3-notes", D3 = "D-T3-merge";
    git("checkout", "-qb", T3);
    commit("notes.md", "a note", "T3 step 1: a note");
    git("checkout", "-q", "main");
    write(data("taken.json"), [...JSON.parse(text(data("taken.json"))), { id: "T3", tier: "L", agent: "claude" }]);
    approved();
    land();
    hold(true);
    expect(node("merge", [T2, D2]).code).toBe(0);
    await runner();
    await until(() => reads() === 2, "the second review started");
    const before = held().map(({ waiting, ...h }) => h);
    const q = JSON.parse(text(data("decisions.json")));
    write(data("decisions.json"), { ...q, decide: [...q.decide, { id: D3, title: "Merge the notes (T3)", branch: T3, head: git("rev-parse", T3), kind: "feature", options: ["Merge", "Send back"] }] });
    write(data("decisions-answers.json"), { ...JSON.parse(text(data("decisions-answers.json"))), [D3]: "Merge" });
    const go = node("merge", [T3, D3]);
    expect(go.code, go.err).toBe(0);
    await runner();
    await until(() => git("branch", "--merged", "main").includes(T3), "T3 landed");
    await runner();
    expect(held().map(({ waiting, ...h }) => h)).toEqual(before);
    expect(held()[0].waiting).toMatchObject({ on: "safety" });
    hold(false);
    await until(() => bells().length, "the ring");
    expect(bells()[0]).toContain("T2 keeps its approval and its place");
    expect(verdict("clear", "the guard moved, nothing is open").code).toBe(0);
    expect(node("suite", ["_land"]).code).toBe(0);
    expect(held()).toEqual([]);
    expect(git("branch", "--merged", "main")).toContain(T2);
    expect(reads()).toBe(2);
    expect(bells()).toHaveLength(1);
  }, 90_000);

  it("a note from the future isn't a run that still goes", () => {
    approved();
    land();
    const base = git("merge-base", "main", T2), key = createHash("sha256").update(`${T2}:${head()}:${base}`).digest("hex");
    write(`${state}/security-reruns/${key}.json`, { id: "T2", branch: T2, head: head(), base, at: new Date(Date.now() + 3_600_000).toISOString(), pid: process.pid });
    node("checkin", []);
    expect(bells()[0]).toContain("it stopped before its end");
  }, 60_000);

  it("the PM's merge from inside a member's worktree starts it too", async () => {
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", landing: true, teamDir: ".." });
    approved();
    land();
    const r = node("merge", [T2, D2, "--expect", "Merge", "--check"], { RINGMASTER_PM: "1" }, tree());
    expect(r.code, r.err).toBe(4);
    expect(r.err).toContain(READING);
    await until(() => bells().length, "the ring");
    expect(reads()).toBe(2);
  }, 60_000);

  it("a member's own check starts nothing", () => {
    approved();
    land();
    const r = node("merge", [T2, D2, "--expect", "Merge", "--check"], { RINGMASTER_SLOT: "eng1" });
    expect(r.code).toBe(1);
    expect(r.err).toContain("missing claude security review");
    expect(reads()).toBe(1);
  }, 60_000);
});
