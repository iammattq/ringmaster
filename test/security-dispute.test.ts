// T898 (D-secquestion): the safety question carries the PM's recommendation and only comes up for code the change itself
// touches. A disputed finding elsewhere is listed on the card's merge question instead. A made-up repo, the real commands.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findingsIn, outsideRefusal, sortFindings } from "../core/security-review.mjs";
import { drafts } from "./helpers/rounds-ask";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string;
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function env(pm = true) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", ...(pm ? { RINGMASTER_PM: "1" } : {}) };
}
const run = (script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const json = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const head = () => git("rev-parse", "HEAD");
/** `n` numbered lines, those in `changed` marked. */
const lines = (n: number, changed: number[] = [], mark = "changed") => Array.from({ length: n }, (_, i) => `line ${i + 1}${changed.includes(i + 1) ? " " + mark : ""}`).join("\n") + "\n";
function commit(files: Record<string, string>, subject: string) {
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(`${repo}/${f}`), { recursive: true }); fs.writeFileSync(`${repo}/${f}`, text); }
  git("add", "."); git("commit", "-qm", subject);
  return head();
}
const finding = (n: number, at: string) => `# Finding ${n}\n\n**Location:** ${at}\n\n**Impact:** Bad.\n`;
/** Runs the review with a stand-in reviewer that reports `findings`, then records the PM's verdict. */
function reviewed(findings: string, ...verdict: string[]) {
  fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1, duration_ms: 1, result: findings }));
  const r = run("security-review", "T1");
  if (r.status !== 0) throw new Error(r.stderr);
  return run("security-review", "T1", "--verdict", head(), ...verdict);
}
const decide = (extra: object = {}) => ({ id: "D-T1m", title: "Merge: permissions read once (T1)", q: "It passed review.", options: ["Merge", "Hold"], rec: "Merge", branch: "t1-card", kind: "feature", newBecause: "new", ...extra });
/** A question already on the board, asked just now. */
const onBoard = (extra: object = {}) => decide({ options: [LISTED, "Hold"], rec: LISTED, head: head(), asked: new Date().toISOString(), ...extra });
const ask = (extra: object = {}) => run("ask", JSON.stringify(decide(extra)));
const LISTED = "Merge with the points outside this change listed";
const check = () => run("merge", "t1-card", "D-T1m", "--check");
/** What merge's guard asks of the safety review, alone, for a merge on the decide or look `id` (none: a small fix). */
function checkIn(branch: string, id = "D-T1m") {
  const q = json("decisions.json"), item = q.decide.find((d: any) => d.id === id);
  const items = item ? { decide: item, look: q.look.find((l: any) => l.for === id) } : { look: q.look.find((l: any) => l.id === id) };
  const code = `const { checkSecurityReview: c } = await import(${JSON.stringify(`${CORE}/security-review.mjs`)}); try { c(${JSON.stringify(branch)}, ${JSON.stringify(head())}, ${JSON.stringify(items)}, true); } catch (e) { console.log(e.message); }`;
  const r = spawnSync("node", ["--input-type=module", "-e", code], { env: env(), encoding: "utf8", cwd: repo });
  if (r.status !== 0 || r.stdout.trim()) throw new Error(r.stdout.trim() || r.stderr);
}
const questions = () => json("decisions.json").decide;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "secdispute-"));
  repo = path.join(dir, "proj");
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", [{ id: "T1", tier: "H", agent: "codex" }]);
  put("decisions.json", { decide: [], look: [] });
  fs.writeFileSync(dir + "/claude", `#!/bin/sh\ncat "${dir}/out.json"\n`, { mode: 0o755 });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  git("init", "-q", "-b", "main");
  commit({ "core/permission.mjs": lines(40), "core/tool-guard.mjs": lines(40), "core/next.mjs": lines(40) }, "init");
  git("checkout", "-qb", "t1-card");
  commit({ "core/permission.mjs": lines(40, [10, 11, 12]) }, "T1 work");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a disputed finding in the change's own code", () => {
  for (const [rec, button] of [["fix", "Require a fix"]]) { // --rec dismiss asks nothing of its own (T924, its test)
    it(`asks with the PM's --rec ${rec}, both buttons' effects first, and waits for Dismiss`, () => {
      const r = reviewed(finding(1, "`core/permission.mjs:8–10`"), "disputed", "--rec", rec, "The reviewers disagree about file access.");
      expect(r.status, r.stderr).toBe(0);
      const [q] = questions();
      expect(q).toMatchObject({ rec: button, options: ["Require a fix", "Dismiss the finding"] });
      expect(q.q.split("\n")[0]).toBe("Dismiss lets it merge; Require a fix sends it back.");
      expect(q.q).toContain("The reviewers disagree about file access.");
      expect(q.q).toContain(`Finding 1 is in this change (compared with main at ${git("rev-parse", "main").slice(0, 8)}).`);
      expect(ask().stderr).toContain("must dismiss the finding");
      put("decisions-answers.json", { [q.id]: "Dismiss the finding" });
      const posted = ask();
      expect(posted.status, posted.stderr).toBe(0);
    });
  }

  it("needs --rec, and holds the merge without a good one, whatever was cleared before", () => {
    const at = finding(1, "`core/permission.mjs:10`");
    expect(reviewed(at, "clear", "--rec", "fix", "Why.").stderr).toContain("only with disputed");
    expect(reviewed(at, "disputed", "--rec", "fix").stderr).toContain("<reason>");
    expect(fs.existsSync(dir + "/state/security-verdicts")).toBe(false);
    expect(reviewed(at, "clear", "Checked.").status).toBe(0);
    expect(() => checkIn("t1-card")).not.toThrow();
    expect(run("security-review", "T1", "--verdict", head(), "disputed", "Why.").stderr).toContain("--rec fix|dismiss");
    expect(() => checkIn("t1-card")).toThrow("needs the PM reviewer's verdict");
    expect(run("security-review", "T1", "--verdict", head(), "disputed", "--rec", "merge", "Why.").stderr).toContain("--rec fix|dismiss");
    expect(questions()).toEqual([]);
    // the same command, put right
    expect(run("security-review", "T1", "--verdict", head(), "disputed", "--rec", "fix", "Why.").status).toBe(0);
    expect(questions()).toHaveLength(1);
  });
});

/** Files answers in decided.md: [id, answer, the decide that replaced it]. */
const ledger = (...rows: [string, string, string?][]) => fs.writeFileSync(data("decided.md"), `# Decided\n\n## T1 safety review\n${rows.map(([id, said, by]) => `- ${id} · 2026-12-23 · Fix it? (T1) — ${said} [rec: Dismiss the finding · own]${by ? ` (superseded by ${by})` : ""}`).join("\n")}\n`);

/** The board's record of answers given on its page, `designer` false for one that wasn't. */
const pressed = (rows: [string, string][], designer = true) => fs.writeFileSync(data("bell.jsonl"), rows.map(([id, text]) => JSON.stringify({ kind: "answer", id, text, ...(designer ? { designer } : {}) }) + "\n").join(""));

// T921: T912's dispute was answered in words, asked again under another id, and dismissed there
describe("a dispute question that another one replaced", () => {
  const WORDS = "Didn't we fix this?? This is really broken";
  const DISMISS = "Dismiss it, and make a card so a point already ruled on stops coming back";
  let first: string;
  beforeEach(() => {
    const r = reviewed(finding(1, "`core/permission.mjs:10`"), "disputed", "--rec", "fix", "The reviewers disagree.");
    expect(r.status, r.stderr).toBe(0);
    first = questions()[0].id;
    put("decisions.json", { decide: [], look: [] });
  });

  it("merges on the newest one's Dismiss, through any number of them", () => {
    ledger([first, WORDS, "D-T1security2"], ["D-T1security2", DISMISS]);
    pressed([["D-T1security2", DISMISS]]);
    expect(() => checkIn("t1-card")).not.toThrow();
    ledger([first, WORDS, "D-T1security2"], ["D-T1security2", WORDS, "D-T1security3"], ["D-T1security3", "dismiss the finding"]);
    pressed([["D-T1security3", "dismiss the finding"]]);
    expect(() => checkIn("t1-card")).not.toThrow();
  });

  it("waits for a fix when the newest one asks for it, whatever the first said", () => {
    for (const said of ["Require a fix", "Don't dismiss it", "Dismissing it is wrong"]) {
      ledger([first, "Dismiss the finding", "D-T1security2"], ["D-T1security2", said]);
      pressed([["D-T1security2", said]]);
      expect(() => checkIn("t1-card"), said).toThrow("must dismiss the finding on D-T1security2");
    }
  });

  it("waits while the newest one has no answer, on the board or gone from it", () => {
    ledger([first, "Dismiss the finding", "D-T1security2"]);
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding on D-T1security2");
    put("decisions.json", { decide: [{ id: "D-T1security2", title: "Fix it? (T1)", q: "Which?", options: ["Dismiss it", "Require a fix"] }], look: [] });
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding on D-T1security2");
  });

  it("waits on one still open on the board, though the first was dismissed, until the designer dismisses it there", () => {
    ledger([first, "Dismiss the finding"]);
    put("decisions.json", { decide: [{ id: "D-T1security2", title: "Fix it? (T1)", q: "Which?", options: ["Dismiss it", "Require a fix"], supersedes: first }], look: [] });
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding on D-T1security2");
    put("decisions-answers.json", { "D-T1security2": "Dismiss it" });
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding on D-T1security2");
    pressed([["D-T1security2", "Dismiss it"]]);
    expect(() => checkIn("t1-card")).not.toThrow();
    // asked again beside it: the newest one holds the merge
    const q = json("decisions.json");
    put("decisions.json", { ...q, decide: [...q.decide, { ...q.decide[0], id: "D-T1security3" }] });
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding on D-T1security3");
  });

  it("waits when the Dismiss filed on it isn't the designer's own", () => {
    ledger([first, WORDS, "D-T1security2"], ["D-T1security2", DISMISS]);
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding on D-T1security2");
    pressed([["D-T1security2", DISMISS]], false);
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding on D-T1security2");
    // an older press on the same id, whichever way it went
    for (const old of ["Require a fix", "Dismiss the reminder"]) {
      pressed([["D-T1security2", old]]);
      expect(() => checkIn("t1-card"), old).toThrow("must dismiss the finding on D-T1security2");
    }
    // the same words, on two lines with an image, are the designer's
    ledger([first, WORDS, "D-T1security2"], ["D-T1security2", "Dismiss it, thanks · Images: /tmp/a.png"]);
    pressed([["D-T1security2", "Dismiss it,\nthanks\nImages: /tmp/a.png"]]);
    expect(() => checkIn("t1-card")).not.toThrow();
  });

  it("refuses a loop of them", () => {
    pressed([["D-T1security2", DISMISS], [first, "Dismiss the finding"]]);
    ledger([first, "Dismiss the finding", "D-T1security2"], ["D-T1security2", DISMISS, first]);
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding");
    ledger([first, "Dismiss the finding", first]);
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding");
    ledger();
    const open = { title: "Fix it? (T1)", q: "Which?", options: ["Dismiss it", "Require a fix"] };
    put("decisions.json", { decide: [{ ...open, id: first, supersedes: "D-T1security2" }, { ...open, id: "D-T1security2", supersedes: first }], look: [] });
    put("decisions-answers.json", { [first]: "Dismiss the finding", "D-T1security2": DISMISS });
    expect(() => checkIn("t1-card")).toThrow("must dismiss the finding");
  });

  it("still needs the button itself on the question the verdict asked", () => {
    ledger([first, DISMISS]);
    expect(() => checkIn("t1-card")).toThrow(`must dismiss the finding on ${first}`);
    ledger([first, "Dismiss the finding"]);
    expect(() => checkIn("t1-card")).not.toThrow();
  });
});

// T921: T907's rounds question was answered in words and asked again as D-T907rounds4b
describe("a rounds question that another one replaced", () => {
  const again = (said: string, designer = true) => {
    fs.writeFileSync(data("security-reviews.jsonl"), [1, 2, 3].map(n => JSON.stringify({ id: "T1", ids: ["T1"], branch: "t1-card", head: head(), findings: 1, new: 1, costUsd: 1, digest: String(n) })).join("\n") + "\n");
    fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1, duration_ms: 1, result: "No findings." }));
    ledger(["D-T1rounds3", "What's going on here?", "D-T1rounds3b"], ["D-T1rounds3b", said]);
    pressed([["D-T1rounds3b", said]], designer);
    return run("security-review", "T1");
  };

  it("runs again on the newest one's One more round", () => {
    const r = again("One more round");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("0 findings");
    expect(questions()).toEqual([]);
  });

  it("leaves the PM a draft to ask the designer when the One more round filed on it isn't their own", () => {
    const r = again("One more round", false);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('needs the designer\'s "One more round" on D-T1rounds3, which the PM asks');
    expect(questions()).toEqual([]);
    expect(drafts(data(".")).map((l: any) => l.draft.id)).toEqual(["D-T1rounds3"]);
  });

  it("runs no more on its Stop", () => {
    const r = again("Stop");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('the designer answered "Stop" on D-T1rounds3b');
    expect(questions()).toEqual([]);
  });
});

describe("a disputed finding outside the change", () => {
  const outside = (at = "`core/next.mjs:20–25, 30`") => {
    const r = reviewed(finding(1, at), "disputed", "Real, but it is main's code.");
    expect(r.status, r.stderr).toBe(0);
    return r;
  };

  it("asks nothing, and the merge question goes up only once it names the location and recommends listing it", () => {
    expect(outside().stdout).toContain("core/next.mjs:20-25,30");
    expect(questions()).toEqual([]);
    const listed = { options: [LISTED, "Hold"], rec: LISTED };
    const bare = ask(listed);
    expect(bare.status).toBe(1);
    expect(bare.stderr).toContain("core/next.mjs:20-25,30");
    // near misses: another range, a longer number
    expect(ask({ ...listed, q: "Left: core/next.mjs:20-25" }).status).toBe(1);
    expect(ask({ ...listed, q: "Left: core/next.mjs:20-25,301" }).status).toBe(1);
    const q = "Left as it is on main: `core/next.mjs:20–25, 30` (Finding 1).";
    for (const rec of [{}, { rec: undefined }, { options: [LISTED, "Merge"], rec: "Merge: it passed review" }]) {
      const r = ask({ q, ...rec });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("with the points outside this change listed");
    }
    const ok = ask({ q, ...listed });
    expect(ok.status, ok.stderr).toBe(0);
    // no Dismiss anywhere: pressing the recommended option merges
    put("decisions-answers.json", { "D-T1m": LISTED });
    const merged = check();
    expect(merged.status, merged.stderr).toBe(0);
  });

  it("says a --rec wasn't used when there is no question to put it on", () => {
    const r = reviewed(finding(1, "`core/next.mjs:20`"), "disputed", "--rec", "dismiss", "Real, but it is main's code.");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("--rec wasn't used");
    expect(questions()).toEqual([]);
  });

  it("a location in a file named after the team's own words can still be named", () => {
    outside("`core/tool-guard.mjs:20`");
    const r = ask({ q: "Left as on main: core/tool-guard.mjs:20.", options: [LISTED, "Hold"], rec: LISTED });
    expect(r.status, r.stderr).toBe(0);
    expect(ask({ id: "D-T1n", q: "The guard at core/tool-guard.mjs:20.", options: [LISTED, "Hold"], rec: LISTED }).stderr).toContain('it says "guard"');
  });

  it("so can such a file named with no lines", () => {
    outside("`core/tool-guard.mjs`");
    const r = ask({ q: "Left as on main: core/tool-guard.mjs.", options: [LISTED, "Hold"], rec: LISTED });
    expect(r.status, r.stderr).toBe(0);
  });

  it("a merge approved before the points came up waits for an answer that lists them", () => {
    fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1, duration_ms: 1, result: "No findings." }));
    expect(run("security-review", "T1").status).toBe(0);
    expect(run("security-review", "T1", "--verdict", head(), "clear", "Nothing found.").status).toBe(0);
    expect(ask().status).toBe(0);
    put("decisions-answers.json", { "D-T1m": "Merge" });
    expect(check().status).toBe(0);
    commit({ "core/permission.mjs": lines(40, [10, 11, 12, 13]) }, "T1 fix");
    expect(run("reviewed", "t1-card", head()).status).toBe(0);
    outside();
    const stale = check();
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain("core/next.mjs:20-25,30");
    // asked again, listing them: only once it's answered, and only by an approval
    const r = ask({ id: "D-T1m2", q: "Left as on main: core/next.mjs:20-25,30.", options: [LISTED, "Hold"], rec: LISTED });
    expect(r.status, r.stderr).toBe(0);
    const again = (answer?: string) => { put("decisions-answers.json", { "D-T1m": "Merge", ...(answer ? { "D-T1m2": answer } : {}) }); return run("merge", "t1-card", "D-T1m2", "--check"); };
    expect(check().status).toBe(1);
    expect(again("Hold").status).toBe(1);
    const ok = again(LISTED);
    expect(ok.status, ok.stderr).toBe(0);
    // that answer is for a merge on its own question: not one on the older question, nor a small fix with none
    const older = check();
    expect(older.status).toBe(1);
    expect(older.stderr).toContain("no answer from the designer to a question listing them");
    expect(() => checkIn("t1-card", "none")).toThrow("no answer from the designer");
    // it stands past a reviewed fix that leaves the same places open, and not one that opens another
    commit({ "core/permission.mjs": lines(40, [10, 11, 12, 13, 14]) }, "T1 fix 2");
    outside();
    expect(() => checkIn("t1-card", "D-T1m2")).not.toThrow();
    commit({ "core/permission.mjs": lines(40, [10, 11, 12, 13, 14, 15]) }, "T1 fix 3");
    outside("`core/next.mjs:3`");
    expect(() => checkIn("t1-card", "D-T1m2")).toThrow("core/next.mjs:3");
    // naming a place by chance, before it was in dispute, isn't an answer about it
    const q = json("decisions.json");
    put("decisions.json", { ...q, decide: q.decide.map((d: any) => ({ ...d, q: d.q + " core/next.mjs:3" })) });
    expect(() => checkIn("t1-card", "D-T1m2")).toThrow("no answer from the designer");
  });

  it("a rec against merging needs no list, only the locations", () => {
    outside();
    const r = ask({ q: "Left: core/next.mjs:20-25,30.", rec: "Hold" });
    expect(r.status, r.stderr).toBe(0);
  });

  it("holds a look for the branch to the same, when it's added and when it's reworded", () => {
    outside();
    for (const f of ["a.png", "a-before.png"]) {
      fs.writeFileSync(data(f), f);
      const later = new Date(Date.now() + 5000);
      fs.utimesSync(data(f), later, later);
    }
    const add = (extra: object) => run("looks", "add", JSON.stringify({ id: "L-T1", title: "Permissions", what: "It reads once.", feature: "f", branch: "t1-card", kind: "feature", screenshot: data("a.png"), target: data("a-before.png"), ...extra }));
    expect(add({}).stderr).toContain("core/next.mjs:20-25,30");
    const named = "Left as on main: core/next.mjs:20-25,30.";
    expect(add({ what: named }).stderr).toContain("with the points outside this change listed");
    const what = `${named} Good merges it with the points outside this change listed.`;
    const ok = add({ what });
    expect(ok.status, ok.stderr).toBe(0);
    // a question and its look go up in one step, the places named on either
    const queue = json("decisions.json");
    // an answered question can't take a look that adds them
    put("decisions.json", { decide: [decide({ head: head().slice(0, 10) })], look: [] });
    put("decisions-answers.json", { "D-T1m": "Merge" });
    expect(add({ for: "D-T1m", what: `${named} It merges with the points outside this change listed.` }).status).toBe(1);
    put("decisions.json", { decide: [decide({ q: "It passed review.", options: [LISTED, "Hold"], rec: LISTED, head: head().slice(0, 10) })], look: [] });
    put("decisions-answers.json", { "D-T1m": LISTED });
    expect(add({ for: "D-T1m", what: named }).stderr).toContain("answered already");
    put("decisions-answers.json", {});
    put("decisions.json", { decide: [], look: [] });
    const both = (w: string) => run("ask", JSON.stringify(decide({ options: [LISTED, "Hold"], rec: LISTED })), "--look", JSON.stringify({ id: "L-T1", title: "Permissions", what: w, feature: "f", kind: "feature", screenshot: data("a.png"), target: data("a-before.png") }));
    expect(both("It reads once.").stderr).toContain("core/next.mjs:20-25,30");
    const pair = both(named);
    expect(pair.status, pair.stderr).toBe(0);
    put("decisions.json", queue);
    const edited = run("looks", "edit", "L-T1", "--what", "It reads once.");
    expect(edited.status).toBe(1);
    expect(edited.stderr).toContain("core/next.mjs:20-25,30");
    expect(json("decisions.json").look[0].what).toBe(what);
    expect(run("looks", "edit", "L-T1", "--title", "Permissions, read once").status).toBe(0);
    // alone, its Good merges it; once answered its words stay
    put("decisions-answers.json", { "L-T1": "Good" });
    const merged = run("merge", "t1-card", "L-T1", "--check");
    expect(merged.status, merged.stderr).toBe(0);
    expect(run("looks", "edit", "L-T1", "--title", "Other words").stderr).toContain("answered already");
    const alone = json("decisions.json");
    // paired with a question, only the question's answer approves
    put("decisions.json", { decide: [onBoard({ q: named, head: head().slice(0, 10) })], look: [{ ...json("decisions.json").look[0], for: "D-T1m" }] });
    put("decisions-answers.json", { "L-T1": "Good", "D-T1m": "Hold" });
    expect(check().stderr).toContain("doesn't approve the merge");
    put("decisions-answers.json", { "L-T1": "Good", "D-T1m": LISTED });
    expect(() => checkIn("t1-card")).not.toThrow();
    // the branch and its commit may be on the look alone
    const pairQ = json("decisions.json"), { branch: _b, head: _h, ...bare } = pairQ.decide[0];
    put("decisions.json", { ...pairQ, decide: [bare] });
    expect(() => checkIn("t1-card")).not.toThrow();
    put("decisions.json", pairQ);
    // another branch's look adds nothing to it
    const q = json("decisions.json");
    put("decisions.json", { decide: [{ ...q.decide[0], q: "It passed review." }], look: [{ ...q.look[0], what: named, branch: "other" }] });
    expect(() => checkIn("t1-card")).toThrow("no answer from the designer");
    // its Good still stands once it is retaken after a reviewed fix that leaves the same point open
    put("decisions.json", alone);
    put("decisions-answers.json", { "L-T1": "Good" });
    commit({ "core/permission.mjs": lines(40, [10, 11, 12, 13]) }, "T1 fix");
    expect(reviewed(finding(1, "`core/next.mjs:20–25, 30`"), "disputed", "Still main's code.").status).toBe(0);
    expect(run("reviewed", "t1-card", head()).status).toBe(0);
    const soon = new Date(Date.now() + 5000);
    fs.writeFileSync(data("b.png"), "b.png"); fs.utimesSync(data("b.png"), soon, soon);
    const retaken = run("looks", "add", "{}", "--capture", data("b.png"), "--retake", "L-T1");
    expect(retaken.status, retaken.stderr).toBe(0);
    expect(json("decisions.json").look[0].verifiedAt).toBe(head().slice(0, 10));
    expect(() => checkIn("t1-card", "L-T1")).not.toThrow();
    // a question beside it that lists nothing can't merge on the look's answer
    const good = json("decisions.json");
    put("decisions.json", { ...good, decide: [onBoard({ q: "It passed review." })] });
    expect(() => checkIn("t1-card")).toThrow("no answer from the designer");
    // and one paired with an answered question can be retaken
    put("decisions.json", pairQ);
    put("decisions-answers.json", { "L-T1": "Good", "D-T1m": LISTED });
    const again = run("looks", "add", "{}", "--capture", data("b.png"), "--retake", "L-T1");
    expect(again.status, again.stderr).toBe(0);
    expect(() => checkIn("t1-card")).not.toThrow();
  });

  it("asks only about the change's own findings when a report has both, and still lists the others", () => {
    const r = reviewed(finding(1, "`core/permission.mjs:12`") + finding(2, "`core/next.mjs:5`"), "disputed", "--rec", "fix", "Finding 1 can't happen.");
    expect(r.status, r.stderr).toBe(0);
    const [q] = questions();
    expect(q.q).toContain("Finding 1 is in this change");
    expect(q.q).not.toContain("Finding 2");
    put("decisions-answers.json", { [q.id]: "Dismiss the finding" });
    expect(ask().stderr).toContain("core/next.mjs:5");
  });
});

it("a confirmed finding still blocks, inside the change or out", () => {
  expect(reviewed(finding(1, "`core/next.mjs:20`"), "confirmed", "Real.").status).toBe(0);
  expect(ask({ q: "Left: core/next.mjs:20.", options: [LISTED, "Hold"], rec: LISTED }).stderr).toContain("confirmed unfixed");
  put("decisions.json", { decide: [{ ...decide(), head: head() }] });
  put("decisions-answers.json", { "D-T1m": "Merge" });
  expect(check().stderr).toContain("confirmed unfixed");
});

describe("which commit the change is compared with", () => {
  const sort = (text: string) => sortFindings(text, { cwd: repo, branch: "t1-card", head: head(), base: git("merge-base", "main", "t1-card") });
  const report = finding(1, "`core/permission.mjs:9–12`, `core/tool-guard.mjs:3`") + finding(2, "`core/permission.mjs:20–22,38`")
    + finding(3, "`core/next.mjs:5–8,30–33`") + finding(4, "`core/next.mjs:15–35`");
  /** T869's shape: the card stacked on another's unmerged work in core/next.mjs. */
  function stack() {
    git("checkout", "-qB", "t0-base", "main");
    const base = commit({ "core/next.mjs": lines(40, [6, 31, 32]) }, "T0 work");
    git("checkout", "-qB", "t1-card");
    commit({ "core/permission.mjs": lines(40, [10, 21]) }, "T1 work");
    git("config", "branch.t1-card.ringmasterBase", "t0-base");
    return base;
  }

  it("the unmerged branch it is stacked on: that card's code is outside (T869)", () => {
    const base = stack();
    const s = sort(report);
    expect(s.base).toEqual({ commit: base, name: "t0-base" });
    expect(s.inside.map(f => f.name)).toEqual(["Finding 1", "Finding 2"]);
    expect(s.outside.map(f => f.name)).toEqual(["Finding 3", "Finding 4"]);
    expect(s.outside[0].at).toEqual(["core/next.mjs:5-8,30-33"]);
  });

  it("is printed in the question and beside the points left out of it", () => {
    const base = stack().slice(0, 8);
    git("branch", "-m", "t0-base", "t0-tool-guard");
    git("config", "branch.t1-card.ringmasterBase", "t0-tool-guard");
    const r = reviewed(report, "disputed", "--rec", "fix", "The reviewers disagree.");
    expect(r.status, r.stderr).toBe(0);
    expect(questions()[0].q).toContain(`Finding 1 and Finding 2 are in this change (compared with T0 at ${base}, which it builds on).`);
    expect(r.stdout).toContain(`Outside this change (compared with T0 at ${base}, which it builds on), so not in that question: Finding 3 at core/next.mjs:5-8,30-33; Finding 4 at core/next.mjs:15-35.`);
  });

  it("the newest head of that branch it holds, when it merged a newer one in", () => {
    stack();
    git("checkout", "-q", "t0-base");
    const newer = commit({ "core/tool-guard.mjs": lines(40, [3]) }, "T0 fix");
    git("checkout", "-q", "t1-card");
    git("merge", "-q", "--no-ff", "-m", "take T0's fix", "t0-base");
    // the base moves on without the card
    git("checkout", "-q", "t0-base");
    commit({ "core/next.mjs": lines(40, [6, 7, 31, 32]) }, "T0 more");
    git("checkout", "-q", "t1-card");
    const s = sort(finding(1, "`core/tool-guard.mjs:3`"));
    expect(s.base.commit).toBe(newer);
    expect(s.outside).toHaveLength(1);
  });

  it("a base rewritten since holds the merge: the code left out of the question would come in unapproved", () => {
    stack();
    expect(reviewed(finding(1, "`core/next.mjs:6`"), "disputed", "T0's own.").status).toBe(0);
    put("decisions.json", { decide: [onBoard({ q: "Left to T0: core/next.mjs:6." })], look: [] });
    put("decisions-answers.json", { "D-T1m": LISTED });
    expect(() => checkIn("t1-card")).not.toThrow();
    // asked before the dispute was recorded, at the same commit
    const q = json("decisions.json");
    put("decisions.json", { ...q, decide: [onBoard({ q: q.decide[0].q, asked: "2026-01-01T00:00:00.000Z" })] });
    expect(() => checkIn("t1-card")).toThrow("no answer from the designer");
    // asked at a commit this one doesn't build on
    const at = git("commit-tree", "-m", "elsewhere", "HEAD^{tree}");
    put("decisions.json", { ...q, decide: [{ ...q.decide[0], head: at }] });
    expect(() => checkIn("t1-card")).toThrow("no answer from the designer");
    put("decisions.json", q);
    // no longer stacked on it: nothing would make T0's code wait for its own approval
    git("config", "--unset", "branch.t1-card.ringmasterBase");
    expect(() => checkIn("t1-card")).toThrow("now brings in");
    git("config", "branch.t1-card.ringmasterBase", "t0-base");
    git("checkout", "-qB", "t0-base", "main");
    commit({ "core/tool-guard.mjs": lines(40, [3]) }, "T0 again, without it");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "land T0", "t0-base");
    git("checkout", "-q", "t1-card");
    expect(() => checkIn("t1-card")).toThrow("now brings in");
  });

  it("a landed base lets the merge through, its code still outside", () => {
    stack();
    expect(reviewed(finding(1, "`core/next.mjs:6`"), "disputed", "T0's own.").status).toBe(0);
    put("decisions.json", { decide: [onBoard({ q: "Left to T0: core/next.mjs:6." })], look: [] });
    put("decisions-answers.json", { "D-T1m": LISTED });
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "land T0", "t0-base");
    git("checkout", "-q", "t1-card");
    expect(() => checkIn("t1-card")).not.toThrow();
  });

  it("the review's own base once that branch has landed", () => {
    const base = stack();
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "land T0", "t0-base");
    git("checkout", "-q", "t1-card");
    const s = sort(report);
    expect(s.base).toEqual({ commit: base, name: "main" });
    expect(s.outside.map(f => f.name)).toEqual(["Finding 3", "Finding 4"]);
  });

  it("the review's own base when the recorded one is gone, or is the card itself", () => {
    stack();
    for (const name of ["no-such-branch", "t1-card"]) {
      git("config", "branch.t1-card.ringmasterBase", name);
      expect(sort(report).base).toEqual({ commit: git("rev-parse", "main"), name: "main" });
      expect(sort(report).inside).toHaveLength(4);
    }
  });
});

describe("reading a finding's location", () => {
  const sort = (at: string) => {
    const s = sortFindings(finding(1, at), { cwd: repo, branch: "t1-card", head: head(), base: git("rev-parse", "main") });
    return s.outside.length ? "outside" : "inside";
  };

  it("reads every form the saved reports use", () => {
    const at = (l: string) => findingsIn(`# Finding 1\n\n${l}\n`)[0].refs?.map(r => r.at);
    expect(at("**Location** `core/a.mjs:96–115, 149–155`")).toEqual(["core/a.mjs:96-115,149-155"]);
    expect(at("**Location:** `core/a.mjs:1,5-7`, `core/b/c.mjs:9`")).toEqual(["core/a.mjs:1,5-7", "core/b/c.mjs:9"]);
    expect(at("**Location** — `core/a.mjs:1` (`presses`)")).toEqual(["core/a.mjs:1"]);
    expect(at("**Location:** `core/a.mjs:1`, interacting with `core/b.mjs:2`")).toEqual(["core/a.mjs:1", "core/b.mjs:2"]);
    expect(at("**Location** `core/a.mjs:1`, `core/reviewed.mjs` (`fullHead`)")).toEqual(["core/a.mjs:1", "core/reviewed.mjs"]);
    expect(findingsIn("# Vuln 1: Sandbox escape via a hook: `core/a.mjs:554`\n\n* Severity: High\n")[0]).toMatchObject({ name: "Vuln 1", refs: [{ at: "core/a.mjs:554" }] });
    expect(at("**Location** `core/a.mjs:306–327` — `presses()` and `stateOf()`")).toEqual(["core/a.mjs:306-327"]);
    // every heading the count sees starts a finding, with or without a space
    expect(findingsIn("# Finding 1\n\n**Location:** `core/a.mjs:1`\n#Finding 2: `core/b.mjs:2`\n").map(f => f.refs?.map(r => r.at))).toEqual([["core/a.mjs:1"], ["core/b.mjs:2"]]);
    // one under another title is a finding when it names a place
    expect(findingsIn("# T1 review\n\nBranch x.\n\n# 1. Race in `core/b.mjs:2`\n\nBad.\n\n# Finding 1\n\n**Location:** `core/a.mjs:1`\n\n# Summary\n\nTwo.\n").map(f => [f.name, f.refs?.map(r => r.at)])).toEqual([["1. Race in `core/b.mjs:2`", ["core/b.mjs:2"]], ["Finding 1", ["core/a.mjs:1"]]]);
    expect(findingsIn("# Finding 1: `core/a.mjs:5` and 10\n\nBad.\n")[0].refs).toBeNull();
    expect(findingsIn("# Finding 1: `core/a.mjs:5`; 10\n\nBad.\n")[0].refs).toBeNull();
    expect(findingsIn("# Finding 1: `core/a.mjs:5`\n\nBad.\n\n# Missing check\n\nLocation: core/b.mjs\n").map(f => f.refs?.map(r => r.at))).toEqual([["core/a.mjs:5"], ["core/b.mjs"]]);
    // a Location under a heading as high as its finding's can't be tied to it
    expect(findingsIn("# Finding 1: core/a.mjs:5\n\nBad.\n\n# Location\n\ncore/b.mjs:9\n").map(f => f.refs?.length)).toEqual([1, undefined]);
    // a range with a colon after it is read whole, and a place in a lower heading counts
    expect(findingsIn("# Finding 1: core/a.mjs:5-12: no check\n\nBad.\n\n## 2. Defect in core/b.mjs:10\n\nBad.\n")[0].refs?.map(r => r.at)).toEqual(["core/a.mjs:5-12", "core/b.mjs:10"]);
    // a heading's place counts beside the Location's
    expect(findingsIn("# Finding 1: `core/a.mjs:5` trusts it\n\n**Location:** `core/b.mjs:2`\n")[0].refs?.map(r => r.at)).toEqual(["core/a.mjs:5", "core/b.mjs:2"]);
    expect(findingsIn("# Finding 1: core/a.mjs and/or `core/b.mjs:5`\n\n**Location:** `core/c.mjs:2`\n")[0].refs?.map(r => r.at)).toEqual(["core/b.mjs:5", "core/a.mjs", "core/c.mjs:2"]);
    // wrapped, or as a list, up to the next label
    expect(at("**Location:** `core/a.mjs:1`,\n`core/b.mjs:2`\n**Impact:** `core/c.mjs:3`")).toEqual(["core/a.mjs:1", "core/b.mjs:2"]);
    expect(at("**Location**\n- `core/a.mjs:1`\n- `core/b.mjs:2`\n\n**Impact** x")).toEqual(["core/a.mjs:1", "core/b.mjs:2"]);
    // a bold entry is no label, and a list goes on past a blank line
    expect(at("**Location:**\n- `core/a.mjs:1`\n- **core/b.mjs:2**\n\n- `core/c.mjs:3`\n\n**Impact:** x")).toEqual(["core/a.mjs:1", "core/b.mjs:2", "core/c.mjs:3"]);
    // under a heading of its own; one with nothing under it can't be read, whatever the finding's heading names
    expect(at("### Location\n\n`core/a.mjs:1`\n\n### Impact\n\n`core/c.mjs:3`")).toEqual(["core/a.mjs:1"]);
    expect(findingsIn("# Finding 1: `core/a.mjs:5`\n\n### Location\n\n### Impact\n\nBad.\n")[0].refs).toBeNull();
    expect(findingsIn("## Scope\n\n**Location:** `core/a.mjs:1`\n")).toEqual([]);
    // what comes before the first finding counts when it names a place
    expect(findingsIn("## Also wrong\n\n**Location:** `core/b.mjs:2`\n\n# Finding 1\n\n**Location:** `core/a.mjs:1`\n").map(f => f.refs?.map(r => r.at))).toEqual([["core/b.mjs:2"], ["core/a.mjs:1"]]);
    expect(at("**Location** `core/a.mjs:1`\n\n**Impact — High.** `core/b.mjs:2` breaks.")).toEqual(["core/a.mjs:1"]);
    // an unfamiliar bold word doesn't end the list
    for (const also of ["- **Also** core/b.mjs:2", "\n**Also:** core/b.mjs:2", "\ncore/b.mjs:2"]) expect(at(`**Location:**\n- core/a.mjs:1\n${also}\n\n**Impact:** x`), also).toEqual(["core/a.mjs:1", "core/b.mjs:2"]);
  });

  it("counts one it can't read as the change's own", () => {
    for (const at of ["the permission code", "`core/next.mjs:20`, `heredocs()` at lines 839–855", "`core/gone.mjs:3`", "`core/next.mjs:400`", "`core/next.mjs:20`, `core/`", "`core/next.mjs:20`, `Makefile`", "`core/next.mjs:20` and the permission code", ""]) expect(sort(at), at).toBe("inside");
    expect(sortFindings("Something is wrong.", { cwd: repo, branch: "t1-card", head: head(), base: git("rev-parse", "main") }).outside).toEqual([]);
  });

  it("counts one that names a file the change touches anywhere in its text, beside places that are not", () => {
    commit({ Makefile: "all:\n", "package.json": "{}\n", "core/ask.mjs": lines(5) }, "root files");
    const of = (text: string) => { const s = sortFindings(text, { cwd: repo, branch: "t1-card", head: head(), base: git("rev-parse", "main") }); return s.outside.length ? "outside" : "inside"; };
    // a root file in the heading
    for (const root of ["Makefile", "`package.json`"]) expect(of(`# Finding 1: core/next.mjs:20 and ${root}\n\nBad.\n`), root).toBe("inside");
    // a sentence after a blank line, an aside, another field, the end of a path
    const at = "**Location:** `core/next.mjs:20`";
    for (const more of ["\n\nAlso core/permission.mjs, the whole file.", " (also the whole Makefile)", "\n\n**Impact:** It reaches `./core/permission.mjs`.", "\n\n**Impact:** permission.mjs trusts it."]) expect(of(`# Finding 1\n\n${at}${more}\n`), more).toBe("inside");
    // a file the change leaves alone, a longer name, a place already read
    for (const more of ["core/tool-guard.mjs trusts it.", "old/permission.mjs and Makefile.bak and permission.mjs.bak trust it.", "core/next.mjs trusts it."]) expect(of(`# Finding 1\n\n${at}\n\n**Impact:** ${more}\n`), more).toBe("outside");
    expect(of("# Finding 1\n\n**Location:** `core/permission.mjs:13–40`\n\n**Impact:** core/permission.mjs is read twice.\n")).toBe("outside");
  });

  const of = (text: string) => { const s = sortFindings(text, { cwd: repo, branch: "t1-card", head: head(), base: git("rev-parse", "main") }); return { inside: s.inside.map(f => f.name), outside: s.outside.map(f => f.name) }; };

  it("counts a section that is no finding but names a file the change touches", () => {
    const one = finding(1, "`core/next.mjs:20`");
    expect(of(`${one}\n# Unchecked fallback\n\ncore/permission.mjs skips it.\n`)).toEqual({ inside: ["Unchecked fallback"], outside: ["Finding 1"] });
    expect(of(`permission.mjs skips it.\n\n${one}`)).toEqual({ inside: ["The review's opening"], outside: ["Finding 1"] });
    // one that names none, or a file the change leaves alone, is no finding
    expect(of(`${one}\n# Summary\n\nOne finding, in core/tool-guard.mjs.\n`)).toEqual({ inside: [], outside: ["Finding 1"] });
  });

  it("doesn't split a finding at a # line in a code block", () => {
    for (const [open, close] of [["```sh", "```"], ["~~~", "~~~~"], ["  ````", "  ````"]]) {
      const text = `# Finding 1\n\n${open}\n# Run it\nnode x\n${close}\n\n**Location:** \`core/next.mjs:20\`\n`;
      expect(findingsIn(text).map(f => [f.name, f.refs?.map(r => r.at)]), open).toEqual([["Finding 1", ["core/next.mjs:20"]]]);
      expect(of(text), open).toEqual({ inside: [], outside: ["Finding 1"] });
    }
    // what follows the block is still its finding's
    expect(of("# Finding 1\n\n**Location:** `core/next.mjs:20`\n\n```\n# Run it\n```\n\nThen core/permission.mjs trusts it.\n")).toEqual({ inside: ["Finding 1"], outside: [] });
    // a longer fence holds a shorter one; one never closed hides no finding after it
    expect(findingsIn("# Finding 1\n\n````\n```\n# a\n```\n# b\n````\n\n# Finding 2\n").map(f => f.name)).toEqual(["Finding 1", "Finding 2"]);
    expect(findingsIn("# Finding 1\n\n```\nnode x\n\n# Finding 2\n").map(f => f.name)).toEqual(["Finding 1", "Finding 2"]);
  });

  it("counts one whose text cites changed lines, whatever its Location says", () => {
    const at = "# Finding 1\n\n**Location:** `core/permission.mjs:20–25`\n\n**Impact:** ";
    for (const more of ["It trusts `core/permission.mjs:11`.", "See permission.mjs:9–10, 30.", "See ./core/permission.mjs:5,12.", "See core/permission.mjs:11:4.", "x\n\n```\n# core/permission.mjs:11\n```"]) expect(of(at + more + "\n"), more).toEqual({ inside: ["Finding 1"], outside: [] });
    for (const more of ["It trusts `core/permission.mjs:30`.", "See core/next.mjs:11 and other/permission.mjs:11."]) expect(of(at + more + "\n"), more).toEqual({ inside: [], outside: ["Finding 1"] });
  });

  it("counts removed lines, removed files and a file named with no lines", () => {
    expect(sort("`core/next.mjs`")).toBe("outside");
    expect(sort("`core/permission.mjs`")).toBe("inside");
    expect(sort("`core/permission.mjs:13–40`")).toBe("outside");
    const cut = lines(40).split("\n").filter((_, i) => i !== 19).join("\n");
    commit({ "core/next.mjs": cut }, "a line removed");
    expect(sort("`core/next.mjs:19`")).toBe("inside");
    expect(sort("`core/next.mjs:20`")).toBe("inside");
    expect(sort("`core/next.mjs:21–30`")).toBe("outside");
    git("rm", "-q", "core/tool-guard.mjs"); git("commit", "-qm", "gone");
    expect(sort("`core/tool-guard.mjs:3`")).toBe("inside");
  });
});

it("outsideRefusal takes a list over two items: a decide and its look", () => {
  const points = [{ name: "Finding 1", at: ["core/a.mjs:1-2"] }, { name: "Finding 2", at: ["core/b.mjs:9"] }];
  const d = { q: "core/a.mjs:1–2", options: [LISTED, "Hold"], rec: LISTED };
  expect(outsideRefusal(points, { decide: d })).toContain("core/b.mjs:9");
  expect(outsideRefusal(points, { decide: d })).not.toContain("core/a.mjs:1-2");
  expect(outsideRefusal(points, { decide: d, look: { what: "core/b.mjs:9" } })).toBe("");
  // the whole place, not the start of a longer one
  for (const near of ["core/b.mjs:9-12", "core/b.mjs:9, 11", "core/b.mjs:90", "lib/core/b.mjs:9"]) expect(outsideRefusal(points, { decide: { ...d, title: near } }), near).toContain("core/b.mjs:9");
  for (const near of ["core/b.mjs:9, core/c.mjs:1", "core/b.mjs:9 - as on main", "(core/b.mjs:9)."]) expect(outsideRefusal(points, { decide: { ...d, title: near } }), near).toBe("");
  const whole = [{ name: "Finding 1", at: ["core/guard.mjs"] }];
  expect(outsideRefusal(whole, { decide: { ...d, q: "core/guard.mjs.bak" } })).not.toBe("");
  expect(outsideRefusal(whole, { decide: { ...d, q: "Left: core/guard.mjs." } })).toBe("");
  // a link shows its words, not its address
  expect(outsideRefusal(points, { decide: { ...d, title: "[details](https://example.org/#core/b.mjs:9)" } })).toContain("core/b.mjs:9");
  expect(outsideRefusal(points, { decide: { ...d, q: d.q + "\n```core/b.mjs:9\nx\n```" } })).toContain("core/b.mjs:9");
  expect(outsideRefusal(points, { decide: { ...d, title: "[core/b.mjs:9](https://example.org/)" } })).toBe("");
  // only what the board shows counts: a question's "what" and a look's "q" don't
  expect(outsideRefusal(points, { decide: { ...d, what: "core/b.mjs:9" } })).toContain("core/b.mjs:9");
  expect(outsideRefusal(points, { look: { what: "Reads once.", q: d.q + " core/b.mjs:9", rec: LISTED } })).toContain("core/a.mjs:1-2");
  expect(outsideRefusal([], {})).toBe("");
});
