// The harness core, run as the hooks and the CLI run it, against a scratch project (test/helpers/harness.ts): the watchdog, and the PM at a prompt (T171).
// T335 split harness-core.test.ts by its describes into harness-core*.test.ts so a suite run's workers share it; the
// slow CLI runs are in harness-sync and harness-pc-start-* (T126).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CORE, BIN, dir, repo, state, env, PM, data, write, read, config, guard } from "./helpers/harness";
import { fakeClaude } from "./helpers/fake-claude";
import { memberTree } from "./helpers/member-tree";
// @ts-ignore
import { forPm } from "../core/pr.mjs";

type Alarm = { id: string; title: string; what: string; commands: string[] };
/** Every alarm up, the designer's (`runs`) then the PM's (`pm`): which list each is on is T1096's own describe. */
const up = (w: { runs?: Alarm[]; pm?: Alarm[] }): Alarm[] => [...(w.runs ?? []), ...(w.pm ?? [])];

describe("whose an alarm is (T1096)", () => {
  const members = new Set(["W-eng1"]), forPm_ = (id: string, title = "", asked: string[] = []) => forPm({ id, title }, members, new Set(asked));
  it("the PM's: the laptop, /tmp, blind, a held slot and a member's", () => {
    for (const id of ["W-laptop-load", "W-tmp", "W-blind", "W-slot-42", "W-eng1"]) expect(forPm_(id), id).toBe(true);
  });
  it("the designer's: the PM stuck, answers unrung, the PC, and any id it doesn't know", () => {
    for (const id of ["W-pm-prompt", "W-pm-idle", "W-unrung", "W-unrung-heal", "W-pm-login", "PC-down", "R-pc-down", "W-eng9", "W-new", "x"]) expect(forPm_(id), id).toBe(false);
  });
  it("a member at a permission prompt: the designer's, unless its Allow / Deny item is up", () => {
    const title = "eng1 waiting for permission: git push";
    expect(forPm_("W-eng1", title)).toBe(false);
    expect(forPm_("W-eng1", title, ["W-eng1"])).toBe(true);
  });
});

describe("watchdog", () => {
  /** A worktree whose last commit was `mins` minutes ago. */
  const tree = (name: string, mins: number) => memberTree(repo, path.join(dir, name), mins);
  const watch = (busy = "") => {
    fs.mkdirSync(dir + "/locks", { recursive: true });
    fs.writeFileSync(dir + "/locks/heavy-pc.who", busy);
    execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() });
    return read(data("watch.json"));
  };

  it("flags a person with a task who has been silent 15 minutes, once, and nobody else", () => {
    config({ busyFiles: dir + "/locks/heavy*.who" });
    write(data("team-status.json"), { people: [
      { who: "eng1 (x)", tree: tree("eng1", 40), now: "a task" },
      { who: "eng2", tree: tree("eng2", 40) },
      { who: "eng3", tree: tree("eng3", 2), now: "a task" },
      { who: "PM", now: "the PM" },
    ] });
    const w = watch();
    expect(w.runs).toEqual([]);
    expect(up(w).map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    expect(up(w)[0].what).toContain("isn't running");
    // no conversation recorded for it: nothing to resume (a bare --continue would pick up whatever ran there last, MP1)
    expect(up(w)[0].commands).toEqual([]);
    expect(w.people.eng1.state).toBe("stopped");
    expect(w.people.eng2.state).toBe("idle");
    expect(w.people.PM).toBeUndefined();
    // the holder of a busy lock (the config's busyFiles) is quiet on purpose
    const busy = watch("eng1 perf (pid 1, since 07:00:00)");
    expect(up(busy)).toEqual([]);
    expect(busy.people.eng1.busy).toBe(true);
    expect(read(data("team-status.json")).people[0].lastSeen).toBeUndefined();
  });

  // T180: incidents on the metrics log, once per raise
  const incidents = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(e => e.kind === "incident"); } catch { return []; } };

  it("logs a member alarm as an incident once per raise, not each tick it stays up (T180)", () => {
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40) }] });
    expect(up(watch())).toEqual([]);
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1"), now: "a task" }] });
    expect(up(watch()).map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    watch();
    expect(incidents()).toEqual([expect.objectContaining({ kind: "incident", area: "harness", what: expect.stringMatching(/^W-eng1: eng1 silent \d+ min: check its window$/) })]);
    // cleared (no task), then raised again: a second incident
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1") }] });
    expect(up(watch())).toEqual([]);
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1"), now: "a task" }] });
    watch();
    expect(incidents()).toHaveLength(2);
    // --dry logs nothing
    execFileSync("node", [CORE + "/watchdog.mjs", "--dry"], { env: env() });
    expect(incidents()).toHaveLength(2);
  });

  it("the first tick after a deploy (no incidents.json) seeds the alarms already up without logging them (T180)", () => {
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "a task" }] });
    expect(up(watch()).map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    watch();
    expect(incidents()).toEqual([]);
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1") }] });
    watch();
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1"), now: "a task" }] });
    watch();
    expect(incidents()).toEqual([expect.objectContaining({ area: "harness", what: expect.stringMatching(/^W-eng1: /) })]);
  });

  it("logs the board service's restarts since the last tick, in the machine's Ringmaster project alone (T180)", () => {
    write(data("team-status.json"), { people: [] });
    const n = (v: string) => { write(dir + "/nrestarts", v); write(dir + "/systemctl", `#!/bin/sh\ncat ${dir}/nrestarts\n`); fs.chmodSync(dir + "/systemctl", 0o755); };
    const tick = () => execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ WATCHDOG_SYSTEMCTL: dir + "/systemctl" }) });
    n("4");
    // not the source project: never read
    write(dir + "/machine.json", { source: dir + "/elsewhere" });
    tick(); n("6"); tick();
    expect(incidents()).toEqual([]);
    write(dir + "/machine.json", { source: repo });
    // the first reading is a baseline
    tick();
    expect(incidents()).toEqual([]);
    n("9"); tick(); tick();
    expect(incidents()).toEqual([expect.objectContaining({ area: "board", what: "ringmaster-board.service restarted 3 times (NRestarts 6 → 9)" })]);
    // a reboot resets the count: a new baseline, no incident; then a rise from it
    n("0"); tick(); n("1"); tick();
    expect(incidents().map((i: { what: string }) => i.what)).toEqual(["ringmaster-board.service restarted 3 times (NRestarts 6 → 9)", "ringmaster-board.service restarted once (NRestarts 0 → 1)"]);
  });

  it("on a Mac, the board agent's runs from launchctl print, its rise logged the same way (T272)", () => {
    write(data("team-status.json"), { people: [] });
    write(dir + "/machine.json", { source: repo });
    const n = (v: string | null) => { write(dir + "/print", v === null ? "" : `gui/501/com.ringmaster.board = {\n\tstate = running\n\truns = ${v}\n}\n`); write(dir + "/launchctl", `#!/bin/sh
[ -s ${dir}/print ] || exit 113
cat ${dir}/print
`); fs.chmodSync(dir + "/launchctl", 0o755); };
    const tick = () => execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ RINGMASTER_OS: "darwin", RINGMASTER_LAUNCHCTL: dir + "/launchctl", WATCHDOG_SYSTEMCTL: "/nonexistent" }) });
    n("2"); tick();
    // not loaded: not read, so nothing is logged and the baseline stays
    n(null); tick();
    n("4"); tick();
    expect(incidents().map((i: { what: string }) => i.what)).toEqual(["com.ringmaster.board restarted 2 times (runs 2 → 4)"]);
  });

  describe("a member at a permission prompt (HF6)", () => {
    let claude: ReturnType<typeof spawn> | null = null;
    /** A live process named claude in the worktree, as the member's session (its /proc comm is "claude"). */
    function session(t: string) {
      fakeClaude(dir);
      claude = spawn(dir + "/claude", ["60"], { cwd: t, stdio: "ignore" });
      return claude.pid!;
    }
    afterEach(() => { claude?.kill(); claude = null; });
    const tick = (extra: Record<string, string> = {}) => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env(extra) }); return read(data("watch.json")); };

    it("names the command from its board item", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "a task" }] });
      const pid = session(t);
      const ask = { id: `P-eng1-${process.pid}`, title: "eng1 asks: git push", what: "w", commands: ["git push origin feature/x"], options: ["Allow", "Deny"], member: "eng1", auto: "permission" };
      write(data("decisions.json"), { decide: [], look: [], run: [ask] });
      await new Promise(r => setTimeout(r, 100));
      const w = tick();
      expect(pid).toBeGreaterThan(0);
      expect(w.people.eng1.state).toBe("at a prompt");
      // the designer has the item, so the alarm is the PM's (T1096)
      expect(w.runs).toEqual([]);
      expect(up(w)[0].title).toBe("eng1 waiting for permission: git push origin feature/x");
      expect(up(w)[0].what).toContain(`to run: git push origin feature/x (Allow or Deny it on the board, ${ask.id}, or in its window)`);
      expect(read(data("decisions.json")).run).toEqual([ask]); // its hook (here, this test) is alive: it stays
    });

    it("a prompt answered in the middle of a tick stays the PM's (T1096)", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "a task" }] });
      session(t);
      write(data("decisions.json"), { decide: [], look: [], run: [{ id: `P-eng1-${process.pid}`, what: "w", commands: ["git push"], member: "eng1", auto: "permission" }] });
      // the project's own watch runs after the alarm is raised: here it stands for the hook taking its item down
      write(path.join(repo, "watch/x.mjs"), `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(data("decisions.json"))}, JSON.stringify({ decide: [], look: [], run: [] }));`);
      config({ extraWatch: ["watch/x.mjs"] });
      await new Promise(r => setTimeout(r, 100));
      const w = tick();
      expect(read(data("decisions.json")).run).toEqual([]);
      expect(w.runs).toEqual([]);
      expect(w.pm.map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    });

    it("a hidden member (T289): its Claude in a tmux session, no window, at a prompt raises the same item, pointing at Watch", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "a task" }] });
      fakeClaude(dir);
      const server = "ringmaster-hf6-" + path.basename(dir).replace(/[^A-Za-z0-9]/g, "").slice(-8);
      const tmux = (...a: string[]) => spawnSync("tmux", ["-L", server, ...a], { encoding: "utf8" });
      try {
        // as open-window --tmux starts it: a detached session whose pane runs the member's Claude in its worktree
        expect(tmux("new-session", "-d", "-s", "proj-eng1", "-c", t, "--", dir + "/claude", "60").status).toBe(0);
        const pid = Number(tmux("list-panes", "-t", "=proj-eng1", "-F", "#{pane_pid}").stdout.trim());
        // the pane forks, then execs the command
        for (let i = 0; i < 100 && fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "claude"; i++) await new Promise(r => setTimeout(r, 20));
        expect(fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim()).toBe("claude");
        write(state + "/sessions.json", { members: [{ name: "eng1", unit: "u", tree: t, branch: "feature/x", started: new Date().toISOString(), tmux: { server, session: "proj-eng1" } }] });
        write(dir + "/machine.json", { promptStates: dir + "/states" });
        write(dir + "/states/claude-s1.json", { id: "s1", cwd: t, pid, state: "waiting" });
        const ask = { id: `P-eng1-${process.pid}`, title: "eng1 asks: git push", what: "w", commands: ["git push origin feature/x"], options: ["Allow", "Deny"], member: "eng1", auto: "permission" };
        write(data("decisions.json"), { decide: [], look: [], run: [ask] });
        await new Promise(r => setTimeout(r, 100));
        const w = tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" });
        expect(w.people.eng1).toMatchObject({ state: "at a prompt", alive: true });
        expect(up(w)[0].title).toBe("eng1 waiting for permission: git push origin feature/x");
        expect(up(w)[0].what).toContain(`(Allow or Deny it on the board, ${ask.id}, or in its tmux session)`);
        expect(up(w)[0].what).toContain(`It runs hidden: Watch on its card, or tmux -L ${server} attach -t proj-eng1.`);
        expect(read(data("decisions.json")).run).toEqual([ask]);
        // with no board item, the hook's waiting state alone; nothing to name, it points at Watch
        write(data("decisions.json"), { decide: [], look: [], run: [] });
        const w2 = tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" });
        expect(w2.people.eng1.state).toBe("at a prompt");
        expect(up(w2)[0].title).toBe("eng1 waiting for permission: Watch it on the board");
      } finally {
        tmux("kill-server");
        fs.rmSync(`/tmp/tmux-${process.getuid!()}/${server}`, { force: true });
      }
    });

    it("else the call its transcript has no result for, from the desktop's prompt states", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "a task" }] });
      const pid = session(t);
      write(dir + "/machine.json", { promptStates: dir + "/states" });
      write(dir + "/states/claude-s1.json", { id: "s1", cwd: t, pid, state: "waiting" });
      const use = (id: string, command: string) => JSON.stringify({ message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
      write(`${dir}/cp/${t.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`, [use("a", "ls"), JSON.stringify({ message: { content: [{ type: "tool_result", tool_use_id: "a" }] } }), use("b", "rm -rf node_modules")].join("\n") + "\n");
      await new Promise(r => setTimeout(r, 100));
      // no item on the board: only its window can answer it, so it stays the designer's (T1096)
      expect(tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" }).runs[0].title).toBe("eng1 waiting for permission: rm -rf node_modules");
      // with nothing to name, it still says where to look
      fs.rmSync(dir + "/cp", { recursive: true });
      expect(up(tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" }))[0].title).toBe("eng1 waiting for permission: check its window");
    });

    it("a member compacting (T446): compacting, not at a prompt, and no alarm; a pending call is still a prompt; over once the compaction lands", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "T446 step 2: the watchdog" }] });
      const pid = session(t);
      write(dir + "/machine.json", { promptStates: dir + "/states" });
      // the desktop hook's record reads waiting, as on another project's eng3 (2026-12-04)
      write(dir + "/states/claude-s1.json", { id: "s1", cwd: t, pid, state: "waiting" });
      const file = `${dir}/cp/${t.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`;
      const ts = (ago: number) => new Date(Date.now() - ago * 1000).toISOString();
      const line = (o: object, ago: number) => JSON.stringify({ ...o, timestamp: ts(ago) });
      const use = (id: string, command: string, ago: number) => line({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } }, ago);
      const result = (id: string, ago: number) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id }] } }, ago);
      // its last call answered, then PreCompact stamped the latch (core/member-cap.mjs); a line with no stamp may follow
      write(file, [use("a", "ls", 90), result("a", 85), JSON.stringify({ type: "last-prompt" })].join("\n") + "\n");
      write(state + "/member-cap/eng1.json", { session: "s1", asked: true, at: Date.now() - 100_000, compacting: Date.now() - 80_000 });
      await new Promise(r => setTimeout(r, 100));
      const cp = { RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" };
      let w = tick(cp);
      expect(w.people.eng1).toMatchObject({ state: "compacting", alive: true });
      expect(up(w)).toEqual([]);
      // silent past 15 minutes while compacting: still no alarm
      write(state + "/member-cap/eng1.json", { session: "s1", compacting: Date.now() - 10 * 60_000 });
      write(file, [use("a", "ls", 25 * 60), result("a", 25 * 60)].join("\n") + "\n");
      w = tick(cp);
      expect(w.people.eng1.state).toBe("compacting");
      expect(up(w)).toEqual([]);
      // a call with no result is a real prompt, latch or no latch
      write(state + "/member-cap/eng1.json", { session: "s1", compacting: Date.now() - 80_000 });
      fs.appendFileSync(file, use("b", "git push", 85) + "\n");
      w = tick(cp);
      expect(w.people.eng1.state).toBe("at a prompt");
      expect(up(w)[0].title).toBe("eng1 waiting for permission: git push");
      // the compaction landed (its boundary stamped after the start): back to the normal reading, here the hook's prompt
      write(file, [use("a", "ls", 90), result("a", 85), line({ type: "system", subtype: "compact_boundary" }, 2)].join("\n") + "\n");
      expect(tick(cp).people.eng1.state).toBe("at a prompt");
      // a stamp past 30 minutes is taken as over
      write(file, [use("a", "ls", 40 * 60), result("a", 40 * 60)].join("\n") + "\n");
      write(state + "/member-cap/eng1.json", { session: "s1", compacting: Date.now() - 31 * 60_000 });
      expect(tick(cp).people.eng1.state).toBe("at a prompt");
      // the hook done waiting, a compaction under way: compacting all the same
      write(dir + "/states/claude-s1.json", { id: "s1", cwd: t, pid, state: "working" });
      write(state + "/member-cap/eng1.json", { session: "s1", compacting: Date.now() - 30_000 });
      expect(tick(cp).people.eng1.state).toBe("compacting");
      // a stamp past 15 minutes is taken as over
      write(state + "/member-cap/eng1.json", { session: "s1", compacting: Date.now() - 16 * 60_000 });
      expect(tick(cp).people.eng1.state).not.toBe("compacting");
      // a killed compaction, the member reopened 5 minutes later as s2 and at a real prompt: s1's stamp counts for nothing
      write(state + "/member-cap/eng1.json", { session: "s1", compacting: Date.now() - 5 * 60_000 });
      fs.rmSync(dir + "/states/claude-s1.json");
      write(dir + "/states/claude-s2.json", { id: "s2", cwd: t, pid, state: "waiting", started: Math.floor(Date.now() / 1000) });
      const file2 = `${dir}/cp/${t.replace(/[^A-Za-z0-9]/g, "-")}/s2.jsonl`;
      write(file2, [use("c", "pnpm test", 30)].join("\n") + "\n");
      w = tick(cp);
      expect(w.people.eng1.state).toBe("at a prompt");
      expect(up(w)[0].title).toBe("eng1 waiting for permission: pnpm test");
      // with no hook record, the newest transcript names the live session: s2's, so s1's stamp still counts for nothing
      // and s2's permission item reads as the prompt it is
      fs.rmSync(dir + "/states/claude-s2.json");
      fs.utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
      write(data("decisions.json"), { decide: [], look: [], run: [{ id: `P-eng1-${process.pid}`, what: "w", commands: ["pnpm test"], member: "eng1", auto: "permission" }] });
      expect(tick(cp).people.eng1.state).toBe("at a prompt");
    });

    it("takes down a permission item whose hook is gone", () => {
      write(data("decisions.json"), { decide: [], look: [], run: [{ id: "P-eng1-999999999", what: "w", commands: ["x"], member: "eng1", auto: "permission" }, { id: "R1", what: "w", commands: ["y"] }] });
      write(data("decisions-answers.json"), { "P-eng1-999999999": "Allow" });
      tick();
      expect(read(data("decisions.json")).run.map((r: { id: string }) => r.id)).toEqual(["R1"]);
      expect(read(data("decisions-answers.json"))).toEqual({});
    });

    it("raises no silence alarm for a member the PM parked, and says so on its entry (T101)", async () => {
      const t = tree("eng3", 40);
      write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", tree: t, now: "T50: the restart" }], done: [] });
      session(t);
      await new Promise(r => setTimeout(r, 100));
      expect(up(tick()).map((r: { id: string }) => r.id)).toEqual(["W-eng3"]);
      const out = execFileSync("bash", [BIN, "status", "--park", "eng3", "held until T50 merges"], { env: env(PM), encoding: "utf8" });
      expect(out).toContain("eng3 parked: held until T50 merges");
      expect(read(data("team-status.json")).people[0].park).toBe("held until T50 merges");
      const w = tick();
      expect(up(w)).toEqual([]);
      expect(w.people.eng3).toMatchObject({ state: "parked", parked: "held until T50 merges" });
      // a new now unparks it; so does "" (the alarm is back)
      execFileSync("bash", [BIN, "status", "--park", "eng3", ""], { env: env(PM) });
      expect(read(data("team-status.json")).people[0].park).toBeUndefined();
      expect(up(tick()).map((r: { id: string }) => r.id)).toEqual(["W-eng3"]);
      execFileSync("bash", [BIN, "status", "--park", "eng3", "waiting on the PC"], { env: env(PM) });
      execFileSync("bash", [BIN, "status", JSON.stringify({ eng3: "T51: next thing" })], { env: env(PM) });
      expect(read(data("team-status.json")).people[0].park).toBeUndefined();
      // A stopped process stays visible without a silence alarm (T688)
      claude?.kill(); claude = null;
      execFileSync("bash", [BIN, "status", "--park", "eng3", "held"], { env: env(PM) });
      await new Promise(r => setTimeout(r, 100));
      const stopped = tick();
      expect(stopped.people.eng3).toMatchObject({ state: "stopped", parked: "held" });
      expect(up(stopped)).toEqual([]);
    });

    it("keeps the stale queue hint without raising silence until unparked (T628, T688)", async () => {
      const t = tree("eng3", 40);
      write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", tree: t, now: "T50: the restart", park: "waiting on your pick, Q12" }], done: [] });
      write(data("decisions.json"), { decide: [{ id: "Q12", title: "Which one?" }], look: [], run: [] });
      session(t);
      await new Promise(r => setTimeout(r, 100));
      // Q12 still up: parked
      let w = tick();
      expect(up(w)).toEqual([]);
      expect(w.people.eng3).toMatchObject({ state: "parked", parked: "waiting on your pick, Q12" });
      expect(w.people.eng3.parkGone).toBeUndefined();
      // withdrawn (off the queue, its id in bell-cleared.json): the board can still name it
      write(data("decisions.json"), { decide: [], look: [], run: [] });
      write(`${state}/bell-cleared.json`, ["Q12"]);
      w = tick();
      expect(w.people.eng3).toMatchObject({ parkGone: ["Q12"] });
      expect(w.people.eng3.state).toBe("parked");
      expect(up(w)).toEqual([]);
      // a park naming a card, not an item, still holds
      write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", tree: t, now: "T50: the restart", park: "held until T49 merges" }], done: [] });
      expect(up(tick())).toEqual([]);
    });

    it("a Not now on a silent member hides nothing from the PM, and is dropped at the next tick (T1096; T101's key stays)", async () => {
      const t = tree("eng5", 40);
      write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng5", tree: t, now: "a task" }], done: [] });
      session(t);
      await new Promise(r => setTimeout(r, 100));
      const { runKey } = await import(CORE + "/queue-lib.mjs");
      const first = tick();
      expect(first.runs).toEqual([]);
      expect(first.pm[0].title).toMatch(/^eng5 silent 40 min/);
      // the board's Not now from before T1096: the key it stored (core/board/actions.mjs dismiss)
      write(data("watch-dismissed.json"), [runKey(first.pm[0])]);
      expect(tick().pm.map((r: Alarm) => r.id)).toEqual(["W-eng5"]);
      expect(read(data("watch-dismissed.json"))).toEqual([]);
      // the alarms that stay keep their title as the key (the PC-down item's "since HH:MM" is a new spell)
      expect(runKey({ id: "R-pc-down", title: "PC unreachable since 10:30" }).title).toBe("PC unreachable since 10:30");
    });
  });

  it("never calls a member silent whose latest inbox line is done: it's waiting on review (D315)", () => {
    config({ busyFiles: dir + "/locks/heavy*.who" });
    write(data("team-status.json"), { people: [
      { who: "eng1", tree: tree("eng1", 30), now: "B8: the shortcuts sheet" },
      { who: "eng2", tree: tree("eng2", 30), now: "B9: the export" },
    ] });
    fs.mkdirSync(data("inbox"), { recursive: true });
    const line = (kind: string, text: string) => JSON.stringify({ at: new Date(Date.now() - 30 * 60000).toISOString(), kind, text }) + "\n";
    fs.writeFileSync(data("inbox/eng1.jsonl"), line("progress", "B8 step 3") + line("done", "B8: the shortcuts sheet; checks green"));
    fs.writeFileSync(data("inbox/eng2.jsonl"), line("done", "B7: earlier work") + line("progress", "B9 step 1"));
    const w = watch();
    expect(up(w).map((r: { id: string }) => r.id)).toEqual(["W-eng2"]);
    expect(w.people.eng1.state).toBe("done");
  });

  it("reads a member's own last report, past the PM's answers and the harness's lines: done then an answer stays done (T166)", () => {
    const names = ["eng4", "eng5", "eng6", "eng7", "eng8", "eng9"];
    write(data("team-status.json"), { people: names.map(n => ({ who: n, tree: tree(n, 32), now: `T9: ${n}'s card` })) });
    fs.mkdirSync(data("inbox"), { recursive: true });
    const line = (kind: string, text: string, extra: object = {}) => JSON.stringify({ at: new Date(Date.now() - 30 * 60000).toISOString(), kind, text, ...extra }) + "\n";
    const done = line("progress", "T9 step 3") + line("done", "T9 landed");
    // the PM answered after the done (ringmaster reply), its Claude gone: done, not silent
    fs.writeFileSync(data("inbox/eng4.jsonl"), done + line("answer", "thanks, merging"));
    // a harness line under its card after the done (the idle rule's flag): still done
    fs.writeFileSync(data("inbox/eng5.jsonl"), done + line("progress", "harness: reported done and idle 30 min, but 1 uncommitted file in its worktree: left open"));
    // sent back (ringmaster reply --back), or the rebase notice: Building until its next done
    fs.writeFileSync(data("inbox/eng6.jsonl"), done + line("answer", "fix the rim", { back: true }));
    fs.writeFileSync(data("inbox/eng7.jsonl"), done + line("answer", "main moved: rebase", { back: true, notice: "rebase" }));
    // it went on after its done
    fs.writeFileSync(data("inbox/eng8.jsonl"), done + line("progress", "T9 step 4"));
    // the rebase notice answered with its own rebased, then its Claude exited: done, as the board and checkin read it
    fs.writeFileSync(data("inbox/eng9.jsonl"), done + line("answer", "main moved: rebase", { back: true, notice: "rebase" }) + line("rebased", "T9 rebased onto main, checks green"));
    const w = watch();
    expect(w.people.eng4.state).toBe("done");
    expect(w.people.eng5.state).toBe("done");
    expect(w.people.eng9.state).toBe("done");
    expect(up(w).map((r: { id: string }) => r.id)).toEqual(["W-eng6", "W-eng7", "W-eng8"]);
  });

  it("suggests resuming a stopped member's own conversation, by its recorded task, and only on its branch (MP1)", () => {
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "a task" }] });
    const last = (branch: string) => write(state + "/sessions.json", { members: [], last: { eng1: { session: "s-1", branch, task: "tasks/T9-x.md", at: 1 } } });
    last("work-eng1");
    expect(up(watch())[0].commands).toEqual(["CONTINUE=1 ringmaster team eng1 work-eng1 tasks/T9-x.md"]);
    last("feature/older");
    fs.rmSync(data("watch.json"));
    expect(up(watch())[0].commands).toEqual([]);
  });

  it("adds the run items the project's own watches print, and skips a failing or garbled one", () => {
    write(path.join(repo, "watch/pc.mjs"), `if (process.env.RINGMASTER_STATE !== ${JSON.stringify(state)}) process.exit(3);
console.log(JSON.stringify({ id: "R-pc-down", title: "PC set up but unreachable since 10:30; jobs running on the laptop", what: "w" }));
console.log("not json");
console.log(JSON.stringify({ title: "no id" }));`);
    write(path.join(repo, "watch/broken.mjs"), "process.exit(1)");
    config({ extraWatch: ["watch/pc.mjs", "watch/broken.mjs"] });
    const r = spawnSync("node", [CORE + "/watchdog.mjs"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("watch/broken.mjs failed");
    expect(r.stderr).toContain("isn't a run item: not json");
    expect(up(read(data("watch.json")))).toEqual([{ id: "R-pc-down", title: "PC set up but unreachable since 10:30; jobs running on the laptop", what: "w", commands: [], auto: "watchdog" }]);
  });

  it("keeps the PC-down item while the PC is down, once; a \"Not now\" hides it for that spell; the next spell shows again", () => {
    // ssh stubbed: the host resolves; it answers only while dir/pc-up exists
    write(dir + "/ssh", `#!/usr/bin/env bash
for a; do [ "$a" = -G ] && { echo "hostname 10.9.9.9"; exit 0; }; done
[ -e ${JSON.stringify(dir + "/pc-up")} ] && { echo '{}'; exit 0; }
exit 255
`);
    fs.chmodSync(dir + "/ssh", 0o755);
    const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_SSH: dir + "/ssh", RINGMASTER_PC: "pc-host" }) }); return up(read(data("watch.json"))).map((r: { title: string }) => r.title); };
    const spell = (since: string) => { write(state + "/pc-down.json", { since }); return `PC set up but unreachable since ${new Date(since).toTimeString().slice(0, 5)}; jobs running on the laptop`; };
    // a project's own watch printing the same item (another project's) doesn't show it twice
    write(path.join(repo, "watch/pc.mjs"), `import fs from "node:fs";
if (fs.existsSync(process.env.RINGMASTER_STATE + "/pc-down.json")) console.log(JSON.stringify({ id: "PC-down", title: "theirs" }));`);
    config({ extraWatch: ["watch/pc.mjs"] });

    expect(tick()).toEqual([]);
    const first = spell("2026-11-23T09:12:00");
    expect(tick()).toEqual([first]);
    expect(tick()).toEqual([first]);
    // the designer answered it "Not now" on the board (core/board/actions.mjs): hidden while the PC stays down
    write(data("watch-dismissed.json"), [{ id: "PC-down", title: first }]);
    expect(tick()).toEqual([]);
    expect(tick()).toEqual([]);
    expect(read(data("watch-dismissed.json"))).toEqual([{ id: "PC-down", title: first }]);
    // the PC answers: the watchdog's look clears the down file, and the dismissal is forgotten
    write(dir + "/pc-up", "");
    expect(tick()).toEqual([]);
    expect(fs.existsSync(state + "/pc-down.json")).toBe(false);
    expect(read(data("watch-dismissed.json"))).toEqual([]);
    // down again (heavy found it so): shown again
    fs.rmSync(dir + "/pc-up");
    const second = spell("2026-11-23T14:40:00");
    expect(tick()).toEqual([second]);
  });

  describe("a member waiting on its heavy job (T96)", () => {
    let claude: ReturnType<typeof spawn> | null = null;
    afterEach(() => { claude?.kill(); claude = null; });
    /** eng1, silent 40 minutes, its Claude alive (a process named claude in its worktree). */
    async function member() {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "T96: a task" }] });
      fakeClaude(dir);
      claude = spawn(dir + "/claude", ["60"], { cwd: t, stdio: "ignore" });
      await new Promise(r => setTimeout(r, 100));
      return t;
    }
    /** A heavy job's card, as `ringmaster heavy` writes it; this test's pid stands for the live job. */
    const card = (fields: Record<string, unknown>, mins = 1, pid = process.pid) =>
      write(`${dir}/locks/heavy-jobs/${pid}.json`, { label: "t96-suite", kind: "suite", machine: "pc", state: "running", since: new Date(Date.now() - mins * 60000).toISOString(), ...fields });
    const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: dir + "/locks" }) }); return read(data("watch.json")); };

    it("isn't silent while its job waits for a slot, or runs; is once there's none", async () => {
      const t = await member();
      card({ tree: t, state: "waiting" }, 20);
      let w = tick();
      expect(up(w)).toEqual([]);
      expect(w.people.eng1).toMatchObject({ busy: true, job: "waiting for PC", pcJob: { kind: "suite", label: "t96-suite", state: "waiting" } });
      // started in a folder below the worktree, running on the PC
      card({ tree: t + "/board", state: "running" }, 20);
      w = tick();
      expect(up(w)).toEqual([]);
      expect(w.people.eng1).toMatchObject({ busy: true, job: "working on the PC", pcJob: { kind: "suite", label: "t96-suite", state: "running", est: null } });
      card({ tree: t, state: "running", machine: "laptop", kind: "build" });
      expect(tick().people.eng1.job).toBe("build running on the laptop");
      expect(tick().people.eng1.on).toBeUndefined();
      // on a computer that was added (T988): its name goes along, running, waiting or lost
      card({ tree: t, state: "running", machine: "n1", on: "workshop" });
      expect(tick().people.eng1).toMatchObject({ job: "tests running on workshop", on: "workshop", pcJob: { state: "running", est: null } });
      card({ tree: t, state: "waiting", machine: "n1", on: "workshop" });
      w = tick();
      expect(w.people.eng1).toMatchObject({ job: "waiting for workshop", on: "workshop", pcJob: { state: "waiting" } });
      expect(w.people.eng1.pcJob.place).toBeUndefined();
      // the job ended (its card gone), or its process died (the card is dropped): silent at 15 minutes again
      fs.rmSync(`${dir}/locks/heavy-jobs/${process.pid}.json`);
      card({ tree: t }, 1, 999999999);
      w = tick();
      expect(up(w).map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: check its window"]);
      expect(w.people.eng1.busy).toBeUndefined();
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual([]);
    });

    it("a PC job's estimate and place (T329): heavy's past runs of its label; its ticket in the PC's line", async () => {
      const t = await member();
      const hstate = dir + "/hstate";
      const run = (label: string, secs: number, code = 0, machine = "pc") => ({ at: "2026-11-28T10:00:00Z", machine, kind: "suite", label, cmd: "pnpm test", secs, code });
      write(hstate + "/heavy-times.jsonl", "");
      fs.writeFileSync(hstate + "/heavy-times.jsonl", [run("t96-suite", 100), run("t96-suite", 300), run("t96-suite", 999, 1), run("t96-suite", 999, 0, "laptop"), run("t96-suite", 200)].map(r => JSON.stringify(r)).join("\n") + "\n");
      const at = (extra: Record<string, string> = {}) => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: hstate, ...extra }) }); return read(data("watch.json")); };
      card({ tree: t, state: "running" }, 2);
      expect(at().people.eng1.pcJob).toMatchObject({ state: "running", est: 200 });
      // waiting: second in the PC's line, behind a live job's ticket (the stand-in Claude's pid)
      card({ tree: t, state: "waiting" }, 2);
      write(`${dir}/locks/heavy-pc.queue/1-${claude!.pid}-0`, "");
      write(`${dir}/locks/heavy-pc.queue/2-${process.pid}-0`, "");
      expect(at().people.eng1.pcJob).toMatchObject({ state: "waiting", place: 2 });
      // on the laptop (the PC down): the words as before, no PC job
      card({ tree: t, state: "running", machine: "laptop" }, 2);
      const w = at();
      expect(w.people.eng1.job).toBe("tests running on the laptop");
      expect(w.people.eng1.pcJob).toBeUndefined();
      fs.rmSync(dir + "/locks/heavy-pc.queue", { recursive: true });
    });

    it("someone else's job doesn't cover it", async () => {
      await member();
      card({ tree: dir + "/eng10" });
      expect(up(tick()).map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    });

    it("alarms again once its job has run past an hour, with no past runs of its label, naming the job", async () => {
      const t = await member();
      card({ tree: t }, 70);
      const w = tick();
      expect(up(w).map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: its job t96-suite has been running 70 min"]);
      expect(up(w)[0].what).toContain(`its suite job t96-suite has been running 70 minutes, past the hour a job normally takes: it may be hung (ringmaster heavy, pid ${process.pid})`);
      expect(w.people.eng1.busy).toBeUndefined();
    });

    /** heavy-times.jsonl with these runs of t96-suite on the PC, and a tick reading it. */
    const withRuns = (runs: [secs: number, code?: number, machine?: string][]) => {
      const hstate = dir + "/hstate";
      fs.mkdirSync(hstate, { recursive: true });
      fs.writeFileSync(hstate + "/heavy-times.jsonl", runs.map(([secs, code = 0, machine = "pc"]) => JSON.stringify({ at: "2026-11-28T10:00:00Z", machine, kind: "suite", label: "t96-suite", cmd: "pnpm test", secs, code })).join("\n") + "\n");
      return () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: hstate }) }); return read(data("watch.json")); };
    };
    const titles = (w: { runs: { title: string }[] }) => up(w).map(r => r.title);

    it("a running job covers it within twice its label's usual length (T365): a slow run inside it raises nothing", async () => {
      const t = await member();
      // t259-e2e on 2026-11-27: its last run took 36 min (and exited 1: a capture that checked and failed still counts);
      // a double run was at 64 min when the hour's rule called its member silent
      const at = withRuns([[2159, 1]]);
      card({ tree: t }, 64);
      let w = at();
      expect(up(w)).toEqual([]);
      expect(w.people.eng1).toMatchObject({ busy: true, job: "working on the PC" });
      card({ tree: t }, 73);
      w = at();
      expect(titles(w)).toEqual(["eng1 silent 40 min: its job t96-suite has been running 73 min"]);
      expect(up(w)[0].what).toContain("its suite job t96-suite has been running 73 minutes, past twice its usual 36 min: it may be hung");
    });

    it("the usual length is the median of the label's last 5 runs on its machine, a lost link's (255, 76) left out; 10 minutes at least", async () => {
      const t = await member();
      // 2, 3, 4 min: median 3, twice 6, under the floor: covered to 10 min
      let at = withRuns([[999, 0, "laptop"], [120], [9000, 255], [180], [9000, 76], [240]]);
      card({ tree: t }, 9);
      expect(up(at())).toEqual([]);
      card({ tree: t }, 11);
      let w = at();
      expect(titles(w)).toEqual(["eng1 silent 40 min: its job t96-suite has been running 11 min"]);
      expect(up(w)[0].what).toContain("past twice its usual 3 min");
      // only the last 5: an old 3-hour run no longer counts; 20, 20, 25, 30, 30 min: median 25, covered to 50
      at = withRuns([[999, 0, "laptop"], [10800], [1200], [1200], [1500], [1800], [1800]]);
      card({ tree: t }, 49);
      expect(up(at())).toEqual([]);
      card({ tree: t }, 51);
      expect(titles(at())).toEqual(["eng1 silent 40 min: its job t96-suite has been running 51 min"]);
      // a laptop job reads the laptop's runs: its one run of 999 s, twice is 33 min
      card({ tree: t, machine: "laptop" }, 51);
      w = at();
      expect(up(w)[0].what).toContain("past twice its usual 17 min");
      card({ tree: t, machine: "laptop" }, 30);
      expect(up(at())).toEqual([]);
    });

    it("a waiting job covers it up to 3 hours, while the slot's holder raises its own alarm at 2 hours (T365)", async () => {
      const t = await member();
      card({ tree: t, state: "waiting" }, 90);
      // the job holding the PC's slot: someone else's, running 130 min (the stand-in Claude's pid stands for it)
      card({ tree: dir + "/eng2", label: "t99-e2e", kind: "capture" }, 130, claude!.pid);
      const w = tick();
      expect(up(w).map((r: { id: string }) => r.id)).toEqual([`W-slot-${claude!.pid}`]);
      expect(w.runs).toEqual([]);
      expect(Date.parse(w.pm[0].since), "when it was first the PM's").toBeGreaterThan(Date.now() - 60_000);
      expect(up(w)[0].title).toContain("t99-e2e");
      expect(w.people.eng1).toMatchObject({ busy: true, job: "waiting for PC" });
    });

    it("a job waiting past 3 hours covers it no more (T365): a slot held with no card (CI, a leftover lock) alarms nothing else", async () => {
      const t = await member();
      card({ tree: t, state: "waiting" }, 179);
      expect(up(tick())).toEqual([]);
      card({ tree: t, state: "waiting" }, 181);
      const w = tick();
      expect(up(w).map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: its job t96-suite has been waiting 181 min"]);
      expect(up(w)[0].what).toContain("its suite job t96-suite has been waiting 181 minutes, past the 3 hours a job may wait for a slot: it may be hung");
      expect(w.people.eng1.busy).toBeUndefined();
    });

    it("a job that lost the PC (T284) covers nothing: its words and lost on the entry, the alarm naming it; dropped after 12 h", async () => {
      const t = await member();
      // its pid is gone, as a lost job's always is
      card({ tree: t, state: "lost", lost: "lost the PC after 41 min" }, 5, 999999999);
      let w = tick();
      expect(w.people.eng1).toMatchObject({ job: "lost the PC after 41 min", lost: true });
      expect(w.people.eng1.busy).toBeUndefined();
      expect(up(w).map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: its job t96-suite lost the PC after 41 min"]);
      expect(up(w)[0].what).toContain("its suite job t96-suite lost the PC after 41 min (ringmaster heavy exited 76): check the PC answers, then run it again");
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual(["999999999.json"]);
      card({ tree: t, state: "lost", lost: "lost the PC after 41 min" }, 13 * 60, 999999999);
      w = tick();
      expect(w.people.eng1.job).toBeUndefined();
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual([]);
    });

    it("a job stopped at its limit (T360) covers nothing: its words on the entry, the alarm saying it ran long, not lost", async () => {
      const t = await member();
      card({ tree: t, state: "limit", limit: "stopped at its 20 min limit" }, 5, 999999999);
      const w = tick();
      expect(w.people.eng1).toMatchObject({ job: "stopped at its 20 min limit", lost: true, limit: true });
      expect(w.people.eng1.busy).toBeUndefined();
      expect(up(w).map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: its job t96-suite stopped at its 20 min limit"]);
      expect(up(w)[0].what).toContain("its suite job t96-suite was stopped at its 20 min limit (ringmaster heavy exited 124), so it ran far longer than usual");
      expect(up(w)[0].what).not.toContain("check the PC answers");
      expect(up(w)[0].what).toContain("Nothing runs it again on its own: see why, then run it again, with a longer --limit <min> if it needs longer");
    });

    it("never hides a closed window", () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "T96: a task" }] });
      card({ tree: t });
      const w = tick();
      expect(up(w)[0].what).toContain("isn't running");
      expect(up(w)[0].title).toBe("eng1 silent 40 min: check its window");
    });
  });

  describe("a run that can't see the machine's processes (T432)", () => {
    const blind = (extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/watchdog.mjs"], { env: env({ SESSIONS_SEES: "0", HEAVY_LOCK_DIR: dir + "/locks", ...extra }), encoding: "utf8" });

    it("drops a cached silence after a park even when blind, keeping permission prompts", () => {
      write(data("team-status.json"), { people: ["eng1", "eng2"].map(who => ({ who, park: "held" })) });
      write(data("watch.json"), { runs: [{ id: "W-eng1", title: "eng1 silent 33 min: check its window" },
        { id: "W-eng2", title: "eng2 waiting for permission: check its window" }] });
      expect(blind().status).toBe(0);
      expect(up(read(data("watch.json"))).map((r: { id: string }) => r.id)).toEqual(["W-eng2"]);
    });
    const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

    it("the project's own watch prints the designer's alarms, whatever their id (T1096)", () => {
      write(data("team-status.json"), { people: [] });
      write(path.join(repo, "watch/x.mjs"), `console.log(JSON.stringify({ id: "W-tmp", title: "its own" }))`);
      config({ extraWatch: ["watch/x.mjs"] });
      execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() });
      const w = read(data("watch.json"));
      expect(w.runs.map((r: Alarm) => r.title)).toEqual(["its own"]);
      expect(w.pm).toBeUndefined();
    });

    it("raises no member alarm, keeps permission items and heavy job cards, says so once, and keeps the other checks", () => {
      write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "T1: a task" }, { who: "eng2", tree: tree("eng2", 40) }] });
      // a hook pid nobody can see, and a job card whose pid is gone: a seeing run takes both down
      const ask = { id: "P-eng1-999999999", what: "w", commands: ["x"], member: "eng1", auto: "permission" };
      write(data("decisions.json"), { decide: [], look: [], run: [ask] });
      write(`${dir}/locks/heavy-jobs/999999999.json`, { label: "t1-suite", kind: "suite", machine: "pc", state: "running", since: new Date(Date.now() - 180 * 60000).toISOString(), tree: path.join(dir, "eng1") });
      // a check that reads no process: still raised
      write(path.join(repo, "watch/x.mjs"), `console.log(JSON.stringify({ id: "R-x", title: "kept" }))`);
      config({ extraWatch: ["watch/x.mjs"] });
      const r = blind();
      expect(r.status).toBe(0);
      expect(r.stderr.match(/can't see the machine's processes/g)).toHaveLength(1);
      const w = read(data("watch.json"));
      expect(up(w).map((x: { id: string }) => x.id)).toEqual(["R-x"]);
      // no tick before it: nothing to say of the members
      expect(w.people).toEqual({});
      expect(w.slots).toEqual([]);
      expect(read(data("decisions.json")).run).toEqual([ask]);
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual(["999999999.json"]);
      expect(events()).toEqual([]);
      // a seeing run is as before: the alarm, the item and the card come down
      const s = spawnSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: dir + "/locks" }), encoding: "utf8" });
      expect(s.stderr).not.toContain("can't see the machine's processes");
      expect(up(read(data("watch.json"))).map((x: { id: string }) => x.id)).toEqual(["R-x", "W-eng1"]);
      expect(read(data("decisions.json")).run).toEqual([]);
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual([]);
    });

    it("carries the PM's prompt, a held slot's and /tmp's alarms, and the slots, and runs no /tmp clean-up", () => {
      write(data("team-status.json"), { people: [] });
      const item = (id: string) => ({ id, title: `${id} as the last tick left it`, what: "w", commands: [], auto: "watchdog" });
      const slot = { pid: 4242, label: "t1-suite", kind: "suite", machine: "pc", since: "2026-12-04T10:00:00Z", member: "eng1" };
      write(data("watch.json"), { at: "x", people: {}, runs: [item("W-pm-prompt"), item("W-slot-4242"), item("W-tmp"), item("R-old")], slots: [slot] });
      // /tmp over its quota: a seeing run's clean-up would raise its own W-tmp ("/tmp is 99% full")
      const w = (() => { expect(blind({ RINGMASTER_TMP_USAGE: "99,100" }).status).toBe(0); return read(data("watch.json")); })();
      // R-old is a check this run makes itself (none now): not carried
      // written by the version before T1096, all on `runs`: the PM's own move to its list, the prompt stays
      expect(w.runs).toEqual([item("W-pm-prompt")]);
      expect(w.pm).toMatchObject([item("W-slot-4242"), item("W-tmp")]);
      expect(w.slots).toEqual([slot]);
      expect(fs.existsSync(state + "/agents.jsonl") ? fs.readFileSync(state + "/agents.jsonl", "utf8") : "").not.toContain("tmp-clean");
      // a seeing run does clean up, and its W-tmp is its own
      execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ RINGMASTER_TMP_USAGE: "99,100" }) });
      const seen = read(data("watch.json"));
      expect(up(seen).map((r: { id: string; title: string }) => `${r.id} ${r.title}`)).toEqual([expect.stringMatching(/^W-tmp \/tmp is 99% full/)]);
      expect(seen.slots).toEqual([]);
    });

    it("a last watch.json whose runs or slots aren't lists carries nothing and doesn't stop the tick", () => {
      write(data("team-status.json"), { people: [] });
      write(data("watch.json"), { at: "x", people: {}, runs: "garbled", slots: 5 });
      expect(blind().status).toBe(0);
      expect(read(data("watch.json"))).toMatchObject({ runs: [], slots: [] });
    });

    it("keeps the last tick's members and their alarms as they were: no incident, no alarm end, no Not now forgotten", async () => {
      const tick = () => execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() });
      // a seeding tick with nothing up (T180, T376), then the alarms raised with a known start
      write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40) }, { who: "eng2", tree: tree("eng2", 40) }] });
      tick();
      write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1"), now: "T1: a task" }, { who: "eng2", tree: path.join(dir, "eng2"), now: "T2: a task" }] });
      tick();
      const raised = events();
      expect(raised.map(e => e.kind)).toEqual(["incident", "incident"]);
      const seen = read(data("watch.json"));
      expect(up(seen).map((x: { id: string }) => x.id)).toEqual(["W-eng1", "W-eng2"]);
      const { runKey } = await import(CORE + "/queue-lib.mjs");
      // a Not now on an alarm that is the designer's still, one this run can't see
      write(data("watch-dismissed.json"), [runKey({ id: "W-pm-prompt", title: "x", snooze: "pm-proj prompt 1" })]);
      const before = seen;
      const alarms = read(state + "/alarms.json"), incidentsFile = read(state + "/incidents.json");
      // eng1 moves on to no task: a blind run doesn't take its alarm down, nor touch eng2's
      write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1") }, { who: "eng2", tree: path.join(dir, "eng2"), now: "T2: a task" }] });
      expect(blind().status).toBe(0);
      const w = read(data("watch.json"));
      expect(up(w)).toEqual(up(before));
      expect(w.people).toEqual(before.people);
      expect(read(data("watch-dismissed.json"))).toHaveLength(1);
      expect(read(state + "/alarms.json")).toEqual(alarms);
      expect(read(state + "/incidents.json")).toEqual(incidentsFile);
      expect(events()).toEqual(raised);
      // the next seeing tick: eng1's alarm ends there, once; the Not now's alarm isn't up, so it is forgotten
      tick();
      expect(up(read(data("watch.json"))).map((x: { id: string }) => x.id)).toEqual(["W-eng2"]);
      expect(events().filter(e => e.kind === "alarm-end").map(e => e.id)).toEqual(["W-eng1"]);
      expect(read(data("watch-dismissed.json"))).toEqual([]);
    });
  });

  it("ringmaster watchdog --dry --project looks at a project it isn't registered for and writes nothing", () => {
    config({ extraWatch: ["watch/x.mjs"] });
    write(path.join(repo, "watch/x.mjs"), "require('fs').writeFileSync('ran', '1')");
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "x" }] });
    const r = spawnSync(BIN, ["watchdog", "--dry", "--project", repo], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(up(JSON.parse(r.stdout)).map((x: { id: string }) => x.id)).toEqual(["W-eng1"]);
    expect(r.stderr).toContain("not running the project's own watches (watch/x.mjs)");
    expect(fs.existsSync(data("watch.json"))).toBe(false);
    expect(fs.existsSync(path.join(repo, "ran"))).toBe(false);
    // a config from elsewhere (the project has none yet): its data folder and rules are used
    fs.rmSync(path.join(repo, ".ringmaster/config.json"));
    write(dir + "/other-config.json", { name: "proj", dataDir: "elsewhere" });
    write(path.join(repo, "elsewhere/team-status.json"), { people: [{ who: "eng2", tree: tree("eng2", 40), now: "y" }] });
    const r2 = spawnSync(BIN, ["watchdog", "--dry", "--project", repo, "--config", dir + "/other-config.json"], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(up(JSON.parse(r2.stdout)).map((x: { id: string }) => x.id)).toEqual(["W-eng2"]);
  });

  it("ringmaster watchdog looks at every registered project", () => {
    write(dir + "/machine.json", { projects: [repo, dir + "/gone"] });
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "x" }] });
    execFileSync(BIN, ["watchdog"], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(up(read(data("watch.json"))).map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
  });
});

describe("watchdog: the release warning is no alarm (T635)", () => {
  const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  it("past 10 unreleased lines nothing is raised or kept open; a W-release spell from before ends once, as type release", () => {
    write(data("team-status.json"), { people: [], done: Array.from({ length: 12 }, (_, i) => `Feature ${i} (T${i + 10})`) });
    write(state + "/alarms.json", { open: { "W-release": { since: "2026-12-01T00:00:00.000Z", type: "release" } } });
    execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() });
    expect(Object.keys(read(state + "/alarms.json").open)).not.toContain("W-release");
    expect((up(read(data("watch.json"))) ?? []).map((r: { id: string }) => r.id)).not.toContain("W-release");
    execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() });
    expect(events().filter(e => e.kind === "alarm-end")).toEqual([expect.objectContaining({ id: "W-release", type: "release", outcome: "cleared" })]);
  });
});

describe("watchdog: the PM at a prompt (T171)", () => {
  let claude: ReturnType<typeof spawn> | null = null;
  afterEach(() => { claude?.kill(); claude = null; });
  const SID = "87d25b16-a05f-448d-a9c7-263b3939f85e";
  /** A live process named claude in the project's root, registered as Claude Code's session pm-proj (its sessions/<pid>.json). */
  async function pm() {
    fakeClaude(dir);
    claude = spawn(dir + "/claude", ["60"], { cwd: repo, stdio: "ignore" });
    const pid = claude.pid!;
    await new Promise(r => setTimeout(r, 100));
    const st = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const procStart = st.slice(st.lastIndexOf(")") + 2).split(" ")[19];
    write(`${dir}/sessions/${pid}.json`, { pid, sessionId: SID, cwd: repo, startedAt: Date.now() - 3600_000, procStart, name: "pm-proj" });
    return pid;
  }
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  /** The PM's transcript: an answered Bash call, then an AskUserQuestion with no result, written `min` minutes ago. */
  function transcriptAt(min: number, tool = "AskUserQuestion") {
    const input = tool === "AskUserQuestion" ? { questions: [{ question: "Deploy which build to the site?", options: [{ label: "v0.16.0" }, { label: "v0.16.1" }] }] } : { command: "git push origin main" };
    write(`${dir}/cp/${repo.replace(/[^A-Za-z0-9]/g, "-")}/${SID}.jsonl`, [
      JSON.stringify({ timestamp: ago(min + 1).toISOString(), message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: { command: "ls" } }] } }),
      JSON.stringify({ timestamp: ago(min + 1).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: "a" }] } }),
      JSON.stringify({ timestamp: ago(min).toISOString(), message: { content: [{ type: "tool_use", id: "b", name: tool, input }] } }),
      // the doorbell's queued lines keep coming while the dialog sits
      JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: new Date().toISOString() }),
    ].join("\n") + "\n");
  }
  const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" }) }); return read(data("watch.json")); };
  const hookState = (pid: number, state: string, min: number) => write(`${dir}/states/claude-${SID}.json`, { id: SID, cwd: repo, pid, state, since: Math.floor(ago(min).getTime() / 1000) });

  it("raises one alarm after 5 minutes at a dialog, naming the PM and its question, and clears it when the prompt goes", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(6);
    // 4 minutes: nothing yet
    hookState(pid, "waiting", 4);
    expect(tick().runs).toEqual([]);
    hookState(pid, "waiting", 6);
    const w = tick();
    expect(w.runs).toHaveLength(1);
    expect(w.runs[0]).toMatchObject({ id: "W-pm-prompt", title: 'pm-proj stuck 6 min at a question: "Deploy which build to the site?"', auto: "watchdog" });
    expect(w.runs[0].what).toContain("pm-proj has been waiting at a question dialog in its window for 6 min (since ");
    expect(w.runs[0].what).toContain("ringmaster ask");
    // never a silence alarm, and the PM isn't a person on the watch
    expect(w.people).toEqual({});
    // the PM's Stop guard doesn't raise its own prompt alarm to it
    expect(guard({})).not.toContain("waiting at a prompt");
    // answered: the hook says working again; the alarm is gone
    hookState(pid, "working", 0);
    expect(tick().runs).toEqual([]);
  });

  it("logs W-pm-prompt as an incident once per raise (T180)", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(6);
    hookState(pid, "working", 0);
    tick();
    hookState(pid, "waiting", 6);
    tick(); tick();
    const ev = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
    expect(ev()).toEqual([expect.objectContaining({ kind: "incident", area: "harness", what: 'W-pm-prompt: pm-proj stuck 6 min at a question: "Deploy which build to the site?"' })]);
    hookState(pid, "working", 0);
    tick();
    hookState(pid, "waiting", 7);
    tick();
    // T376: the cleared alarm logged its end between the two raises
    expect(ev().filter(e => e.kind === "incident")).toHaveLength(2);
    expect(ev().filter(e => e.kind === "alarm-end")).toEqual([expect.objectContaining({ id: "W-pm-prompt", type: "pm-prompt", outcome: "cleared" })]);
  });

  it("names the command at a permission prompt; a stale hook file from another process doesn't count", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(9, "Bash");
    hookState(pid, "waiting", 9);
    expect(tick().runs.map((r: { title: string }) => r.title)).toEqual(["pm-proj stuck 9 min at a prompt: git push origin main"]);
    hookState(pid + 1, "waiting", 9);
    expect(tick().runs).toEqual([]);
  });

  it("with no promptStates, an unanswered AskUserQuestion counts from its own time; a pending Bash call doesn't", async () => {
    await pm();
    transcriptAt(6);
    expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-pm-prompt"]);
    transcriptAt(3);
    expect(tick().runs).toEqual([]);
    transcriptAt(30, "Bash");
    expect(tick().runs).toEqual([]);
  });

  it("holds off while the prompt is on the board as an item, and says the item lapsed once it has (T457)", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(12, "Bash");
    hookState(pid, "waiting", 12);
    // the PM's hook is up (a live pid): its Allow / Deny item is the alarm
    const item = { id: `P-pm-proj-${process.pid}`, title: "PM asks: git push origin main", commands: ["git push origin main"], options: ["Allow", "Deny"], member: "pm-proj", auto: "permission" };
    write(data("decisions.json"), { decide: [], look: [], run: [item] });
    expect(tick().runs).toEqual([]);
    // a member's item doesn't hold it off
    write(data("decisions.json"), { decide: [], look: [], run: [{ ...item, id: `P-eng1-${process.pid}`, member: "eng1" }] });
    const plain = tick().runs.filter((r: { id: string }) => r.id === "W-pm-prompt");
    expect(plain).toHaveLength(1);
    expect(plain[0].what).not.toContain("lapsed");
    // the item's wait passed and the window still asks: the alarm, saying so
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(state + "/pm-permission-lapsed.json", { at: Date.now() - 2 * 60_000, command: "git push origin main" });
    const w = tick();
    expect(w.runs.map((r: { title: string }) => r.title)).toEqual(["pm-proj stuck 12 min at a prompt: git push origin main"]);
    expect(w.runs[0].what).toContain("Its Allow / Deny item on the board lapsed unanswered, so only its window can answer it now. Until");
    // a lapse from before this prompt is an earlier prompt's
    write(state + "/pm-permission-lapsed.json", { at: Date.now() - 20 * 60_000, command: "ls" });
    expect(tick().runs[0].what).not.toContain("lapsed");
  });

  it("keeps a Not now for this spell while its minutes change", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(6);
    hookState(pid, "waiting", 6);
    const first = tick().runs[0];
    const { runKey } = await import(CORE + "/queue-lib.mjs");
    write(data("watch-dismissed.json"), [runKey(first)]);
    expect(tick().runs).toEqual([]);
    // a new prompt is a new spell: it shows
    hookState(pid, "working", 0);
    tick();
    hookState(pid, "waiting", 7);
    expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-pm-prompt"]);
  });
});
