// T376: `ringmaster reply --back --why <why>` writes why the work went round on its back event (T467: required, a
// send-back without it refused); the harness's rebase notice for a conflict logs a back-like event with why conflict, kept out of the
// PM's send-backs.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { BACK_WHY, sendBacks } from "../core/metrics-events.mjs";
import { CORE, repo, env, data, write, claudeRuns } from "./helpers/harness";

const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const done = (who: string, branch: string) => write(data(`inbox/${who}.jsonl`), JSON.stringify({ at: "2026-11-30T01:00:00Z", kind: "done", text: "x", branch }) + "\n");

describe("reply --back --why", () => {
  // its Claude runs, so the send-back is only recorded (T428: one that has exited is resumed)
  beforeEach(() => claudeRuns("eng3"));
  it("requires listed classes before recording a review send-back", () => {
    done("eng3", "feature/t376-x");
    const before = fs.readFileSync(data("inbox/eng3.jsonl"), "utf8");
    for (const flags of [[], ["--class"], ["--class", "brief", "--class", "unknown"], ["--", "--class", "brief"]]) {
      const r = reply("--back", "--why", "review", "eng3", "fix it", ...flags);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain("edge-case, requirement, regression, evidence, brief, other");
    }
    expect(events()).toEqual([]);
    expect(fs.readFileSync(data("inbox/eng3.jsonl"), "utf8")).toBe(before);
  });
  it("stores each distinct class once on one back and keeps flags out of the message", () => {
    const classes = ["edge-case", "requirement", "regression", "evidence", "brief", "other"];
    const r = reply("--back", "--why", "review", ...classes.flatMap(c => ["--class", c]), "eng3", "--class", "brief", "--", "fix it");
    expect(r.status, r.stderr).toBe(0);
    expect(events()).toEqual([expect.objectContaining({ kind: "back", why: "review", classes })]);
    expect(JSON.parse(fs.readFileSync(data("inbox/eng3.jsonl"), "utf8").trim().split("\n").at(-1)!).text).toBe("fix it");
  });
  it("writes the why given on the back event, with no note", () => {
    done("eng3", "feature/t376-x");
    const r = reply("--back", "--why", "pictures", "eng3", "the capture is cut off");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("No --why");
    expect(events()).toEqual([expect.objectContaining({ kind: "back", code: "T376", member: "eng3", why: "pictures" })]);
  });
  it("refuses a send-back with no --why (T467): exit 2, the list and an example, nothing recorded", () => {
    done("eng3", "feature/t376-x");
    const before = fs.readFileSync(data("inbox/eng3.jsonl"), "utf8");
    const r = reply("--back", "eng3", "fix the tag");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("review, conflict, pictures, designer, checks");
    expect(r.stderr).toContain("--why review");
    expect(r.stderr).toContain("Nothing recorded");
    expect(events()).toEqual([]);
    expect(fs.readFileSync(data("inbox/eng3.jsonl"), "utf8")).toBe(before);
  });
  it("takes each why on the list and refuses anything else, or --why without --back, logging nothing", () => {
    expect(BACK_WHY).toEqual(["review", "conflict", "pictures", "designer", "checks"]);
    for (const why of BACK_WHY) expect(reply("--back", "--why", why, ...(why === "review" ? ["--class", "other"] : []), "eng3", "again").status).toBe(0);
    expect(events().map(e => e.why)).toEqual(BACK_WHY);
    const bad = reply("--back", "--why", "vibes", "eng3", "again");
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('not "vibes"');
    expect(reply("--back", "eng3", "--why").status).toBe(2);
    const plain = reply("--why", "review", "eng3", "ok");
    expect(plain.status).toBe(2);
    expect(plain.stderr).toContain("--why goes with --back");
    expect(events()).toHaveLength(BACK_WHY.length);
    // the reply's text doesn't keep the flag
    const lines = fs.readFileSync(data("inbox/eng3.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines.filter(l => l.kind === "answer").every(l => !String(l.text).includes("--why"))).toBe(true);
  });
});

describe("the conflict round is not the PM's send-back", () => {
  it("sendBacks (the review claim, the merge's rounds) leaves out the harness's rebase notice", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "t376-"));
    fs.mkdirSync(`${d}/metrics`);
    fs.writeFileSync(`${d}/metrics/events.jsonl`, [
      { at: "a", kind: "back", branch: "feature/t1-x", code: "T1", why: "review" },
      { at: "b", kind: "back", branch: "feature/t1-x", code: "T1", why: "conflict", notice: "rebase" },
    ].map(e => JSON.stringify(e)).join("\n") + "\n");
    expect(sendBacks(d, "feature/t1-x").map((e: { at: string }) => e.at)).toEqual(["a"]);
    fs.rmSync(d, { recursive: true, force: true });
  });
});
