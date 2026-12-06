// T515 step 6: no idle member beside a startable card. While a pool member's board row has no now (and no park), the
// PM's Stop guard refuses (idle-beside-held) a hold that names no card whose code it needs (no --after), and a --merged
// hold whose blockers are all done (it stacks on their branches and starts instead). A hold on a release or the
// designer's answer (a version or a decide in its reason) stands, --merged or not. Run as the hook runs it, against a
// scratch project.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { data, guard, read, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const refusedRules = () => events().filter(e => e.kind === "refused").map(e => e.rule);
function board(people: Record<string, unknown>[]) {
  const b = read(data("team-status.json"));
  b.people = people;
  write(data("team-status.json"), b);
}
const held = (hold: Record<string, unknown>) => write(data("next.json"), [{ id: "T60", text: "the next card", at: ago(100), category: "feature", hold: { at: ago(60), ...hold } }]);

describe("idle-beside-held (T515)", () => {
  it("an idle pool member and a hold with no --after: refused, naming the member, the card and both ways out", () => {
    board([{ who: "PM" }, { who: "eng1", tree: "/x/eng1" }, { who: "eng2", now: "T50: the blocker" }]);
    held({ reason: "step 3 of 5" });
    const why = guard({});
    expect(why).toContain('eng1 is idle while a held card names no code it waits for: T60 ("step 3 of 5": no --after)');
    expect(why).toContain("ringmaster next take <id>");
    expect(why).toContain('ringmaster next hold <id> "<reason>" --after <ids>');
    expect(refusedRules()).toContain("idle-beside-held");
  });

  it("no idle member (every row has a now, or is parked, or isn't a pool name): nothing said", () => {
    board([{ who: "PM" }, { who: "eng1", now: "T50: the blocker" }, { who: "eng2", park: "waiting on the designer" }, { who: "fable" }]);
    held({ reason: "step 3 of 5" });
    expect(guard({})).not.toContain("idle");
    expect(refusedRules()).not.toContain("idle-beside-held");
  });

  it("a hold on a release or the designer's answer (its reason names a version or a decide): nothing said", () => {
    board([{ who: "PM" }, { who: "eng1" }, { who: "eng2", now: "T50: the blocker" }]);
    held({ reason: "waits for v0.38.0 to go public" });
    expect(guard({})).not.toContain("is idle while");
    held({ reason: "waits for the designer's answer on D-T60base" });
    expect(guard({})).not.toContain("is idle while");
    expect(refusedRules()).not.toContain("idle-beside-held");
  });

  it("a hold --after a card still in progress is a real dependency: nothing said", () => {
    write(data("taken.json"), [{ id: "T50", text: "the blocker", at: ago(120), category: "feature" }]);
    board([{ who: "PM" }, { who: "eng1" }, { who: "eng2", now: "T50: the blocker" }]);
    held({ reason: "needs T50's dock", after: ["T50"] });
    expect(guard({})).not.toContain("is idle while");
    expect(refusedRules()).not.toContain("idle-beside-held");
  });

  it("a --merged hold whose blocker is done: stack it, don't wait for the merge", () => {
    write(data("taken.json"), [{ id: "T50", text: "the blocker", at: ago(120), category: "feature" }]);
    write(data("inbox/eng2.jsonl"), JSON.stringify({ at: ago(30), kind: "done", text: "T50 round 1 landed", hash: "abc12345", branch: "t50-board" }) + "\n");
    board([{ who: "PM" }, { who: "eng1" }, { who: "eng2", now: "T50: the blocker" }]);
    held({ reason: "needs T50's dock", after: ["T50"], merged: true });
    const why = guard({});
    expect(why).toMatch(/T60 \(waits for T50 done at \d\d:\d\d \(stack on t50-board\) to merge: stack it\)/);
    expect(refusedRules()).toContain("idle-beside-held");
  });

  it("a --merged hold whose reason names a decide or version stands, its blocker done or not", () => {
    write(data("taken.json"), [{ id: "T50", text: "the blocker", at: ago(120), category: "feature" }]);
    write(data("inbox/eng2.jsonl"), JSON.stringify({ at: ago(30), kind: "done", text: "T50 round 1 landed", hash: "abc12345", branch: "t50-board" }) + "\n");
    board([{ who: "PM" }, { who: "eng1" }, { who: "eng2", now: "T50: the blocker" }]);
    held({ reason: "needs T50 merged and the designer's answer on D-T60base", after: ["T50"], merged: true });
    expect(guard({})).not.toContain("is idle while");
    held({ reason: "needs T50 in v0.38.0", after: ["T50"], merged: true });
    expect(guard({})).not.toContain("is idle while");
    expect(refusedRules()).not.toContain("idle-beside-held");
  });
});
