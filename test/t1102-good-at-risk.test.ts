// T1102: a card whose look is answered Good goes back for a fix. The landing queue's ring and what `ringmaster reply --back`
// prints both say the Good may not hold; a card with no look answered Good keeps the words it had.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, claudeRuns, data, env, repo, state, write } from "./helpers/harness";

const BRANCH = "feature/t50-dock";
const LOOK = { id: "L-T50", title: "The dock (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: "0123456789" };
const DECIDE = { id: "D-T50m", title: "Merge the dock (T50)?", options: ["Merge", "Wait"], rec: "Merge", kind: "feature", branch: BRANCH, head: "0123456789" };
const risk = (ids: string, first: string) =>
  `The designer's Good on ${ids} may not hold: if the fix changes what the page shows (any file it loads), they have to look again, so don't tell them it lands by itself. A pure conflict fix keeps the Good with --retake ${first} (ringmaster guide looks, "A moved head").`;
const node = (args: string[]) => { const r = spawnSync("node", args, { env: env(), encoding: "utf8", cwd: repo }); expect(r.status, r.stderr).toBe(0); return r.stdout; };
const queue = (look: object[], given: object, decide: object[] = []) => {
  write(data("decisions.json"), { decide, look, run: [] });
  write(data("decisions-answers.json"), given);
};
const reply = (...a: string[]) => node([`${CORE}/reply.mjs`, ...a]);
const back = () => reply("--back", "--why", "checks", "--branch", BRANCH, "eng3", "T50: the scan fails");
/** What the ring says when the queue sends the card back (suite.mjs sendBack). */
const ring = (id: string | null = "L-T50") => {
  const h = { branch: BRANCH, id, args: [BRANCH, ...(id ? [id] : [])] };
  write(state + "/held-merges.json", [h]);
  node(["--input-type=module", "-e", `import { sendBack } from ${JSON.stringify(`${CORE}/suite.mjs`)}; sendBack(${JSON.stringify(h)}, "its checks failed", "0123456789");`]);
  return fs.readFileSync(state + "/bell.jsonl", "utf8").trim().split("\n").map(l => JSON.stringify(JSON.parse(l)).replaceAll('\\"', '"')).join("\n");
};

describe("a card with a look answered Good goes back (T1102)", () => {
  // its Claude runs, so the send-back is only recorded
  beforeEach(() => claudeRuns("eng3"));

  const answered: [string, () => void, string, string, string][] = [
    ["its own look", () => queue([LOOK], { "L-T50": "Good" }), "L-T50", "L-T50", "L-T50"],
    ["its decide's look", () => queue([{ ...LOOK, for: "D-T50m" }], { "D-T50m": "Merge", "L-T50": "good" }, [DECIDE]), "D-T50m", "L-T50", "L-T50"],
    ["two looks", () => queue([LOOK, { ...LOOK, id: "L-T50b" }], { "L-T50": "Good", "L-T50b": "Good" }), "L-T50", "L-T50 and L-T50b", "L-T50"],
  ];
  it.each(answered)("%s: the ring and the send-back both say the Good may not hold", (_, put, id, ids, first) => {
    put();
    expect(back()).toContain(risk(ids, first));
    const rung = ring(id);
    expect(rung).toContain(`its PR's checks pass, it can land. ${risk(ids, first)}`);
    expect(rung).not.toContain("lands by itself. Don't ask");
  });

  const plain: [string, () => void, string | null][] = [
    ["no look", () => queue([], { "D-T50m": "Merge" }, [DECIDE]), "D-T50m"],
    ["a look not answered", () => queue([{ ...LOOK, for: "D-T50m" }], { "D-T50m": "Merge" }, [DECIDE]), "D-T50m"],
    ["a look answered with more than Good", () => queue([LOOK], { "L-T50": "Needs work: the dock is cut off" }), "L-T50"],
    ["a Good on another card's look", () => queue([{ ...LOOK, id: "L-T51", branch: "feature/t51-x" }], { "L-T51": "Good" }), null],
    ["a study's Good, which no page is checked against", () => queue([{ ...LOOK, study: true, verifiedAt: undefined }], { "L-T50": "Good" }), null],
  ];
  it.each(plain)("%s: both keep their words", (_, put, id) => {
    put();
    expect(back()).not.toContain("may not hold");
    const rung = ring(id);
    expect(rung).toContain("its PR's checks pass, it lands by itself. Don't ask the designer again.");
    expect(rung).not.toContain("may not hold");
  });

  it("a plain reply to the member says nothing of it", () => {
    queue([LOOK], { "L-T50": "Good" });
    expect(reply("eng3", "yes, that one")).not.toContain("may not hold");
  });
});
