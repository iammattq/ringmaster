// T435 (another project's T262 fix 3): a card held --after another is ready once every card it waits for is done (its
// member's done line, or merged or closed). `ringmaster next` shows it, the PM's Stop guard refuses (hold-ready) until
// the card is taken or held again with new words, and its take logs the minutes it waited on a started event. Run as
// the CLI and the hook run them, against a scratch project.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, PM, data, env, guard, read, repo, write } from "./helpers/harness";

function run(args: string[]) {
  const r = spawnSync("node", [`${CORE}/next.mjs`, ...args], { env: env(PM), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const refusedRules = () => events().filter(e => e.kind === "refused").map(e => e.rule);

/** T50 and T51 taken (running), T60 queued and held after `after`, `heldAt` minutes ago. */
function setup({ after = ["T50"], heldAt = 60, reason = "after T50: stacks on its board" } = {}) {
  write(data("taken.json"), [
    { id: "T50", text: "the blocker", at: ago(120), category: "feature" },
    { id: "T51", text: "the other blocker", at: ago(120), category: "feature" },
  ]);
  write(data("next.json"), [{ id: "T60", text: "after the blocker", at: ago(100), category: "feature", hold: { reason, at: ago(heldAt), after } }]);
  write(data("tasks/T60-x.md"), "# T60: x\n");
}
/** A member's inbox line, as report.sh writes it. */
function inbox(who: string, lines: Record<string, unknown>[]) {
  write(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
}
const done = (code: string, min: number, branch = `${code.toLowerCase()}-work`) => ({ at: ago(min), kind: "done", text: `${code} round 1 landed`, hash: "abc12345", branch });
const stop = () => guard({});

describe("a hold --after T50", () => {
  it("isn't ready before T50's member reports done: next shows no ready line, the guard says nothing of it", () => {
    setup();
    inbox("eng5", [{ at: ago(30), kind: "progress", text: "T50 step 1" }]);
    expect(run([]).out).not.toMatch(/ready:/);
    expect(stop()).not.toMatch(/ready/);
    expect(refusedRules()).not.toContain("hold-ready");
  });

  it("is ready after the done: next names the blocker, its time and the branch to stack on", () => {
    setup();
    inbox("eng5", [done("T50", 30, "t50-board")]);
    const out = run([]).out;
    expect(out).toMatch(/\n {3}ready: T50 done at \d\d:\d\d \(stack on t50-board\); start it stacked: ringmaster next take T60, then ringmaster team … --base t50-board/);
  });

  it("the guard refuses while it's ready, naming the card, the blocker's branch and both ways out", () => {
    setup();
    inbox("eng5", [done("T50", 30, "t50-board")]);
    const why = stop();
    expect(why).toMatch(/T60 \(T50 done at \d\d:\d\d \(stack on t50-board\)\)/);
    expect(why).toMatch(/--base t50-board/);
    expect(why).toMatch(/ringmaster next take T60/);
    expect(why).toMatch(/hold it again with a new reason/);
    expect(refusedRules()).toContain("hold-ready");
  });

  it("a send-back after the done makes it not ready again", () => {
    setup();
    inbox("eng5", [done("T50", 30), { at: ago(20), kind: "answer", text: "more work", back: true }]);
    expect(run([]).out).not.toMatch(/ready:/);
    expect(stop()).not.toMatch(/ready/);
  });

  it("a done line older than T50's take (a reused code) doesn't count", () => {
    setup();
    inbox("eng5", [done("T50", 500)]);
    expect(run([]).out).not.toMatch(/ready:/);
  });

  it("T50 merged (its taken card finished) is ready too, started plainly from main", () => {
    setup();
    const t = read(data("taken.json"));
    t[0].finished = { by: "merge", at: ago(10) };
    write(data("taken.json"), t);
    expect(run([]).out).toMatch(/ready: T50 merged at \d\d:\d\d; start it: ringmaster next take T60, then ringmaster team …$/m);
    expect(stop()).toMatch(/A held card is ready/);
  });
});

describe("what clears the guard", () => {
  it("taking the card clears it, and the started event carries the minutes it waited", () => {
    setup();
    inbox("eng5", [done("T50", 30)]);
    expect(stop()).toMatch(/ready/);
    expect(run(["take", "T60"]).code).toBe(0);
    expect(stop()).not.toMatch(/ready/);
    const started = events().filter(e => e.kind === "started");
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ code: "T60", after: ["T50"] });
    expect(started[0].holdMins).toBeGreaterThanOrEqual(29);
    expect(started[0].holdMins).toBeLessThanOrEqual(31);
  });

  it("a card taken with no hold logs a started event with no holdMins", () => {
    write(data("next.json"), [{ id: "T61", text: "free", at: ago(5), category: "feature" }]);
    write(data("tasks/T61-x.md"), "# T61: x\n");
    expect(run(["take", "T61"]).code).toBe(0);
    const started = events().filter(e => e.kind === "started");
    expect(started).toEqual([expect.objectContaining({ code: "T61" })]);
    expect(started[0]).not.toHaveProperty("holdMins");
  });

  it("a re-hold with a new reason after the done clears it; next still shows it's ready", () => {
    setup();
    inbox("eng5", [done("T50", 30)]);
    expect(run(["hold", "T60", "waits on the designer's pick of T50's board", "--after", "T50"]).code).toBe(0);
    expect(stop()).not.toMatch(/ready/);
    expect(run([]).out).toMatch(/ready: T50 done/);
  });

  it("a re-hold with the same words doesn't: the hold keeps its time", () => {
    setup();
    inbox("eng5", [done("T50", 30)]);
    const before = read(data("next.json"))[0].hold.at;
    expect(run(["hold", "T60", "after T50: stacks on its board", "--after", "T50"]).code).toBe(0);
    expect(read(data("next.json"))[0].hold.at).toBe(before);
    expect(stop()).toMatch(/T60 \(T50 done/);
  });

  it("a hold first written after the done isn't refused (the PM held it knowing)", () => {
    setup({ heldAt: 5 });
    inbox("eng5", [done("T50", 30)]);
    expect(stop()).not.toMatch(/ready/);
  });
});

describe("a hold on two cards", () => {
  it("is ready only when both are done", () => {
    setup({ after: ["T50", "T51"], reason: "after T50 and T51" });
    inbox("eng5", [done("T50", 30)]);
    expect(run([]).out).not.toMatch(/ready:/);
    expect(stop()).not.toMatch(/ready/);
    inbox("eng6", [done("T51", 20, "t51-api")]);
    expect(run([]).out).toMatch(/ready: T50 done at \d\d:\d\d \(stack on t50-work\); T51 done at \d\d:\d\d \(stack on t51-api\); start it stacked: .*--base t50-work \(or t51-api\)/);
    expect(stop()).toMatch(/T60 \(T50 done/);
  });
});

describe("automatic holds", () => {
  it("are left alone: an automatic hold after a done card is never ready; it follows the H cards being built (T604)", () => {
    write(data("taken.json"), [{ id: "T50", text: "the blocker", at: ago(120), category: "feature", tier: "H" }, { id: "T52", text: "another", at: ago(110), category: "feature", tier: "H" }, { id: "T53", text: "a third", at: ago(105), category: "feature", tier: "H" }, { id: "T54", text: "a fourth", at: ago(104), category: "feature", tier: "H" }, { id: "T55", text: "a fifth", at: ago(103), category: "feature", tier: "H" }]);
    const hold = { reason: "after T50, four harness cards being built", at: ago(60), auto: { after: "T50", why: "H" } };
    write(data("next.json"), [{ id: "T60", text: "after the blocker", at: ago(100), category: "feature", hold }]);
    inbox("eng5", [done("T50", 30)]);
    expect(run([]).out).not.toMatch(/ready:/);
    expect(stop()).not.toMatch(/ready/);
    // T50 is built (D-effq2): T52 to T55 are the four being built now, and the hold names the earliest
    expect(read(data("next.json"))[0].hold).toMatchObject({ reason: "after T52, four harness cards being built", auto: { after: "T52", why: "H" } });
  });
});

describe("the done line and the taken card (another project's T251)", () => {
  it("a done line led by no code counts for the card its branch is named for; one led by another code doesn't", () => {
    setup();
    inbox("eng5", [{ at: ago(30), kind: "done", text: "T51 built on T50's branch", branch: "feature/t50-music" }]);
    expect(run([]).out).not.toMatch(/ready:/);
    inbox("eng5", [{ at: ago(30), kind: "done", text: "Round 4: the music loops", branch: "feature/t50-music" }]);
    expect(run([]).out).toMatch(/ready: T50 done at \d\d:\d\d \(stack on feature\/t50-music\)/);
  });

  it("holding a card already taken says so, not the usage", () => {
    setup();
    const r = run(["hold", "T50", "after T51", "--after", "T51"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^ringmaster next hold: T50 is taken already \(off the queue\): a hold is only on a queued card/);
  });
});

// --merged (the PM's answer B): a hold whose next step is at the merge, not the done. Reasons worded like the old holds
// the dry run found readied too soon: hand-written harness-line holds (T432, T428, T295) and steps taken at the merge
// (T303's release, T305's close, another project's T86).
describe("a hold --after T50 --merged", () => {
  const cases = [
    "starts from main when T50 merges (T432's wording)",
    "harness line: after T50, one harness card at a time (T428's wording)",
    "on the harness line behind T50 (T295's wording)",
    "the release cuts once T50 merges (T303's wording)",
    "closes when T50 merges: its fix lands there (T305's wording)",
    "after T50: merge, cut and deploy follow its Good (another project's T86 wording)",
  ].map(reason => reason + " for v1.2.0");
  for (const args of [["hold", "T60"], ["add", "the release", "--hold"]]) {
    it(`refuses ${args[0]} without an outside reason before writing`, () => {
      setup();
      const before = read(data("next.json"));
      const result = run([...args, "cuts once T50 merges", "--after", "T50", "--merged"]);
      expect(result.code).toBe(2);
      expect(result.err).toMatch(/--after T50 and stack at the blocker's done/);
      expect(read(data("next.json"))).toEqual(before);
    });
  }
  /** Held through the CLI, then dated an hour back so the done and the merge come after it. */
  function holdMerged(reason: string) {
    setup({ reason: "placeholder" });
    expect(run(["hold", "T60", reason, "--after", "T50", "--merged"]).code).toBe(0);
    const list = read(data("next.json"));
    expect(list[0].hold).toMatchObject({ after: ["T50"], merged: true, stacked: [] });
    list[0].hold.at = ago(60);
    write(data("next.json"), list);
  }
  function merge(min: number) {
    const t = read(data("taken.json"));
    t[0].finished = { by: "merge", at: ago(min) };
    write(data("taken.json"), t);
  }

  for (const reason of cases) {
    it(`isn't ready at T50's done, is at its merge, started from main: ${reason}`, () => {
      holdMerged(reason);
      inbox("eng5", [done("T50", 30, "t50-board")]);
      expect(run([]).out).toMatch(/held: .* \(after T50 merges\)/);
      expect(run([]).out).not.toMatch(/ready:/);
      expect(stop()).not.toMatch(/ready/);
      expect(refusedRules()).not.toContain("hold-ready");
      merge(10);
      const out = run([]).out;
      expect(out).toMatch(/ready: T50 merged at \d\d:\d\d; start it: ringmaster next take T60, then ringmaster team …$/m);
      expect(out).not.toMatch(/--base|stack on/);
      const why = stop();
      expect(why).toMatch(/T60 \(T50 merged at \d\d:\d\d\)/);
      expect(why).not.toMatch(/--base/);
    });
  }

  it("counts its wait from the merge, not the done: holdMins on the take", () => {
    holdMerged(cases[0]);
    inbox("eng5", [done("T50", 40)]);
    merge(10);
    expect(run(["take", "T60"]).code).toBe(0);
    const started = events().find(e => e.kind === "started");
    expect(started.holdMins).toBeGreaterThanOrEqual(9);
    expect(started.holdMins).toBeLessThanOrEqual(11);
  });

  it("a hold written between the done and the merge is still refused at the merge", () => {
    setup({ reason: "placeholder" });
    inbox("eng5", [done("T50", 40)]);
    expect(run(["hold", "T60", cases[0], "--after", "T50", "--merged"]).code).toBe(0);
    const list = read(data("next.json"));
    list[0].hold.at = ago(20);
    write(data("next.json"), list);
    merge(10);
    expect(stop()).toMatch(/T60 \(T50 merged/);
  });

  it("--merged without --after, or with --after harness, is refused", () => {
    setup();
    const bare = run(["hold", "T60", "waits for the merge", "--merged"]);
    expect(bare.code).toBe(2);
    expect(bare.err).toMatch(/--merged goes with --after/);
    const h = run(["hold", "T60", "--after", "harness", "--merged"]);
    expect(h.code).toBe(2);
    expect(h.err).toMatch(/--merged doesn't go with --after harness/);
  });

  it("next add --hold … --after T50 --merged queues it held for the merge", () => {
    setup();
    const r = run(["add", "the release", "--hold", "v1.2.0 cuts once T50 merges", "--after", "T50", "--merged"]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/\(after T50 merges\)/);
    expect(read(data("next.json")).at(-1).hold).toMatchObject({ after: ["T50"], merged: true });
  });
});

// round 1 review: the check-in and the guard's hint follow --merged; the taken-card message ignores case; the blocker's
// other ends (closed, or a merge read only from main)
describe("round 1 review", () => {
  function heldMerged() {
    setup({ reason: "starts from main when T50 merges" });
    const list = read(data("next.json"));
    list[0].hold.merged = true;
    list[0].hold.stacked = [];
    write(data("next.json"), list);
  }
  const ring = () => spawnSync("node", [`${CORE}/checkin.mjs`, "--ring"], { env: env(PM), encoding: "utf8", cwd: repo }).stdout.split("\n").filter(l => / can start: /.test(l) && !l.startsWith("new: "));

  it("the check-in says nothing of a --merged hold at its blocker's done, and says it can start at the merge, unstacked", () => {
    heldMerged();
    spawnSync("node", [`${CORE}/checkin.mjs`], { env: env(PM), encoding: "utf8", cwd: repo });
    inbox("eng5", [done("T50", 30, "t50-board")]);
    expect(ring()).toEqual([]);
    const t = read(data("taken.json"));
    t[0].finished = { by: "merge", at: ago(5) };
    write(data("taken.json"), t);
    expect(ring()).toEqual(["T60 can start: T50 merged"]);
  });

  it("the guard's re-hold hint keeps --merged on a --merged hold, and a plain hold's hint has none", () => {
    heldMerged();
    const t = read(data("taken.json"));
    t[0].finished = { by: "merge", at: ago(5) };
    write(data("taken.json"), t);
    expect(stop()).toMatch(/ringmaster next hold <id> "<reason>" --after <ids> --merged\./);
    setup();
    inbox("eng5", [done("T50", 30)]);
    const why = stop();
    expect(why).toMatch(/--after <ids>\./);
    expect(why).not.toMatch(/--merged/);
  });

  it("a closed blocker readies the hold, plainly", () => {
    setup();
    const t = read(data("taken.json"));
    t[0].closed = { why: "folded into T51", at: ago(10) };
    write(data("taken.json"), t);
    expect(run([]).out).toMatch(/ready: T50 closed at \d\d:\d\d; start it: ringmaster next take T60/);
    expect(stop()).toMatch(/T60 \(T50 closed/);
  });

  it("a merge read only from main (the taken card not marked) readies a --merged hold", () => {
    heldMerged();
    const g = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    g("init", "-q", "-b", "main");
    fs.writeFileSync(`${repo}/a.txt`, "a\n"); g("add", "a.txt"); g("commit", "-qm", "base");
    g("checkout", "-qb", "side");
    fs.writeFileSync(`${repo}/b.txt`, "b\n"); g("add", "b.txt"); g("commit", "-qm", "side");
    g("checkout", "-q", "main");
    g("merge", "-q", "--no-ff", "side", "-m", "Merge t50-board: the board (T50)");
    expect(run([]).out).toMatch(/ready: T50 merged at \d\d:\d\d; start it: ringmaster next take T60/);
    expect(stop()).toMatch(/T60 \(T50 merged/);
  });

  it("holding a taken card typed in lower case still says it's taken; --merged on take or unhold is refused", () => {
    setup();
    const r = run(["hold", "t50", "after T51", "--after", "T51"]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/T50 is taken already/);
    for (const args of [["take", "T60", "--merged"], ["unhold", "T60", "--merged"]]) {
      const x = run(args);
      expect(x.code).toBe(2);
      expect(x.err).toMatch(/--merged goes only on a hold/);
    }
  });
});
