// T389: what an idle project costs. The PM's transcripts show each check-in that woke it; the --ring runs that woke no one
// were nowhere, so a quiet stretch with no wakes read the same as the doorbell's timer being down. Each run is tallied by
// the hour now (STATE/checkin-runs.json).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TALLY_HOURS, tallyRun } from "../core/checkin.mjs";
import { CORE, data, env, repo, state, write } from "./helpers/harness";

const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { env: env(), encoding: "utf8", cwd: repo }).trim();
const plain = () => execFileSync("node", [CORE + "/checkin.mjs"], { env: env(), encoding: "utf8", cwd: repo }).trim();
const tally = () => JSON.parse(fs.readFileSync(state + "/checkin-runs.json", "utf8")) as Record<string, [number, number]>;
const sum = (t: Record<string, [number, number]>) => Object.values(t).reduce(([a, b], [n, r]) => [a + n, b + r], [0, 0]);

describe("the check-in timer's tally (T389)", () => {
  it("counts every --ring run by the hour, and the ones that rang; a plain check-in isn't counted", () => {
    plain();
    expect(fs.existsSync(state + "/checkin-runs.json")).toBe(false);
    expect(ring()).toBe("");
    expect(ring()).toBe("");
    write(data("watch.json"), { runs: [{ id: "W-eng3", title: "eng3 silent 20 min: check its window" }] });
    expect(ring()).toMatch(/^new: alarm: eng3 silent 20 min/);
    plain();
    const t = tally();
    expect(Object.keys(t).every(k => /^\d{4}-\d\d-\d\dT\d\d$/.test(k))).toBe(true);
    expect(sum(t)).toEqual([3, 1]);
  });

  it("keeps the newest two weeks of hours, and a broken file starts afresh", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t389-")), file = dir + "/runs.json";
    try {
      const t0 = Date.parse("2026-11-01T00:30:00Z");
      for (let h = 0; h < TALLY_HOURS + 3; h++) tallyRun(file, h % 2 === 0, t0 + h * 3_600_000);
      tallyRun(file, false, t0 + 5 * 60_000 + (TALLY_HOURS + 2) * 3_600_000);
      const t = JSON.parse(fs.readFileSync(file, "utf8"));
      expect(Object.keys(t)).toHaveLength(TALLY_HOURS);
      expect(t["2026-11-01T00"]).toBeUndefined();
      expect(t[new Date(t0 + (TALLY_HOURS + 2) * 3_600_000).toISOString().slice(0, 13)]).toEqual([2, 1]);
      fs.writeFileSync(file, "{ broken");
      tallyRun(file, true, t0);
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "2026-11-01T00": [1, 1] });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
