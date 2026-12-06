// T87: the release dialog's lists from the version's lines, its kind and count; its actions' states as markup (the
// clicks themselves, Release asking first and Cancel writing nothing, run in a real browser: board/e2e/t87-check.mjs).
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { countLine, ReleaseActions } from "../board/src/Release";
import { kindOf, opensRelease, releaseLine, releaseView, sameLines, shownCut } from "../board/src/release-lists";
import fx from "../board/e2e/fixture/releases.json";

describe("a done line in the release dialog's words (T87)", () => {
  it("drops the kind, the merge note and the references; keeps the task codes for the end", () => {
    expect(releaseLine("T7: CountBadge, the number beside a column heading (plain or filled pill) (PR #29)")).toEqual({ text: "CountBadge, the number beside a column heading (plain or filled pill)", codes: ["T7"] });
    expect(releaseLine('PR #27 merged: live "35m ago" times in the board\'s format, turning amber past a threshold (T6)')).toEqual({ text: 'Live "35m ago" times in the board\'s format, turning amber past a threshold', codes: ["T6"] });
    expect(releaseLine("PR #21 merged (T20): Cobalt Mono dark status colours now pass contrast")).toEqual({ text: "Cobalt Mono dark status colours now pass contrast", codes: ["T20"] });
    expect(releaseLine("Fix: StatusCardDialogStack shows the dialog behind again (PR #28, T22+T23)")).toEqual({ text: "StatusCardDialogStack shows the dialog behind again", codes: ["T22", "T23"] });
    expect(releaseLine("PR #16 merged: PM config committed, private/ and inbox ignored, five gaps added to GAPS.md")).toEqual({ text: "PM config committed, private/ and inbox ignored, five gaps added to GAPS.md", codes: ["PR #16"] });
    // a card number (F12) or a decision (D3) isn't a task code
    expect(releaseLine("Fix: the session survives a laptop sleep (B1)").codes).toEqual(["B1"]);
    expect(releaseLine("Dark mode, as D3 said (F12)").codes).toEqual([]);
    // a task code wins over the pull request's number
    expect(releaseLine("PR #51 merged (T32): dark colours").codes).toEqual(["T32"]);
  });
  it("a release's kind from its number against the one before", () => {
    expect(kindOf("v0.4.0", "v0.3.1")).toBe("minor");
    expect(kindOf("v0.3.2", "v0.3.1")).toBe("patch");
    expect(kindOf("v1.0.0", "v0.9.0")).toBe("major");
    expect(kindOf("v0.1.0", null)).toBe("minor");
  });
});

describe("the release dialog's view (T87)", () => {
  const r = (fx as any)["15"].releases;
  it("the screenshot's case: v0.4.0, a minor since v0.3.1, 13 features and 2 fixes as two lists, oldest first", () => {
    const v = releaseView(r)!;
    expect(v).toMatchObject({ version: "v0.4.0", planned: "v0.4.0", since: "v0.3.1", kind: "minor", count: 15, moved: [], to: null });
    expect(v.raw).toHaveLength(15);
    expect(v.groups[0]!.lines.find(l => l.text.startsWith("Team config"))!.codes).toEqual(["PR #46"]);
    expect(v.groups.map(g => [g.label, g.lines.length])).toEqual([["Features", 13], ["Fixes", 2]]);
    expect(v.groups[0]!.lines[0]).toMatchObject({ text: "Saved searches: name one, pin it to the sidebar and share it with the team", codes: ["T28"] });
    expect(v.groups[1]!.lines.at(-1)!.codes).toEqual(["T39", "T40"]);
    expect(v.command).toMatch(/^git -C '\/srv\/sample-app' tag -a v0\.4\.0 main/);
    expect(countLine(v)).toBe("13 features, 2 fixes since v0.3.1");
  });
  it("a planned version cut at what has landed says what moves on; no cut, no view", () => {
    expect(releaseView((fx as any).base)).toMatchObject({ version: "v0.4.0", count: 2, moved: ["B3", "T6"], to: "v0.5.0" });
    expect(releaseView({ ...r, cut: null })).toBeNull();
    expect(releaseView(undefined)).toBeNull();
  });
});

describe("Release's states (T87)", () => {
  const v = releaseView((fx as any)["15"].releases)!;
  const html = (phase: string) => renderToStaticMarkup(createElement(ReleaseActions, { v, phase: phase as any, onRelease: async () => true }));
  const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ""));
  it("ready: one green Release v0.4.0, no confirm yet", () => {
    const h = html("ready");
    expect(buttons(h)).toEqual(["Release v0.4.0"]);
    expect(h).toContain("release-go");
    expect(h).not.toContain("This tags it");
    expect(h).toContain("The PM tags it.");
  });
  it("Keep adding (T307): beside Release when the board offers it, outline, saying what it does; not once releasing or released", () => {
    const k = (phase: string) => renderToStaticMarkup(createElement(ReleaseActions, { v, phase: phase as any, onRelease: async () => true, onKeepAdding: async () => true }));
    expect(buttons(k("ready"))).toEqual(["Release v0.4.0", "Keep adding"]);
    expect(k("ready")).toMatch(/<button[^>]*data-keep-adding[^>]*>/);
    expect(k("ready")).toContain("The PM tags it, or keep it open: new work joins it.");
    expect(buttons(k("releasing"))).toEqual([]);
    expect(buttons(k("released"))).toEqual([]);
  });
  it("releasing and released: no buttons, the words", () => {
    expect(buttons(html("releasing"))).toEqual([]);
    expect(html("releasing")).toContain("Releasing v0.4.0…");
    // T511 r2: a go waiting on its Mac check, or after it failed, says so
    const at = (state: string) => renderToStaticMarkup(createElement(ReleaseActions, { v: { ...v, mac: { state, sha: "s", url: "u", at: "a" } } as any, phase: "releasing", onRelease: async () => true }));
    expect(at("running")).toContain("Releasing v0.4.0… it&#x27;s waiting on its Mac check, then the PM tags it.");
    expect(at("failed")).toContain("its Mac check failed: the PM fixes it before tagging.");
    expect(at("passed")).toContain("Releasing v0.4.0… the PM is tagging it.");
    // T144: the line is the Release button's green (success), the mark with it, not muted grey
    expect(html("releasing")).toMatch(/<p class="type-body-sm releasing-line"><svg class="ic think"/);
    expect(readFileSync("board/src/ly1/board.css", "utf8")).toMatch(/\.rmb \.releasing-line \{ color: var\(--color-success-fg\); \}/);
    expect(buttons(html("released"))).toEqual([]);
    expect(html("released")).toContain("Released v0.4.0");
  });
});

describe("which item opens the release dialog, and what it shows while open (T87)", () => {
  const v = releaseView((fx as any)["15"].releases)!;
  const cut = { ...v, planned: "v0.4.0", version: "v0.3.2" };
  it("only the Cut item of the cut on offer, by its planned or its cut number; a stale one is a plain run", () => {
    expect(opensRelease("R-cut-v0.4.0", cut)).toBe(true);
    expect(opensRelease("R-cut-v0.3.2", cut)).toBe(true);
    expect(opensRelease("R-cut-v0.3.0", cut)).toBe(false);
    expect(opensRelease("R-cut-v0.4.0", null)).toBe(false);
    expect(opensRelease("D12", cut)).toBe(false);
    expect(opensRelease(null, cut)).toBe(false);
  });
  it("closed, the view follows the live cut; open, it is frozen and says when the live one has moved on", () => {
    const more = { ...v, raw: [...v.raw, "PR #60 merged: one more (T42)"], count: 16 };
    expect(shownCut(v, more, false)).toEqual({ view: more, newer: false });
    expect(shownCut(null, v, true)).toEqual({ view: v, newer: false });
    // open: a merge landing meanwhile doesn't change what Release would send
    expect(shownCut(v, more, true)).toEqual({ view: v, newer: true });
    // the same lines in another order, or a fresh object: nothing new
    expect(shownCut(v, { ...v, raw: [...v.raw].reverse() }, true)).toEqual({ view: v, newer: false });
    // tagged (no live cut) or the next version on offer (another planned number): it stays on what it showed, for
    // Releasing and Released
    expect(shownCut(v, null, true)).toEqual({ view: v, newer: false });
    expect(shownCut(v, { ...more, planned: "v0.5.0", version: "v0.5.0" }, true)).toEqual({ view: v, newer: false });
  });
  it("a feature landing on an open fixes-only cut renumbers it (patch to minor): that is newer, so Release waits", () => {
    const patch = { ...v, planned: "v0.4.0", version: "v0.3.2", kind: "patch" as const, raw: ["Fix: a (T1)", "Fix: b (T2)"] };
    const minor = { ...patch, version: "v0.4.0", kind: "minor" as const, raw: [...patch.raw, "c (T3)"] };
    expect(shownCut(patch, minor, true)).toEqual({ view: patch, newer: true });
    // closed, it simply follows
    expect(shownCut(patch, minor, false)).toEqual({ view: minor, newer: false });
    expect(sameLines(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameLines(["a"], ["a", "a"])).toBe(false);
  });
});
