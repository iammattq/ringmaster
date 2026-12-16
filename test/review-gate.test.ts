// T462 (D-reviewgate A): the designer approves each review send-back, where the project's config says
// "reviewApproval": true. `ringmaster review-ask <card> <review file>` posts "<card>: send back?"; `ringmaster reply --back`
// (--why review or pictures) is refused unless that card's latest such decide is answered "Send it back…" and unused.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, dir, repo, env, data, write, read, config, claudeRuns } from "./helpers/harness";
import { approval, askItem, cardCode, codeIn, dryRun, gateOn, notPlain, readReview, sendBackDecides } from "../core/review-gate.mjs";

const REVIEW = `Verdict: send back
Defects:
- core/x.mjs:12: the timer never stops → clear it on done
- report.md: the capture is cut off at the right
  edge → take it at 1280 wide
Pictures:
- board: lines up
Checked: report, diff
`;

describe("the gate's rules", () => {
  const on = { reviewApproval: true };
  const ledger = (...entries: { id: string; answer: string }[]) => [{ feature: "T90 review", entries: entries.map(e => ({ date: "2026-12-05", title: "T90: send back?", ...e })) }];

  it("is off unless the config says reviewApproval: true", () => {
    expect([gateOn({}), gateOn({ reviewApproval: "yes" }), gateOn(on)]).toEqual([false, false, true]);
    expect(approval("T90", { config: {} })).toEqual({ ok: true, id: null });
  });

  it("gates review and pictures only: conflict, checks and designer go through", () => {
    for (const why of ["conflict", "checks", "designer"]) expect(approval("T90", { why, config: on }).ok).toBe(true);
    for (const why of ["review", "pictures"]) expect(approval("T90", { why, config: on }).ok).toBe(false);
  });

  it("refuses without a decide, an answer, or with another answer; allows the latest Send it back once", () => {
    expect(approval("T90", { config: on }).why).toMatch(/^T90: the designer hasn't approved this send-back; run ringmaster review-ask/);
    expect(approval("T90", { config: on, queue: { decide: [{ id: "D-T90sb1" }] }, answers: {} }).why).toContain("isn't answered yet");
    expect(approval("T90", { config: on, ledger: ledger({ id: "D-T90sb1", answer: "Merge as is, gaps listed" }) }).why).toContain('was answered "Merge as is');
    const yes = ledger({ id: "D-T90sb1", answer: "Send it back: clear it" });
    expect(approval("T90", { config: on, ledger: yes })).toEqual({ ok: true, id: "D-T90sb1" });
    expect(approval("T90", { config: on, ledger: yes, events: [{ kind: "back", approval: "D-T90sb1" }] }).why).toContain("used by an earlier send-back");
    // an answer on the board, before ringmaster answer took it into the ledger, counts too
    expect(approval("T90", { config: on, queue: { decide: [{ id: "D-T90sb2" }] }, answers: { "D-T90sb2": "Send it back: x" }, ledger: yes, events: [{ kind: "back", approval: "D-T90sb1" }] })).toEqual({ ok: true, id: "D-T90sb2" });
    // the latest decide is the one that counts: an older approval doesn't cover a newer refusal
    expect(approval("T90", { config: on, ledger: ledger({ id: "D-T90sb1", answer: "Send it back" }, { id: "D-T90sb2", answer: "Stop" }) }).ok).toBe(false);
    // another card's decides are not this card's (T9 vs T90)
    expect(sendBackDecides("T9", { ledger: yes })).toEqual([]);
    expect(approval(null, { config: on }).why).toContain("names no code");
  });

  it("reads a review's Defects as its findings and the → parts as the fixes, the leading location dropped", () => {
    expect(readReview(REVIEW)).toEqual({
      findings: ["the timer never stops. Fix: clear it on done", "the capture is cut off at the right edge. Fix: take it at 1280 wide"],
      fixes: ["clear it on done", "take it at 1280 wide"],
    });
    expect(readReview("Verdict: pass\nDefects: none\n")).toEqual({ pass: true });
    expect(readReview("Verdict: pass\n")).toEqual({ pass: true });
    expect(readReview("The rim is the wrong colour.")).toEqual({ findings: ["The rim is the wrong colour"], fixes: [] });
    expect(readReview("Defects:\n- board/after.png: the bell is clipped → move it in\n").findings).toEqual(["the bell is clipped. Fix: move it in"]);
  });

  it("finds code left in a finding or fix: paths, file:line, names, calls, flags, backticks; plain words pass", () => {
    for (const [t, c] of [["see core/board/x", "core/board/x"], ["the src/app.tsx file", "src/app.tsx"], ["state.json is stale", "state.json"], ["x.mjs:12 breaks", "x.mjs"], ["the readReview call", "readReview"], ["max_count is off", "max_count"], ["it calls go()", "go()"], ["run it with --why", "--why"], ["the `x` thing", "`x`"]]) expect(codeIn(t)).toBe(c);
    for (const t of ["works on macOS and/or iPhone", "the rim is the wrong colour at 12:30 pm", "The timer never stops. Fix: clear it on done"]) expect(codeIn(t)).toBe("");
    expect(notPlain(readReview("Defects:\n- the timer → call stopTimer on done\n"))).toEqual({ line: "the timer. Fix: call stopTimer on done", code: "stopTimer" });
    expect(notPlain(readReview(REVIEW))).toBeNull();
  });

  it("reads a card in the board's code form, or not at all", () => {
    expect([cardCode("t90"), cardCode("T90"), cardCode("t57m"), cardCode("90"), cardCode("fold"), cardCode("T90-x")]).toEqual(["T90", "T90", "T57m", "", "", ""]);
  });

  it("asks with the three options, rec the first", () => {
    const it = askItem("T90", 2, readReview(REVIEW), "the fold");
    expect(askItem("T90", 1, readReview(REVIEW)).title).toBe("T90: send back?");
    expect(askItem("T90", 1, { findings: ["x"], fixes: ["word ".repeat(40)] }).options[0]).toMatch(/^Send it back: (word )+word…$/);
    expect(it).toMatchObject({ id: "D-T90sb2", title: "T90 the fold: send back?", feature: "T90 review", options: ["Send it back: clear it on done; take it at 1280 wide", "Merge as is, gaps listed", "Stop"], rec: "Send it back: clear it on done; take it at 1280 wide" });
    expect(it.q).toContain("- the timer never stops. Fix: clear it on done");
    expect(it.q).not.toContain("core/x.mjs");
  });

  it("the dry run reads each project's own config", () => {
    const other = `${dir}/other`;
    write(path.join(other, ".ringmaster/config.json"), { name: "lg", reviewApproval: true });
    expect(dryRun([repo, other, `${dir}/gone`]).map(r => [r.name, r.gated, !!r.missing])).toEqual([["proj", false, false], ["lg", true, false], ["gone", false, true]]);
  });
});

describe("review-ask and reply --back together", () => {
  const ask = (...a: string[]) => spawnSync("node", [CORE + "/review-gate.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
  const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
  const backs = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "back"); } catch { return []; } };
  const backLines = () => { try { return fs.readFileSync(data("inbox/eng3.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(l => l.back); } catch { return []; } };
  beforeEach(() => {
    claudeRuns("eng3");
    write(data("inbox/eng3.jsonl"), JSON.stringify({ at: "2026-12-05T01:00:00Z", kind: "done", text: "T90: the fold", branch: "feature/t90-fold" }) + "\n");
    write(`${dir}/review.md`, REVIEW);
  });

  it("switch off: a send-back goes as before, with no approval on its event", () => {
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng3", "fix the timer");
    expect(r.status, r.stderr).toBe(0);
    expect(backs()).toHaveLength(1);
    expect(backs()[0].approval).toBeUndefined();
  });

  it("switch on: refused without an answer, allowed once with one, refused on reuse", () => {
    config({ reviewApproval: true });
    let r = reply("--back", "--why", "review", "--class", "requirement", "eng3", "fix the timer");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("T90: the designer hasn't approved this send-back; run ringmaster review-ask");
    expect(backs()).toEqual([]);
    expect(backLines()).toEqual([]);

    // a finding still in code words is refused, naming it; nothing asked
    write(`${dir}/code.md`, "Defects:\n- the timer → call stopTimer on done\n");
    r = ask("T90", `${dir}/code.md`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('still says "stopTimer"');
    expect(read(data("decisions.json")).decide).toEqual([]);
    // "t90" is the card T90: the gate finds what it asks
    write(data("tasks/T90-fold.md"), "# T90: The fold opens on tap\n");
    r = ask("t90", `${dir}/review.md`);
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const d = read(data("decisions.json")).decide.find((x: { id: string }) => x.id === "D-T90sb1");
    expect(d).toMatchObject({ title: "T90 The fold opens on tap: send back?", rec: "Send it back: clear it on done; take it at 1280 wide" });
    // asked but not answered: still refused; a second ask while it waits is refused too
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "fix the timer").status).toBe(2);
    expect(ask("T90", `${dir}/review.md`).stderr).toContain("D-T90sb1 is still waiting");

    write(data("decisions-answers.json"), { "D-T90sb1": "Send it back: clear it on done; take it at 1280 wide" });
    r = reply("--back", "--why", "review", "--class", "requirement", "eng3", "fix the timer");
    expect(r.status, r.stderr).toBe(0);
    expect(backs().map(e => [e.code, e.approval])).toEqual([["T90", "D-T90sb1"]]);

    r = reply("--back", "--why", "review", "--class", "requirement", "eng3", "and the edge");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("used by an earlier send-back");
    expect(backs()).toHaveLength(1);
    // a rebase send-back isn't a review judgment
    expect(reply("--back", "--why", "conflict", "eng3", "main moved, rebase").status).toBe(0);
    // a review send-back before the study's look (--blocks) is still a review send-back
    expect(reply("--back", "--why", "review", "--class", "requirement", "--blocks", "the page won't load", "eng3", "fix the load").status).toBe(2);

    // the next round: answered in the ledger this time, numbered 2
    const a = spawnSync("node", [CORE + "/answer.mjs", "D-T90sb1"], { env: env(), encoding: "utf8", cwd: repo });
    expect(a.status, a.stderr).toBe(0);
    r = ask("T90", `${dir}/review.md`);
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(spawnSync("node", [CORE + "/answer.mjs", "D-T90sb2", "Send it back: just the timer"], { env: env(), encoding: "utf8", cwd: repo }).status).toBe(0);
    expect(fs.readFileSync(data("decided.md"), "utf8")).toContain("D-T90sb2 · ");
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "the timer").status).toBe(0);
    expect(backs().map(e => e.approval ?? null)).toEqual(["D-T90sb1", null, "D-T90sb2"]);
  });

  it("refuses a card that isn't a code", () => {
    expect(ask("fold", `${dir}/review.md`).stderr).toContain(`"fold" isn't a card's code`);
  });

  it("refuses a review that passes the work", () => {
    config({ reviewApproval: true }); // T642: with the switch off review-ask refuses before it reads the file
    write(`${dir}/pass.md`, "Verdict: pass\nDefects: none\n");
    const r = ask("T90", `${dir}/pass.md`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("nothing to send back");
  });
});
