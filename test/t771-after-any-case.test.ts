// T771: `next hold --after` (and `next add --from`) find a card under any case, or by the code it was taken from
// (`next take T692 --as T668a`), and store the card's own spelling, which then drives readiness and the guard's
// hold-drift check like any other blocker. Run as the CLI and the Stop hook run them, against a scratch project.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CORE, PM, data, env, guard, read, repo, write } from "./helpers/harness";

function run(args: string[]) {
  const r = spawnSync("node", [`${CORE}/next.mjs`, ...args], { env: env(PM), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** T692 taken as T668a (running), T668b queued, T669 queued; `extra` taken cards on top. */
function setup(extra: Record<string, unknown>[] = []) {
  write(data("taken.json"), [{ id: "T668a", text: "part a", at: ago(120), category: "feature", was: "T692" }, ...extra]);
  write(data("next.json"), [
    { id: "T668b", text: "part b", at: ago(100), category: "feature" },
    { id: "T669", text: "another", at: ago(100), category: "feature" },
  ]);
}
const hold = () => read(data("next.json"))[0].hold;

describe("next hold --after a card taken under another name", () => {
  for (const given of ["T668a", "t668a", "T668A"]) {
    it(`--after ${given} stores T668a`, () => {
      setup();
      const r = run(["hold", "T668b", "after T668a", "--after", given]);
      expect(r.err).toBe("");
      expect(r.code).toBe(0);
      expect(r.out).toBe("Held: T668b (after T668a)");
      expect(hold().after).toEqual(["T668a"]);
      expect(hold().stacked).toEqual(["T668a"]);
    });
  }

  it("--after T692 (its old code, any case) stores the card's current ID", () => {
    setup();
    expect(run(["hold", "T668b", "after T668a", "--after", "T692"]).code).toBe(0);
    expect(hold().after).toEqual(["T668a"]);
    expect(run(["hold", "T668b", "after T668a", "--after", "t692,T668A"]).code).toBe(0);
    expect(hold().after).toEqual(["T668a"]);
  });

  it("an unknown code is still refused, and the card itself too, in any case", () => {
    setup();
    let r = run(["hold", "T668b", "after T999", "--after", "T999"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("T999 isn't a known card");
    r = run(["hold", "T668b", "after itself", "--after", "t668B"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("T668b is this card");
    expect(hold()).toBeUndefined();
  });

  it("two known cards differing only in case: a wrong-case code is refused naming both; an exact one is taken", () => {
    setup([{ id: "T5a", text: "x", at: ago(50), category: "feature" }, { id: "T5A", text: "y", at: ago(50), category: "feature" }]);
    const r = run(["hold", "T668b", "after it", "--after", "t5a"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("t5a matches T5a and T5A: name one exactly");
    expect(run(["hold", "T668b", "after it", "--after", "T5A"]).code).toBe(0);
    expect(hold().after).toEqual(["T5A"]);
  });

  it("--after harness (any case) is unchanged: the harness line has room, so it's refused as before", () => {
    setup();
    for (const given of ["harness", "HARNESS"]) {
      const r = run(["hold", "T668b", "--after", given]);
      expect(r.code).toBe(1);
      expect(r.err).toContain("the harness line has room for T668b now");
    }
  });

  it("the stored T668a lifts like any blocker: ready at its member's done, stacked on its branch", () => {
    setup();
    run(["hold", "T668b", "after T668a", "--after", "t692"]);
    expect(run([]).out).not.toMatch(/ready:/);
    write(data("inbox/eng5.jsonl"), JSON.stringify({ at: ago(10), kind: "done", text: "T668a round 1 landed", hash: "abc12345", branch: "t668a-part" }) + "\n");
    expect(run([]).out).toMatch(/ready: T668a done at \d\d:\d\d \(stack on t668a-part\); start it stacked: ringmaster next take T668b, then ringmaster team … --base t668a-part/);
  });

  it("the guard sees a reason naming T668a as covered by --after t668a: no hold-drift", () => {
    setup();
    run(["hold", "T668b", "waits for T668a's board", "--after", "t668a"]);
    expect(guard({})).not.toContain("--after doesn't list");
    // negative control: the same reason held with no link is what the guard flags
    write(data("next.json"), [{ id: "T668b", text: "part b", at: ago(100), category: "feature", hold: { reason: "waits for T668a's board", at: ago(5) } }]);
    expect(guard({})).toContain("T668b names T668a");
  });
});

describe("next add --from", () => {
  it("finds the card in any case or by its old code, and stores its spelling", () => {
    setup();
    expect(run(["add", "a follow-up", "--category", "feature", "--from", "t692"]).code).toBe(0);
    expect(read(data("next.json")).at(-1).from).toBe("T668a");
    expect(run(["add", "another", "--category", "feature", "--from", "T668A"]).code).toBe(0);
    expect(read(data("next.json")).at(-1).from).toBe("T668a");
    const r = run(["add", "bad", "--category", "feature", "--from", "T999"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("T999 isn't a known card");
  });
});
