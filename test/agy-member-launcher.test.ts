// T235: a pool member on Antigravity's CLI (core/agy-member.mjs). The translation layer between agy's hooks and Claude
// Code's (each of T234's six needs), the launcher's command, its heartbeat and allowance refusals, the guard's refusal
// of writes to .agents/, and the transcript reader. agy is a stand-in (AGY_BIN) that runs the worktree's
// .agents/hooks.json as agy does and logs how it was run; every path points into a scratch folder.
// T335 split the file in two: agy-member.test.ts (the translation layer, ringmaster team, the transcript) and
// agy-member-launcher.test.ts (the launcher); the setup is test/helpers/agy-member.ts.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { AGY_NOTE, GO_HOW, UNREPORTED_PROMPT, allowanceRefusal, command, memberAddDirs, parseUsage, resolveAgyModel, strongest } from "../core/agy-member.mjs";
import { CORE, dir, env, data, write, read, lines, inbox, run, agyRuns, repo, state, tree } from "./helpers/agy-member";

describe("the launcher (need 4: start headless in the worktree, exit when done, resume by id)", () => {
  it("builds agy's command: print mode, JSON, the model, and --conversation on a resume", () => {
    process.env.AGY_BIN = "agy";
    try {
      expect(command({ prompt: "go", model: "m" })).toEqual(["agy", "-p", "go", "--output-format", "json", "--model", "m"]);
      expect(command({ prompt: "go", model: "m", conversation: "c9" })).toEqual(["agy", "-p", "go", "--output-format", "json", "--model", "m", "--conversation", "c9"]);
      expect(command({ prompt: "go", model: "m", addDirs: ["/a/.git", "/b/state"] })).toEqual(["agy", "-p", "go", "--output-format", "json", "--model", "m", "--add-dir", "/a/.git", "--add-dir", "/b/state"]);
    } finally { delete process.env.AGY_BIN; }
    // T415: memberAddDirs includes worktree .git, data, state, harness, config; excludes tree, ancestors, and missing dirs
    expect(memberAddDirs(tree, { data: repo + "/.ringmaster", state, harness: dir + "/missing-h", machineFile: dir + "/machine.json" }))
      .toEqual([repo + "/.git", repo + "/.ringmaster", state]);
    // T408: default Gemini effort is medium on the newest version (preferring Neon among same-version variants); when missing, next effort up
    expect(strongest("Fetching available models...\ngemini-4-neon-high\tH\ngemini-4-neon-xhigh\tX\ngemini-4-neon-medium\tM\ngemini-4-neon-low\tL\ngemini-4-carbon-medium\tCM\nclaude-opus-5-5-high\tO")).toBe("gemini-4-neon-medium");
    // Carbon listed first still resolves to Neon at medium (version 4 tie-break prefers Neon, not listing order)
    const carbonFirst = "Fetching available models...\ngemini-4-carbon-medium\tCM\ngemini-4-carbon-high\tCH\ngemini-4-hydrogen-medium\tHM\ngemini-4-neon-high\tNH\ngemini-4-neon-medium\tNM\nclaude-opus-5-5-high\tO";
    expect(strongest(carbonFirst)).toBe("gemini-4-neon-medium");
    expect(resolveAgyModel(carbonFirst, {})).toEqual({ model: "gemini-4-neon-medium" });
    expect(resolveAgyModel(carbonFirst, { effort: "high" })).toEqual({ model: "gemini-4-neon-high" });
    expect(strongest("gemini-4-hydrogen-high\tH\ngemini-4-hydrogen-xhigh\tX\ngemini-3.8-flash-medium\tF\nclaude-opus-4-6-thinking\tO")).toBe("gemini-4-hydrogen-high");
    expect(strongest("gemini-4-hydrogen-xhigh\tX\ngemini-4-hydrogen-low\tL\ngemini-3.8-flash-medium\tF")).toBe("gemini-4-hydrogen-xhigh");
    expect(strongest("gemini-4-hydrogen-low\tL\ngemini-3.8-flash-medium\tF")).toBe("gemini-4-hydrogen-low");
    expect(strongest("claude-sonnet-4-6\tS")).toBe("");
    const live = [
      "Fetching available models...",
      "gemini-4-neon-high             Gemini 4 Neon (High)",
      "gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)",
      "gemini-4-neon-medium           Gemini 4 Neon (Medium)",
      "gemini-4-neon-low              Gemini 4 Neon (Low)",
      "gemini-4-carbon-medium         Gemini 4 Carbon (Medium)",
      "gemini-4-carbon-high           Gemini 4 Carbon (High)",
      "gemini-4-carbon-low            Gemini 4 Carbon (Low)",
      "gemini-pro-orchestrator-neon   Orchestrator (Neon)",
    ].join("\n");
    expect(resolveAgyModel(live, {})).toEqual({ model: "gemini-4-neon-medium" });
    expect(resolveAgyModel(live, { effort: "high" })).toEqual({ model: "gemini-4-neon-high" });
    expect(resolveAgyModel(live, { model: "gemini-4-carbon" })).toEqual({ model: "gemini-4-carbon-medium" });
    expect(resolveAgyModel(live, { model: "gemini-4-carbon", effort: "high" })).toEqual({ model: "gemini-4-carbon-high" });
    expect(resolveAgyModel(live, { model: "gemini-4-neon-high", effort: "xhigh" })).toEqual({ model: "gemini-4-neon-xhigh" });
    expect(resolveAgyModel(live, { model: "gemini-4-neon-high" })).toEqual({ model: "gemini-4-neon-high" });
    expect(resolveAgyModel(live, { model: "gemini-pro-orchestrator-neon" })).toEqual({ model: "gemini-pro-orchestrator-neon" });
    expect(resolveAgyModel(live, { model: "gemini-4-carbon", effort: "xhigh" }).why).toMatch(/no gemini-4-carbon-xhigh/i);
    expect(resolveAgyModel(live, { effort: "max" }).why).toMatch(/Max/);
  });

  it("a new task: installs the hooks, runs agy in the worktree on the default Gemini, records the conversation, ends at done", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const turn = agyRuns().find(x => x.args[0] === "-p" && x.args[1] !== "/usage");
    expect(turn.cwd).toBe(fs.realpathSync(tree));
    // the default fake listing has high and xhigh (no medium) for Gemini 4, so the next effort up (high) wins
    expect(turn.args.slice(0, 6)).toEqual(["-p", `Read your brief.\n\n${AGY_NOTE}`, "--output-format", "json", "--model", "gemini-4-hydrogen-high"]);
    // T415: worktree .git, DATA, and STATE are passed via --add-dir so git and report.sh work inside agy's sandbox
    expect(turn.args.slice(6)).toEqual(["--add-dir", `${repo}/.git`, "--add-dir", `${repo}/.ringmaster`, "--add-dir", state]);
    // need 6: agy compacts at the members' cap
    // reads: core/settings
    expect(turn.compact).toBe(String(read(CORE + "/settings/context-limits.json").members.compactAt));
    // the hooks: written into the worktree, kept out of git
    expect(read(tree + "/.agents/hooks.json").ringmaster.PreToolUse[0].hooks[0].command).toBe(`node ${CORE}/agy-member.mjs hook PreToolUse`);
    expect(fs.readFileSync(repo + "/.git/info/exclude", "utf8")).toMatch(/^\/\.agents\/$/m);
    expect(execFileSync("git", ["-C", tree, "status", "--porcelain"], { encoding: "utf8" })).toBe("");
    // the conversation agy picked, where Claude's session id goes, marked agy
    expect(read(state + "/sessions.json").last.eng2).toMatchObject({ session: "conv-new", branch: "feature/t235-x", task: "tasks/T235-x.md", agent: "agy", model: "gemini-4-hydrogen-high" });
    // done reported: no blocked line from the launcher, and the Stop hook let the turn end at once
    expect(inbox().map(l => l.kind)).toEqual(["done"]);
    expect(lines(dir + "/hooks.jsonl").filter(h => h.ev === "Stop")).toHaveLength(1);
  });

  it("a resume: --conversation with the recorded id and the given model, no SessionStart, the heartbeat from PreInvocation", () => {
    const r = run(["--conversation", "conv-1", "--model", "gemini-3.8-flash-low", "--", "Fix the review."], { FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") });
    expect(r.status, r.stderr).toBe(0);
    const turn = agyRuns().find(x => x.args[1] !== "/usage");
    expect(turn.args.slice(4, 8)).toEqual(["--model", "gemini-3.8-flash-low", "--conversation", "conv-1"]);
    expect(turn.args.slice(8)).toContain("--add-dir");
    expect(lines(dir + "/hooks.jsonl").map(h => h.ev)).not.toContain("SessionStart");
    expect(agyRuns().some(x => x.args[0] === "models")).toBe(false);
  });

  it("a run that ends with nothing reported is prompted once more in the same conversation, then reported blocked, so the PM hears", () => {
    const r = run(["--", "Read your brief."]);
    expect(r.status).toBe(0);
    // each of the two turns: the Stop hook's two send-backs, then the end
    expect(lines(dir + "/hooks.jsonl").filter(h => h.ev === "Stop").map(h => h.o.decision)).toEqual(["continue", "continue", undefined, "continue", "continue", undefined]);
    const turns = agyRuns().filter(x => x.args[0] === "-p" && x.args[1] !== "/usage");
    expect(turns).toHaveLength(2);
    expect(turns[1].args.slice(0, 2)).toEqual(["-p", UNREPORTED_PROMPT]);
    expect(turns[1].args.slice(6, 8)).toEqual(["--conversation", "conv-new"]);
    expect(inbox().map(l => l.kind)).toEqual(["blocked"]);
    const last = inbox().at(-1);
    expect(last.kind).toBe("blocked");
    expect(last.text).toMatch(/without a done, question or blocked report[\s\S]*ringmaster reply eng2/);
  });

  it("T239: a re-prompted run that then reports ends there: no blocked line, no third turn", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "late", FAKE_INBOX: data("inbox/eng2.jsonl") });
    expect(r.status, r.stderr).toBe(0);
    expect(agyRuns().filter(x => x.args[0] === "-p" && x.args[1] !== "/usage")).toHaveLength(2);
    expect(inbox().map(l => l.kind)).toEqual(["done"]);
    expect(lines(state + "/agy/eng2.log").map(l => l.event)).toEqual(["start", "exit", "reprompt", "start", "exit"]);
  });

  it("refuses when the heartbeat doesn't come (the hooks didn't load): stops agy and reports blocked", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "silent", AGY_HEARTBEAT_S: "1" });
    expect(r.status).toBe(4);
    const pid = Number(fs.readFileSync(dir + "/silent.pid", "utf8"));
    expect(() => process.kill(pid, 0)).toThrow(); // stopped
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/no heartbeat[\s\S]*the run was stopped/);
    expect(read(state + "/sessions.json").last.eng2.session).toBe("conv-1"); // nothing recorded
  });

  it("the backstop: hooks.json changed while agy runs stops the run and reports blocked", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "tamper", AGY_HOOKS_CHECK_MS: "200" });
    expect(r.status).toBe(6);
    const pid = Number(fs.readFileSync(dir + "/silent.pid", "utf8"));
    expect(() => process.kill(pid, 0)).toThrow(); // stopped
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/hooks\.json changed or vanished during the run[\s\S]*the run was stopped/);
    expect(lines(state + "/agy/eng2.log").at(-1)).toMatchObject({ event: "stopped", why: "hooks changed" });
  });

  it("a stop takes agy's whole process group: a command it left in the background goes too (TERM, then KILL)", async () => {
    // Closing the inherited stdout lets the launcher finish before the orphan is reaped.
    // Until then even an exited sleep can still answer kill(pid, 0).
    const expectGone = async () => {
      const pid = Number(fs.readFileSync(dir + "/bg.pid", "utf8"));
      await expect.poll(() => {
        try { process.kill(pid, 0); return "present"; }
        catch (e) { return (e as NodeJS.ErrnoException).code; }
      }).toBe("ESRCH");
    };
    expect(run(["--", "go"], { FAKE_MODE: "tamper", FAKE_BG: "1", AGY_HOOKS_CHECK_MS: "200" }).status).toBe(6);
    await expectGone();
    expect(run(["--", "go"], { FAKE_MODE: "silent", FAKE_BG: "1", AGY_HEARTBEAT_S: "1" }).status).toBe(4);
    await expectGone();
    // and when agy ends by itself, what it left behind doesn't outlive the run (or hold it open)
    expect(run(["--", "go"], { FAKE_MODE: "done", FAKE_BG: "1", FAKE_INBOX: data("inbox/eng2.jsonl") }).status).toBe(0);
    await expectGone();
  }, 30_000);

  it("the backstop at the turn's end: a hooks file changed and the run ended still reports blocked, even after a done", () => {
    const r = run(["--", "Read your brief."], { FAKE_MODE: "tamper-end", FAKE_INBOX: data("inbox/eng2.jsonl"), AGY_HOOKS_CHECK_MS: "60000" });
    expect(r.status).toBe(6);
    expect(inbox().map(l => l.kind)).toEqual(["done", "blocked"]);
    // a removed hooks file counts the same (the next start writes it afresh)
    expect(run(["--", "go"], { FAKE_MODE: "tamper", FAKE_TAMPER: "rm", AGY_HOOKS_CHECK_MS: "200" }).status).toBe(6);
    expect(lines(state + "/agy/eng2.log").at(-1)).toMatchObject({ event: "stopped", gone: true });
  });

  it("refuses under 30% of the weekly allowance, with the reset time, and runs no turn", () => {
    write(dir + "/usage.txt", "Gemini Models\tWeekly Limit Remaining\t22%\t2026-12-03T18:13:29Z\n");
    const r = run(["--", "Read your brief."]);
    expect(r.status).toBe(5);
    expect(agyRuns().map(x => x.args.join(" "))).toEqual(["-p /usage"]);
    expect(inbox().at(-1).kind).toBe("blocked");
    expect(inbox().at(-1).text).toMatch(/allowance is at 22% \(under the 30% floor\)[\s\S]*Dec 3/);
    expect(read(state + "/agy/usage.json")).toMatchObject({ left: 22, resets: "2026-12-03T18:13:29Z" });
  });

  it("T294: the refusal under the floor says how to give the one-off go", () => {
    expect(allowanceRefusal({ left: 22, resets: "2026-12-03T18:13:29Z" })).toContain(GO_HOW);
    expect(GO_HOW).toMatch(/AGY_PAST_FLOOR=<id> AGENT=agy ringmaster team/);
  });

  describe("T294: a one-off go past the floor, on the designer's answered decide", () => {
    // the week the reset (2026-12-03T18:13:29Z) ends began on 2026-11-26
    const LEDGER = "# Decided\n\n## General\n" + [
      "- D-go · 2026-11-28 · Let T92 run under the floor? — A one-off go",
      "- D-day1 · 2026-11-26 · Past the allowance for T93? — Yes",
      "- D-old · 2026-11-20 · x floor — y (superseded by D-go)",
      "- D-bf · 2026-11-01 · x floor — answer unknown",
      "- L-T9 · 2026-11-02 · x floor — Needs work: z [look]",
      "- D-lastweek · 2026-11-25 · Run T90 under the floor? — Yes",
      "- D-merge · 2026-11-28 · Merge: the slots (T88) — Merge",
      "- D-no · 2026-11-28 · Run T92 under the floor? — No, wait for the reset",
      "- D-notnow · 2026-11-28 · Run T92 under the allowance? — Not now",
    ].join("\n") + "\n";
    const goes = () => { try { return read(data("agy-floor-goes.json")); } catch { return {}; } };
    const ok = (args: string[]) => run(args, { FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") });
    const under = () => write(dir + "/usage.txt", "Gemini Models\tWeekly Limit Remaining\t22%\t2026-12-03T18:13:29Z\n");
    beforeEach(() => {
      write(data("decided.md"), LEDGER);
      write(data("decisions.json"), { decide: [{ id: "D-board", title: "T94 past the allowance floor?", q: "Run it anyway?" }, { id: "D-open", title: "under the floor?" }], look: [{ id: "L-x" }], run: [] });
      write(data("decisions-answers.json"), { "D-board": "Go ahead", "L-x": "Good" });
    }, 30_000);

    it("with a valid answered id the start goes ahead past the floor, and the use is logged in both places", () => {
      under();
      const r = ok(["--past-floor", "D-go", "--", "Read your brief."]);
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(agyRuns().some(x => x.args.includes("Read your brief.\n\n" + AGY_NOTE))).toBe(true);
      expect(goes()["D-go"]).toMatchObject({ member: "eng2", branch: "feature/t235-x", task: "tasks/T235-x.md", left: 22, conversation: "conv-new" });
      expect(lines(state + "/agy/eng2.log")[0]).toMatchObject({ event: "past floor", go: "D-go", resume: false });
      expect(inbox().some(l => l.kind === "blocked")).toBe(false);
    }, 30_000);

    it.each([["no lock", false], ["a dead run's lock", true]])("two starts racing with one id (%s): one goes, the rest are refused, the lock goes", async (_, stale) => {
      under();
      if (stale) {
        // a lock a run died holding: taken over by exactly one waiter, never a live holder's lock removed
        write(data("agy-floor-goes.json.lock"), "dead");
        const old = new Date(Date.now() - 120_000);
        fs.utimesSync(data("agy-floor-goes.json.lock"), old, old);
      }
      // each loads the launcher, then sleeps (no spinning: T298) until the same instant to check and write
      const at = Date.now() + 2000;
      const racer = (name: string) => new Promise<string>(res => {
        const c = spawn("node", ["--input-type=module", "-e", `import { pastFloor } from ${JSON.stringify(CORE + "/agy-member.mjs")}; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ${at} - Date.now())); console.log(JSON.stringify(pastFloor({ id: "D-go", name: "${name}", branch: "b-${name}", task: "t", usage: { left: 22, resets: "2026-12-03T18:13:29Z" } })))`], { env: env(), cwd: tree });
        let out = ""; c.stdout.on("data", d => { out += d; }); c.on("close", () => res(out.trim()));
      });
      const got = (await Promise.all(["eng1", "eng3", "eng5"].map(racer))).map(o => JSON.parse(o));
      expect(got.filter(g => g.id === "D-go")).toHaveLength(1);
      expect(got.filter(g => /used already/.test(g.why))).toHaveLength(2);
      expect(Object.keys(goes())).toEqual(["D-go"]);
      expect(fs.readdirSync(data(".")).filter(f => f.includes(".lock"))).toEqual([]);
    }, 30_000);

    it("the lock's rules: a dead lock is broken only by the waiter holding the break lock; a holder removes only its own lock", async () => {
      const lock = data("agy-floor-goes.json.lock"), brk = lock + ".break";
      const node = (code: string) => spawn("node", ["--input-type=module", "-e", `import { withGoesLock } from ${JSON.stringify(CORE + "/agy-member.mjs")}; import fs from "node:fs"; ${code}`], { env: env(), cwd: tree });
      const done = (c: ReturnType<typeof spawn>) => new Promise<string>(res => { let o = ""; c.stdout!.on("data", d => { o += d; }); c.on("close", () => res(o.trim())); });
      const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
      // a dead lock while another waiter holds the break lock: left alone; taken once the break lock goes
      write(lock, "dead");
      const old = new Date(Date.now() - 120_000);
      fs.utimesSync(lock, old, old);
      write(brk, "another waiter");
      const waiter = node(`console.log(withGoesLock(() => "in"))`);
      await pause(800);
      expect(fs.readFileSync(lock, "utf8")).toBe("dead");
      fs.rmSync(brk);
      expect(await done(waiter)).toBe("in");
      expect([fs.existsSync(lock), fs.existsSync(brk)]).toEqual([false, false]);
      // a holder whose lock was taken over (it ran past a minute) leaves the new holder's lock in place
      const slow = node(`withGoesLock(() => fs.writeFileSync(${JSON.stringify(lock)}, "the new holder")); console.log("out")`);
      expect(await done(slow)).toBe("out");
      expect(fs.readFileSync(lock, "utf8")).toBe("the new holder");
    }, 30_000);

    it("a decide reads the same on the queue and once recorded: its title or answer must name the floor, not only its question", () => {
      const check = (id: string) => spawnSync("node", [CORE + "/agy-member.mjs", "go", id], { env: env(), cwd: tree, encoding: "utf8" });
      write(data("decisions.json"), { decide: [{ id: "D-q", title: "T95?", q: "Run T95 past the allowance floor?" }, { id: "D-a", title: "T96 on Gemini?", q: "x" }], look: [], run: [] });
      write(data("decisions-answers.json"), { "D-q": "Yes", "D-a": "Yes, past the floor this once" });
      const before = [check("D-q"), check("D-a")];
      expect(before.map(r => r.status)).toEqual([1, 0]);
      expect(before[0].stderr).toMatch(/D-q \("T95\?", answered "Yes"\) doesn't name the allowance or its floor/);
      // recorded as core/answer.mjs records it (title, answer; the question dropped), off the queue
      write(data("decided.md"), LEDGER + "- D-q · 2026-11-28 · T95? — Yes\n- D-a · 2026-11-28 · T96 on Gemini? — Yes, past the floor this once\n");
      write(data("decisions.json"), { decide: [], look: [], run: [] });
      const after = [check("D-q"), check("D-a")];
      expect(after.map(r => r.status)).toEqual([1, 0]);
      expect(after[0].stderr).toBe(before[0].stderr);
    });

    it("the same id a second time is refused; the run's own resume is the same start and needs no go", () => {
      under();
      expect(ok(["--past-floor", "D-go", "--", "go"]).status).toBe(0);
      // a fresh start (another card) with the same id: refused, naming the earlier use
      const again = spawnSync("node", [CORE + "/agy-member.mjs", "run", "--name", "eng1", "--branch", "feature/t300-z", "--task", "-", "--past-floor", "D-go", "--", "go"], { env: env(), cwd: tree, encoding: "utf8" });
      expect(again.status).toBe(5);
      expect(lines(data("inbox/eng1.jsonl")).at(-1).text).toMatch(/The go past it was refused: D-go was used already \(eng2 on feature\/t235-x/);
      // a PM reply resuming the go's conversation: goes ahead with no id
      const n = agyRuns().length;
      expect(ok(["--conversation", "conv-new", "--", "the PM answers"]).status).toBe(0);
      expect(agyRuns().slice(n).some(x => x.args.includes("--conversation"))).toBe(true);
      expect(lines(state + "/agy/eng2.log").filter(l => l.event === "past floor").at(-1)).toMatchObject({ go: "D-go", resume: true });
      // another conversation of the same member is not that start
      expect(ok(["--conversation", "conv-other", "--", "x"]).status).toBe(5);
      // nor is the go's conversation resumed on another branch or brief (RESUME=<it> for a new card)
      const other = (args: string[]) => spawnSync("node", [CORE + "/agy-member.mjs", "run", "--name", "eng2", ...args, "--conversation", "conv-new", "--", "a new card"], { env: env({ FAKE_MODE: "done", FAKE_INBOX: data("inbox/eng2.jsonl") }), cwd: tree, encoding: "utf8", timeout: 30_000 });
      expect(other(["--branch", "feature/t300-z", "--task", "tasks/T235-x.md"]).status).toBe(5);
      expect(other(["--branch", "feature/t235-x", "--task", "tasks/T300-z.md"]).status).toBe(5);
    }, 30_000);

    it("under the floor with no go: refused as before, and the refusal says how to give one", () => {
      under();
      expect(ok(["--", "go"]).status).toBe(5);
      expect(inbox().at(-1).text).toMatch(/under the 30% floor[\s\S]*AGY_PAST_FLOOR=<id>/);
      expect(inbox().at(-1).text).not.toMatch(/refused:/);
      expect(goes()).toEqual({});
    }, 30_000);

    it("an unknown, unanswered, superseded, backfilled or look id is refused, naming why, and runs no turn", () => {
      under();
      const why: Record<string, RegExp> = {
        "D-none": /isn't a decide in the project's ledger/,
        "D-open": /hasn't answered it/,
        "D-old": /superseded by D-go/,
        "D-bf": /unknown \(backfilled\)/,
        "L-T9": /a look's notes/,
        "L-x": /isn't a decide/,
        "D-lastweek": /answered 2026-11-25, before this allowance week began \(2026-11-26\)/,
        "D-merge": /doesn't name the allowance or its floor/,
        "D-no": /answered "No, wait for the reset", which turns the go down/,
        "D-notnow": /answered "Not now"/,
        "Q-T92-floor": /a board Question, whose answer is the PM's reply, not the designer's go\. Ask the designer with a decide \(ringmaster ask\) and use its id/,
      };
      for (const [id, re] of Object.entries(why)) {
        expect(ok(["--past-floor", id, "--", "go"]).status).toBe(5);
        expect(inbox().at(-1).text).toMatch(re);
      }
      expect(agyRuns().every(x => x.args[1] === "/usage")).toBe(true);
      expect(goes()).toEqual({});
      // a decide answered on the board (its question names the floor), not yet in decided.md, is a go; so is one
      // answered on the week's first day
      expect(ok(["--past-floor", "D-board", "--", "go"]).status).toBe(0);
      expect(ok(["--past-floor", "D-day1", "--", "go"]).status).toBe(0);
      expect(Object.keys(goes()).sort()).toEqual(["D-board", "D-day1"]);
    }, 30_000);

    it("at or above the floor the go is unaffected: not needed, not used up", () => {
      expect(ok(["--past-floor", "D-go", "--", "go"]).status).toBe(0);
      expect(goes()).toEqual({});
      expect(lines(state + "/agy/eng2.log")[0]).toMatchObject({ event: "go not needed", go: "D-go" });
      // an unreadable /usage still refuses, go or not: no run starts blind
      fs.rmSync(dir + "/usage.txt");
      expect(ok(["--past-floor", "D-go", "--", "go"]).status).toBe(5);
      expect(goes()).toEqual({});
    }, 30_000);
  });

  it("reads /usage, and refuses when it can't", () => {
    expect(parseUsage("Gemini Models\tWeekly Limit Remaining\t95%\t2026-12-03T18:13:29Z\n")).toEqual({ left: 95, resets: "2026-12-03T18:13:29Z" });
    expect(parseUsage("You are not logged in")).toBeNull();
    expect(allowanceRefusal(null)).toMatch(/couldn't be read/);
    expect(allowanceRefusal({ left: 30, resets: "x" })).toBeNull();
    fs.rmSync(dir + "/usage.txt");
    expect(run(["--", "go"]).status).toBe(5);
  });
});
