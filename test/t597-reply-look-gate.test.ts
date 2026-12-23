// T597 items 1-7 (T572 + T580 review minors): the PM's reply checks and the look gate.
// 1. a reply's Options count only when the reply ends in them; 2. a decide covers a choice by its id, newBecause or
// supersedes only; 3. an unqueue --answer rerun after a crash makes one thread; 4. the guard's every-stop checks log a
// line when they fail; 5. a passed-PR alarm whose PR merged or closed since the last tick doesn't refuse; 6. only a
// bare Good holds a look past the gate; 7. and only while it reads stale.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-ignore
import { stuckPrItems } from "../core/pr.mjs";
// @ts-ignore
import { coveredBy, endingOptions, offered, recordAsk, readChoices } from "../core/choices.mjs";
import { CORE, data, dir, env, git, guard, PM, read, repo, state, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const OPTIONS = "Either works.\n\nOptions:\nA. Merge it now\nB. Hold it for the release";

describe("1. Options count only when the reply ends in them", () => {
  it("text after the block: no choice recorded or offered", () => {
    expect(endingOptions(OPTIONS)).toEqual(["Merge it now", "Hold it for the release"]);
    expect(endingOptions(OPTIONS + "\n\nOr tell me what you'd rather do.")).toEqual([]);
    expect(recordAsk(state, OPTIONS + "\n\nThat said, I'd merge.")).toBe(false);
    expect(readChoices(state).asks).toEqual([]);
    expect(recordAsk(state, OPTIONS)).toBe(true);
    const asker = [{ at: ago(5), kind: "reply", id: "Q760", text: OPTIONS + "\n\nMore below." }, { at: ago(4), kind: "reply", id: "Q761", text: OPTIONS }];
    expect(offered({ asker }).map((c: { id: string }) => c.id)).toEqual(["Q761"]);
  });
});

describe("2. a decide covers a choice only by its id, newBecause or supersedes", () => {
  it("a Q ref in its title, question or options is no cover", () => {
    const c = { id: "Q760", refs: ["Q760"], at: ago(10), options: ["Merge it now", "Hold it"] };
    expect(coveredBy(c, { decide: [{ id: "D-x", title: "Unrelated, see Q760" }] })).toBeNull();
    expect(coveredBy(c, { decide: [{ id: "D-x", q: "As in Q760?", options: ["Q760 a", "b"] }] })).toBeNull();
    expect(coveredBy(c, { decide: [{ id: "D-Q760" }] })).toEqual({ by: "decide", item: "D-Q760" });
    expect(coveredBy(c, { decide: [{ id: "D-y", newBecause: "your Q760 choice" }] })).toEqual({ by: "decide", item: "D-y" });
    expect(coveredBy(c, { decide: [{ id: "D-z", supersedes: "Q760" }] })).toEqual({ by: "decide", item: "D-z" });
  });
});

describe("3. unqueue --answer after a crash makes one thread", () => {
  it("a rerun finds the answer-card line the stopped run wrote and adds none", () => {
    write(data("next.json"), [{ id: "T567", text: "Are we done?", at: ago(60) }]);
    write(data("bell.jsonl"), JSON.stringify({ v: 1, at: ago(60), kind: "next", text: "Are we done?", id: "T567" }) + "\n");
    // the first run appended its answer and stopped before the queue's write
    write(data("asker-asks.jsonl"), JSON.stringify({ at: ago(1), kind: "answer-card", id: "T567", text: "Are we done?", answer: "Yes." }) + "\n");
    const r = spawnSync("node", [CORE + "/next.mjs", "unqueue", "T567", "answered", "--answer", "Yes."], { env: env(), encoding: "utf8", cwd: repo });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("answered on the board already");
    const lines = fs.readFileSync(data("asker-asks.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(read(data("next.json"))).toEqual([]);
    // an answer-card line from before the card was queued is another card's life: a new line is written
    write(data("next.json"), [{ id: "T567", text: "Are we done?", at: ago(0) }]);
    const again = spawnSync("node", [CORE + "/next.mjs", "unqueue", "T567", "answered", "--answer", "Yes, now."], { env: env(), encoding: "utf8", cwd: repo });
    expect(again.status, again.stderr).toBe(0);
    expect(fs.readFileSync(data("asker-asks.jsonl"), "utf8").trim().split("\n")).toHaveLength(2);
  });
});

const runGuard = (input: Record<string, unknown> = {}, extra: Record<string, string> = {}) =>
  spawnSync("node", [CORE + "/pm-guard.mjs"], { input: JSON.stringify(input), env: env({ ...PM, ...extra }), encoding: "utf8" });

describe("4. the every-stop checks log a line when they fail", () => {
  it("one stderr line each, naming the check", () => {
    fs.mkdirSync(data("inbox/eng1.jsonl"), { recursive: true }); // a folder where an inbox file goes: the PR check throws
    fs.mkdirSync(state + "/choices.json", { recursive: true }); // a folder where the choices file goes: its write throws
    const r = runGuard({ stop_hook_active: true });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("pm-guard: the passed-PR check failed (");
    expect(r.stderr).toContain("pm-guard: the open-choice check failed (");
  });
});

describe("5. a passed-PR alarm is read again before it refuses", () => {
  const BR = "t537-board-pills";
  const prs = (over: Record<string, unknown> = {}) => ({
    [BR]: { number: 61, repo: "o/n-dev", url: "https://github.com/o/n-dev/pull/61", head: "abc1234", codes: ["T537"], state: "open", checks: { state: "pass", failed: [], pending: [], at: ago(1), head: "abc1234", passedAt: ago(60) }, ...over },
  });
  const gh = (state: string) => {
    const f = `${dir}/gh`;
    fs.writeFileSync(f, `#!/bin/sh\necho '{"state":"${state}"}'\n`, { mode: 0o755 });
    return { RINGMASTER_GH: f };
  };

  it("GitHub says merged or closed: no refusal, and the record says so; open, or gh failing: it stands", () => {
    write(state + "/prs.json", prs());
    write(data("watch.json"), { runs: [], pm: stuckPrItems(prs(), { decide: [], look: [] }, Date.now()) });
    expect(runGuard({ stop_hook_active: true }, gh("OPEN")).stdout).toContain(`T537 (${BR})`);
    expect(runGuard({ stop_hook_active: true }, { RINGMASTER_GH: "false" }).stdout).toContain(`T537 (${BR})`);
    expect(runGuard({ stop_hook_active: true }, gh("MERGED")).stdout).toBe("");
    expect(read(state + "/prs.json")[BR].state).toBe("merged");
    write(state + "/prs.json", prs());
    expect(runGuard({ stop_hook_active: true }, gh("CLOSED")).stdout).toBe("");
  });

  it("the passed head merged into main by hand (a fast-forward): no refusal, no GitHub read", () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("checkout", "-q", "-b", BR);
    git("commit", "-q", "--allow-empty", "-m", "T537 work");
    const tip = git("rev-parse", "HEAD").trim();
    git("checkout", "-q", "main");
    const p = prs({ head: tip, repo: undefined, checks: { state: "pass", failed: [], pending: [], at: ago(1), head: tip, passedAt: ago(60) } });
    write(state + "/prs.json", p);
    write(data("watch.json"), { runs: [], pm: stuckPrItems(p, { decide: [], look: [] }, Date.now()) });
    expect(runGuard({ stop_hook_active: true }).stdout).toContain(`T537 (${BR})`);
    git("merge", "-q", "--ff-only", BR);
    expect(runGuard({ stop_hook_active: true }).stdout).toBe("");
  });
});

describe("6-7. the look gate holds a queued look past it only on a bare Good, and only while it reads stale", () => {
  const setup = () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("checkout", "-q", "-b", "feature/t7");
    git("commit", "-q", "--allow-empty", "-m", "the look's head");
    return git("rev-parse", "HEAD").trim();
  };
  const held = (answer: string) => write(state + "/held-merges.json", [{ branch: "feature/t7", id: "L7", args: ["feature/t7", "L7", "--expect", answer], answers: { L7: answer }, on: "landing", at: new Date().toISOString() }]);
  const look = (verifiedAt: string) => ({ id: "L7", title: "The header", branch: "feature/t7", verifiedAt, screenshot: "shot.png", target: "before.png" });

  it("6. Good with words after it gets the gate", () => {
    const checked = setup();
    git("commit", "-q", "--allow-empty", "-m", "T7 landing fix");
    write(repo + "/shot.png", "after");
    write(repo + "/before.png", "before");
    write(data("decisions.json"), { decide: [], look: [look(checked)], run: [] });
    held("Good");
    expect(guard({})).toBe("");
    held("Good, but redo the gap");
    expect(guard({})).toContain("L7 (stale: feature/t7");
    held("Good: tighten the gap later");
    expect(guard({})).toContain("L7 (stale: feature/t7");
  });

  it("7. a queued Good look failing for another reason (its screenshot gone) still fails", () => {
    const head = setup();
    write(data("decisions.json"), { decide: [], look: [look(head)], run: [] });
    held("Good");
    const g = guard({});
    expect(g).toContain("Looks that fail the gate");
    expect(g).toContain("L7 (screenshot shot.png not found; target before.png not found)");
  });
});
