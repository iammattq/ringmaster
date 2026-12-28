// Progression (T33, D277, D286): each card's stage from the harness facts, members' codes, started cards kept.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { briefCodes, checksOf, finalCodes, leadingCodes, outsideName, progressFor, progression, stepCount } from "../core/board/progress.mjs";

const BRIEF = "# T5\n\nTarget.\n\n## Steps (20 minutes or less each)\n1. Server.\n2. Page.\n\n3. Captures.\n\nStop if: never.\n";
const at = "2026-11-23T06:00:00.000Z";
const base = () => ({
  next: [{ id: "T1", text: "waiting", at }],
  taken: [] as { id: string; text: string; at: string }[],
  people: [] as { who: string; now?: string }[],
  registry: [] as { name: string; task?: string }[],
  inbox: {} as Record<string, { kind: string; text: string }[]>,
  queue: { decide: [] as object[], look: [] as object[] },
  briefs: {} as Record<string, string>,
  merges: [] as string[],
});
const take = (id: string) => ({ id, text: `card ${id}`, at });
type Line = { at: string; kind: string; text: string; back?: boolean; notice?: string };

describe("leading codes and step counts", () => {
  it("reads the run of codes a line starts with, and nothing later", () => {
    expect(leadingCodes("T23 · T29: the dialog")).toEqual(["T23", "T29"]);
    expect(leadingCodes("T23, T29 and HF4: x")).toEqual(["T23", "T29", "HF4"]);
    expect(leadingCodes("T31 PM vitals: rebasing onto main (T23)")).toEqual(["T31"]);
    expect(leadingCodes("CO1a: carve-out")).toEqual(["CO1a"]);
    expect(leadingCodes("Reviewing T32")).toEqual([]);
  });
  it("counts the numbered lines under ## Steps (every kind of Steps line: t1100-building-steps.test.ts)", () => {
    expect(stepCount(BRIEF)).toBe(3);
    expect(stepCount("# no steps")).toBeNull();
  });
});

describe("each stage from its fact", () => {
  it("Queued: in next.json, nothing more", () => {
    expect(progression(base()).stages.T1).toEqual({ stage: "queued" });
  });
  it("Briefed: a brief tasks/<code>-*.md", () => {
    const f = { ...base(), taken: [take("T5")], briefs: { T5: BRIEF } };
    expect(progression(f).stages.T5).toEqual({ stage: "briefed" });
  });
  it("Building n/m: a member's now leads with it; its step lines over the brief's steps", () => {
    const f = { ...base(), taken: [take("T5")], briefs: { T5: BRIEF }, people: [{ who: "eng3 (design)", now: "T5: the page" }],
      inbox: { eng3: [{ kind: "progress", text: "T5 step 1: server" }, { kind: "progress", text: "T5 step 2: page" }, { kind: "progress", text: "T9 step 3: not this one" }] } };
    expect(progression(f).stages.T5).toEqual({ stage: "building", who: "eng3", step: 2, steps: 3 });
  });
  it("Building: the member's registry brief carries the code even when its now doesn't lead with it", () => {
    const f = { ...base(), taken: [take("T5")], people: [{ who: "eng3", now: "the settings page" }], registry: [{ name: "eng3", task: "/x/tasks/T5-settings.md" }],
      inbox: { eng3: [{ kind: "progress", text: "HF1 steps 1-3 committed" }] } };
    expect(progression(f).stages.T5).toEqual({ stage: "building", who: "eng3" });
  });
  it("Review: a done line led by the code", () => {
    const f = { ...base(), taken: [take("T5")], people: [{ who: "eng3", now: "T5: x" }], inbox: { eng3: [{ kind: "done", text: "T5: landed" }] } };
    expect(progression(f).stages.T5.stage).toBe("review");
  });
  it("For you: a decide or look naming it in id or title, or a look on its branch", () => {
    const named = { ...base(), taken: [take("T5")], queue: { decide: [{ id: "D9", title: "Which strip for T5?" }], look: [] } };
    expect(progression(named).stages.T5.stage).toBe("you");
    const byId = { ...base(), taken: [take("T5")], queue: { decide: [], look: [{ id: "L-T5", what: "x" }] } };
    expect(progression(byId).stages.T5.stage).toBe("you");
    const branch = { ...base(), taken: [take("T5")], queue: { decide: [], look: [{ id: "L2", what: "the strip", branch: "feature/t5-strip" }] } };
    expect(progression(branch).stages.T5.stage).toBe("you");
    const other = { ...base(), taken: [take("T5")], queue: { decide: [{ id: "D9", title: "Which strip for T55?" }], look: [{ id: "L2", what: "x", branch: "feature/t55-strip" }] } };
    expect(progression(other).stages.T5.stage).toBe("queued");
  });
  it("For you: a code only in the question, what or blocks does not light the card (T522)", () => {
    const f = { ...base(), taken: [take("T5")], queue: { decide: [{ id: "D-T4m", title: "Merge T4?", q: "Merge T4, then T5?", blocks: "T5" }], look: [{ id: "L-T4", what: "T5 too" }] } };
    expect(progression(f).stages.T5.stage).toBe("queued");
  });
  it("For you: an answered item, parked or not, does not light the card (T522)", () => {
    const queue = { decide: [{ id: "D-T5m", title: "Merge T5?" }], look: [{ id: "L-T5", what: "x", branch: "feature/t5-strip" }] };
    expect(progression({ ...base(), taken: [take("T5")], queue, answers: { "D-T5m": "Merge", "L-T5": "Good" } }).stages.T5.stage).toBe("queued");
    expect(progression({ ...base(), taken: [take("T5")], queue, answers: { "D-T5m": "Merge" } }).stages.T5.stage).toBe("you");
  });
  it("Merged: a merge commit naming it, and the card is no longer started", () => {
    const f = { ...base(), taken: [take("T5"), take("T6")], merges: ["Merge t5-strip: the strip (T5, D277)"] };
    const p = progression(f);
    expect(p.stages.T5.stage).toBe("merged");
    expect(p.started.map((s: { id: string }) => s.id)).toEqual(["T6"]);
  });
});

describe("codes and started cards", () => {
  it("a member carries its brief's code and the run its now starts with; the PM and later codes don't count", () => {
    const f = { ...base(), taken: [take("T23"), take("T31")],
      people: [{ who: "eng10", now: "T23 · T29: the add dialog" }, { who: "eng12", now: "T31 PM vitals: rebasing onto main (T23)" }, { who: "PM", now: "T37 done; reviewing T32" }, { who: "eng9", now: "" }],
      registry: [{ name: "eng10", task: "/d/tasks/T23-add.md" }, { name: "eng9", task: "/d/tasks/T32-q.md" }] };
    const p = progression(f);
    expect(p.members).toEqual({ eng10: ["T23", "T29"], eng12: ["T31"] });
    expect(p.stages.T29).toEqual({ stage: "building", who: "eng10" });
    expect(p.stages.T23.who).toBe("eng10");
    expect(p.stages.T32).toBeUndefined();
  });
  it("a started card stays listed, in taken order, until a merge names it; a card back in next.json isn't started", () => {
    const f = { ...base(), next: [{ id: "T7", text: "back in the queue", at }], taken: [take("T5"), take("T6"), take("T7")] };
    expect(progression(f).started.map((s: { id: string }) => s.id)).toEqual(["T5", "T6"]);
    expect(progression({ ...f, merges: ["Merge x (T6)"] }).started.map((s: { id: string }) => s.id)).toEqual(["T5"]);
  });
});

describe("Checks: the branch's PR open at its head (T494)", () => {
  const HEAD = "a".repeat(40), opened = "2026-11-23T07:00:00.000Z";
  const pr = (o: object = {}) => ({ number: 7, head: HEAD, codes: ["T5"], state: "open", opened, ...o });
  const facts = (o: object = {}, inbox: Line[] = [{ at, kind: "done", text: "T5: landed" }]) => ({
    ...base(), taken: [take("T5")], people: [{ who: "eng3" }], registry: [{ name: "eng3", task: "/x/tasks/T5-strip.md" }],
    briefs: { T5: BRIEF }, inbox: { eng3: inbox }, prs: { "t5-strip": pr() }, heads: (b: string) => (b === "t5-strip" ? HEAD : null), ...o,
  });
  it("running: no checks read yet, the suite running; names what's still to pass", () => {
    const f = facts({ prs: { "t5-strip": pr({ suite: { head: HEAD, state: "running", at: opened } }) } });
    expect(progression(f).stages.T5).toEqual({ stage: "checks", who: "eng3", checks: { state: "running", failed: [], pending: ["Test suite", "Private-data scan"], pr: 7 } });
  });
  it("running: the suite green, the scan still to come", () => {
    expect(checksOf(pr({ suite: { head: HEAD, state: "green" } }))).toEqual({ state: "running", failed: [], pending: ["Private-data scan"] });
  });
  it("passed: GitHub's read on this head passed", () => {
    const f = facts({ prs: { "t5-strip": pr({ checks: { state: "pass", failed: [], pending: [], head: HEAD } }) } });
    expect(progression(f).stages.T5.checks).toEqual({ state: "passed", failed: [], pending: [], pr: 7 });
  });
  it("failed: names which, a failed one not also listed as running", () => {
    const r = pr({ suite: { head: HEAD, state: "red" }, checks: { state: "fail", failed: [{ name: "Test suite", link: "" }], pending: ["Test suite"], head: HEAD } });
    expect(checksOf(r)).toEqual({ state: "failed", failed: ["Test suite"], pending: [] });
    // a red suite before GitHub's read is a failure too
    expect(checksOf(pr({ suite: { head: HEAD, state: "red" } }))).toEqual({ state: "failed", failed: ["Test suite"], pending: ["Private-data scan"] });
  });
  it("failed with no names: GitHub's read says fail though none is listed", () => {
    expect(checksOf(pr({ checks: { state: "fail", failed: [], pending: [], head: HEAD } }))).toEqual({ state: "failed", failed: [], pending: [] });
  });
  it("a PR carrying two cards: both show Checks", () => {
    const f = facts({ taken: [take("T5"), take("T6")], registry: [{ name: "eng3", task: "/x/tasks/T5-T6-strip.md" }], briefs: { T5: BRIEF, T6: BRIEF },
      prs: { "t5-strip": pr({ codes: ["T5", "T6"], suite: { head: HEAD, state: "running", at: opened } }) } });
    const s = progression(f).stages;
    expect([s.T5.stage, s.T6.stage]).toEqual(["checks", "checks"]);
    expect(s.T6.checks).toEqual(s.T5.checks);
  });
  it("a read or a suite on an older head doesn't count", () => {
    expect(checksOf(pr({ suite: { head: "b", state: "red" }, checks: { state: "pass", failed: [], pending: [], head: "b" } }))).toEqual({ state: "running", failed: [], pending: ["Test suite", "Private-data scan"] });
  });
  it("stays Review: the PR at another head, closed or merged, another card's, or the branch gone", () => {
    for (const o of [{ head: "b".repeat(40) }, { state: "closed" }, { state: "merged" }, { codes: ["T6"] }])
      expect(progression(facts({ prs: { "t5-strip": pr(o) } })).stages.T5.stage).toBe("review");
    expect(progression(facts({ heads: () => null })).stages.T5.stage).toBe("review");
    expect(progression(facts({ prs: {} })).stages.T5).toEqual({ stage: "review", who: "eng3" });
  });
  it("a send-back after a failed check makes it Building again; a done with the PR not reopened since stays Review", () => {
    const failed = { "t5-strip": pr({ suite: { head: HEAD, state: "red", at: opened } }) };
    const back: Line = { at: "2026-11-23T08:00:00.000Z", kind: "answer", text: "fix the suite", back: true };
    expect(progression(facts({ prs: failed }, [{ at, kind: "done", text: "T5: landed" }, back])).stages.T5.stage).toBe("building");
    const again: Line = { at: "2026-11-23T09:00:00.000Z", kind: "done", text: "T5: suite fixed" };
    expect(progression(facts({ prs: failed }, [{ at, kind: "done", text: "T5: landed" }, back, again])).stages.T5.stage).toBe("review");
    // reopened at that head after the send-back: Checks again
    const rerun = { "t5-strip": pr({ suite: { head: HEAD, state: "running", at: "2026-11-23T10:00:00.000Z" } }) };
    expect(progression(facts({ prs: rerun }, [{ at, kind: "done", text: "T5: landed" }, back, again])).stages.T5.stage).toBe("checks");
  });
  it("a merge decide or look naming it still makes it For you; a merge, Merged", () => {
    expect(progression(facts({ queue: { decide: [{ id: "D-T5m", title: "Merge T5?" }], look: [] } })).stages.T5).toEqual({ stage: "you", who: "eng3" });
    expect(progression(facts({ merges: ["Merge t5-strip (T5)"] })).stages.T5.stage).toBe("merged");
  });
  it("never before Review: a member still building has no Checks", () => {
    expect(progression(facts({ people: [{ who: "eng3", now: "T5: x" }] }, [])).stages.T5.stage).toBe("building");
  });
});

// T852: four cards built by a session outside the pool: in no member's brief, now or inbox
describe("built outside the pool (T852)", () => {
  const H = (c: string) => c.repeat(40), T863 = H("e"), then = "2026-12-22T20:00:00.000Z", review = "2026-12-22T21:00:00.000Z";
  const brief = (target: string) => `# T8xx\n\nTarget: ${target}.\nBuilt by the designer's night session, not a pool member.\n\n## Steps\n1. One.\n2. Two.\n`;
  const heads: Record<string, string> = { "feature/alpha": H("a"), "feature/beta": H("b"), "feature/gamma": H("c"), "feature/delta": T863, "feature/t870-named": H("d") };
  const pr = (code: string, head: string) => ({ head, codes: [code], state: "closed", opened: at });
  const facts = (o: object = {}) => ({
    ...base(), taken: ["T860", "T861", "T862", "T863"].map(take),
    inbox: { reviewer: [{ kind: "progress", text: "T863: the repo changed while your reviewer ran" }] } as Record<string, { kind: string; text: string }[]>,
    briefs: { T860: brief("feature/alpha"), T861: "# T861\n", T862: brief("feature/gamma"), T863: brief("feature/delta") } as Record<string, string>,
    // T860 and T861 went on after a review, T862 has no PR yet (its brief's Target names its branch), T863 was reviewed as it is
    prs: { "feature/alpha": pr("T860", H("0")), "feature/beta": pr("T861", H("b")), "feature/delta": pr("T863", T863) },
    reviewed: { "feature/alpha": { head: H("0"), at: review }, "feature/beta": { head: H("0"), at: review }, "feature/delta": { head: T863, at: review } },
    heads: (b: string) => heads[b] ?? null, ahead: (b: string) => (heads[b] ? { text: `work on ${b}`, at: then } : null), branches: () => Object.keys(heads), ...o,
  });
  const none = { ahead: () => null };

  it("T860, T861 and T862 are Building, T863 (reviewed at its head) Review, each naming its builder", () => {
    const { stages, facts: f, started } = progression(facts());
    expect(stages.T860).toEqual({ stage: "building", who: "night session", outside: true, steps: 2 });
    expect(stages.T861).toEqual({ stage: "building", who: "outside session", outside: true });
    expect(stages.T862).toMatchObject({ stage: "building", who: "night session" });
    expect(stages.T863).toEqual({ stage: "review", who: "night session", outside: true });
    expect(f.T862).toEqual({ last: { text: "work on feature/gamma", at: then } });
    expect(f.T863).toEqual({ doneAt: review, reviewed: review });
    expect(started.map((t: { id: string }) => t.id)).toEqual(["T860", "T861", "T862", "T863"]);
  });
  it("a branch named for the card counts when nothing else names one", () => {
    expect(progression(facts({ taken: [take("T870")] })).stages.T870).toEqual({ stage: "building", who: "outside session", outside: true });
  });
  it("stays where it was: no branch, a stale one with nothing of its own, a card back in the queue, a finished or closed one", () => {
    expect(progression(facts({ taken: [take("T871")] })).stages.T871).toEqual({ stage: "queued" });
    expect(progression(facts(none)).stages).toMatchObject({ T860: { stage: "briefed" }, T861: { stage: "briefed" }, T862: { stage: "briefed" }, T863: { stage: "briefed" } });
    expect(progression(facts({ taken: [], next: [{ id: "T870", text: "x", at }] })).stages.T870).toEqual({ stage: "queued" });
    expect(progression(facts({ taken: [{ ...take("T870"), finished: at }] })).stages.T870?.outside).toBeUndefined();
    expect(progression(facts({ taken: [{ ...take("T870"), closed: { why: "x", at } }] })).stages.T870?.outside).toBeUndefined();
  });
  it("a pool member's card is unchanged: by its brief, its now, its inbox or its own branch", () => {
    const same = (o: object, code = "T860") => { const got = progression(facts(o)); expect(got).toEqual(progression(facts({ ...o, ...none, taken: (o as { taken?: object[] }).taken ?? [take(code)] }))); return got.stages[code]; };
    const only = { taken: [take("T860")] };
    expect(same({ ...only, people: [{ who: "eng1", now: "the first part" }], registry: [{ name: "eng1", task: "/x/tasks/T860-x.md" }] })).toEqual({ stage: "building", who: "eng1", steps: 2 });
    expect(same({ ...only, people: [{ who: "eng1", now: "T860: first part" }] })).toMatchObject({ stage: "building", who: "eng1" });
    expect(same({ ...only, inbox: { eng9: [{ kind: "progress", text: "T860 step 1: a" }] } })).not.toHaveProperty("outside");
    expect(same({ ...only, registry: [{ name: "eng1", branch: "feature/alpha" }] })).toEqual({ stage: "briefed" });
    expect(same({ ...only, past: ["feature/alpha"] })).toEqual({ stage: "briefed" });
  });
  it("Checks with its PR open at the reviewed head; For you, Landing and Merged still win", () => {
    const only = { taken: [take("T863")] }, open = { prs: { "feature/delta": { ...pr("T863", T863), state: "open" } } };
    expect(progression(facts({ ...only, ...open })).stages.T863).toMatchObject({ stage: "checks", who: "night session", outside: true });
    expect(progression(facts({ ...only, queue: { decide: [], look: [{ id: "L-T863", what: "x" }] } })).stages.T863.stage).toBe("you");
    expect(progression(facts({ ...only, merges: ["Merge delta: x (T863)"] })).stages.T863).toEqual({ stage: "merged" });
  });
  it("an open PR on a head nobody reviewed is still Building", () => {
    expect(progression(facts({ prs: { "feature/gamma": { ...pr("T862", H("c")), state: "open" } } })).stages.T862.stage).toBe("building");
  });
  it("the builder's name: the words before \"session\", from the brief, then the card", () => {
    expect(outsideName("Built by the designer's night session, not a pool member.")).toBe("night session");
    expect(outsideName("Built by the designer’s night session.")).toBe("night session");
    expect(outsideName(null, "A card (built by the night session)")).toBe("night session");
    expect(outsideName("Built by eng2.", "x")).toBe("outside session");
  });
  it("progressFor reads the branches and commits from git and the review from reviewed.json", () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "progress-")), was = process.env.RINGMASTER_STATE_ROOT, repo = path.join(data, "repo");
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" }).trim();
    try {
      for (const d of ["tasks", "inbox", "repo", "state/t852proj"]) fs.mkdirSync(path.join(data, d), { recursive: true });
      fs.writeFileSync(path.join(data, "tasks", "T863-x.md"), brief("`feature/delta`"));
      git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "first");
      git("branch", "t864-stale");
      git("checkout", "-q", "-b", "feature/delta"); git("commit", "-q", "--allow-empty", "-m", "First part"); git("checkout", "-q", "main");
      process.env.RINGMASTER_STATE_ROOT = path.join(data, "state");
      const read = () => progressFor({ name: "t852proj", project: repo, inbox: path.join(data, "inbox"), tasks: path.join(data, "tasks") }, {
        work: { people: [] }, queue: { decide: [], look: [] }, next: [], taken: [take("T863"), take("T864")], registry: [], git: { merges: () => [] }, now: Date.parse(at),
      });
      expect(read().stages).toEqual({ T863: { stage: "building", who: "night session", outside: true, steps: 2 }, T864: { stage: "queued" } });
      expect(read().facts.T863.last.text).toBe("First part");
      git("branch", "-m", "main", "master"); // a project whose main branch is master reads the same
      expect(read().stages.T864).toEqual({ stage: "queued" });
      expect(read().facts.T863.last.text).toBe("First part");
      fs.writeFileSync(path.join(data, "state", "t852proj", "reviewed.json"), JSON.stringify({ "feature/delta": { head: git("rev-parse", "feature/delta"), at: review } }));
      expect(read().stages.T863.stage).toBe("review");
      // a member that has since moved on or closed built it: sessions.json keeps its branch
      fs.writeFileSync(path.join(data, "state", "t852proj", "sessions.json"), JSON.stringify({ members: [], history: { eng1: [{ branch: "feature/delta" }] }, last: {} }));
      expect(read().stages.T863).toEqual({ stage: "briefed" });
    } finally {
      if (was === undefined) delete process.env.RINGMASTER_STATE_ROOT; else process.env.RINGMASTER_STATE_ROOT = was;
      fs.rmSync(data, { recursive: true, force: true });
    }
  });
});

describe("progressFor reads the data folder", () => {
  it("briefs, every inbox line and git's merges", () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "progress-"));
    try {
      fs.mkdirSync(path.join(data, "tasks")); fs.mkdirSync(path.join(data, "inbox"));
      fs.writeFileSync(path.join(data, "tasks", "T5-strip.md"), BRIEF);
      fs.writeFileSync(path.join(data, "tasks", "T6-other.md"), BRIEF);
      fs.writeFileSync(path.join(data, "inbox", "eng3.jsonl"), [{ kind: "progress", text: "T5 step 1: a" }, { kind: "question", text: "T5: which?" }].map(l => JSON.stringify(l)).join("\n") + "\n");
      fs.writeFileSync(path.join(data, "inbox", "eng4.jsonl"), JSON.stringify({ kind: "done", text: "T6: landed" }) + "\n");
      const p = progressFor({ inbox: path.join(data, "inbox"), tasks: path.join(data, "tasks") }, {
        work: { people: [{ who: "eng3", now: "T5: the strip" }, { who: "eng4", now: "T6: other" }] }, queue: { decide: [], look: [] },
        next: [], taken: [take("T5"), take("T6"), take("T7")], registry: [], git: { merges: () => ["Merge t7 (T7)"] },
      });
      expect(p.stages).toEqual({ T5: { stage: "building", who: "eng3", step: 1, steps: 3 }, T6: { stage: "review", who: "eng4" }, T7: { stage: "merged" } });
      expect(p.started.map((s: { id: string }) => s.id)).toEqual(["T5", "T6"]);
    } finally { fs.rmSync(data, { recursive: true, force: true }); }
  });
  it("the PRs from its state folder's prs.json, the branch's head from git (T494)", () => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), "progress-")), was = process.env.RINGMASTER_STATE_ROOT;
    try {
      fs.mkdirSync(path.join(data, "tasks")); fs.mkdirSync(path.join(data, "inbox")); fs.mkdirSync(path.join(data, "state", "t494proj"), { recursive: true });
      fs.writeFileSync(path.join(data, "inbox", "eng4.jsonl"), JSON.stringify({ kind: "done", text: "T6: landed" }) + "\n");
      fs.writeFileSync(path.join(data, "state", "t494proj", "prs.json"), JSON.stringify({ "t6-x": { number: 9, head: "h1", codes: ["T6"], state: "open", opened: at } }));
      process.env.RINGMASTER_STATE_ROOT = path.join(data, "state");
      const p = progressFor({ name: "t494proj", inbox: path.join(data, "inbox"), tasks: path.join(data, "tasks") }, {
        work: { people: [{ who: "eng4", now: "T6: other" }] }, queue: { decide: [], look: [] },
        next: [], taken: [take("T6")], registry: [], git: { merges: () => [], head: (b: string) => (b === "t6-x" ? "h1" : null) },
      });
      expect(p.stages.T6).toEqual({ stage: "checks", who: "eng4", checks: { state: "running", failed: [], pending: ["Test suite", "Private-data scan"], pr: 9 } });
    } finally {
      if (was === undefined) delete process.env.RINGMASTER_STATE_ROOT; else process.env.RINGMASTER_STATE_ROOT = was;
      fs.rmSync(data, { recursive: true, force: true });
    }
  });
});

/** A clean environment for a core script against a scratch project: nothing RINGMASTER_* from this session. */
function cleanEnv(dir: string, repo: string) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: path.join(dir, "state"), RINGMASTER_HARNESS: path.join(dir, "h"), RINGMASTER_CONFIG: path.join(dir, "machine.json"), RINGMASTER_PM: "1" };
}

// T72: started cards tell the truth at every moment: sent back, rerun, bundled, finished without a merge
describe("sent back, bundled and finished cards (T72)", () => {
  const sent = "2026-11-23T21:48:16.613Z";
  const building = () => ({ ...base(), taken: [take("T5")], briefs: { T5: BRIEF }, people: [{ who: "eng2", now: "T5: the page" }],
    inbox: { eng2: [
      { at: "2026-11-23T20:00:00.000Z", kind: "progress", text: "T5 step 2: page" },
      { at: "2026-11-23T21:00:00.000Z", kind: "progress", text: "T5 step 3: captures" },
      { at: "2026-11-23T21:46:45.348Z", kind: "done", text: "T5: landed" },
    ] as Line[] } });

  it("done → answer: Building again, no step yet, since the send-back", () => {
    const f = building();
    expect(progression(f).stages.T5.stage).toBe("review");
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "T5 review: one fix before the look", back: true });
    expect(progression(f).stages.T5).toEqual({ stage: "building", who: "eng2", steps: 3, since: sent });
  });
  it("a step already reported before the send-back counts no more after it (T1100)", () => {
    const f = building();
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "T5 review: two fixes", back: true }, { at: "2026-11-23T22:00:00.000Z", kind: "progress", text: "T5 step 1: fix one" });
    expect(progression(f).stages.T5).toEqual({ stage: "building", who: "eng2", steps: 3, since: sent });
  });
  it("done → answer → done: Review again", () => {
    const f = building();
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "T5 review: one fix", back: true }, { at: "2026-11-23T22:20:03.693Z", kind: "done", text: "T5 review fix: done" });
    expect(progression(f).stages.T5).toEqual({ stage: "review", who: "eng2" });
  });
  it("a rebase notice, then the member's rebased line (T85): Building, then Review again", () => {
    const f = building();
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "main moved: …; rebase onto main", notice: "rebase", back: true });
    expect(progression(f).stages.T5.stage).toBe("building");
    f.inbox.eng2.push({ at: "2026-11-23T22:20:03.693Z", kind: "rebased", text: "T5 rebased onto main, checks green" });
    expect(progression(f).stages.T5).toEqual({ stage: "review", who: "eng2" });
  });
  it("an answer to a member that has moved on to another brief doesn't send the old card back", () => {
    const f = { ...building(), people: [{ who: "eng2", now: "HF9: other work" }], registry: [{ name: "eng2", task: "/d/tasks/HF9-x.md", started: Date.parse("2026-11-23T22:00:00.000Z") }] };
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "HF9 review: send back", back: true });
    expect(progression(f).stages.T5).toEqual({ stage: "review" });
  });
  it("a send-back before the done doesn't count", () => {
    const f = building();
    f.inbox.eng2.splice(2, 0, { at: "2026-11-23T21:10:00.000Z", kind: "answer", text: "yes, as you read it", back: true });
    expect(progression(f).stages.T5.stage).toBe("review");
  });

  it("reads a brief's own codes from its file name's run and its title's head only", () => {
    expect(briefCodes("/d/tasks/T57-started-fold.md", "# T57 (+ T56): Started cards fold\n\nT99 later.")).toEqual(["T57", "T56"]);
    expect(briefCodes("/d/tasks/T50-T63-restart.md", "# T50: restart")).toEqual(["T50", "T63"]);
    expect(briefCodes("/d/tasks/T65-harness.md", "# T65: Harness changes to cut PM calls (T64, D348)")).toEqual(["T65"]);
  });
  it("a bundled code shows its member, from the brief's title, even once the member's now is cleared", () => {
    const f = { ...base(), taken: [take("T57"), take("T56")], people: [{ who: "eng2", now: "" }, { who: "PM", now: "T56 and more" }],
      registry: [{ name: "eng2", task: "private/tasks/T57-started-fold.md" }], briefs: { T57: "# T57 (+ T56): fold\n" },
      inbox: { eng2: [{ kind: "done", text: "T57+T56: fold row" }] } };
    const p = progression(f);
    expect(p.stages.T56).toEqual({ stage: "review", who: "eng2" });
    expect(p.stages.T57).toEqual({ stage: "review", who: "eng2" });
    // a member with no now has no In progress codes of its own
    expect(p.members).toEqual({});
  });
  it("a bundle moves together: a done or send-back led by one of the member's codes counts for all of them", () => {
    const f = { ...base(), taken: [take("T57"), take("T56")], people: [{ who: "eng2", now: "T57: fold" }],
      registry: [{ name: "eng2", task: "private/tasks/T57-started-fold.md" }], briefs: { T57: "# T57 (+ T56): fold\n" },
      inbox: { eng2: [{ at, kind: "done", text: "T57+T56: fold row" }, { at: "2026-11-23T21:48:16.613Z", kind: "answer", text: "T57 review: one fix", back: true }] as Line[] } };
    expect(progression(f).stages.T56).toEqual({ stage: "building", who: "eng2", since: "2026-11-23T21:48:16.613Z" });
    f.inbox.eng2.push({ at: "2026-11-23T22:20:03.693Z", kind: "done", text: "T57 review fix: the fold row ends at the cards' edge" });
    expect(progression(f).stages.T56).toEqual({ stage: "review", who: "eng2" });
    expect(progression(f).stages.T57).toEqual({ stage: "review", who: "eng2" });
  });
  it("a bundled code from the member's now (\"T50 + T63: …\") shows the member", () => {
    const f = { ...base(), taken: [take("T50"), take("T63")], people: [{ who: "eng1", now: "T50 + T63: Restart PM — sent back" }], registry: [{ name: "eng1", task: "/d/tasks/T50-pm-restart.md" }] };
    expect(progression(f).stages.T63).toEqual({ stage: "building", who: "eng1" });
  });

  it("a card finished on its taken entry (T114: merge and done write it) isn't started", () => {
    const f = { ...base(), taken: [{ ...take("T70"), finished: { by: "done", at } }, take("T5")] };
    expect(progression(f).started.map((s: { id: string }) => s.id)).toEqual(["T5"]);
  });
  it("a closed taken card isn't started", () => {
    const f = { ...base(), taken: [{ ...take("T64"), closed: { why: "transcript review done", at } }, take("T5")] };
    expect(progression(f).started.map((s: { id: string }) => s.id)).toEqual(["T5"]);
  });

  it("ringmaster next close <id> \"<why>\" records why in taken.json, and the card leaves started", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "progress-close-"));
    try {
      const repo = path.join(dir, "proj"), dataDir = path.join(repo, ".ringmaster");
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
      fs.writeFileSync(path.join(dataDir, "next.json"), "[]");
      fs.writeFileSync(path.join(dataDir, "taken.json"), JSON.stringify([take("T64"), take("T5")]));
      const env = cleanEnv(dir, repo);
      const chat = path.join(dataDir, "card-chats", "T64.jsonl");
      fs.mkdirSync(path.dirname(chat));
      fs.writeFileSync(chat, JSON.stringify({ from: "note", status: "held", text: "later" }) + "\n");
      const next = path.resolve(__dirname, "../core/next.mjs");
      expect(execFileSync("node", [next, "close", "T64", "transcript review done"], { env, encoding: "utf8" })).toContain("Closed: T64");
      const taken = JSON.parse(fs.readFileSync(path.join(dataDir, "taken.json"), "utf8"));
      expect(fs.readFileSync(chat, "utf8")).toContain("This card closed");
      expect(taken[0].closed.why).toBe("transcript review done");
      expect(taken[0].closed.at).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(progression({ ...base(), taken }).started.map((s: { id: string }) => s.id)).toEqual(["T5"]);
      // no why, or not a taken card: refused, nothing written
      expect(spawnSync("node", [next, "close", "T5"], { env }).status).toBe(2);
      expect(spawnSync("node", [next, "close", "T99", "why"], { env }).status).toBe(2);
      expect(JSON.parse(fs.readFileSync(path.join(dataDir, "taken.json"), "utf8"))[1].closed).toBeUndefined();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it("an ack, a hold or a ping after a done (a plain reply) stays Review", () => {
    const f = building();
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "T5: your PC run is at 30 min; stuck?" }, { at: sent, kind: "answer", text: "that's on the designer now" });
    expect(progression(f).stages.T5).toEqual({ stage: "review", who: "eng2" });
  });
  it("since is the first send-back after the done", () => {
    const f = building();
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "T5: thanks" }, { at: "2026-11-23T21:50:00.000Z", kind: "answer", text: "T5 review: fix", back: true }, { at: "2026-11-23T21:55:00.000Z", kind: "answer", text: "main moved, rebase", back: true });
    expect(progression(f).stages.T5.since).toBe("2026-11-23T21:50:00.000Z");
  });
  it("a send-back while it's For you stays For you", () => {
    const f = { ...building(), queue: { decide: [{ id: "D9", title: "Merge T5?" }], look: [] } };
    f.inbox.eng2.push({ at: sent, kind: "answer", text: "T5 review: one fix", back: true });
    expect(progression(f).stages.T5).toEqual({ stage: "you", who: "eng2" });
  });
  it("a bundle named only by the now keeps its owner once the now is cleared: the registered member whose inbox leads with it", () => {
    const f = { ...base(), taken: [take("T50"), take("T63")], people: [{ who: "eng1", now: "" }, { who: "eng7", now: "" }],
      registry: [{ name: "eng1", task: "/d/tasks/T50-pm-restart.md", started: Date.parse("2026-11-23T19:00:00.000Z") }, { name: "eng7", task: "/d/tasks/HF9-x.md", started: Date.parse("2026-11-23T22:00:00.000Z") }],
      briefs: { T50: "# T50: PM restart\n" },
      inbox: {
        eng1: [{ at: "2026-11-23T20:28:55.140Z", kind: "done", text: "T50 + T63: PM compacts at 350k" }, { at: "2026-11-23T22:07:03.048Z", kind: "answer", text: "T50 re-review: one more", back: true }] as Line[],
        // an older brief's lines, before this member's current brief started, don't make it the owner
        eng7: [{ at: "2026-11-23T06:10:29.759Z", kind: "done", text: "T63: an old line" }] as Line[],
      } };
    expect(progression(f).stages.T63).toEqual({ stage: "building", who: "eng1", since: "2026-11-23T22:07:03.048Z" });
    f.inbox.eng1.push({ at: "2026-11-23T22:30:00.000Z", kind: "done", text: "T50 re-review: fixed" });
    expect(progression(f).stages.T63).toEqual({ stage: "review", who: "eng1" });
    expect(progression(f).stages.T50).toEqual({ stage: "review", who: "eng1" });
  });

  it("reads codes from a line's final parenthetical only", () => {
    expect(finalCodes("Fix: the PC runs 10 jobs (T70, D358)")).toEqual(["T70"]);
    expect(finalCodes("pinned to levain's T80 (T54)")).toEqual(["T54"]);
    expect(finalCodes("Merge t57-fold: in light mode (T56) every card takes the fill (T57, T56, D-T57)")).toEqual(["T57", "T56", "T57"]);
    expect(finalCodes("v0.1.0 released: 43 features and fixes")).toEqual([]);
    expect(finalCodes("Merge RS1: Ringmaster runs on itself")).toEqual([]);
  });
  it("a merge naming the code only in passing isn't its merge", () => {
    const f = { ...base(), taken: [take("T80"), take("T54")], merges: ["Merge t54-stack: pinned to levain's T80 (T54, D328)"] };
    const p = progression(f);
    expect(p.stages.T54.stage).toBe("merged");
    expect(p.stages.T80.stage).toBe("queued");
    expect(p.started.map((s: { id: string }) => s.id)).toEqual(["T80"]);
  });

  it("ringmaster reply --back records a send-back; a plain reply doesn't", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "progress-reply-"));
    try {
      const repo = path.join(dir, "proj"), dataDir = path.join(repo, ".ringmaster");
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
      const reply = path.resolve(__dirname, "../core/reply.mjs"), env = cleanEnv(dir, repo);
      // eng2's Claude isn't running and has no conversation recorded (T428): recorded, not resumed
      const back = spawnSync("node", [reply, "--back", "--why", "review", "--class", "requirement", "eng2", "T5 review: one fix"], { env, encoding: "utf8" });
      expect(back.stderr).toContain("Recorded in .ringmaster/inbox/eng2.jsonl, but not resumed");
      execFileSync("node", [reply, "eng2", "thanks"], { env, encoding: "utf8" });
      const lines = fs.readFileSync(path.join(dataDir, "inbox", "eng2.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
      expect(lines.map(l => [l.kind, l.text, l.back])).toEqual([["answer", "T5 review: one fix", true], ["answer", "thanks", undefined]]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the inbox index, read once per call (T421)", () => {
  const t = (h: number) => `2026-11-23T${String(h).padStart(2, "0")}:00:00.000Z`;
  it("a line leading with the same code twice counts once, and still gives its step", () => {
    const f = { ...base(), taken: [take("T5")], briefs: { T5: BRIEF }, people: [{ who: "eng2", now: "T5: the page" }],
      inbox: { eng2: [{ at: t(10), kind: "progress", text: "T5 · T5 step 2: page" }] as Line[] } };
    expect(progression(f).stages.T5).toEqual({ stage: "building", who: "eng2", step: 2, steps: 3, stepAt: t(10) });
    f.inbox.eng2.push({ at: t(11), kind: "done", text: "T5, T5: landed" });
    expect(progression(f).stages.T5).toEqual({ stage: "review", who: "eng2" });
  });
  it("a report led by two codes belongs to each, from any member's inbox", () => {
    const f = { ...base(), taken: [take("T5"), take("T6"), take("T9")],
      inbox: { eng3: [{ at: t(10), kind: "progress", text: "other work" }], eng4: [{ at: t(10), kind: "done", text: "T5 · T6: both landed (T9)" }] } as Record<string, Line[]> };
    const s = progression(f).stages;
    expect([s.T5, s.T6]).toEqual([{ stage: "review" }, { stage: "review" }]);
    // T9 is named past the colon, not led with: it stays queued
    expect(s.T9).toEqual({ stage: "queued" });
  });
  it("an inbox line that parsed to null is skipped, not thrown on", () => {
    const f = { ...base(), taken: [take("T5")],
      inbox: { eng4: [null, { at: t(10), kind: "done", text: "T5: landed" }] } as unknown as Record<string, Line[]> };
    expect(progression(f).stages.T5).toEqual({ stage: "review" });
  });
  it("the registry fallback (:138) needs a start time: a member with none doesn't own a code its inbox leads with", () => {
    const f = { ...base(), taken: [take("T63")], people: [{ who: "eng1", now: "" }],
      registry: [{ name: "eng1", task: "/d/tasks/HF9-x.md" }, { name: "eng7", task: "/d/tasks/HF8-x.md", started: Date.parse(t(12)) }],
      inbox: {
        eng1: [{ at: t(13), kind: "done", text: "T63: landed" }],
        // before eng7's start: not its
        eng7: [{ at: t(11), kind: "progress", text: "T63 step 1" }],
      } as Record<string, Line[]> };
    expect(progression(f).stages.T63).toEqual({ stage: "review" });
    f.inbox.eng7.push({ at: t(14), kind: "progress", text: "T63 step 2" });
    expect(progression(f).stages.T63).toEqual({ stage: "review", who: "eng7" });
  });
  it("mid send-back: only its member's lines after the send-back count, not another inbox's or earlier ones", () => {
    const f = { ...base(), taken: [take("T5")], briefs: { T5: BRIEF }, people: [{ who: "eng2", now: "T5: the page" }],
      inbox: {
        eng1: [{ at: t(15), kind: "progress", text: "T5 step 3: from elsewhere" }],
        eng2: [
          { at: t(10), kind: "progress", text: "T5 step 1: server" },
          { at: t(11), kind: "done", text: "T5: landed" },
          { at: t(12), kind: "answer", text: "T5 review: two fixes", back: true },
          { at: t(13), kind: "progress", text: "T5 · T5 step 2: fix one" },
        ],
      } as Record<string, Line[]> };
    expect(progression(f).stages.T5).toEqual({ stage: "building", who: "eng2", step: 2, steps: 3, stepAt: t(13), since: t(12) });
    // a second send-back starts it over again (T1100)
    f.inbox.eng2.push({ at: t(14), kind: "answer", text: "T5 review: and another", back: true });
    expect(progression(f).stages.T5).toEqual({ stage: "building", who: "eng2", steps: 3, stepAt: t(14), since: t(12) });
  });
  it("a rebased card: the rebase notice sends its bundle back, the rebased line led by either code returns both to Review", () => {
    const f = { ...base(), taken: [take("T50"), take("T63")], people: [{ who: "eng1", now: "" }],
      registry: [{ name: "eng1", task: "/d/tasks/T50-T63-x.md", started: Date.parse(t(9)) }], briefs: { T50: "# T50: x\n" },
      inbox: { eng1: [
        { at: t(10), kind: "done", text: "T50: landed" },
        { at: t(11), kind: "answer", text: "main moved; rebase onto main", notice: "rebase", back: true },
      ] } as Record<string, Line[]> };
    const p = progression(f).stages;
    expect([p.T50, p.T63]).toEqual([{ stage: "building", who: "eng1", since: t(11) }, { stage: "building", who: "eng1", since: t(11) }]);
    f.inbox.eng1.push({ at: t(12), kind: "rebased", text: "T63 rebased onto main, checks green" });
    const q = progression(f).stages;
    expect([q.T50, q.T63]).toEqual([{ stage: "review", who: "eng1" }, { stage: "review", who: "eng1" }]);
  });
});

// T575: one project's T336 was taken under a sentence (`next take T336 --as "Sliders snap to the grid"`), so
// taken.json held { id: "Sliders snap to the grid", was: "T336" }; its decide D-T336sb1 ("T336 Sliders snap
// to the grid: send back?") named both, and the board showed a codeless In review card beside a bare "T336".
const sentenceTaken = () => {
  const f = base();
  f.next = [];
  f.taken = [{ id: "Sliders snap to the grid", text: "The sliders should snap to the grid when dragged", at, was: "T336" } as { id: string; text: string; at: string }];
  f.people = [{ who: "eng3", now: "T336 review fix: the sliders snap" }];
  f.queue.decide = [{ id: "D-T336sb1", feature: "T336 review", title: "T336 Sliders snap to the grid: send back?", q: "send back?" }];
  return f;
};

describe("a stage key is a real card code (T575)", () => {
  it("a card taken under a sentence keeps its real code: one T336 card, no codeless one", () => {
    const p = progression(sentenceTaken());
    expect(Object.keys(p.stages)).toEqual(["T336"]);
    expect(p.stages.T336).toMatchObject({ stage: "you", who: "eng3" });
    expect(p.started.map(c => [c.id, c.text])).toEqual([["T336", "The sliders should snap to the grid when dragged"]]);
  });
  it("a free-text id with no code behind it is no card", () => {
    const f = base();
    f.next = [{ id: "fix the pipes", text: "x", at }];
    f.taken = [{ id: "Sliders snap", text: "y", at }];
    const p = progression(f);
    expect(p.stages).toEqual({});
    expect(p.started).toEqual([]);
  });
  it("a decide whose title names a code makes no card of it by itself", () => {
    const f = base();
    f.queue.decide = [{ id: "D-T336sb1", title: "T336 Sliders snap to the grid: send back?" }];
    expect(Object.keys(progression(f).stages)).toEqual(["T1"]);
  });
  it("a card taken under a sentence beside its real record is listed once", () => {
    const f = base();
    f.next = [];
    f.taken = [take("T336"), { id: "Sliders snap", text: "dup", at, was: "T336" } as { id: string; text: string; at: string }];
    expect(progression(f).started.map(c => [c.id, c.text])).toEqual([["T336", "card T336"]]);
  });
});
