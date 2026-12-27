import { expect, it } from "vitest";
// @ts-ignore
import { completed } from "../core/board/completed.mjs";
// @ts-ignore
import { autoPlan, notesOf, placeByMerge, releaseState, versionLines } from "../core/release.mjs";

// Trimmed and anonymized from the release history.
const tags = [{ tag: "v0.14.0" }, { tag: "v0.64.0" }];
const marker = "v0.14.0 shipped (CC2 + MG1)";
const icon = "MG1 icon: option A (eng2 abc1234), wired in on feat/icon";
const git = { tags: () => tags, isCommit: (h: string) => h === "abc1234", firstTag: () => null };
const log = [{ hash: "abc4567", subject: "Merge feat/icon: MG1, the icon" }];
const v = { version: "v0.65.0", items: ["MG1"], status: "planned" };

it("keeps F108 under its release even though no tag contains the icon branch commit", () => {
  const { lines } = completed([marker, icon], git, { ids: { [icon]: "F108" } });
  const placed = placeByMerge(lines, log, git.firstTag);
  expect(autoPlan(placed, tags, [])).toEqual([]);
  expect(autoPlan(placed, tags, [v])).toEqual([]);
});

it("an empty release never borrows earlier work for its tag or notes", () => {
  const { lines } = completed([marker, "MG1 icon options shown", "MG1 built (eng3 def1234)"], git);
  expect(notesOf(v, lines)).toBe(v.version);
  expect(versionLines(v, lines)).toEqual([]);
  const fresh = "MG1 follow-up";
  lines.unshift({ text: fresh, release: null });
  expect(notesOf(v, lines)).toBe("Features: " + fresh);
  expect(versionLines(v, lines)).toEqual([fresh]);
});

it("keeps a card shipped after its merge falls out of the first-parent log", () => {
  const history = { ...git, tags: () => [{ tag: "v0.13.0" }, ...tags], isCommit: () => true };
  const { lines } = completed(["v0.13.0 released", "IR1 approved (L219, abc9876): ready"], history);
  expect(lines[1]).toMatchObject({ release: "v0.13.0", by: "position" });
  expect(autoPlan(placeByMerge(lines, [], git.firstTag), tags, [])).toEqual([]);
});

it("plans a follow-up separately when the second code already has its own line", () => {
  const first = { text: "First (T564, D-T564-merge)", release: null };
  const next = { text: "Follow-up (T572, T564, D-T572-merge)", release: null };
  const plan = [{ ...v, items: ["T564", "T541"] }];
  expect(autoPlan([next, first], tags, plan)[0].items).toEqual(["T564", "T541", "T572"]);
  // A single batch line can still be planned explicitly by its second code.
  expect(autoPlan([next], tags, plan)[0].items).toEqual(plan[0].items);
  expect(notesOf(plan[0], [next])).toBe("Features: " + next.text);
  expect(versionLines(plan[0], [next])).toEqual([next.text]);
});

it("a landed follow-up planned into a later version joins the next one, each line listed once (T1072)", () => {
  const lines = ["Follow-up (T572, T564)", "First (T564)"].map(text => ({ text, release: null }));
  const later = [{ ...v, items: ["T564"] }, { version: "v0.66.0", items: ["T572"], status: "planned" }];
  // until the plan runs, each version's notes hold only its own line
  expect(versionLines(later[0], lines)).toEqual(["First (T564)"]);
  expect(versionLines(later[1], lines)).toEqual(["Follow-up (T572, T564)"]);
  const plan = autoPlan(lines, tags, later);
  expect(plan).toEqual([{ ...v, items: ["T564", "T572"] }]);
  expect(releaseState(lines, tags, plan).lines.map((l: { version: string }) => l.version)).toEqual(["v0.65.0", "v0.65.0"]);
  expect(versionLines(plan[0], lines)).toEqual(["First (T564)", "Follow-up (T572, T564)"]);
});

it("keeps a tagged hash authoritative and an untagged hash above the marker pending", () => {
  const history = { ...git, isCommit: () => true, firstTag: (h: string) => h === "def1234" ? "v0.14.0" : null };
  const { lines } = completed([icon, "v0.64.0 released", "MG1 built (def1234)"], history);
  expect(lines[2]).toMatchObject({ release: "v0.14.0", by: "hash" });
  expect(versionLines(v, lines)).toEqual([icon]);
  expect(autoPlan(lines, tags, [])[0].items).toEqual(["MG1"]);
});

it("uses only the target release's matching lines for a reused code", () => {
  const lines = [{ text: "First (T7)", release: "v0.64.0" }, { text: "Earlier (T7)", release: "v0.14.0" }];
  expect(notesOf({ version: "v0.64.0", items: ["T7"] }, lines)).toBe("Features: First (T7)");
});
