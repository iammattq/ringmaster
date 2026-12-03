// T119: the check-in shows each PC job once (D-checkinNoise), and a member whose code is out to the designer raises no
// silence alarm. Run as the CLI runs them, against a scratch project.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeClaude } from "./helpers/fake-claude";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  // the watchdog's session and /tmp clean-up look only at scratch copies
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const run = (script: string, args: string[] = []) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo }).stdout.trim();
const job = (label: string, at: string) => fs.appendFileSync(state + "/heavy-times.jsonl", JSON.stringify({ at, machine: "pc", kind: "suite", label, cmd: "x", secs: 10, code: 0 }) + "\n");
const jobLines = (out: string) => out.split("\n").filter(l => l.startsWith("pc job"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t119-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(state, { recursive: true });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the check-in's PC jobs (T119, D-checkinNoise)", () => {
  it("shows a new job once; a check-in with no new heavy-times line shows none, even when something else rings", () => {
    run("checkin");
    for (const [i, l] of ["a", "b", "c", "d", "e", "f"].entries()) job(l, `2026-11-24T06:0${i}:00Z`);
    expect(jobLines(run("checkin"))).toEqual(["b", "c", "d", "e", "f"].map(l => `pc job ${l} (suite) on the pc: exit 0, 10 s`));
    // no new line, but an alarm rings: the old jobs don't come back (they did: slice(-0) is every line)
    write(data("watch.json"), { runs: [{ id: "W-eng3", title: "eng3 silent 20 min: check its window" }] });
    expect(run("checkin", ["--ring"]).split("\n")).toEqual(["new: alarm: eng3 silent 20 min: check its window", "alarm: eng3 silent 20 min: check its window", "ringmaster guide recovery"]);
    write(data("watch.json"), { runs: [{ id: "W-eng3", title: "eng3 silent 30 min: check its window" }] });
    expect(run("checkin", ["--ring"]).split("\n")).toEqual(["new: alarm: eng3 silent 30 min: check its window", "alarm: eng3 silent 30 min: check its window", "ringmaster guide recovery"]);
    expect(run("checkin")).toMatch(/^no change since/);
    // a new job shows once
    job("g", "2026-11-24T07:00:00Z");
    expect(jobLines(run("checkin"))).toEqual(["pc job g (suite) on the pc: exit 0, 10 s"]);
    expect(run("checkin")).toMatch(/^no change since/);
  });

  it("a job held over a quiet --ring check-in comes with the next ring, once", () => {
    run("checkin");
    job("h", "2026-11-24T08:00:00Z");
    expect(run("checkin", ["--ring"])).toBe("");
    write(data("watch.json"), { runs: [{ id: "W-eng3", title: "eng3 silent 20 min: check its window" }] });
    expect(run("checkin", ["--ring"]).split("\n")).toEqual(["new: alarm: eng3 silent 20 min: check its window", "alarm: eng3 silent 20 min: check its window", "pc job h (suite) on the pc: exit 0, 10 s", "ringmaster guide recovery"]);
    write(data("watch.json"), { runs: [{ id: "W-eng3", title: "eng3 silent 30 min: check its window" }] });
    expect(jobLines(run("checkin", ["--ring"]))).toEqual([]);
  });

  it("reads a snapshot saved before T119 (a job count, no keys) without repeating its jobs", () => {
    job("old", "2026-11-24T05:00:00Z");
    run("checkin");
    const snap = read(state + "/checkin.json");
    write(state + "/checkin.json", { ...snap, pc: { jobs: 1, last: snap.pc.last, down: null } });
    expect(run("checkin")).toMatch(/^no change since/);
  });
});

describe("a member whose code is out to the designer (T119)", () => {
  let claude: ReturnType<typeof spawn> | null = null;
  afterEach(() => { claude?.kill(); claude = null; });
  /** A member's worktree whose last commit was 40 minutes ago, with a live process named claude in it (its session). */
  async function member(name: string) {
    const t = path.join(dir, name);
    fs.mkdirSync(t);
    const date = new Date(Date.now() - 40 * 60000).toISOString();
    const g = (...a: string[]) => execFileSync("git", ["-C", t, ...a], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: "pipe" });
    g("init", "-q", "-b", "work");
    g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
    fakeClaude(dir);
    claude = spawn(dir + "/claude", ["60"], { cwd: t, stdio: "ignore" });
    await new Promise(r => setTimeout(r, 100));
    return t;
  }
  const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() }); return read(data("watch.json")); };
  const queue = (decide: object[] = [], look: object[] = [], runs: object[] = []) => write(data("decisions.json"), { decide, look, run: runs });

  it("raises no silence alarm and no ring while an unanswered item names its code; answered, the alarm is back", async () => {
    const t = await member("eng3");
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng3", tree: t, now: "T112: Phone menu: steps 1–2 committed" }], done: [] });
    queue([{ id: "D-T112drawer", q: "Phone menu: levain has no side panel" }]);
    run("checkin");
    const w = tick();
    expect(w.runs).toEqual([]);
    expect(w.people.eng3).toMatchObject({ state: "parked", parked: "waiting on the designer: D-T112drawer" });
    expect(run("checkin", ["--ring"])).toBe("");
    // the designer answered: the wait is the PM's now, so silence alarms again
    write(data("decisions-answers.json"), { "D-T112drawer": "A" });
    expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-eng3"]);
    expect(run("checkin", ["--ring"]).split("\n")).toContain("alarm: eng3 silent 40 min: check its window");
  });

  it("still alarms for a member silent 15 minutes when no item names its code", async () => {
    const t = await member("eng3");
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", tree: t, now: "T112: Phone menu" }], done: [] });
    queue([{ id: "D-T99m", title: "Merge: something (T99)" }], [{ id: "L-T1120", title: "T1120 look" }]);
    const w = tick();
    expect(w.runs.map((r: { id: string }) => r.id)).toEqual(["W-eng3"]);
    expect(w.people.eng3.state).toBe("silent");
  });

  it("matches its brief's code from the session registry, in a look's title or a run's branch", async () => {
    const t = await member("eng3");
    write(state + "/sessions.json", { last: { eng3: { session: "s", branch: "feature/t112-menu", task: "private/tasks/T112-phone-menu.md" } } });
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", tree: t, now: "Phone menu: waiting" }], done: [] });
    queue([], [{ id: "L-7", title: "The phone menu (T112)" }]);
    expect(tick().people.eng3.parked).toBe("waiting on the designer: L-7");
    queue([], [], [{ id: "R-3", title: "Run the capture", branch: "feature/t112-menu" }]);
    expect(tick().people.eng3.parked).toBe("waiting on the designer: R-3");
  });
});
