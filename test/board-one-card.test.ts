// One card per code (T127, D-pmCard, D-startedCard): a running code shows once, as a card being worked on. The queue keeps
// only cards nobody has taken; a taken card a member carries is that member's card; one no member carries is the board's own
// card (progress.alone); the PM's `now` drops the parts that lead with a code a running card already shows.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { aloneOf, oneCard, pmLine } from "../core/board/onecard.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "one-card-test-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { readState } = await import("../core/board/state.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const at = "2026-01-15T14:00:00.000Z";
const take = (id: string) => ({ id, text: `the ${id} task`, at });

describe("the PM's line (3)", () => {
  const shown = new Set(["B5", "B9"]);
  it("drops each part that leads with codes In progress shows", () => {
    expect(pmLine("Reviewing the onboarding pass; B5: checking eng2's numbers", shown)).toBe("Reviewing the onboarding pass");
    expect(pmLine("B5 · B9: both moving; Triage", shown)).toBe("Triage");
  });
  it("keeps a part with a code nobody shows, or with codes only partly shown", () => {
    expect(pmLine("B7: drafting the brief; B5: checking", shown)).toBe("B7: drafting the brief");
    expect(pmLine("B5 · B7: comparing", shown)).toBe("B5 · B7: comparing");
  });
  it("keeps a code named mid-sentence: only a part's leading codes count", () => {
    expect(pmLine("Reviewing B5's numbers", shown)).toBe("Reviewing B5's numbers");
  });
  it("is empty when every part is shown", () => {
    expect(pmLine("B5: checking; B9: briefed", shown)).toBe("");
  });
});

describe("the board's state with one card per code", () => {
  const state = (pm: string) => ({
    work: { people: [{ who: "PM", now: pm }, { who: "eng1", now: "B3: building it" }, { who: "eng2" }] },
    progress: { stages: { B3: { stage: "building" }, B9: { stage: "briefed" } }, started: [take("B3"), take("B9")], members: { eng1: ["B3"] } },
  });

  it("a taken card no member carries is the board's own card (2); a carried one isn't", () => {
    expect(aloneOf(state("").progress).map(t => t.id)).toEqual(["B9"]);
    expect(oneCard(state("x")).progress.alone.map((t: { id: string }) => t.id)).toEqual(["B9"]);
  });

  it("the PM's now drops a member's code and an own card's code; nothing left clears it", () => {
    const people = (pm: string) => oneCard(state(pm)).work.people;
    expect(people("Triage; B3: reviewing eng1; B9: briefed")[0].now).toBe("Triage");
    expect(people("B3: reviewing eng1; B9: briefed")[0].now).toBe("");
    expect(people("Triage")[1]).toEqual({ who: "eng1", now: "B3: building it" }); // members untouched
  });

  it("is unchanged without progress, and the same taken twice", () => {
    const bare = { work: { people: [{ who: "PM", now: "B3: x" }] } };
    expect(oneCard(bare)).toBe(bare);
    const once = oneCard(state("Triage; B9: briefed"));
    expect(oneCard(once)).toEqual(once);
  });
});

describe("readState from the facts", () => {
  it("lists the uncarried taken card as alone, and trims the PM's now", () => {
    const repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    put(dir + "/machine.json", { projects: [repo] });
    put(repo + "/.ringmaster/team-status.json", {
      updated: at, done: [],
      people: [{ who: "PM", now: "Reviewing the onboarding pass; B3: checking eng1's numbers; B9: briefed" }, { who: "eng1", now: "B3: building it" }],
    });
    put(repo + "/.ringmaster/taken.json", [take("B3"), take("B9")]);
    const s = readState(repo);
    expect(s.progress.started.map((t: { id: string }) => t.id)).toEqual(["B3", "B9"]);
    expect(s.progress.alone.map((t: { id: string }) => t.id)).toEqual(["B9"]);
    expect(s.work.people.find((p: { who: string }) => p.who === "PM").now).toBe("Reviewing the onboarding pass");
  });
});

