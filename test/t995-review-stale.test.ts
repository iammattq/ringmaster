// T995: the check-in rings the PM once for a card In review with nothing open on it for over 3 hours, and `ringmaster done`
// refuses a line that starts with an open card's number and doesn't name it in its final brackets. T994 closed the cards
// both had left In review. Run as the CLI runs them, against a scratch project.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { REVIEW_STALE_MIN, reviewLines } from "../core/checkin.mjs";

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
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env, encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const board = (more: object = {}) => write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1", now: "" }], done: [], ...more });
const BRANCH = "feature/t861-marks";
/** eng1's inbox: T861 done `min` minutes ago, then `more` lines. */
const doneAt = (min: number, ...more: object[]) => write(data("inbox/eng1.jsonl"),
  [{ kind: "progress", at: ago(min + 60), text: "T861 step 1", branch: BRANCH }, { kind: "done", at: ago(min), text: "T861: the delete marks", branch: BRANCH }, ...more].map(l => JSON.stringify(l)).join("\n") + "\n");
const queue = (more: object = {}) => write(data("decisions.json"), { decide: [], look: [], run: [], ...more });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t995-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(state, { recursive: true });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions-answers.json"), {});
  write(data("taken.json"), [{ id: "T861", text: "The delete marks", at: ago(600) }]);
  queue();
  board();
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "first");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the check-in's alarm for a card In review with nothing open on it", () => {
  const alarms = () => run("checkin", "--ring").out.split("\n").filter(l => /^alarm: .* in Review /.test(l));
  const LINE = `alarm: T861 in Review 4h with nothing open on it: close it (ringmaster next close T861 "<why>"), or post what it waits for`;
  // the first check-in only takes the snapshot, so it runs while the card is fresh
  beforeEach(() => { doneAt(5); run("checkin"); });

  it("rings once, 3 hours after its member's done", () => {
    doneAt(REVIEW_STALE_MIN - 5);
    expect(alarms()).toEqual([]);
    doneAt(245);
    expect(alarms()).toEqual([LINE]);
    expect(alarms()).toEqual([]);
    expect(run("checkin").out).not.toContain("in Review");
  });

  const look = { id: "L-T861", title: "The delete marks" };
  const quiet: Record<string, () => void> = {
    "an open look": () => queue({ look: [look] }),
    "an open decide naming it only in its question": () => queue({ decide: [{ id: "D-marks", title: "Which mark", q: "T861 has two marks: which?" }] }),
    "an open run": () => queue({ run: [{ id: "R-marks", title: "Try the marks", blocks: "T861" }] }),
    "a look answered but not cleared yet": () => { queue({ look: [look] }); write(data("decisions-answers.json"), { "L-T861": "good" }); },
    "its merge question kept back for the branch below": () => write(data("kept-asks.json"), [{ id: "D-T861m", branch: BRANCH, base: "feature/t860-x", why: "x", at: ago(5), item: { id: "D-T861m", title: "Merge the marks", branch: BRANCH } }]),
    "another member on it since": () => board({ people: [{ who: "PM" }, { who: "eng1", now: "" }, { who: "eng2", now: "T861: the marks" }] }),
    "an open pull request": () => write(state + "/prs.json", { [BRANCH]: { number: 1, head: "abc", codes: ["T861"], state: "open" } }),
    "a landing entry": () => write(state + "/held-merges.json", [{ branch: BRANCH, id: "L-T861", codes: ["T861"], args: ["x"], at: ago(5) }]),
    "a running review": () => write(data("watch.json"), { at: ago(1), people: {}, runs: [], agents: [{ type: "reviewer", description: "Review T861 diff", at: ago(5) }] }),
    "a send-back newer than its done": () => doneAt(245, { kind: "answer", at: ago(2), back: true, branch: BRANCH, text: "T861: the mark is off by a pixel" }),
    "its member parked": () => board({ people: [{ who: "PM" }, { who: "eng1", now: "T861: the marks", park: "waits for T860", parkSince: ago(5) }] }),
    "a done line naming it": () => board({ done: ["The delete marks (T861)"] }),
    "the card closed": () => write(data("taken.json"), [{ id: "T861", text: "The delete marks", at: ago(600), closed: { why: "x", at: ago(5) } }]),
  };
  for (const [name, set] of Object.entries(quiet)) it(`is quiet with ${name}`, () => {
    doneAt(245);
    set();
    expect(alarms()).toEqual([]);
  });

  it("rings with a merged pull request, and with a reviewer that ended without a word", () => {
    doneAt(245);
    write(state + "/prs.json", { [BRANCH]: { number: 1, head: "abc", codes: ["T861"], state: "closed" } });
    write(data("watch.json"), { at: ago(1), people: {}, runs: [], agents: [{ type: "reviewer", description: "Review T861 diff", at: ago(90) }] });
    expect(alarms()).toEqual([LINE]);
  });
  it("rings while the member who finished it still carries it", () => {
    doneAt(245);
    board({ people: [{ who: "PM" }, { who: "eng1", now: "T861: the marks" }] });
    expect(alarms()).toEqual([LINE]);
  });
  it("rings again once something opened on it and went", () => {
    doneAt(245);
    expect(alarms()).toEqual([LINE]);
    queue({ look: [look] });
    expect(alarms()).toEqual([]);
    queue();
    expect(alarms()).toEqual([LINE]);
  });
  it("one taken under a sentence rings by its code, closed by the id it was taken as", () => {
    const now = Date.now(), at = (min: number) => ({ facts: { T336: { doneAt: ago(min) } }, now });
    const card = { inReview: [{ id: "T336", text: "Sliders" }], running: [{ id: "Sliders snap to the grid", was: "T336", at: ago(900) }] };
    expect(reviewLines({ ...card, ...at(200) }).lines[0]).toContain('T336 in Review 3h with nothing open on it: close it (ringmaster next close "Sliders snap to the grid" "<why>")');
    expect(reviewLines({ ...card, ...at(170) }).lines).toEqual([]);
    expect(reviewLines({ ...card, running: [], ...at(200) }).lines).toEqual([]);
  });
});

describe("ringmaster done's refusal of a line that doesn't name the open card it starts with", () => {
  const done = () => read(data("team-status.json")).done;
  const finished = () => !!read(data("taken.json"))[0].finished;
  it("refuses, writing nothing, and says how to end the line", () => {
    for (const [flag, text] of [["--feature", "T861: x (T900)"], ["--feature", "T861 x"], ["--breaking", "Breaking: T861: x (T900)"]]) {
      const r = run("done", flag, text);
      expect(r.code, text).toBe(2);
      expect(r.err).toContain('end the line with the card in brackets: "… (T861)"');
      expect(done()).toEqual([]);
      expect(finished()).toBe(false);
    }
  });
  it("passes a line that names it at its end", () => {
    expect(run("done", "--feature", "T861: x (T861)").code).toBe(0);
    expect(done()).toEqual(["T861: x (T861)"]);
    expect(finished()).toBe(true);
  });
  it("a line starting with several open cards has to name each", () => {
    write(data("taken.json"), [{ id: "T861", at: ago(9) }, { id: "T862", at: ago(9) }]);
    expect(run("done", "--feature", "T861 · T862: x (T861)").err).toContain('"… (T862)"');
    expect(run("done", "--feature", "T861 · T862: x").err).toContain('end the line with the cards in brackets: "… (T861, T862)"');
    expect(done()).toEqual([]);
    expect(run("done", "--feature", "T861 · T862: x (T861, T862)").code).toBe(0);
  });
  it("passes a line starting with a closed, finished or unknown card's number, or naming one further in", () => {
    const cards = [{ id: "T861", at: ago(9) }, { id: "T862", at: ago(9), closed: { why: "x", at: ago(5) } }, { id: "T863", at: ago(9), finished: { by: "merge", at: ago(5) } }];
    write(data("taken.json"), cards);
    for (const text of ["T862: x (T900)", "T863: x (T900)", "T999: x (T900)", "The marks T861 asked for (T900)"]) expect(run("done", "--feature", text), text).toMatchObject({ code: 0 });
    expect(done()).toHaveLength(4);
  });
  it("passes a line starting with a card a merge on main finished, its record with no mark of it", () => {
    git("checkout", "-q", "-b", "feature/t861-marks");
    git("commit", "-q", "--allow-empty", "-m", "marks");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "Merge t861-marks: the marks (T861)", "feature/t861-marks");
    expect(run("done", "--feature", "T861: x (T900)").code).toBe(0);
    expect(done()).toEqual(["T861: x (T900)"]);
  });
  it("leaves --edit and --drop alone", () => {
    board({ done: ["The marks (T900)"] });
    expect(run("done", "--edit", "T900", "T861: the marks").code).toBe(0);
    expect(done()).toEqual(["T861: the marks (T900)"]);
    expect(run("done", "--drop", "1").code).toBe(0);
    expect(done()).toEqual([]);
  });
});
