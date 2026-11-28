// T187: what a member in progress waits on (core/board/waiting.mjs), as the server reads it into the state
// (core/board/state.mjs): a blocker, a question (the PM's, then the designer's), you (a permission prompt, or an
// unanswered item naming its code), another project (a park --on), another card (a stacked branch), the PC (a heavy
// job), a plain park; and each blocking one's alert key.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { waitKey, waitOf, waitsOf } from "../core/board/waiting.mjs";
import { openItems, stackedBranches, stacksFor } from "../core/board/state.mjs";

const NOW = Date.parse("2026-11-25T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const person = { who: "eng4", now: "T187: the waiting box" };

describe("one member's wait", () => {
  it("nothing without a now, or once it's done (waiting on review)", () => {
    expect(waitOf({ person: { who: "eng4" }, now: NOW })).toBeNull();
    expect(waitOf({ person, line: { kind: "done", text: "x", at: ago(1) }, w: { busy: true, job: "tests running on the PC" }, now: NOW })).toBeNull();
    expect(waitOf({ person, line: { kind: "progress", text: "T187 step 1", at: ago(1) }, now: NOW })).toBeNull();
  });
  it("a blocker, its words without report.sh's path lead", () => {
    expect(waitOf({ person, line: { kind: "blocked", text: "/home/x/eng4: the push channel can't carry a key", at: ago(3) }, now: NOW }))
      .toEqual({ kind: "blocked", text: "the push channel can't carry a key", at: ago(3) });
  });
  it("a question: the PM's for 15 minutes, then yours", () => {
    expect(waitOf({ person, line: { kind: "question", text: "which port?", at: ago(5) }, now: NOW })).toMatchObject({ kind: "question", to: "the PM", text: "which port?" });
    expect(waitOf({ person, line: { kind: "question", text: "which port?", at: ago(20) }, now: NOW })).toMatchObject({ kind: "question", to: "you" });
  });
  it("you: at a permission prompt, or an unanswered item naming one of its codes (the first, and how many more)", () => {
    expect(waitOf({ person, w: { state: "at a prompt" }, now: NOW })).toEqual({ kind: "you", text: "A permission prompt in its window" });
    const open = [{ kind: "Decide", id: "D9", title: "Unrelated" }, { kind: "Look", id: "L-T187", title: "The box" }, { kind: "Run", id: "R2", what: "Restart the board", branch: "feature/t187-waiting-box" }];
    expect(waitOf({ person, codes: ["T187"], open, now: NOW })).toEqual({ kind: "you", id: "L-T187", item: "Look:L-T187", text: "Look L-T187: The box (and 1 more)" });
    expect(waitOf({ person, codes: ["T188"], open, now: NOW })).toBeNull();
  });
  it("you, on an item: its alerts' key for the dialog's Silence; a decide paired with a look repeats as the look", () => {
    const decide = { kind: "Decide", id: "D12", title: "Which port", branch: "feature/t187-waiting-box" };
    expect(waitOf({ person, codes: ["T187"], open: [decide], now: NOW })!.item).toBe("Decide:D12");
    expect(waitOf({ person, codes: ["T187"], open: [decide, { kind: "Look", id: "L9", for: "D12", what: "x" }], now: NOW })!.item).toBe("Look:L9");
  });
  it("another project: a park --on names it, its why the text", () => {
    expect(waitOf({ person: { ...person, park: "needs the Drawer (L-T80)", parkOn: "levain" }, now: NOW })).toEqual({ kind: "project", project: "levain", text: "needs the Drawer (L-T80)" });
  });
  it("another card: stacked on a branch not yet merged", () => {
    expect(waitOf({ person, stacked: { base: "feature/t184-usage", card: "T184" }, now: NOW })).toEqual({ kind: "card", branch: "feature/t184-usage", card: "T184", text: "Stacked on feature/t184-usage: merges after it" });
  });
  it("the PC: a heavy job waiting or running, in the watchdog's words; the laptop's says so", () => {
    expect(waitOf({ person, w: { busy: true, job: "waiting for the PC" }, now: NOW })).toEqual({ kind: "pc", to: "the PC", text: "Waiting for the PC" });
    expect(waitOf({ person, w: { busy: true, job: "bench running on the laptop" }, now: NOW })).toMatchObject({ kind: "pc", to: "the laptop" });
    expect(waitOf({ person, w: { busy: true }, now: NOW })).toBeNull();
    // a job whose link to the PC dropped (T284): not busy, but the box says so for the PM
    expect(waitOf({ person, w: { state: "silent", lost: true, job: "lost the PC after 41 min" }, now: NOW })).toEqual({ kind: "pc", to: "the PC", text: "Lost the PC after 41 min" });
  });
  it("a plain park: its reason", () => {
    expect(waitOf({ person: { ...person, park: "held until T50 merges" }, now: NOW })).toEqual({ kind: "parked", text: "held until T50 merges" });
  });
  it("the first that holds wins: blocker, question, you, project, card, PC, park", () => {
    const all = { person: { ...person, park: "p", parkOn: "levain" }, w: { busy: true, job: "waiting for the PC" }, stacked: { base: "b" }, codes: ["T187"], open: [{ kind: "Decide", id: "D-T187", title: "x" }], now: NOW };
    expect(waitOf({ ...all, line: { kind: "blocked", text: "b", at: ago(1) } })!.kind).toBe("blocked");
    expect(waitOf({ ...all, line: { kind: "question", text: "q", at: ago(1) } })!.kind).toBe("question");
    expect(waitOf(all)!.kind).toBe("you");
    expect(waitOf({ ...all, open: [] })!.kind).toBe("project");
    expect(waitOf({ ...all, open: [], person: { ...person, park: "p" } })!.kind).toBe("card");
    expect(waitOf({ ...all, open: [], person, stacked: null })!.kind).toBe("pc");
  });
});

describe("alert keys", () => {
  it("a blocker and a question that's yours by their time, a project park by the project; nothing else blocks", () => {
    expect(waitKey("eng4 (box)", { kind: "blocked", text: "", at: "t1" })).toBe("blocked:eng4:t1");
    expect(waitKey("eng4", { kind: "question", text: "", at: "t2", to: "you" })).toBe("question:eng4:t2");
    expect(waitKey("eng4", { kind: "question", text: "", at: "t2", to: "the PM" })).toBe("");
    expect(waitKey("eng4", { kind: "project", text: "", project: "levain" })).toBe("project:eng4:levain");
    for (const kind of ["you", "card", "pc", "parked"]) expect(waitKey("eng4", { kind, text: "" })).toBe("");
    expect(waitKey("eng4", null)).toBe("");
  });
});

describe("every member's wait", () => {
  it("by name, the PM left out, those waiting on nothing left out, a blocking one with its key", () => {
    const people = [{ who: "PM", now: "x" }, { who: "eng1 (ui)", now: "T1: a" }, { who: "eng2", now: "T2: b" }, { who: "eng3", now: "T3: c", park: "x", parkOn: "levain" }];
    const w = waitsOf(people, { inbox: { eng1: { kind: "blocked", text: "stuck", at: "t" } }, watch: { people: { eng2: { state: "active" } } }, now: NOW });
    expect(w).toEqual({
      eng1: { kind: "blocked", text: "stuck", at: "t", key: "blocked:eng1:t" },
      eng3: { kind: "project", project: "levain", text: "x", key: "project:eng3:levain" },
    });
  });
});

describe("the state's inputs", () => {
  it("open items: unanswered decides, looks and runs, each with its kind", () => {
    const q = { decide: [{ id: "D1" }, { id: "D2" }], look: [{ id: "L1" }], run: [{ id: "R1" }, null] };
    expect(openItems(q, { D2: "yes" }).map((x: any) => `${x.kind}:${x.id}`)).toEqual(["Decide:D1", "Look:L1", "Run:R1"]);
  });
  it("a stacked member's card: the code of the member on its base's branch, else the branch's own", () => {
    const watch = { people: { eng2: { branch: "feature/t184-usage" }, eng4: { branch: "feature/t187-box" }, eng5: { branch: "feature/t190-x" } } };
    expect(stacksFor({ "feature/t187-box": "feature/t184-usage", "feature/t190-x": "feature/t160-gone" }, watch, { eng2: ["T184b"] }))
      .toEqual({ eng4: { base: "feature/t184-usage", card: "T184b" }, eng5: { base: "feature/t160-gone", card: "T160" } });
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "waiting-git-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  it("stacked branches: those whose base (in git config) isn't in main yet", () => {
    const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "a");
    git("branch", "feature/t1-base");
    git("checkout", "-q", "feature/t1-base");
    git("commit", "-q", "--allow-empty", "-m", "b");
    git("checkout", "-q", "main");
    git("config", "branch.feature/t2-Top.ringmasterBase", "feature/t1-base");
    git("config", "branch.feature/t3-old.ringmasterBase", "main");
    git("config", "branch.feature/t4-x.ringmasterBase", "feature/deleted");
    expect(stackedBranches(dir, 1)).toEqual({ "feature/t2-Top": "feature/t1-base" });
    // cached for a minute
    git("merge", "-q", "--no-edit", "feature/t1-base");
    expect(stackedBranches(dir, 2)).toEqual({ "feature/t2-Top": "feature/t1-base" });
    expect(stackedBranches(dir, 70_000)).toEqual({});
  });
});
