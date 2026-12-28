// The harness core, run as the hooks and the CLI run it, against a scratch project (test/helpers/harness.ts): task briefs and the team, the handoff and compaction, next.mjs, init, the main and merge guards.
// T335 split harness-core.test.ts by its describes into harness-core*.test.ts so a suite run's workers share it; the
// slow CLI runs are in harness-sync and harness-pc-start-* (T126).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ROOT, CORE, BIN, dir, repo, state, env, teamEnv, PM, data, write, read, config, git } from "./helpers/harness";

describe("task briefs and the team", () => {
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    write(data("decided.md"), "# Decided\n\n## Mixer\n- D1 · 2026-11-20 · Mixer glass: frosted or clear? — clear, with a faint rim\n");
    git("add", "-A"); git("commit", "-q", "-m", "x");
  });

  it("new-task fills Settled from the ledger, from the playbook's template when the project has none", () => {
    const out = execFileSync("node", [CORE + "/new-task.mjs", "T1", "glass", "Mixer glass rim", "Mixer"], { env: env(), encoding: "utf8" }).trim();
    expect(out).toBe(data("tasks/T1-glass.md"));
    const body = fs.readFileSync(out, "utf8");
    expect(body).toMatch(/^# T1: Mixer glass rim/);
    expect(body).toContain("Settled:\n- [Mixer] D1 · 2026-11-20 · Mixer glass: frosted or clear? — clear, with a faint rim");
    expect(body).not.toContain("<!--");
    for (const l of ["Target:", "Done =", "Stop if:"]) expect(body).toContain(l);
  });

  it("new-task --body writes the body from a file or stdin and keeps the filled Settled (T152); a body team would refuse writes nothing", () => {
    const body = "Target: the test\n\nDone = it passes\n\n## Steps\n1. do it\n\nStop if: it doesn't\n\nSettled: <stale, dropped>\n- old line\n";
    write(path.join(dir, "body.md"), body);
    const run = (input: string | undefined, ...a: string[]) => spawnSync("node", [CORE + "/new-task.mjs", ...a], { env: env(), encoding: "utf8", input });
    const r = run(undefined, "T1", "glass", "Mixer glass rim", "Mixer", "--body", path.join(dir, "body.md"));
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(fs.readFileSync(data("tasks/T1-glass.md"), "utf8")).toBe("# T1: Mixer glass rim\n\nTarget: the test\n\nDone = it passes\n\n## Steps\n1. do it\n\nStop if: it doesn't\n\nTypecheck: none in this repo (no typecheck script in package.json, no tsconfig): don't look for one.\n\nSettled:\n- [Mixer] D1 · 2026-11-20 · Mixer glass: frosted or clear? — clear, with a faint rim\n");
    // stdin, with its own heading kept
    expect(run("# T2: Own heading\n\n" + body, "T2", "own", "Own heading", "--body", "-").status).toBe(0);
    const t2 = fs.readFileSync(data("tasks/T2-own.md"), "utf8");
    expect(t2).toMatch(/^# T2: Own heading\n\nTarget: the test/);
    expect(t2).not.toContain("old line");
    // missing Stop if: refused, nothing written
    const bad = run("Target: x\nDone = y\n", "T3", "bad", "Bad", "--body", "-");
    expect([bad.status, bad.stderr]).toEqual([1, expect.stringContaining("the body is missing Stop if:")]);
    expect(fs.existsSync(data("tasks/T3-bad.md"))).toBe(false);
  });

  it("new-task warns when an item taken from the queue has no brief and the new ID isn't its code", () => {
    write(data("taken.json"), [{ id: "T28", text: "tune audio", at: "t" }]);
    const run = (...a: string[]) => spawnSync("node", [CORE + "/new-task.mjs", ...a], { env: env(), encoding: "utf8" });
    const wrong = run("QC9", "slug", "A title");
    expect(wrong.status).toBe(0);
    expect(wrong.stderr).toContain(`warning: QC9 isn't a queue code; taken from the queue without a brief: T28 "tune audio".`);
    expect(fs.existsSync(data("tasks/QC9-slug.md"))).toBe(true);
    // its own code: no warning; and once T28 has a brief, other IDs don't warn either
    const own = run("T28", "audio", "Tune audio");
    expect(own.status).toBe(0);
    expect(own.stderr).toBe("");
    expect(run("QC10", "other", "Another").stderr).toBe("");
  });

  it("new-task doesn't warn when the new ID is any taken card's code, even if another taken card has no brief", () => {
    write(data("taken.json"), [{ id: "T22", text: "a", at: "t" }, { id: "T28", text: "b", at: "t" }]);
    const r = spawnSync("node", [CORE + "/new-task.mjs", "T22", "a", "A"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("status matches an exact who before a prefix", () => {
    write(data("team-status.json"), { updated: "x", people: [{ who: "eng1" }, { who: "eng10" }], done: [] });
    const run = (k: string) => spawnSync("node", [CORE + "/status.mjs", JSON.stringify({ [k]: "busy" })], { env: env(), encoding: "utf8" });
    expect(run("eng1").status).toBe(0);
    const people = read(data("team-status.json")).people;
    expect(people[0].now).toBe("busy");
    expect(people[1].now).toBeUndefined();
    write(data("team-status.json"), { updated: "x", people: [{ who: "eng10" }, { who: "eng11" }], done: [] });
    expect(run("eng1").stderr).toContain("NO UNIQUE MATCH");
    expect(run("eng11").status).toBe(0);
  });

  it("team refuses a brief missing its required lines, before touching any worktree", () => {
    write(data("tasks/T2-x.md"), "# T2\n\nTarget: a.png\n\nDone = it works\n");
    git("add", "-A"); git("commit", "-q", "-m", "brief");
    const r = spawnSync(BIN, ["team", "engx", "feature/x", ".ringmaster/tasks/T2-x.md"], { env: teamEnv(), encoding: "utf8" });
    expect(r.stderr).toContain("missing Stop if: Settled:");
    expect(fs.existsSync(path.join(dir, "proj-team"))).toBe(false);
  });

  it("team opens a member in its own worktree, with its role, install and tools from the config", { timeout: 30_000 }, async () => {
    write(data("tasks/T3-y.md"), "# T3\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n");
    git("add", "-A"); git("commit", "-q", "-m", "brief");
    config({ roles: { "*": "docs/ROLE.md" }, readFirst: ["AGENTS.md"], install: "touch installed", allowedTools: ["Bash(pnpm:*)"] });
    // the terminal: a stand-in that records what it was asked to run
    const term = dir + "/term", rec = dir + "/term.args";
    // written whole, then renamed into place: the test reads it as soon as it exists
    write(term, `#!/bin/bash\n{ printf '%s\\n' "$PWD" "$@"; env | grep '^RINGMASTER_'; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
    fs.chmodSync(term, 0o755);
    write(dir + "/machine.json", { terminal: term });
    const r = spawnSync(BIN, ["team", "lev", "feature/y", ".ringmaster/tasks/T3-y.md"], { env: teamEnv(PM), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`Opened lev in ${dir}/proj-team/lev on feature/y`);
    const wt = dir + "/proj-team/lev";
    expect(execFileSync("git", ["-C", wt, "branch", "--show-current"], { encoding: "utf8" }).trim()).toBe("feature/y");
    expect(fs.existsSync(wt + "/installed")).toBe(true);
    for (let i = 0; i < 50 && !fs.existsSync(rec); i++) await new Promise(res => setTimeout(res, 100));
    const args = fs.readFileSync(rec, "utf8");
    expect(args.split("\n")[0]).toBe(wt);
    expect(args).toContain("You are proj-lev (lev on the board) on the proj team.");
    expect(args).toContain(`Read AGENTS.md, then docs/ROLE.md (your role), then ${repo}/.ringmaster/tasks/T3-y.md (your task).`);
    expect(args).toContain(`${dir}/h/current/core/report.sh progress`);
    expect(args).toContain("Bash(pnpm:*)");
    expect(args).toContain(`RINGMASTER_PROJECT=${repo}`);
    expect(args).not.toContain("RINGMASTER_PM");
  });

  describe("a brief in a git-ignored notes folder", () => {
    const GOOD = "# T4\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n";
    let rec: string;
    beforeEach(() => {
      write(repo + "/.gitignore", "notes/\n");
      git("add", "-A"); git("commit", "-q", "-m", "ignore notes");
      config({ dataDir: "notes" });
      const term = dir + "/term"; rec = dir + "/term.args";
      write(term, `#!/bin/bash\n{ printf '%s\\n' "$@"; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
      fs.chmodSync(term, 0o755);
      write(dir + "/machine.json", { terminal: term });
    });
    const team = (brief: string) => spawnSync(BIN, ["team", "lev", "feature/n", brief], { env: teamEnv(PM), encoding: "utf8" });
    const prompt = async () => {
      for (let i = 0; i < 50 && !fs.existsSync(rec); i++) await new Promise(res => setTimeout(res, 100));
      return fs.readFileSync(rec, "utf8");
    };

    it("is accepted by absolute path, which the member's prompt carries", { timeout: 30_000 }, async () => {
      write(repo + "/notes/tasks/T4-n.md", GOOD);
      const r = team(repo + "/notes/tasks/T4-n.md");
      expect(r.status, r.stderr).toBe(0);
      expect(await prompt()).toContain(`then ${repo}/notes/tasks/T4-n.md (your task).`);
    });

    it("is accepted by a path relative to the data folder or to the project, passed as an absolute path", { timeout: 30_000 }, async () => {
      write(repo + "/notes/tasks/T4-n.md", GOOD);
      const r = team("tasks/T4-n.md");
      expect(r.status, r.stderr).toBe(0);
      expect(await prompt()).toContain(`then ${repo}/notes/tasks/T4-n.md (your task).`);
      fs.rmSync(rec); spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });
      const r2 = team("notes/tasks/T4-n.md");
      expect(r2.status, r2.stderr).toBe(0);
      expect(await prompt()).toContain(`then ${repo}/notes/tasks/T4-n.md (your task).`);
    });

    it("still reads a brief from git, and passes its path as given", { timeout: 30_000 }, async () => {
      // only in git: on the branch, not in the project's checkout
      git("switch", "-q", "-c", "feature/n");
      write(repo + "/docs/T5.md", GOOD);
      git("add", "-A"); git("commit", "-q", "-m", "brief");
      git("switch", "-q", "main");
      expect(fs.existsSync(repo + "/docs/T5.md")).toBe(false);
      const r = team("docs/T5.md");
      expect(r.status, r.stderr).toBe(0);
      expect(await prompt()).toContain("then docs/T5.md (your task).");
    });

    it("a study's prompt carries the studies index, its archived ones left out; another card's doesn't (T400)", { timeout: 30_000 }, async () => {
      const prev = dir + "/previews";
      write(prev + "/s-old/index.html", "<title>The first look</title>");
      write(prev + "/s-gone/index.html", "<title>Put away</title>");
      write(prev + "/.studies.json", { "s-old": { project: "proj", card: "T2", note: "B reads best", at: "2026-11-20T10:00:00.000Z" } });
      write(repo + "/notes/studies-archived.json", { "s-gone": "2026-11-30T10:00:00.000Z" });
      write(dir + "/machine.json", { terminal: dir + "/term", previewsDir: prev });
      write(repo + "/notes/tasks/T7-s.md", GOOD.replace("# T4", "# T7: Intro, a study of three openings"));
      const r = team(repo + "/notes/tasks/T7-s.md");
      expect(r.status, r.stderr).toBe(0);
      const text = await prompt();
      expect(text).toContain("This is a study. Before you start, read the earlier studies related to it");
      expect(text).toContain(`- The first look (found: B reads best) · proj T2 · 2026-11-20 · ${prev}/s-old/index.html`);
      expect(text).not.toContain("Put away");
      fs.rmSync(rec); spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });
      // a card whose words say study (taken.json), its brief's title not
      write(repo + "/notes/taken.json", [{ id: "T8", at: "t", text: "Study the intro's pacing" }]);
      write(repo + "/notes/tasks/T8-p.md", GOOD.replace("# T4", "# T8: Intro pacing"));
      expect(team(repo + "/notes/tasks/T8-p.md").status).toBe(0);
      expect(await prompt()).toContain("This is a study.");
      fs.rmSync(rec); spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });
      write(repo + "/notes/tasks/T9-q.md", GOOD.replace("# T4", "# T9: Intro pacing"));
      expect(team(repo + "/notes/tasks/T9-q.md").status).toBe(0);
      expect(await prompt()).not.toContain("This is a study.");
    });

    it("refuses a missing brief and an incomplete one on disk, as before", () => {
      expect(team(repo + "/notes/tasks/none.md").stderr).toContain(`no brief ${repo}/notes/tasks/none.md (on feature/n or main)`);
      write(repo + "/notes/tasks/T6.md", "# T6\n\nTarget: a\n");
      const r = team(repo + "/notes/tasks/T6.md");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("missing Done = Stop if: Settled:");
      expect(fs.existsSync(path.join(dir, "proj-team"))).toBe(false);
    });
  });
});

describe("session-context handoff", () => {
  const ctxFor = (source?: string) => JSON.parse(execFileSync("node", [CORE + "/session-context.mjs"], { env: env(PM), input: JSON.stringify(source ? { source } : {}), encoding: "utf8" })).hookSpecificOutput.additionalContext as string;
  const handoff = () => data("PM-HANDOFF.md");

  it("includes the handoff on a fresh start", () => {
    fs.writeFileSync(handoff(), "Pick up T9 first.");
    for (const c of [ctxFor("startup"), ctxFor("clear"), ctxFor()]) {
      expect(c).toContain("Your handoff (.ringmaster/PM-HANDOFF.md), written by the PM before you: read it as your starting point.");
      expect(c).toContain("Pick up T9 first.");
    }
  });
  it("leaves it out on resume and compact", () => {
    fs.writeFileSync(handoff(), "Pick up T9 first.");
    expect(ctxFor("resume")).not.toContain("Your handoff");
    expect(ctxFor("compact")).not.toContain("Pick up T9");
  });
  it("adds nothing when there is no handoff file", () => {
    fs.rmSync(handoff(), { force: true });
    expect(ctxFor("startup")).not.toContain("Your handoff");
  });
  it("cuts a long handoff to what fits (T887) and says to read the whole file", () => {
    fs.writeFileSync(handoff(), "a".repeat(20_000) + "TAILMARK");
    const c = ctxFor("startup");
    expect(c).not.toContain("TAILMARK");
    expect(c.length).toBeLessThanOrEqual(9_500);
    expect(c).toContain("[cut here, 20008 characters in all: read the whole of .ringmaster/PM-HANDOFF.md before anything else]");
  });
});

describe("compaction counter (T50)", () => {
  const start = (source: string, session_id = "s1") => execFileSync("node", [CORE + "/session-context.mjs"], { env: env(PM), input: JSON.stringify({ source, session_id }), encoding: "utf8" });
  const count = () => read(state + "/pm-compactions.json");
  it("counts each compaction of a session; a new session (startup, /clear) starts at 0; a resume keeps the count", () => {
    start("startup");
    expect(count()).toEqual({ session: "s1", count: 0 });
    start("compact"); start("compact");
    expect(count()).toEqual({ session: "s1", count: 2 });
    start("resume");
    expect(count()).toEqual({ session: "s1", count: 2 });
    start("clear", "s2");
    expect(count()).toEqual({ session: "s2", count: 0 });
    start("compact", "s2");
    expect(count()).toEqual({ session: "s2", count: 1 });
    // a compact of a session never seen starts it at 1
    start("compact", "s3");
    expect(count()).toEqual({ session: "s3", count: 1 });
  });
  it("only the PM counts; the context still comes when the state can't be written", () => {
    execFileSync("node", [CORE + "/session-context.mjs"], { env: env({}), input: JSON.stringify({ source: "compact", session_id: "s1" }), encoding: "utf8" });
    expect(fs.existsSync(state + "/pm-compactions.json")).toBe(false);
    fs.writeFileSync(state, "not a folder");
    expect(start("compact")).toContain("additionalContext");
  });
});

describe("pre-compact (T50)", () => {
  const steer = (extra: Record<string, string> = PM) => execFileSync("node", [CORE + "/pre-compact.mjs"], { env: env(extra), input: JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto" }), encoding: "utf8" });

  it("is built from the data files: open items, members in flight, held cards, the handoff's promises; no file dumps", () => {
    write(data("decisions.json"), { decide: [{ id: "D400", title: "Tray colour", q: "Which?" }], look: [{ id: "L401", title: "The tray", what: "Open it" }], run: [{ id: "R402", title: "Live restart", what: "Press it" }] });
    write(data("team-status.json"), { updated: new Date().toISOString(), done: ["T1 merged"], people: [
      { who: "PM", now: "reviewing T50" },
      { who: "eng1 (interface)", now: "T50 PM restart: step 5", branch: "feature/old", next: ["T60 next"] },
      { who: "eng2", now: "" },
    ] });
    write(state + "/sessions.json", { members: [{ name: "eng1", branch: "feature/t50-pm-restart", task: "private/tasks/T50.md" }] });
    write(state + "/merge-heads.json", { "feature/t50-pm-restart": { head: "abc1234567", id: "D399", at: "t" } });
    write(data("inbox/eng1.jsonl"), JSON.stringify({ at: "t", kind: "progress", text: "step 4 done" }) + "\n");
    write(data("next.json"), [{ category: "feature", id: "T34", text: "release count", hold: { reason: "after T44 lands", at: "t" } }, { category: "feature", id: "T61", text: "free card" }]);
    write(data("PM-HANDOFF.md"), "# PM handoff\n\n## In flight\nlots of things\n\n## Promises / reminders\n- Remind the designer: omarchy-update\n- Recreate the check-in cron after a /clear\n\n## Later\nnot this\n");
    const out = steer();
    expect(out).toContain("You are the PM of the proj team");
    for (const s of ["D400 (decide) Tray colour", "L401 (look) The tray", "R402 (run) Live restart"]) expect(out).toContain(s);
    expect(out).toContain("- eng1: T50 PM restart: step 5; branch feature/t50-pm-restart (reviewed head abc1234567); next: T60 next; last report (progress): step 4 done");
    expect(out).toContain("- you (PM): reviewing T50");
    expect(out).not.toContain("eng2");
    expect(out).toContain("T34 release count: after T44 lands");
    expect(out).toContain("Queued cards not yet taken: T61 free card");
    expect(out).toContain("- Remind the designer: omarchy-update");
    expect(out).toContain("Recreate the check-in cron");
    expect(out).not.toContain("lots of things");
    expect(out).not.toContain("not this");
    expect(out).toContain("Drop: file contents and diffs");
    expect(out.length).toBeLessThan(3000);
  });
  it("says so when nothing is open, and stays quiet outside the PM", () => {
    const out = steer();
    expect(out).toContain("The board has no open items.");
    expect(out).toContain("No member is in flight.");
    expect(out).toContain("Any promise made to the designer and not yet kept.");
    expect(steer({})).toBe("");
  });
  it("stamps the compaction's time and session for Respond (T281); only the PM's", () => {
    const run = (extra: Record<string, string>) => execFileSync("node", [CORE + "/pre-compact.mjs"], { env: env(extra), input: JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto", session_id: "s1" }), encoding: "utf8" });
    run({});
    expect(fs.existsSync(state + "/pm-compacted.json")).toBe(false);
    const before = Date.now();
    expect(run(PM)).toContain("You are the PM");
    const stamp = read(state + "/pm-compacted.json");
    expect(stamp.session).toBe("s1");
    expect(Date.parse(stamp.at)).toBeGreaterThanOrEqual(before - 1000);
    // the hook itself with no session id, and with stdin that isn't JSON: no stamp, and the steer still goes out
    fs.rmSync(state + "/pm-compacted.json");
    for (const input of [JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto" }), "not json {"]) {
      expect(execFileSync("node", [CORE + "/pre-compact.mjs"], { env: env(PM), input, encoding: "utf8" })).toContain("You are the PM");
      expect(fs.existsSync(state + "/pm-compacted.json")).toBe(false);
    }
  });
  it("is the PM's PreCompact hook", () => {
    const hooks = read(CORE + "/settings/pm-settings.json").hooks;
    expect(JSON.stringify(hooks.PreCompact)).toContain("core/pre-compact.mjs");
  });
});

describe("next.mjs", () => {
  it("lists the designer's queue and takes an item off; a fresh PM is told about it", () => {
    write(data("next.json"), [{ category: "feature", at: "2026-11-22T12:00:00Z", text: "fix the mixer rim" }, { category: "feature", at: "2026-11-22T12:01:00Z", text: "tune audio" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    const ctx = JSON.parse(execFileSync("node", [CORE + "/session-context.mjs"], { env: env(PM), encoding: "utf8" })).hookSpecificOutput.additionalContext;
    expect(ctx).toContain("1. fix the mixer rim");
    expect(ctx).toContain("ringmaster next take <n>");
    expect(run()).toContain("2. [feature] tune audio");
    for (const id of ["T2", "T3"]) write(data(`tasks/${id}-x.md`), `# ${id}: x\n`);
    expect(run("take", "1", "--as", "T3").trim()).toBe("fix the mixer rim"); // a brief needs a number to be named by (T962)
    expect(read(data("next.json")).map((x: { text: string }) => x.text)).toEqual(["tune audio"]);
    expect(() => execFileSync("node", [CORE + "/next.mjs", "take", "5"], { env: env(), stdio: "pipe" })).toThrow();
    // by card number, wherever the line sits now
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T1" }, { category: "feature", at: "t", text: "b", id: "T2" }]);
    expect(run().split("\n")[1]).toContain("2. T2 [feature] b");
    expect(run("take", "T2").trim()).toBe("b");
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T1"]);
  });

  it("take records the item in taken.json under its card number, or under --as", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T28" }, { category: "feature", at: "t", text: "b" }, { category: "feature", at: "t", text: "c", id: "T9" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    for (const id of ["T28", "NA1", "T9"]) write(data(`tasks/${id}-x.md`), `# ${id}: x\n`);
    expect(run("take", "T28").trim()).toBe("a");
    expect(read(data("taken.json")).map((x: { id: string; text: string }) => [x.id, x.text])).toEqual([["T28", "a"]]);
    // renamed as it's taken: recorded under the new code
    expect(run("take", "1", "--as", "NA1").trim()).toBe("b");
    expect(read(data("taken.json")).map((x: { id: string }) => x.id)).toEqual(["T28", "NA1"]);
    expect(run("take", "T9", "--as", "QC2").trim()).toBe("c");
    const taken = read(data("taken.json"));
    expect(taken.map((x: { id: string }) => x.id)).toEqual(["T28", "NA1", "QC2"]);
    expect(taken[0].at).toMatch(/^\d{4}-\d\d-\d\dT/);
    // T503: the id it was queued under kept as `was` (its card chat follows it); none for a card with no id, or no --as
    expect(taken.map((x: { was?: string }) => x.was)).toEqual([undefined, undefined, "T9"]);
    expect(read(data("next.json"))).toEqual([]);
    // --as with no value is a usage error and takes nothing
    write(data("next.json"), [{ category: "feature", at: "t", text: "d", id: "T5" }]);
    expect(() => execFileSync("node", [CORE + "/next.mjs", "take", "T5", "--as"], { env: env(PM), stdio: "pipe" })).toThrow();
    expect(read(data("next.json")).length).toBe(1);
  });

  it("take keeps the card's screenshots in taken.json (T73: the merge decide shows them)", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "zooms on tap", id: "T60", images: ["attachments/a.png"] }, { category: "feature", at: "t", text: "plain", id: "T61" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    for (const id of ["T60", "T61"]) write(data(`tasks/${id}-x.md`), `# ${id}: x\n`);
    run("take", "T60");
    run("take", "T61");
    const taken = read(data("taken.json"));
    expect(taken[0].images).toEqual(["attachments/a.png"]);
    expect("images" in taken[1]).toBe(false);
  });

  it("holds an item with its reason, lists it, unholds it; take clears it", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30" }, { category: "feature", at: "t", text: "b", id: "T31" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    const fails = (...a: string[]) => spawnSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" }).status;
    run("hold", "T30", "after the switcher, same header");
    run("hold", "2", "  waits on T30 ");
    const [a, b] = read(data("next.json"));
    expect(a.hold.reason).toBe("after the switcher, same header");
    expect(a.hold.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(b.hold.reason).toBe("waits on T30");
    expect(run()).toContain("1. T30 [feature] a  (queued t)\n   held: after the switcher, same header");
    run("unhold", "T31");
    expect(read(data("next.json"))[1].hold).toBeUndefined();
    expect(run()).not.toContain("waits on T30");
    // no reason, or no such item: a usage error that changes nothing
    expect(fails("hold", "T31")).toBe(2);
    expect(fails("hold", "T31", "  ")).toBe(2);
    expect(fails("hold", "T99", "x")).toBe(2);
    expect(fails("unhold", "T99")).toBe(2);
    expect(read(data("next.json"))[1].hold).toBeUndefined();
    // taken: off the queue with its hold, and taken.json carries none
    write(data("tasks/T30-x.md"), "# T30: x\n");
    expect(run("take", "T30").trim()).toBe("a");
    expect(JSON.stringify(read(data("next.json")))).not.toContain("hold");
    expect(read(data("taken.json"))[0].hold).toBeUndefined();
  });

  it("a hold names the cards it waits for with --after (T116); an unknown one is refused; one without works as before", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30" }, { category: "feature", at: "t", text: "b", id: "T31" }, { category: "feature", at: "t", text: "c", id: "T32" }]);
    // T12 finished: its taken card says so (T131: a done line naming it no longer makes it known)
    write(data("taken.json"), [{ id: "T87", text: "running", at: "t" }, { id: "T12", text: "the mixer", at: "t", finished: { by: "merge", at: "t" } }]);
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng2", now: "T90 · the rim" }] });
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    const fail = (...a: string[]) => spawnSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    // a queued card, a taken one, a member's, a finished one's: all known; spaces or commas, any case, each once
    expect(run("hold", "T30", "after T87 and T31", "--after", "t87, T31,T87").trim()).toBe("Held: T30 (after T87, T31)");
    run("hold", "T32", "after the mixer", "--after", "T12 T90");
    const [a, , c] = read(data("next.json"));
    expect(a.hold).toEqual({ reason: "after T87 and T31", at: expect.stringMatching(/^\d{4}-/), after: ["T87", "T31"], stacked: ["T87", "T31"] });
    expect(c.hold.after).toEqual(["T12", "T90"]);
    expect(run()).toContain("1. T30 [feature] a  (queued t)\n   held: after T87 and T31 (after T87, T31)");
    // unknown, or the card itself: refused with what it looked for, nothing written
    const r = fail("hold", "T31", "x", "--after", "T87,T999");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("T999 isn't a known card. Looked on the queue, the taken cards, the members' work and main's merges.");
    expect(fail("hold", "T31", "x", "--after", "T31").stderr).toContain("T31 is this card");
    expect(fail("hold", "T31", "x", "--after").status).toBe(2);
    expect(read(data("next.json"))[1].hold).toBeUndefined();
    // add --hold … --after the same; --after without --hold is a usage error
    expect(run("add", "d", "--hold", "after T87", "--after", "T87", "--category", "fix").trim()).toMatch(/^Queued: (T\d+ )?\[fix\] d \(held: after T87 \(after T87\)\)$/);
    expect(read(data("next.json")).at(-1).hold.after).toEqual(["T87"]);
    expect(fail("add", "e", "--hold", "x", "--after", "T404").status).toBe(2);
    expect(fail("add", "e", "--after", "T87").status).toBe(2);
    expect(read(data("next.json")).length).toBe(4);
    // an old hold, no --after: as before, no `after` key, listed with its reason alone
    run("hold", "T31", "waits on the designer");
    expect(read(data("next.json"))[1].hold).toEqual({ reason: "waits on the designer", at: expect.any(String) });
    expect(run()).toContain("held: waits on the designer\n");
  });
});

describe("ringmaster init", () => {
  it("adds its files and touches none of the project's own; a second run adds nothing", () => {
    fs.rmSync(path.join(repo, ".ringmaster"), { recursive: true });
    git("init", "-q", "-b", "main");
    const own = { "CLAUDE.md": "# mine\n", "AGENTS.md": "# rules\n", ".claude/settings.json": "{}\n", ".gitignore": "dist/\n" };
    for (const [f, t] of Object.entries(own)) write(path.join(repo, f), t);
    git("add", "-A"); git("commit", "-q", "-m", "x");
    const before = Object.fromEntries(Object.keys(own).map(f => [f, fs.statSync(path.join(repo, f)).mtimeMs]));
    const out = execFileSync(BIN, ["init"], { cwd: repo, env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(out).toContain("added .ringmaster/config.json");
    for (const [f, t] of Object.entries(own)) {
      expect(fs.readFileSync(path.join(repo, f), "utf8")).toBe(t);
      expect(fs.statSync(path.join(repo, f)).mtimeMs).toBe(before[f]);
    }
    expect(git("status", "--porcelain").trim().split("\n")).toEqual(["?? .ringmaster/"]);
    expect(read(path.join(repo, ".ringmaster/config.json"))).toEqual({ name: "proj", dataDir: ".ringmaster" });
    // the volatile files stay out of git; the config, the ledger and the briefs go in
    expect(git("status", "--porcelain", "--untracked-files=all").trim().split("\n").sort()).toEqual([
      "?? .ringmaster/.gitignore", "?? .ringmaster/config.json", "?? .ringmaster/decided.md", "?? .ringmaster/knowledge/index.md", "?? .ringmaster/tasks/.gitkeep"]);
    expect(read(dir + "/machine.json").projects).toEqual([repo]);
    expect(execFileSync(BIN, ["init"], { cwd: repo, env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" })).toContain("set up already");
  });

  it("keeps an existing project's data folder", () => {
    config({ dataDir: "docs" });
    const out = execFileSync(BIN, ["init", "--data", ".ringmaster"], { cwd: repo, env: env(), encoding: "utf8" });
    expect(out).toContain("added docs/decided.md");
    expect(fs.existsSync(path.join(repo, ".ringmaster/.gitignore"))).toBe(false);
  });
});

describe("main guards", () => {
  // The harness runs scripts as HARNESS/current/core/<x>.mjs, a link: process.argv[1] is the link path and
  // import.meta.url the real one, so a guard comparing them raw never runs its main block.
  // reads: core
  const scripts = fs.readdirSync(CORE).filter(f => f.endsWith(".mjs")).map(f => [f, fs.readFileSync(path.join(CORE, f), "utf8")] as const);

  it("every script's main guard compares real paths through isMain", () => {
    const raw = scripts.filter(([f, src]) => f !== "queue-lib.mjs" && /process\.argv\[1\][^\n]*import\.meta|import\.meta[^\n]*process\.argv\[1\]|import\.meta\.main/.test(src));
    expect(raw.map(([f]) => f)).toEqual([]);
    expect(scripts.filter(([, src]) => /isMain\(import\.meta\.url\)/.test(src)).map(([f]) => f)).toEqual(["agents.mjs", "agy-member.mjs", "answer.mjs", "asker.mjs", "bench-later.mjs", "brief-checks.mjs", "card-chat.mjs", "card-review.mjs", "checkin.mjs", "codex-member.mjs", "codex.mjs", "commit-hook.mjs", "concepts.mjs", "decisions.mjs", "discovery-box.mjs", "discovery.mjs", "doctor.mjs", "done.mjs", "experiments.mjs", "feedback-sort.mjs", "feedback.mjs", "flaky.mjs", "frames.mjs", "heavy.mjs", "idea-cmd.mjs", "kept-asks.mjs", "knowledge-check.mjs", "knowledge.mjs", "laptop.mjs", "launchd.mjs", "looks.mjs", "machine.mjs", "merge.mjs", "metrics.mjs", "overnight.mjs", "page.mjs", "permission.mjs", "phone.mjs", "pm-agy.mjs", "pm-codex.mjs", "pm-config.mjs", "pm-restart.mjs", "pool.mjs", "pr.mjs", "pre-push.mjs", "previews.mjs", "proc.mjs", "release-scan.mjs", "release.mjs", "review-gate.mjs", "reviewed.mjs", "rule-guard.mjs", "security-review.mjs", "self-review.mjs", "session-context.mjs", "sessions.mjs", "show.mjs", "slots.mjs", "stamps.mjs", "start-next.mjs", "stats.mjs", "status.mjs", "suite.mjs", "tiers.mjs", "tool-guard.mjs", "withdraw.mjs"]);
  });

  it("guarded scripts run through a linked copy, as from HARNESS/current", () => {
    fs.mkdirSync(dir + "/h");
    fs.symlinkSync(ROOT, dir + "/h/current");
    const linked = dir + "/h/current/core";
    expect(JSON.parse(execFileSync("node", [linked + "/looks.mjs", "check"], { env: env(), encoding: "utf8" }))).toEqual({ ok: [], bad: {} });
    config({ wholeSuite: {} });
    const input = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "pnpm test" }, cwd: "/x" };
    const out = execFileSync("node", [linked + "/tool-guard.mjs"], { input: JSON.stringify(input), env: env({ RINGMASTER_PC: "pc" }), encoding: "utf8" });
    expect(JSON.parse(out).hookSpecificOutput.permissionDecisionReason).toContain("No whole-suite");
    expect(execFileSync("node", [linked + "/machine.mjs", "get", "terminal"], { env: env(), encoding: "utf8" })).toBe("\n");
  });
});

describe("the PM's session name (D252)", () => {
  const pmName = () => execFileSync("bash", ["-c", `eval "$(node ${CORE}/env.mjs)"; printf %s "$pm_name"`], { env: env(), encoding: "utf8" });
  it("is pm-<project> unless the config's pmName says otherwise", () => {
    config();
    expect(pmName()).toBe("pm-proj");
    config({ pmName: "pm-sample" });
    expect(pmName()).toBe("pm-sample");
  });
});

describe("merge guard (T48)", () => {
  const run = (script: string, ...a: string[]) => {
    try { return { out: execFileSync("node", [CORE + "/" + script, ...a], { env: env(PM), encoding: "utf8", stdio: "pipe" }), code: 0 }; }
    catch (e) { const x = e as { stdout: string; stderr: string; status: number }; return { out: x.stdout + x.stderr, code: x.status }; }
  };
  const merge = (command: string) => {
    const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo }), env: env({ ...PM, RINGMASTER_PC: "pc" }), encoding: "utf8" });
    return { deny: r.stdout ? (JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason as string) : "", err: r.stderr };
  };
  const commit = (msg: string) => git("commit", "-q", "--allow-empty", "-m", msg);
  const queue = () => read(data("decisions.json"));
  const ask = (id: string, extra: object = {}) => run("ask.mjs", JSON.stringify({ id, feature: "F", title: `Merge ${id}?`, q: "q", newBecause: "new", kind: "feature", ...extra }));
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    commit("base");
    git("checkout", "-q", "-b", "feature/x");
    commit("x1");
    git("checkout", "-q", "main");
  });

  it("ask stamps the branch head on a decide, and refuses a branch that doesn't exist", () => {
    const r = ask("D1", { branch: "feature/x" });
    expect(r.code).toBe(0);
    const head = git("rev-parse", "feature/x").trim();
    expect(queue().decide[0].head).toBe(head.slice(0, 10));
    const bad = ask("D2", { branch: "feature/nope" });
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("branch feature/nope not found");
    expect(queue().decide.map((d: { id: string }) => d.id)).toEqual(["D1"]);
  });

  it("keeps the recorded head through ringmaster answer", () => {
    ask("D1", { branch: "feature/x" });
    const head = git("rev-parse", "feature/x").trim();
    run("answer.mjs", "D1", "Hold");
    expect(queue().decide).toEqual([]);
    expect(read(state + "/merge-heads.json")["feature/x"].head).toBe(head.slice(0, 10));
    expect(merge("git merge --no-ff feature/x -m 'Merge x'").deny).toBe("");
    git("checkout", "-q", "feature/x");
    commit("x2 unseen");
    git("checkout", "-q", "main");
    expect(merge("git merge --no-ff feature/x -m 'Merge x'").deny).toContain("x2 unseen");
  });

  it("refuses a merge when the branch moved past the recorded head, listing the new commits; allows it unchanged", () => {
    ask("D1", { branch: "feature/x" });
    expect(merge("git merge --no-ff feature/x -m 'Merge x'")).toEqual({ deny: "", err: "" });
    git("checkout", "-q", "feature/x");
    commit("x2 landed after review");
    git("checkout", "-q", "main");
    const r = merge("git merge --no-ff feature/x -m 'Merge x'");
    expect(r.deny).toContain("feature/x has moved");
    expect(r.deny).toContain("x2 landed after review");
    expect(r.deny).not.toContain("x1");
    // built on the recorded head: the reviewer's pass, not a new ask (T553; test/tool-guard.test.ts has the rest)
    expect(r.deny).toContain("review it, ringmaster reviewed feature/x");
    expect(merge("git -C . merge feature/x").deny).toContain("x2 landed after review");
    expect(merge("git merge --abort").deny).toBe("");
    expect(merge("git log feature/x").deny).toBe("");
  });

  it("allows a recorded short hash that prefixes the head, and a merge of a branch with nothing recorded, with a note", () => {
    const head = git("rev-parse", "feature/x").trim();
    write(data("decisions.json"), { decide: [{ id: "D1", branch: "feature/x", head: head.slice(0, 8) }], look: [], run: [] });
    expect(merge("git merge feature/x").deny).toBe("");
    const none = merge("git merge --no-ff feature/x -m 'with a branch name feature/y'");
    expect(none.deny).toBe("");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    expect(merge("git merge feature/x").err).toContain("no recorded head for feature/x");
  });

  it("uses the paired look's head for a decide with no branch of its own", () => {
    const head = git("rev-parse", "feature/x").trim();
    write(data("decisions.json"), { decide: [{ id: "D1", q: "Merge?" }], look: [{ id: "L1", for: "D1", branch: "feature/x", verifiedAt: head.slice(0, 10) }], run: [] });
    expect(merge("git merge feature/x").deny).toBe("");
    git("checkout", "-q", "feature/x");
    commit("x2 after the look");
    git("checkout", "-q", "main");
    expect(merge("git merge feature/x").deny).toContain("x2 after the look");
    // answering the decide keeps the look's head too
    write(data("decisions-answers.json"), { D1: "Hold" });
    run("answer.mjs", "D1");
    expect(merge("git merge feature/x").deny).toContain("x2 after the look");
  });
});
