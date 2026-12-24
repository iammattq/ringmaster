// T784: the check-in rings the PM once for a taken card nobody is on, and `next sweep` lists a taken card a landed card may
// have finished. On 2026-12-21 T803 made the covers T802 asked for, and T802 stayed taken. Run as the CLI runs them.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nobodyLines } from "../core/checkin.mjs";
import { maybeFinished } from "../core/board/progress.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
};
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
function run(script: string, ...args: string[]) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|HEAVY)_/.test(k)) env[k] = v;
  Object.assign(env, { RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json",
    RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" });
  return spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env, encoding: "utf8", cwd: repo }).stdout.trim();
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const WORDS = "if you didn't make new artwork for the 17 tracks. please use codex to make those now";
const board = (more: object = {}) => write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [], ...more });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t784-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(state, { recursive: true });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  board();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "first");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the check-in's alarm for a taken card nobody is on", () => {
  const alarms = (out: string) => out.split("\n").filter(l => l.startsWith("alarm: "));
  it("rings once, 30 minutes after it was taken", () => {
    write(data("taken.json"), [{ id: "T808", text: "Compare the delete marks", at: ago(20) }]);
    run("checkin");
    expect(run("checkin", "--ring")).toBe("");
    write(data("taken.json"), [{ id: "T808", text: "Compare the delete marks", at: ago(32) }]);
    const rung = alarms(run("checkin", "--ring"));
    expect(rung).toHaveLength(1);
    expect(rung[0]).toMatch(/^alarm: T808 was taken 32 min ago and nobody is on it: start it, hold it, or unqueue it/);
    expect(run("checkin", "--ring")).toBe("");
    expect(alarms(run("checkin"))).toEqual([]);
  });
  it("one taken under a sentence rings by its code, closed by the id it was taken as", () => {
    run("checkin");
    write(data("taken.json"), [{ id: "Sliders snap to the grid", was: "T336", text: "Sliders", at: ago(32) }]);
    const rung = alarms(run("checkin", "--ring"));
    expect(rung).toHaveLength(1);
    expect(rung[0]).toMatch(/^alarm: T336 was taken 32 min ago .*ringmaster next close "Sliders snap to the grid" "<why>"/);
  });
  it("is quiet while a member carries it", () => {
    run("checkin");
    write(data("taken.json"), [{ id: "T808", text: "Compare the delete marks", at: ago(32) }]);
    board({ people: [{ who: "PM" }, { who: "eng1", now: "T808: the marks" }] });
    expect(alarms(run("checkin"))).toEqual([]);
  });
  it("one that rang doesn't ring again after a member came and went; the same card taken again does", () => {
    const at = "2026-12-21T13:48:00.000Z", now = Date.parse(at) + 32 * 60_000, nobody = { T808: { stage: "briefed", nobody: true } };
    const first = nobodyLines({ running: [{ id: "T808", at }], stages: nobody, now });
    expect(first.lines).toHaveLength(1);
    const during = nobodyLines({ running: [{ id: "T808", at }], stages: { T808: { stage: "building" } }, now }, first.seen);
    expect(nobodyLines({ running: [{ id: "T808", at }], stages: nobody, now: now + 6e6 }, during.seen)).toEqual({ seen: first.seen, lines: [] });
    expect(nobodyLines({ running: [], stages: {}, now }, first.seen)).toEqual({ seen: {}, lines: [] });
    expect(nobodyLines({ running: [{ id: "T808", at: "2026-12-22T09:00:00.000Z" }], stages: nobody, now: now + 1e8 }, first.seen).lines).toHaveLength(1);
  });
});

describe("next sweep's cards a landed card may have finished", () => {
  const t802 = { id: "T802", text: WORDS, at: "2026-12-21T05:40:14Z" };
  const t803 = { id: "T803", text: "Covers for the 17 new tracks", at: "2026-12-21T05:50:00Z", finished: { by: "merge", at: "2026-12-21T13:36:00Z" } };
  const found = (more: object) => maybeFinished({ taken: [t802, t803], ...more } as never).map((m: { card: { id: string }; by: string }) => `${m.card.id} by ${m.by}`);

  it("lists T802 under T803, whose brief has its words, and closes nothing", () => {
    write(data("taken.json"), [t802, t803]);
    write(data("tasks/T803-boombox-covers-17.md"), `# T803: Covers\n\n> "if you didn't make new artwork for the\n> 17 tracks. please use codex to make those now"\n`);
    board({ done: ["Covers for the 17 new tracks: merge (T803, L-T803)"] });
    for (const args of [["--dry"], []]) {
      const out = run("next", "sweep", ...args).split("\n");
      expect(out[0]).toBe(`maybe finished by T803: T802 (${WORDS}): if it is, ringmaster next close T802 "finished by T803"`);
      expect(out.at(-1)).toMatch(args.length ? /^0 to finish, 0 skipped, 1 maybe finished \(dry run/ : /^0 finished, 0 skipped, 1 maybe finished$/);
      expect(read(data("taken.json"))[0]).not.toHaveProperty("finished");
      expect(read(data("taken.json"))[0]).not.toHaveProperty("closed");
    }
  });
  it("a card waiting on the designer isn't left over, so the sweep doesn't list it", () => {
    write(data("taken.json"), [t802, t803]);
    write(data("tasks/T803-boombox-covers-17.md"), `# T803\n\n> ${WORDS}\n`);
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T802", title: "The covers" }], run: [] });
    expect(run("next", "sweep", "--dry")).not.toContain("maybe finished");
  });
  it("its code in the landed card's done line, merge or own words counts; in its brief alone it doesn't", () => {
    expect(found({ done: ["Covers T802 asked for (T803)"] })).toEqual(["T802 by T803"]);
    expect(found({ merges: ["Merge t803-covers: T802's covers (T803, D1)"] })).toEqual(["T802 by T803"]);
    expect(found({ taken: [t802, { ...t803, text: "Covers (brief: docs/tasks/T802-boombox-covers-17.md)" }] })).toEqual(["T802 by T803"]);
    expect(found({ brief: () => "Not: T802, which stays its own card" })).toEqual([]);
  });
  it("leaves out a card a member carries, one taken after the other finished, short words, and an unlanded card's naming", () => {
    const brief = (id: string) => (id === "T803" ? WORDS : "");
    expect(found({ brief })).toEqual(["T802 by T803"]);
    expect(found({ brief, busy: (id: string) => id === "T802" })).toEqual([]);
    expect(found({ brief, taken: [{ ...t802, at: "2026-12-22T05:40:14Z" }, t803] })).toEqual([]);
    expect(found({ brief: () => "fix the board", taken: [{ ...t802, text: "Fix the board" }, t803] })).toEqual([]);
    expect(found({ brief, taken: [t802, { ...t803, finished: undefined }] })).toEqual([]);
  });
});
