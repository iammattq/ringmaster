// T179: `ringmaster reply --back` puts the send-back on the metrics events log as {kind: "back", code, member, branch};
// a plain reply and the harness's rebase notices (core/notices.mjs) put nothing there.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, env, data, write, claudeRuns } from "./helpers/harness";

const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const inbox = (who: string, ...lines: object[]) => write(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l)).join("\n") + "\n");

describe("reply: the back event (T179)", () => {
  // their Claudes run, so a send-back is recorded for their hooks (T428: one that has exited is resumed)
  beforeEach(() => ["eng3", "eng4", "eng5", "eng6"].forEach(claudeRuns));
  it.each([
    { args: ["--class", "regression", "eng3", "--class", "evidence", "Keep --class brief in prose"], text: "Keep --class brief in prose" },
    { args: ["eng3", "Retry the check"], text: "Retry the check" },
    { args: ["eng3", "--class", "other", "--", "--class", "regression", "--branch", "literal"], text: "--class regression --branch literal" },
  ])("checks save only the intended words for eng3: $text", ({ args, text }) => {
    const branch = "fix/t756-checks";
    const r = reply("--back", "--why", "checks", "--branch", branch, ...args);
    expect(r.status, r.stderr).toBe(0);
    const saved = fs.readFileSync(data("inbox/eng3.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(saved.filter(l => l.back)).toMatchObject([{ text, branch }]);
    expect(events()).toMatchObject([{ kind: "back", member: "eng3", code: "T756", branch, why: "checks" }]);
    expect(events()[0]).not.toHaveProperty("classes");
  });

  it("review still requires valid classes and records each distinct class", () => {
    const review = (...flags: string[]) => reply("--back", "--why", "review", ...flags, "eng3", "fix it");
    expect(review().status).toBe(2);
    expect(review("--class", "unknown").status).toBe(2);
    const r = review("--class", "regression", "--class", "brief", "--class", "regression");
    expect(r.status, r.stderr).toBe(0);
    expect(events()).toMatchObject([{ why: "review", classes: ["regression", "brief"] }]);
  });

  it("a send-back logs the card's code, the member and its latest done's branch", () => {
    inbox("eng3", { at: "2026-11-25T01:00:00Z", kind: "done", text: "abc feature/t179-metrics-events: the log", branch: "feature/t179-metrics-events" });
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng3", "the tag is wrong");
    expect(r.status, r.stderr).toBe(0);
    const [e] = events();
    expect(e).toMatchObject({ kind: "back", code: "T179", member: "eng3", branch: "feature/t179-metrics-events" });
    expect(Date.parse(e.at)).toBeGreaterThan(0);
  });

  it("--branch names the card; with no branch at all the done line's leading code stands in", () => {
    inbox("eng4", { at: "2026-11-25T01:00:00Z", kind: "done", text: "T90: the fold", branch: "feature/t90-fold" });
    inbox("eng5", { at: "2026-11-25T01:00:00Z", kind: "done", text: "T91: the rim" });
    expect(reply("--back", "--why", "review", "--class", "requirement", "--branch", "feature/t92-other", "eng4", "fix it").status).toBe(0);
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng5", "fix it").status).toBe(0);
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng6", "fix it").status).toBe(0);
    expect(events().map(e => [e.member, e.code, e.branch])).toEqual([["eng4", "T92", "feature/t92-other"], ["eng5", "T91", null], ["eng6", null, null]]);
  });

  it("a plain reply logs nothing, and nor does a rebase notice", () => {
    inbox("eng3", { at: "2026-11-25T01:00:00Z", kind: "question", text: "which port?" });
    expect(reply("eng3", "4790").status).toBe(0);
    const n = spawnSync("node", ["--input-type=module", "-e", `import { notify } from ${JSON.stringify(CORE + "/notices.mjs")}; notify("eng3", "main moved, rebase", "rebase", { branch: "feature/t1-a" });`], { env: env(), encoding: "utf8", cwd: repo });
    expect(n.status, n.stderr).toBe(0);
    expect(fs.readFileSync(data("inbox/eng3.jsonl"), "utf8")).toContain("main moved, rebase");
    expect(events()).toEqual([]);
  });
});
