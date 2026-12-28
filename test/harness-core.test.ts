// The harness core, run as the hooks and the CLI run it, against a scratch project (test/helpers/harness.ts): context limits, the look gate, the decisions ledger, report.sh and ringmaster reply.
// T335 split harness-core.test.ts by its describes into harness-core*.test.ts so a suite run's workers share it; the
// slow CLI runs are in harness-sync and harness-pc-start-* (T126).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, BIN, dir, repo, state, env, PM, data, write, read, guard, git, claudeRuns } from "./helpers/harness";

describe("context limits", () => {
  it("the doorbell compacts the PM from 120k (D-PMctx), and anyway from 400k; members stay at 200k", () => {
    // reads: core/settings
    const l = read(CORE + "/settings/context-limits.json");
    // T63: the warning's second cap is the ring's red (300k); the PM compacts at a finishing point from 120k (D-PMctx,
    // superseding D-T81context's 200k), under both. The top-level compactAt is the PM's; the members' is their own
    expect(l.caps).toEqual([250000, 300000]);
    expect(l.compactAt).toBe(120000);
    expect(l.members.compactAt).toBe(200000);
    expect(l.compactAt).toBeLessThan(Math.min(...l.caps));
    expect(l.compactBy).toBe(400000);
  });

  it("after its first compaction the PM compacts 80k past its floor, and from 170k anyway (T142, D-review080)", () => {
    const l = read(CORE + "/settings/context-limits.json");
    expect(l.compactAfter).toBe(80000);
    expect(l.compactForce).toBe(170000);
    expect(l.compactForce).toBeLessThan(Math.min(...l.caps));
    expect(l.compactForce).toBeLessThan(l.compactBy);
  });
});

describe("look gate", () => {
  const looks = (...a: string[]) => execFileSync("node", [CORE + "/looks.mjs", ...a], { env: env(), encoding: "utf8", stdio: "pipe" });
  const tryAdd = (look: object) => { try { looks("add", JSON.stringify(look)); return ""; } catch (e) { return String((e as { stderr: string }).stderr); } };
  beforeEach(() => {
    git("init", "-q", "-b", "feat/x");
    git("commit", "-q", "--allow-empty", "-m", "x", "--date", new Date(Date.now() - 60000).toISOString());
    git("branch", "main");
    write(path.join(repo, "shots/a.png"), "pixels a");
    write(path.join(repo, "ref/target.png"), "the reference");
  });
  const look = { id: "L1", what: "w", link: "http://localhost:5173", branch: "feat/x", kind: "feature", screenshot: "shots/a.png", target: "ref/target.png" };

  it("adds a checked look, stamped with its branch head", () => {
    expect(tryAdd({ ...look, target: undefined })).toContain("no target");
    expect(tryAdd(look)).toBe("");
    const added = read(data("decisions.json")).look[0];
    expect(git("rev-parse", "HEAD").startsWith(added.verifiedAt)).toBe(true);
    expect(guard({})).toBe("");
  });

  it("adds a visual decision's look `for` a decide on the queue; refuses one for a decide that isn't, or a second look for it (T36)", () => {
    write(data("decisions.json"), { decide: [{ id: "D288", q: "Which header?" }], look: [], run: [] });
    expect(tryAdd({ ...look, for: "D9" })).toContain("L1 is for D9, which isn't a decide on the queue");
    expect(tryAdd({ ...look, for: "" })).toContain("isn't a decide on the queue");
    expect(read(data("decisions.json")).look).toEqual([]);
    expect(tryAdd({ ...look, for: "D288" })).toBe("");
    expect(read(data("decisions.json")).look[0]).toMatchObject({ id: "L1", for: "D288" });
    write(path.join(repo, "shots/b.png"), "pixels b");
    expect(tryAdd({ ...look, id: "L2", screenshot: "shots/b.png", for: "D288" })).toContain("L1 is already the look for D288");
  });

  it("refuses a reused screenshot, and blocks the PM once the branch moves on", () => {
    expect(tryAdd(look)).toBe("");
    expect(tryAdd({ ...look, id: "L2" })).toContain("used by another look");
    write(path.join(repo, "shots/b.png"), "pixels a");
    expect(tryAdd({ ...look, id: "L2", screenshot: "shots/b.png" })).toContain("already used by L1");
    git("commit", "-q", "--allow-empty", "-m", "y", "--date", new Date(Date.now() + 60000).toISOString());
    expect(guard({})).toContain("L1 (stale");
    expect(JSON.parse(looks("check")).bad.L1).toContain("stale");
  });
});

describe("look gate: --relook (T152)", () => {
  const looks = (...a: string[]) => execFileSync("node", [CORE + "/looks.mjs", ...a], { env: env(), encoding: "utf8", stdio: "pipe" });
  const tryAdd = (look: object, ...a: string[]) => { try { return { ok: true, out: looks("add", JSON.stringify(look), ...a) }; } catch (e) { return { ok: false, out: String((e as { stderr: string }).stderr) }; } };
  const t0 = Math.floor(Date.now() / 1000) - 3600;
  /** A commit dated `at` seconds after t0 (author and committer), writing each file given. */
  const commit = (at: number, msg: string, files: Record<string, string> = {}, ...extra: string[]) => {
    for (const [f, v] of Object.entries(files)) write(path.join(repo, f), v);
    git("add", "-A");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", msg, ...extra], { stdio: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: `@${t0 + at}`, GIT_COMMITTER_DATE: `@${t0 + at}` } });
    return git("rev-parse", "--short=7", "HEAD").trim();
  };
  /** A screenshot taken `at` seconds after t0. */
  const shoot = (f: string, pixels: string, at: number) => { write(path.join(repo, f), pixels); fs.utimesSync(path.join(repo, f), t0 + at, t0 + at); };
  const look = { id: "L-T150", what: "w", branch: "feat/x", kind: "feature", screenshot: "shots/a.png", target: "ref/target.png" };
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    commit(0, "base", { "board/src/App.tsx": "v1", "core/x.mjs": "// x", "ref/target.png": "the reference", ".gitignore": "shots/\n" });
    git("checkout", "-q", "-b", "feat/x");
    commit(10, "T150 step 1: the burst", { "board/src/Burst.tsx": "rays" });
  });

  it("a capture older than a comment-only commit passes, naming the commit; without --relook it's refused as before", () => {
    shoot("shots/a.png", "pixels a", 20);
    const fix = commit(30, "T150 review: comments", { "core/x.mjs": "// x, said better" });
    expect(tryAdd(look).out).toContain("screenshot is older than feat/x's head commit");
    const r = tryAdd(look, "--relook", "L-T150");
    expect(r.ok).toBe(true);
    expect(r.out).toContain(`${fix} T150 review: comments (nothing rendered)`);
    expect(read(data("decisions.json")).look[0].relook).toMatchObject({ of: "L-T150" });
    expect(JSON.parse(looks("check"))).toEqual({ ok: ["L-T150"], bad: {} });
  });

  it("refuses when a commit since the capture touches board/, naming the commit and the file", () => {
    shoot("shots/a.png", "pixels a", 20);
    const fix = commit(30, "T150 review: thinner rays", { "board/src/Burst.tsx": "thinner rays" });
    const r = tryAdd(look, "--relook", "L-T150");
    expect(r.ok).toBe(false);
    expect(r.out).toContain(`re-look of L-T150: ${fix} (T150 review: thinner rays) touches board/src/Burst.tsx, after the screenshot`);
    expect(read(data("decisions.json")).look).toEqual([]);
  });

  it("after a rebase with nothing rendered new, a look reuses the earlier look's screenshot; a board/ change on main brought in refuses", () => {
    shoot("shots/a.png", "pixels a", 20);
    expect(tryAdd({ ...look, id: "L-T134" }).ok).toBe(true);
    // main moves on with a core-only commit; the branch is rebased onto it (same patch, new commits)
    git("checkout", "-q", "main");
    const onMain = commit(40, "T999: core only", { "core/y.mjs": "// y" });
    git("checkout", "-q", "feat/x");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "main"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: `@${t0 + 50}` } });
    write(data("decisions.json"), { decide: [], look: [], run: [] }); // L-T134 answered
    const again = { ...look, id: "L-T134b" };
    expect(tryAdd(again).out).toContain("screenshot is older than feat/x's head commit");
    const r = tryAdd(again, "--relook", "L-T134");
    expect(r.ok).toBe(true);
    expect(r.out).toContain(`${onMain} T999: core only (nothing rendered)`);
    expect(r.out).not.toContain("T150 step 1");
    // once more after main brings in a board/ change: refused, naming it
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    git("checkout", "-q", "main");
    const board = commit(60, "T998: a board change", { "board/src/App.tsx": "v2" });
    git("checkout", "-q", "feat/x");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "main"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: `@${t0 + 70}` } });
    const r2 = tryAdd({ ...look, id: "L-T134c" }, "--relook", "L-T134");
    expect(r2.ok).toBe(false);
    expect(r2.out).toContain(`${board} (T998: a board change) touches board/src/App.tsx`);
  });

  it("refuses --relook of a look with no recorded head, saying so", () => {
    shoot("shots/a.png", "pixels a", 20);
    commit(30, "comments", { "core/x.mjs": "// z" });
    expect(tryAdd({ ...look, id: "L2" }, "--relook", "L-old").out).toContain("no record of L-old's verified head");
  });
});

describe("decisions ledger", () => {
  const run = (script: string, ...a: string[]) => {
    try { return { out: execFileSync("node", [CORE + "/" + script, ...a], { env: env(PM), encoding: "utf8", stdio: "pipe" }), code: 0 }; }
    catch (e) { const x = e as { stdout: string; stderr: string; status: number }; return { out: x.stdout + x.stderr, code: x.status }; }
  };
  const ledger = () => fs.readFileSync(data("decided.md"), "utf8");

  it("records an answer in the designer's words under its feature, and clears it", () => {
    write(data("decisions.json"), { decide: [{ id: "D1", feature: "Mixer", title: "Mixer glass: frosted or clear?", q: "q" }], look: [], run: [] });
    write(data("decisions-answers.json"), { D1: "clear, with a faint rim" });
    const r = run("answer.mjs", "D1");
    expect(r.code).toBe(0);
    expect(r.out).toContain("recorded in .ringmaster/decided.md");
    expect(ledger()).toMatch(/## Mixer\n- D1 · \d{4}-\d\d-\d\d · Mixer glass: frosted or clear\? — clear, with a faint rim/);
    expect(read(data("decisions.json")).decide).toEqual([]);
    expect(read(data("decisions-answers.json"))).toEqual({});
  });

  it("keeps the item's rec on its line, with how the answer stood to it", () => {
    write(data("decisions.json"), { decide: [
      { id: "D1", feature: "Mixer", title: "Merge T40?", q: "q", rec: "Merge: it's reviewed", options: ["Merge", "Hold"] },
      { id: "D2", feature: "Mixer", title: "Merge T41?", q: "q", rec: "Merge", options: ["Merge", "Hold"] },
      { id: "D3", feature: "Mixer", title: "Name it?", q: "q" },
    ], look: [], run: [] });
    run("answer.mjs", "D1", "Merge: and tag it");
    run("answer.mjs", "D2", "Hold");
    run("answer.mjs", "D3", "Bench");
    expect(ledger()).toContain("— Merge: and tag it [rec: Merge: it's reviewed · with]\n");
    expect(ledger()).toContain("— Hold [rec: Merge · against]\n");
    expect(ledger()).toMatch(/Name it\? — Bench\n/);
  });

  it("keeps a decide item's link, warns when one naming a look has none, and refuses a link that isn't one", () => {
    const base = { feature: "Bench", q: "Which background, as in L211?", newBecause: "new screen" };
    const bare = run("ask.mjs", JSON.stringify({ ...base, id: "D5", title: "Bench background" }));
    expect(bare.code).toBe(0);
    expect(bare.out).toContain('D5 names L211 but has no "link"');
    const linked = run("ask.mjs", JSON.stringify({ ...base, id: "D6", title: "Bench background again", link: "http://localhost:5173/?scenario=bench" }));
    expect(linked.out).not.toContain("Warning");
    expect(read(data("decisions.json")).decide.map((d: { id: string; link?: string }) => [d.id, d.link])).toEqual([["D5", undefined], ["D6", "http://localhost:5173/?scenario=bench"]]);
    expect(run("ask.mjs", JSON.stringify({ ...base, id: "D7", title: "x", link: "the bench page" })).code).toBe(1);
    expect(run("ask.mjs", JSON.stringify({ id: "D8", feature: "Bench", title: "Name it?", q: "Name the bench?", newBecause: "new" })).out).not.toContain("Warning");
  });

  it("won't add a question without saying why it isn't settled, and marks what it supersedes", () => {
    write(data("decisions.json"), { decide: [{ id: "D1", feature: "Mixer", title: "Mixer glass: frosted or clear?", q: "q" }], look: [], run: [] });
    run("answer.mjs", "D1", "clear");
    const ask = { id: "D2", feature: "Mixer", title: "Should the mixer glass be frosted?", q: "Frosted mixer glass?" };
    const refused = run("ask.mjs", JSON.stringify(ask));
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("D1");
    expect(run("ask.mjs", JSON.stringify({ ...ask, supersedes: "D1" })).code).toBe(0);
    run("answer.mjs", "D2", "frosted after all");
    expect(ledger()).toContain("— clear (superseded by D2)");
    const ctx = JSON.parse(run("session-context.mjs").out).hookSpecificOutput.additionalContext;
    expect(ctx).toContain("frosted after all");
    expect(ctx).not.toContain("— clear");
  });
});

describe("report.sh", () => {
  it("appends a line to the member's inbox in the main checkout, from a worktree, with the head on done", () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "x");
    git("worktree", "add", "-q", dir + "/team/eng1", "-b", "feature/x");
    const run = (...a: string[]) => execFileSync("bash", [CORE + "/report.sh", ...a], { cwd: dir + "/team/eng1", env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(run("progress", "step one")).toContain("Don't message the PM");
    expect(run("done", "it landed")).toMatch(/send the PM one line.*: it landed \(Its review didn't start: .+\)\n$/);
    // done names the queued cards nobody has held, so the PM triages as it hears
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30" }, { category: "feature", at: "t", text: "b", id: "T31", hold: { reason: "x", at: "t" } }, { category: "feature", at: "t", text: "c", id: "T32" }]);
    expect(run("done", "again")).toMatch(/: again \(.+\) · 2 cards queued: T30, T32\n$/);
    expect(run("blocked", "stuck")).toMatch(/: stuck\n$/);
    const lines = fs.readFileSync(data("inbox/eng1.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines.map(l => l.kind + ":" + l.text)).toEqual(["progress:step one", "done:it landed", "done:again", "blocked:stuck"]);
    expect(lines[1].hash).toMatch(/^[0-9a-f]{8}$/);
    // done carries the worktree's branch (a send-back resumes that branch's conversation, core/reply.mjs); others don't
    expect(lines.map(l => l.branch ?? null)).toEqual([null, "feature/x", "feature/x", null]);
    expect(fs.existsSync(dir + "/team/eng1/.ringmaster/inbox")).toBe(false);
    expect(() => execFileSync("bash", [CORE + "/report.sh", "later", "x"], { env: env(), stdio: "pipe" })).toThrow();
  });

  it("names the member, never another checkout's folder: a run from the private repo uses the pool slot, or refuses (T362)", () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "x");
    git("worktree", "add", "-q", dir + "/proj-team/eng3", "-b", "feature/y");
    const priv = dir + "/private";
    fs.mkdirSync(priv);
    execFileSync("git", ["-C", priv, "-c", "user.name=t", "-c", "user.email=t@t", "init", "-q", "-b", "master"]);
    execFileSync("git", ["-C", priv, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "r"]);
    const run = (cwd: string, extra: Record<string, string> = {}) => execFileSync("bash", [CORE + "/report.sh", "done", "T9 landed"], { cwd, env: env(extra), encoding: "utf8", stdio: "pipe" });
    // the private repo with no slot: refused, nothing written
    expect(() => run(priv)).toThrow(/run it from your worktree/);
    // nor the project's main checkout
    expect(() => run(repo)).toThrow(/run it from your worktree/);
    expect(fs.existsSync(data("inbox/private.jsonl"))).toBe(false);
    // in a pool slot: the slot's name, its worktree's head and branch
    expect(run(priv, { RINGMASTER_SLOT: "eng3" })).toContain(" feature/y: T9 landed");
    const line = JSON.parse(fs.readFileSync(data("inbox/eng3.jsonl"), "utf8").trim());
    expect(line).toMatchObject({ kind: "done", text: "T9 landed", branch: "feature/y", hash: git("-C", dir + "/proj-team/eng3", "rev-parse", "--short=8", "HEAD").trim() });
    expect(fs.existsSync(data("inbox/private.jsonl"))).toBe(false);
  });

  it("rings the PM on question and blocked: a member line in bell.jsonl where the board writes its own", () => {
    const run = (...a: string[]) => execFileSync("bash", [CORE + "/report.sh", ...a], { cwd: repo, env: env({ REPORT_NAME: "eng10" }), encoding: "utf8" });
    const bells = (f: string) => fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
    // not registered yet (the PM on its old harness): the state folder, nothing in the checkout
    run("question", "which port?");
    expect(bells(data("bell.jsonl"))).toEqual([]);
    expect(bells(state + "/bell.jsonl")).toMatchObject([{ v: 1, kind: "member", who: "eng10", said: "question", text: "which port?" }]);
    write(dir + "/machine.json", { projects: [repo] });
    run("progress", "step one");
    run("done", "landed");
    run("blocked", "no PC");
    run("question", "and the other?");
    const b = bells(data("bell.jsonl"));
    expect(b.map(l => `${l.who} ${l.said}: ${l.text}`)).toEqual(["eng10 blocked: no PC", "eng10 question: and the other?"]);
    expect(Date.parse(b[0].at)).toBeGreaterThan(0);
    const inbox = fs.readFileSync(data("inbox/eng10.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l).kind);
    expect(inbox).toEqual(["question", "progress", "done", "blocked", "question"]);
    // a merge of main after the harness's notice (T85, T519): the inbox only, no bell, and no message to send
    const said = run("rebased", "T5 merged main in, checks green");
    expect(said).toContain("Don't message the PM");
    expect(said).not.toContain("SendMessage");
    expect(bells(data("bell.jsonl")).length).toBe(2);
    expect(JSON.parse(fs.readFileSync(data("inbox/eng10.jsonl"), "utf8").trim().split("\n").pop()!)).toMatchObject({ kind: "rebased", text: "T5 merged main in, checks green" });
  });
});

describe("ringmaster reply", () => {
  it("records the PM's answer in the member's inbox and says to send it with SendMessage too", () => {
    write(data("inbox/eng10.jsonl"), JSON.stringify({ at: "2026-11-23T01:00:00Z", kind: "question", text: "which port?" }) + "\n");
    claudeRuns("eng10");
    const out = execFileSync("bash", [BIN, "reply", "eng10", "4790,", "the", "previews", "port"], { env: env(), encoding: "utf8" });
    expect(out).toContain('answers its question "which port?"');
    expect(out).toContain("SendMessage");
    const lines = fs.readFileSync(data("inbox/eng10.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines[1]).toMatchObject({ kind: "answer", text: "4790, the previews port" });
    expect(Date.parse(lines[1].at)).toBeGreaterThan(0);
    expect(execFileSync("bash", [BIN, "reply", "eng2", "ok"], { env: env(), encoding: "utf8" })).toContain("had nothing open");
    for (const bad of [["reply", "eng10"], ["reply", "../x", "hi"]]) expect(spawnSync("bash", [BIN, ...bad], { env: env() }).status).toBe(2);
  });
});
