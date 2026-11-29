// T321: the board's PRs: each merge card's PR from STATE/prs.json by its branch, and Releases' counts of PRs opened and
// merged and of releases for today, this week (from Monday) and this month, in local time.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { localDay, prCounts, prsFor, withPrs } from "../core/board/prs.mjs";
import { checksWords } from "../board/src/pr";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "t321b-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const iso = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

describe("PR and release counts (T321)", () => {
  // Wednesday 2026-11-25, local noon: the week began Monday the 23rd, the month on the 1st
  const now = new Date(2026, 10, 25, 12);
  const ev = (action: string, at: string) => ({ at, kind: "pr", action, branch: "b" });

  it("counts today, this week from Monday and this month, in local time", () => {
    const events = [
      ev("opened", iso(2026, 11, 25, 9)), ev("opened", iso(2026, 11, 25, 0)), ev("merged", iso(2026, 11, 25, 11)),
      ev("opened", iso(2026, 11, 23, 8)), ev("merged", iso(2026, 11, 22, 23)), ev("opened", iso(2026, 11, 2)),
      ev("opened", iso(2026, 10, 31, 23)), ev("closed", iso(2026, 11, 25)), { at: iso(2026, 11, 25), kind: "answered" },
      // a later one (a clock ahead) isn't today's
      ev("opened", iso(2026, 11, 26, 1)),
    ];
    expect(prCounts(events, ["2026-11-25", "2026-11-23", "2026-11-20", "2026-10-30", null], now)).toEqual([
      { label: "Today", opened: 2, merged: 1, releases: 1 },
      { label: "This week", opened: 3, merged: 1, releases: 2 },
      { label: "This month", opened: 4, merged: 2, releases: 3 },
    ]);
  });

  it("a Sunday's week began the Monday before; the 1st's month is that day", () => {
    const sunday = new Date(2026, 10, 29, 20);
    expect(prCounts([ev("opened", iso(2026, 11, 23, 1)), ev("opened", iso(2026, 11, 22, 23))], [], sunday)[1].opened).toBe(1);
    expect(prCounts([ev("merged", iso(2026, 11, 1, 0))], [], new Date(2026, 10, 1, 0, 30))).toEqual([
      { label: "Today", opened: 0, merged: 1, releases: 0 }, { label: "This week", opened: 0, merged: 1, releases: 0 }, { label: "This month", opened: 0, merged: 1, releases: 0 },
    ]);
    expect(localDay(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("the Releases block: none without a dev repo or a PR; else the counts and the last five PRs, newest first", () => {
    const data = dir + "/data", state = dir + "/state";
    expect(prsFor({ data, config: {} }, state, [], now)).toBeNull();
    const recs: Record<string, object> = {};
    for (let i = 1; i <= 6; i++) recs[`feature/t${i}-x`] = { number: i, url: `https://github.com/o/n/pull/${i}`, head: "h", state: i === 1 ? "merged" : "open", title: `T${i}: x`, opened: iso(2026, 11, 20 + i - 1), checks: { state: i === 6 ? "fail" : "pass" } };
    put(state + "/prs.json", recs);
    const b = prsFor({ data, config: { devRemote: "https://github.com/o/n" } }, state, [], now);
    expect(b.counts[0]).toEqual({ label: "Today", opened: 0, merged: 0, releases: 0 });
    expect(b.recent.map((r: { number: number }) => r.number)).toEqual([6, 5, 4, 3, 2]);
    expect(b.recent[0]).toEqual({ branch: "feature/t6-x", number: 6, url: "https://github.com/o/n/pull/6", state: "open", checks: "fail", title: "T6: x" });
    // a logged PR shows the block even without the config
    put(data + "/metrics/events.jsonl", JSON.stringify(ev("opened", iso(2026, 11, 25))) + "\n");
    expect(prsFor({ data, config: {} }, state, [], now).counts[0].opened).toBe(1);
  });
});

describe("a merge card's PR (T321)", () => {
  it("each decide and look with a branch that has a PR carries it; its checks in one word", () => {
    const state = dir + "/state";
    const q = { decide: [{ id: "D1", q: "Merge?", branch: "feature/t1-x" }, { id: "D2", q: "Other?" }], look: [{ id: "L1", what: "w", branch: "feature/t2-y" }, { id: "L2", what: "w", branch: "feature/t9-none" }], run: [] };
    expect(withPrs(q, state)).toBe(q);
    put(state + "/prs.json", {
      "feature/t1-x": { number: 4, url: "u4", head: "a", state: "open", checks: { state: "pass" } },
      // the suite failed at this head before GitHub's checks were read
      "feature/t2-y": { number: 5, url: "u5", head: "b", state: "open", suite: { head: "b", state: "red" } },
    });
    const w = withPrs(q, state);
    expect(w.decide[0].pr).toEqual({ branch: "feature/t1-x", number: 4, url: "u4", state: "open", checks: "pass" });
    expect(w.decide[1].pr).toBeUndefined();
    expect(w.look[0].pr.checks).toBe("fail");
    expect(w.look[1].pr).toBeUndefined();
    expect(checksWords(w.decide[0].pr)).toBe("checks passed");
    expect(checksWords({ ...w.look[0].pr, checks: "pending" })).toBe("checks running");
    expect(checksWords({ ...w.look[0].pr, state: "merged" })).toBe("merged");
  });
});
