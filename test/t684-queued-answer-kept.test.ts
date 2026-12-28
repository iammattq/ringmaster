// T684 (D-queueclear): a card in the landing queue keeps the answer it waits on. (A) `ringmaster answer` refuses to clear
// a queued card's decide, its look alone, or the look paired to its decide: the landing clears them when the card lands.
// (B) An entry from before (A), whose decide or look the PM cleared, still lands in the queue's own runs (--check,
// --landed) when the metrics log holds that clear, approving, since the card joined; at the head that clear logged.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, state, env, PM, data, write, read, config, git } from "./helpers/harness";
import { heldItem } from "../core/merge.mjs";

const BRANCH = "feature/t50-dock";
const QUEUED = new Date(Date.now() - 60_000).toISOString();
const run = (script: string, args: string[], extra: Record<string, string> = {}) => {
  const r = spawnSync("node", [`${CORE}/${script}`, ...args], { env: env({ RINGMASTER_MERGE_NO_SYNC: "1", ...extra }), encoding: "utf8", cwd: repo });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
};
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
/** The metrics log's line for `ringmaster answer` clearing `id` (core/answer.mjs), at `when` (now unless given). */
const answered = (id: string, approved: boolean, head?: string, when = new Date().toISOString()) => fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at: when, kind: "answered", id, answered: when, cleared: when, merge: true, branch: BRANCH, approved, ...(head ? { head } : {}) }) + "\n");
/** The card's landing entry, as heldArgs writes it. */
const hold = (id: string, args: string[], answers: Record<string, string>, extra: Record<string, unknown> = {}) =>
  write(`${state}/held-merges.json`, [{ branch: BRANCH, id, args, answers, codes: ["T50"], on: "main", at: QUEUED, q: "abcd1234", ...extra }]);
const head = (ref = BRANCH) => git("rev-parse", "--short=10", ref).trim();

beforeEach(() => {
  config({ landing: true });
  git("init", "-q", "-b", "main");
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  git("add", ".gitignore"); git("commit", "-qm", "init");
  git("checkout", "-qb", BRANCH);
  fs.writeFileSync(repo + "/dock.txt", "dock\n");
  git("add", "dock.txt"); git("commit", "-qm", "T50 step 1: the dock");
  git("checkout", "-q", "main");
  fs.mkdirSync(data("metrics"), { recursive: true });
  fs.writeFileSync(data("metrics/events.jsonl"), "");
});

describe("(A) ringmaster answer refuses a queued card's items", () => {
  const DECIDE = { id: "D-T50m", title: "Merge the dock (T50)?", kind: "feature", branch: BRANCH, head: "abcdef1234" };
  const before = () => ({ q: read(data("decisions.json")), a: read(data("decisions-answers.json")) });

  it("its decide: exit non-zero, names the card and the landing queue, clears nothing", () => {
    write(data("decisions.json"), { decide: [DECIDE], look: [], run: [] });
    write(data("decisions-answers.json"), { "D-T50m": "Merge" });
    hold("D-T50m", [BRANCH, "D-T50m", "--expect", "Merge"], { "D-T50m": "Merge" });
    const was = before();
    const r = run("answer.mjs", ["D-T50m"], PM);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`D-T50m is T50's approval in the landing queue (${BRANCH}): the landing queue clears it when the card lands`);
    expect(r.err).toContain("Nothing was cleared");
    expect(before()).toEqual(was);
    expect(events()).toEqual([]);
  });

  it("the look paired to its decide, even when the entry has no --look-expect", () => {
    write(data("decisions.json"), { decide: [DECIDE], look: [{ id: "L-T50", for: "D-T50m", what: "open it", branch: BRANCH, verifiedAt: "abcdef1234" }], run: [] });
    write(data("decisions-answers.json"), { "D-T50m": "Merge", "L-T50": "Good" });
    hold("D-T50m", [BRANCH, "D-T50m", "--expect", "Merge"], { "D-T50m": "Merge" });
    const was = before();
    const r = run("answer.mjs", ["L-T50"], PM);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("L-T50 is T50's approval in the landing queue");
    expect(before()).toEqual(was);
  });

  it("a look alone that queued the card", () => {
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T50", what: "open it", branch: BRANCH, verifiedAt: "abcdef1234" }], run: [] });
    write(data("decisions-answers.json"), { "L-T50": "Good" });
    hold("L-T50", [BRANCH, "L-T50", "--expect", "Good"], { "L-T50": "Good" });
    const r = run("answer.mjs", ["L-T50"], PM);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("L-T50 is T50's approval in the landing queue");
    expect(read(data("decisions-answers.json"))).toEqual({ "L-T50": "Good" });
  });

  it("only verified landing clears a live pair, its images and park, exactly once", () => {
    const id = DECIDE.id, args = [BRANCH, id, "--feature", "--expect", "Merge", "--look-expect", "Good"];
    const answers = { [id]: "Merge", L1: "Good" };
    write(data("decisions.json"), { decide: [{ ...DECIDE, head: head() }], look: [{ id: "L1", for: id, what: "Dock", branch: BRANCH, verifiedAt: head() }], run: [] });
    write(data("decisions-answers.json"), answers);
    write(data("decisions-answer-images.json"), { L1: ["/pic.png"] });
    write(state + "/parked-answers.json", { [id]: { text: "Merge" } });
    write(data("bell.jsonl"), JSON.stringify({ v: 1, kind: "answer", id, text: "Merge", at: QUEUED }) + "\n");
    hold(id, args, answers);
    expect(run("merge.mjs", [...args, "--landed", head("main")]).code).not.toBe(0);
    expect(before().a).toEqual(answers);
    git("merge", "-q", "--no-ff", "-m", "Merge t50-dock", BRANCH);
    const landed = () => run("merge.mjs", [...args, "--landed", head("main")]);
    const r = landed();
    expect(r.code, r.err + r.out).toBe(0);
    expect(before()).toEqual({ q: { decide: [], look: [], run: [] }, a: {} });
    expect(read(data("decisions-answer-images.json"))).toEqual({});
    expect(read(state + "/parked-answers.json")).toEqual({});
    expect(fs.readFileSync(data("decided.md"), "utf8")).toContain("Good · Images: /pic.png");
    expect(landed().code).not.toBe(0);
    expect(events().find(e => e.kind === "answered" && e.id === id)?.answered).toBe(QUEUED);
    expect(events().filter(e => e.kind === "answered").map(e => [e.id, e.approved])).toEqual([["L1", true], [id, true]]);
  });

  it.each(["Merge with notes", "Hold"])("preserves a late %s and verifies recovery on the original landing commit", current => {
    const id = DECIDE.id;
    const args = [BRANCH, id, "--feature", "--expect", "Merge"];
    write(data("decisions.json"), { decide: [{ ...DECIDE, head: head() }], look: [], run: [] });
    write(data("decisions-answers.json"), { [id]: "Merge" });
    write(data("attachments/new.png"), "fixture");
    write(data("taken.json"), [{ id: "T50", text: "the dock", at: "2026-12-23T10:00:00.000Z", tier: "L" }]);
    hold(id, args, { [id]: "Merge" });
    git("merge", "-q", "--no-ff", "-m", "Merge t50-dock", BRANCH);
    const at = head("main"), original = [...args, "--landed", at];
    // merge's progress callback runs after verification and before the clear.
    const late = { kind: "answer", id, text: current, images: ["attachments/new.png"] };
    const raced = spawnSync("node", ["--input-type=module", "-e", `
      import { merge } from "${CORE}/merge.mjs";
      import { apply } from "${CORE}/board/actions.mjs";
      merge(${JSON.stringify(original)}, line => {
        if (line.startsWith("merge:")) {
          const error = apply(process.cwd(), ${JSON.stringify(late)});
          if (error) throw new Error(error);
        }
      });
    `], { env: env({ RINGMASTER_MERGE_NO_SYNC: "1" }), cwd: repo, encoding: "utf8" });
    expect(raced.status).toBe(1);
    expect(raced.stderr).toContain("changed during the merge");
    expect(raced.stderr).toContain("don't merge it again: the PM finishes this step");
    expect(read(state + "/held-merges.json")).toEqual([]);
    expect(run("merge.mjs", original).err).toContain("is now");
    const retry = [BRANCH, id, "--feature", "--expect", current, "--landed", at];
    expect(run("merge.mjs", retry, PM).err).toContain("runner's alone");
    expect(before().a).toEqual({ [id]: current });
    expect(read(data("decisions-answer-images.json"))[id]).toEqual([data("attachments/new.png")]);
    expect(events().filter(e => e.kind === "answered")).toEqual([]);
    if (current === "Hold") {
      expect(run("merge.mjs", retry).err).toContain("doesn't approve");
      expect(before().a).toEqual({ [id]: current });
      expect(run("answer.mjs", [id, "--expect", current], PM).code).toBe(0);
    } else {
      expect(run("answer.mjs", [id], PM).code).toBe(1);
      const recovered = run("merge.mjs", retry);
      expect(recovered.code, recovered.err).toBe(0);
      expect(read(data("team-status.json")).done).toHaveLength(1);
    }
    expect(head("main")).toBe(at);
    expect(before().a).toEqual({});
    expect(read(data("decisions-answer-images.json"))).toEqual({});
    expect(fs.readFileSync(data("decided.md"), "utf8")).toContain(current + " · Images: " + data("attachments/new.png"));
    expect(events().filter(e => e.kind === "answered")).toEqual([expect.objectContaining({ id, approved: current !== "Hold" })]);
  });

  it("a Hold outside the landing queue still clears", () => {
    write(data("decisions.json"), { decide: [DECIDE], look: [], run: [] });
    write(data("decisions-answers.json"), { "D-T50m": "Hold" });
    hold("D-T51m", ["feature/t51-other", "D-T51m", "--expect", "Merge"], { "D-T51m": "Merge" }, { branch: "feature/t51-other" });
    const r = run("answer.mjs", ["D-T50m"], PM);
    expect(r.code, r.err).toBe(0);
    expect(read(data("decisions.json")).decide).toEqual([]);
  });
});

describe("(B) the landing queue's runs: a queued card whose own decide or look left the queue", () => {
  const ARGS = [BRANCH, "D-T50m", "--feature", "--expect", "Merge"];
  const check = (args = ARGS) => run("merge.mjs", [...args, "--check"]);
  /** The decide's ledger line, as core/answer.mjs records it when it clears the decide. */
  const ledger = () => write(data("decided.md"), "# Decided\n\n## Dock\n- D-T50m · 2026-12-12 · Merge T50: the dock opens — Merge [rec: Merge · with]\n");
  const sha = (r: { out: string }) => JSON.parse(r.out.split("\n").pop()!);

  it("lands on the answer its entry recorded when the decide was cleared approving since the card was queued; its title from the ledger", () => {
    hold("D-T50m", ARGS, { "D-T50m": "Merge" });
    ledger();
    answered("D-T50m", true, head());
    const r = check();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain('D-T50m was cleared approving since the card was queued: the card lands on the answer its landing entry recorded ("Merge")');
    expect(sha(r).sha).toBe(git("rev-parse", BRANCH).trim());
    expect(sha(r).msg).toContain("Merge t50-dock: the dock opens (T50, D-T50m)");
  });

  it("takes the title and kind from the entry's own item (an entry written since T684), with no kind flag", () => {
    hold("D-T50m", [BRANCH, "D-T50m", "--expect", "Merge"], { "D-T50m": "Merge" }, { item: { title: "Merge T50: the dock folds", kind: "feature" } });
    answered("D-T50m", true, head());
    const r = check([BRANCH, "D-T50m", "--expect", "Merge"]);
    expect(r.code, r.err).toBe(0);
    expect(sha(r).msg).toContain("Merge t50-dock: the dock folds (T50, D-T50m)");
  });

  it("leaves the queue when the decide is gone with no answer logged (withdrawn), or only one from before the card was queued", () => {
    hold("D-T50m", ARGS, { "D-T50m": "Merge" });
    let r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("it left with no answer logged since the card was queued");
    answered("D-T50m", true, head(), new Date(Date.parse(QUEUED) - 3_600_000).toISOString());
    r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("it left with no answer logged since the card was queued");
  });

  it("leaves the queue when the decide was cleared on an answer that doesn't approve", () => {
    hold("D-T50m", ARGS, { "D-T50m": "Merge" });
    answered("D-T50m", false, head());
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('D-T50m left the queue on an answer that doesn\'t approve the merge, but the card was queued on "Merge"');
  });

  it("a look alone, cleared approving, lands", () => {
    const args = [BRANCH, "L-T50", "--feature", "--expect", "Good"];
    hold("L-T50", args, { "L-T50": "Good" }, { item: { title: "The dock (T50)" } });
    answered("L-T50", true, head());
    const r = check(args);
    expect(r.code, r.err).toBe(0);
    expect(sha(r).sha).toBe(git("rev-parse", BRANCH).trim());
  });

  it("the head is the one the clear logged, never a newer re-post's: a commit since then, with a look posted at it, is refused", () => {
    hold("D-T50m", ARGS, { "D-T50m": "Merge" });
    const approved = head();
    answered("D-T50m", true, approved);
    git("checkout", "-q", BRANCH);
    fs.writeFileSync(repo + "/dock.txt", "dock, unseen\n");
    git("commit", "-qam", "T50: a change nobody approved");
    git("checkout", "-q", "main");
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T50b", for: "D-T50m", what: "again", branch: BRANCH, verifiedAt: head() }], run: [] });
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`has moved since its head was recorded (${approved}`);
  });

  it("refuses a cleared decide whose clear logged no head (T555: its answer approves no version)", () => {
    hold("D-T50m", ARGS, { "D-T50m": "Merge" });
    answered("D-T50m", true);
    const r = check();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("has no recorded head (D339) from D-T50m");
  });

  it("outside the queue's own runs a missing decide is still refused, a logged approving clear or not", () => {
    hold("D-T50m", ARGS, { "D-T50m": "Merge" });
    answered("D-T50m", true, head());
    const r = run("merge.mjs", ARGS, PM);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`D-T50m isn't a decide (or a look without "for") on the queue`);
    expect(r.out).not.toContain("cleared approving");
  });

  it("--landed finishes it: the done line from the ledger's title, and no second clear of the gone decide", () => {
    hold("D-T50m", ARGS, { "D-T50m": "Merge" });
    ledger();
    answered("D-T50m", true, head());
    git("merge", "-q", "--no-ff", "-m", "Merge t50-dock", BRANCH);
    const r = run("merge.mjs", [...ARGS, "--landed", head("main")]);
    expect(r.code, r.err + r.out).toBe(0);
    expect(r.out).toContain("answer: D-T50m was recorded and cleared already (before the landing)");
    expect(read(data("team-status.json")).done.map((d: { text?: string } | string) => typeof d === "string" ? d : d.text).join("\n")).toContain("The dock opens (T50, D-T50m)");
    expect(read(`${state}/held-merges.json`)).toEqual([]);
  });
});

describe("(C) the landing entry keeps what the done line needs (heldItem)", () => {
  it("the item's title, kind, area and fixes, else its paired look's; null with none", () => {
    expect(heldItem({ id: "D1", title: "Merge T50: the dock", kind: "fix", area: "harness", fixes: "T49", q: "q" })).toEqual({ title: "Merge T50: the dock", kind: "fix", area: "harness", fixes: "T49" });
    expect(heldItem({ id: "D1", q: "Merge the dock?" }, { id: "L1", kind: "feature" })).toEqual({ title: "Merge the dock?", kind: "feature" });
    expect(heldItem({ id: "L1", what: "open the dock" })).toEqual({ title: "open the dock" });
    expect(heldItem({ id: "D1" })).toBeNull();
    expect(heldItem(undefined)).toBeNull();
  });
});
