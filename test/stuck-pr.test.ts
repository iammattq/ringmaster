// T387: finished work sitting unseen. A merge PR whose checks passed on its current head 30 minutes ago, with no decide
// or look on the designer's board naming its branch, raises a watchdog alarm (core/pr.mjs stuckPrItems); the 30 minutes
// count from when the checks were first read passed on that head (checksRecord's passedAt).
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
// @ts-ignore
import { checksRecord, stuckPrItems } from "../core/pr.mjs";
import { CORE, data, env, state, write } from "./helpers/harness";

const T0 = Date.parse("2026-11-30T19:48:42Z");
const min = (n: number) => T0 + n * 60_000;
const iso = (t: number) => new Date(t).toISOString();
const BR = "feature/t380-site-opening";
const pr = (over: Record<string, unknown> = {}) => ({
  [BR]: { number: 42, url: "https://github.com/o/n/pull/42", head: "2e77ca77", codes: ["T380"], state: "open", checks: { state: "pass", failed: [], pending: [], at: iso(min(0)), head: "2e77ca77", passedAt: iso(min(0)) }, ...over },
});
const empty = { decide: [], look: [], run: [] };

describe("the passed-PR alarm (T387)", () => {
  it("rises 30 minutes after the checks passed with an empty queue, and not before", () => {
    expect(stuckPrItems(pr(), empty, min(29))).toEqual([]);
    const [item, ...rest] = stuckPrItems(pr(), empty, min(30));
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ id: `W-pr-${BR}`, title: "T380: checks passed over 30 min ago, nothing on the designer's board", auto: "watchdog" });
    expect(item.what).toContain("PR #42");
    expect(item.what).toContain("30 minutes ago");
    expect(item.what).not.toContain("what holds it");
    expect(item.what).toContain("post its merge decide or look");
    // the minutes move on in its words; its title doesn't, so the check-in rings it once (review 1); no Not now (T571)
    const later = stuckPrItems(pr(), empty, min(55))[0];
    expect(later.title).toBe(item.title);
    expect(later.what).toContain("55 minutes ago");
    expect(later.snooze).toBeUndefined();
    expect(later).toMatchObject({ branch: BR, codes: ["T380"], since: iso(min(30)) });
  });

  it("stays down when a decide or a look names the branch", () => {
    expect(stuckPrItems(pr(), { decide: [{ id: "D-T380m", q: "Merge?", branch: BR }] }, min(60))).toEqual([]);
    expect(stuckPrItems(pr(), { look: [{ id: "L-T380b", what: "Open it", branch: BR, verifiedAt: "x" }] }, min(60))).toEqual([]);
    // a run item doesn't count, nor a longer branch that starts with this one's name
    expect(stuckPrItems(pr(), { run: [{ id: "R1", what: BR }] }, min(60)).length).toBe(1);
    expect(stuckPrItems(pr(), { decide: [{ id: "D9", branch: BR + "-2" }] }, min(60)).length).toBe(1);
  });

  it("stays down when the PR is merged or closed, failed, or moved to a head its checks haven't passed on", () => {
    expect(stuckPrItems(pr({ state: "merged" }), empty, min(60))).toEqual([]);
    expect(stuckPrItems(pr({ state: "closed" }), empty, min(60))).toEqual([]);
    expect(stuckPrItems(pr({ checks: { state: "fail", failed: [{ name: "Test suite" }], pending: [], head: "2e77ca77" } }), empty, min(60))).toEqual([]);
    expect(stuckPrItems(pr({ head: "ffff0000" }), empty, min(60))).toEqual([]);
    // a record from before T387 (no head or passedAt on its checks) waits for the next read
    expect(stuckPrItems(pr({ checks: { state: "pass", failed: [], pending: [], at: iso(min(0)) } }), empty, min(60))).toEqual([]);
  });

  it("names the branch when the PR has no card code", () => {
    expect(stuckPrItems(pr({ codes: [] }), empty, min(31))[0].title).toBe(`${BR}: checks passed over 30 min ago, nothing on the designer's board`);
  });
});

describe("a review question without the branch (T504)", () => {
  const p = () => pr({ codes: ["T309"] });
  it("(a) a decide whose id or title alone carries the card code silences the alarm", () => {
    expect(stuckPrItems(p(), { decide: [{ id: "D-T309sb1", title: "Send it back?", q: "x" }] }, min(60))).toEqual([]);
    expect(stuckPrItems(p(), { decide: [{ id: "D9", title: "Send it back? (T309)", q: "x" }] }, min(60))).toEqual([]);
    expect(stuckPrItems(p(), { look: [{ id: "L1", for: "T309" }] }, min(60))).toEqual([]);
  });
  it("an item with its own different branch does not silence it by card code", () => {
    expect(stuckPrItems(p(), { decide: [{ id: "D-T309sb1", branch: "t309-other" }] }, min(60)).length).toBe(1);
    expect(stuckPrItems(p(), { decide: [{ id: "D-T309sb1", branch: BR }] }, min(60))).toEqual([]);
  });
  it("(b) a decide naming T3090 does not", () => {
    expect(stuckPrItems(p(), { decide: [{ id: "D-T3090", title: "Other (T3090)" }] }, min(60)).length).toBe(1);
  });
  it("(c) a mention only in q or what does not", () => {
    expect(stuckPrItems(p(), { decide: [{ id: "D9", title: "Other", q: "T309 too?" }], look: [{ id: "L9", what: "T309" }] }, min(60)).length).toBe(1);
  });
  it("(d) a PR with no codes behaves as before", () => {
    expect(stuckPrItems(pr({ codes: [] }), { decide: [{ id: "D-T309sb1", title: "(T309)" }] }, min(60)).length).toBe(1);
  });
});

describe("checksRecord (T387)", () => {
  const pass = { state: "pass", failed: [], pending: [] };
  it("keeps the first pass's time while the checks stay passed on the same head", () => {
    const first = checksRecord(undefined, pass, "aaa", iso(min(0)));
    expect(first).toMatchObject({ state: "pass", head: "aaa", at: iso(min(0)), passedAt: iso(min(0)) });
    expect(checksRecord(first, pass, "aaa", iso(min(10)))).toMatchObject({ at: iso(min(10)), passedAt: iso(min(0)) });
  });
  it("starts again on a new head, and drops it when the checks aren't passed", () => {
    const first = checksRecord(undefined, pass, "aaa", iso(min(0)));
    expect(checksRecord(first, pass, "bbb", iso(min(10))).passedAt).toBe(iso(min(10)));
    expect(checksRecord(first, { state: "pending", failed: [], pending: ["Test suite"] }, "aaa", iso(min(10))).passedAt).toBeUndefined();
  });
});

describe("the watchdog's tick (T387)", () => {
  it("puts the alarm in watch.json's pm (T571: the PM's, off the designer's runs) from prs.json and the queue", () => {
    const tick = () => {
      const r = spawnSync("node", [CORE + "/watchdog.mjs", "--dry"], { env: env({ HEAVY_LOCK_DIR: state + "/locks" }), encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      const w = JSON.parse(r.stdout);
      expect((w.runs as { id: string }[]).filter(x => x.id.startsWith("W-pr-"))).toEqual([]);
      return ((w.pm ?? []) as { id: string; title: string }[]).filter(x => x.id.startsWith("W-pr-"));
    };
    const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    write(state + "/prs.json", pr({ checks: { state: "pass", failed: [], pending: [], at: ago(1), head: "2e77ca77", passedAt: ago(40) } }));
    write(data("decisions.json"), empty);
    expect(tick().map(x => x.title)).toEqual(["T380: checks passed over 30 min ago, nothing on the designer's board"]);
    write(data("decisions.json"), { ...empty, decide: [{ id: "D-T380m", q: "Merge?", branch: BR }] });
    expect(tick()).toEqual([]);
  });
});
