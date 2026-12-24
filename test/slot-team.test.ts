// A pool member's slot (core/slot.sh, core/slots.mjs, T103): one loop per member that takes an assignment, runs its
// Claude in place, shows free when that exits, and takes the next in the same process. Claude is a stub on PATH that
// records how it was run and waits for the test to let it exit; every path points into a scratch folder.
// T335 split the file in three: slot.test.ts (the loop), slot-team.test.ts (ringmaster team and send-backs),
// slot-done.test.ts (a member exits at done); the setup is test/helpers/slot.ts.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROOT, CORE, dir, env, put, json, until, runs, repo, state, slots } from "./helpers/slot";

describe("ringmaster team gives a pool member's tasks to its one slot window (T103 target)", () => {
  const BRIEF = (id: string) => `# ${id}\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n`;
  const gitR = (...a: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
  const team = (branch: string, brief: string) => spawnSync(ROOT + "/bin/ringmaster", ["team", "eng1", branch, brief], { env: env({ SLOT_CHECK_S: "1" }), encoding: "utf8" });
  const sessions = (...a: string[]) => spawnSync("node", [CORE + "/sessions.mjs", ...a], { env: env(), encoding: "utf8" });
  const opens = () => { try { return fs.readFileSync(dir + "/opens", "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
  beforeEach(() => {
    fs.mkdirSync(repo, { recursive: true });
    gitR("init", "-q", "-b", "main");
    put(repo + "/.gitignore", "docs/\n");
    gitR("add", "-A"); gitR("commit", "-q", "-m", "x");
    for (const id of ["T1-a", "T2-b"]) put(`${repo}/docs/tasks/${id}.md`, BRIEF(id));
    put(repo + "/docs/team-status.json", { updated: "x", people: [], done: [] });
    // a terminal that runs what it is given (the slot loop) in the background, and records each window it opened
    put(dir + "/term", `#!/bin/sh\necho "$*" >> ${dir}/opens\nexec "$@" >> ${dir}/term.out 2>&1\n`);
    fs.chmodSync(dir + "/term", 0o755);
    put(dir + "/machine.json", { terminal: dir + "/term" });
  });
  afterEach(() => { const s = json(`${slots}/eng1.state.json`); if (s?.loop) try { process.kill(s.loop, "SIGKILL"); } catch {} });

  it("task A runs in the slot; it exits and the slot reads free; task B runs in the same loop, with no second window", async () => {
    const a = team("feature/a", "tasks/T1-a.md");
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toContain("(its slot window, opened now)");
    await until(() => runs().length === 1, "the stub to start A");
    expect(runs()[0]).toMatchObject({ cwd: repo + "-team/eng1", slot: "eng1" });
    expect(runs()[0].args).toContain("--name proj-eng1");
    const loopPid = json(`${slots}/eng1.state.json`).loop;
    await until(() => /running|idle|busy|starting/.test(sessions("list").stdout) && !/free/.test(sessions("list").stdout), "the registry to see A running");

    // A reports done and exits
    fs.appendFileSync(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed" }) + "\n");
    put(`${dir}/release-${runs()[0].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    expect(sessions("list").stdout).toContain("\tfree");
    expect(spawnSync("node", [CORE + "/pool.mjs", "pick"], { env: env(), encoding: "utf8" }).stdout.trim()).toBe("eng1");

    const b = team("feature/b", "tasks/T2-b.md");
    expect(b.status, b.stderr).toBe(0);
    expect(b.stdout).toContain("(in its slot window)");
    await until(() => runs().length === 2, "the stub to start B");
    expect(runs()[1].args).toContain("T2-b.md");
    expect(json(`${slots}/eng1.state.json`).loop).toBe(loopPid);
    expect(opens()).toHaveLength(1);
    expect(json(state + "/sessions.json").members).toEqual([expect.objectContaining({ name: "eng1", slot: true, task: "tasks/T2-b.md" })]);
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);

  const done = (branch: string | null, text: string) => fs.appendFileSync(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text, ...(branch ? { branch } : {}) }) + "\n");
  const reply = (...a: string[]) => spawnSync(ROOT + "/bin/ringmaster", ["reply", "--back", "--why", "review", "--class", "requirement", ...a], { env: env(), encoding: "utf8" });
  const inboxLines = () => fs.readFileSync(`${repo}/docs/inbox/eng1.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l));
  /** Runs a task through the slot to its done, and returns its conversation id. */
  async function task(branch: string, brief: string, n: number) {
    const t = team(branch, brief);
    expect(t.status, t.stderr).toBe(0);
    await until(() => runs().length === n, `the stub to start ${brief}`);
    const sid = json(state + "/sessions.json").last.eng1.session;
    done(branch, `${brief} landed`);
    put(`${dir}/release-${runs()[n - 1].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    return sid;
  }

  it("a send-back to a member that has exited resumes its conversation in the slot, with the reply as its prompt", async () => {
    const sid = await task("feature/a", "tasks/T1-a.md", 1);
    const r = reply("eng1", "the test for x fails");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("its conversation for feature/a resumes in its slot window");
    await until(() => runs().length === 2, "the stub to resume");
    expect(runs()[1].args).toContain(`--resume ${sid}`);
    expect(runs()[1].args).toContain("The PM sends your work back (ringmaster reply --back):\n\nthe test for x fails");
    // T428: the reply comes after the resume prompt, which still says how to report done
    expect(runs()[1].args).toContain("report it with");
    expect(runs()[1].args.indexOf("Your session was restarted")).toBeLessThan(runs()[1].args.indexOf("The PM sends your work back"));
    expect(opens()).toHaveLength(1);
    const lines = inboxLines();
    // the send-back, then the slot start's own line: the last done is no longer the latest line
    expect(lines.slice(-2)).toMatchObject([{ kind: "answer", back: true }, { kind: "progress", text: "resumed in its slot on feature/a" }]);
    expect(json(`${state}/member-notes/eng1.json`)).toEqual({ session: sid, n: lines.length });
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);

  it("a send-back resumes the conversation for the card's branch, not the member's latest; with none recorded it refuses", async () => {
    const sidA = await task("feature/a", "tasks/T1-a.md", 1);
    const sidB = await task("feature/b", "tasks/T2-b.md", 2);
    expect(sidB).not.toBe(sidA);
    // A's card, named
    const r = reply("--branch", "feature/a", "eng1", "fix A");
    expect(r.status, r.stderr).toBe(0);
    await until(() => runs().length === 3, "A to resume");
    expect(runs()[2].args).toContain(`--resume ${sidA}`);
    expect(runs()[2].args).toContain("Act on it in this same task, on feature/a");
    expect(spawnSync("git", ["-C", repo + "-team/eng1", "branch", "--show-current"], { encoding: "utf8" }).stdout.trim()).toBe("feature/a");
    done("feature/a", "A fixed");
    put(`${dir}/release-${runs()[2].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    // unnamed: the latest done's branch (A's again, now)
    expect(reply("eng1", "and once more").status).toBe(0);
    await until(() => runs().length === 4, "A to resume again");
    expect(runs()[3].args).toContain(`--resume ${sidA}`);
    done("feature/a", "A fixed again");
    put(`${dir}/release-${runs()[3].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    // a branch with no conversation recorded, and a done that names none: refused, nothing resumed, the line kept
    const no = reply("--branch", "feature/zzz", "--card", "T9", "eng1", "fix zzz");
    expect([no.status, no.stderr]).toEqual([1, expect.stringContaining("not resumed: eng1's Claude has exited, and no conversation of eng1's is recorded for feature/zzz")]);
    // the exact line that resumes it by hand (T428)
    expect(no.stderr).toContain("RESUME=<session id> ringmaster team eng1 feature/zzz -");
    done(null, "an old-style done");
    const none = reply("eng1", "fix it");
    expect([none.status, none.stderr]).toEqual([1, expect.stringContaining("eng1's latest done names no branch. Name it with --branch <branch>")]);
    await new Promise(r => setTimeout(r, 1500));
    expect(runs()).toHaveLength(4);
    expect(inboxLines().filter(l => l.back).map(l => l.text)).toEqual(["fix A", "and once more", "fix zzz", "fix it"]);
  }, 60_000);

  it("T428: PROMPT is added after the opening prompt, never in place of it", async () => {
    const t = spawnSync(ROOT + "/bin/ringmaster", ["team", "eng1", "feature/a", "tasks/T1-a.md"], { env: env({ SLOT_CHECK_S: "1", PROMPT: "Also: mind the x." }), encoding: "utf8" });
    expect(t.status, t.stderr).toBe(0);
    await until(() => runs().length === 1, "the stub to start");
    const args = runs()[0].args;
    expect(args).toContain("T1-a.md");
    expect(args).toContain("Also: mind the x.");
    expect(args.indexOf("T1-a.md")).toBeLessThan(args.indexOf("Also: mind the x."));
    put(`${dir}/release-${runs()[0].pid}`, "");
  }, 30_000);

  it("T428: a slot the registry lost is registered again by the next ringmaster team, and its start recorded", async () => {
    const sidA = await task("feature/a", "tasks/T1-a.md", 1);
    // a sweep that couldn't see the loop dropped it (2026-12-03)
    put(state + "/sessions.json", { ...json(state + "/sessions.json"), members: [] });
    const b = team("feature/b", "tasks/T2-b.md");
    expect(b.status, b.stderr).toBe(0);
    expect(b.stderr).toContain("registered again");
    await until(() => runs().length === 2, "B to start");
    const reg = json(state + "/sessions.json");
    expect(reg.members).toEqual([expect.objectContaining({ name: "eng1", slot: true, branch: "feature/b", task: "tasks/T2-b.md" })]);
    expect(reg.last.eng1).toMatchObject({ branch: "feature/b", task: "tasks/T2-b.md" });
    expect(reg.last.eng1.session).not.toBe(sidA);
    expect(opens()).toHaveLength(1);
    put(`${dir}/release-${runs()[1].pid}`, "");
  }, 30_000);

  it("T428: reply reads liveness from the slot: a running Claude is not resumed; an exited one never reads as working", async () => {
    const t = team("feature/a", "tasks/T1-a.md");
    expect(t.status, t.stderr).toBe(0);
    await until(() => runs().length === 1, "A to start");
    await until(() => fs.existsSync(`${slots}/eng1.pid`), "the slot's pid file");
    const sid = json(state + "/sessions.json").last.eng1.session;
    // alive: recorded for its hook, nothing resumed
    const r = reply("eng1", "look at y too");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("had exited");
    await new Promise(res => setTimeout(res, 1000));
    expect(runs()).toHaveLength(1);
    // exited: a plain reply says so and prints the line that resumes it
    done("feature/a", "T1 landed");
    put(`${dir}/release-${runs()[0].pid}`, "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    const p = spawnSync(ROOT + "/bin/ringmaster", ["reply", "eng1", "a note"], { env: env(), encoding: "utf8" });
    expect(p.status, p.stderr).toBe(0);
    expect(p.stdout).toContain("eng1's Claude has exited");
    expect(p.stdout).toContain(`RESUME=${sid} ringmaster team eng1 feature/a tasks/T1-a.md`);
    expect(p.stdout).not.toContain("is working");
  }, 30_000);

  it("two ringmaster team calls for one member at once: one task lands, the other is refused, never overwritten", async () => {
    const both = await Promise.all(["feature/a", "feature/b"].map((b, i) => new Promise<{ code: number | null; err: string }>(res => {
      const p = spawn(ROOT + "/bin/ringmaster", ["team", "eng1", b, `tasks/${i ? "T2-b" : "T1-a"}.md`], { env: env({ SLOT_CHECK_S: "1" }) });
      let err = ""; p.stderr.on("data", d => (err += d)); p.on("close", code => res({ code, err }));
    })));
    expect(both.map(x => x.code).sort()).toEqual([0, 1]);
    expect(both.find(x => x.code === 1)!.err).toMatch(/slot is already running a task|already has an assignment waiting/);
    await until(() => runs().length === 1, "the one task to start");
    await new Promise(r => setTimeout(r, 1000));
    expect(runs()).toHaveLength(1);
    expect(opens()).toHaveLength(1);
    // the task that landed is on the branch its worktree is on
    const br = spawnSync("git", ["-C", repo + "-team/eng1", "branch", "--show-current"], { encoding: "utf8" }).stdout.trim();
    expect(runs()[0].args).toContain(br === "feature/a" ? "T1-a.md" : "T2-b.md");
    put(`${dir}/release-${runs()[0].pid}`, "");
  }, 30_000);
});
