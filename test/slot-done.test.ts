// A pool member's slot (core/slot.sh, core/slots.mjs, T103): one loop per member that takes an assignment, runs its
// Claude in place, shows free when that exits, and takes the next in the same process. Claude is a stub on PATH that
// records how it was run and waits for the test to let it exit; every path points into a scratch folder.
// T335 split the file in three: slot.test.ts (the loop), slot-team.test.ts (ringmaster team and send-backs),
// slot-done.test.ts (a member exits at done); the setup is test/helpers/slot.ts.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, dir, env, put, json, slots_, until, loop, runs, repo, state, slots } from "./helpers/slot";

describe("a member exits at done (T103)", () => {
  it("its Stop hook ends its Claude once its latest inbox line is done, and the slot goes free; not before", async () => {
    const bin2 = dir + "/bin2";
    // a Claude stand-in that runs the member's Stop hook (core/member-notes.mjs) each time the test asks for a turn's end
    put(bin2 + "/claude", `#!/usr/bin/env bash\necho $$ >> ${dir}/hookruns\nwhile :; do\n  if [ -f ${dir}/stop ]; then rm -f ${dir}/stop; echo '{"hook_event_name":"Stop","session_id":"s1"}' | node ${CORE}/member-notes.mjs; fi\n  sleep 0.1\ndone\n`);
    fs.chmodSync(bin2 + "/claude", 0o755);
    loop("eng1");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    const r = spawnSync("node", [CORE + "/slots.mjs", "assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "s1", "", "--", "claude"], { env: env({ PATH: `${bin2}:${process.env.PATH}` }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    await until(() => slots_("claude", "eng1").status === 0, "the stand-in to start");
    const inbox = (kind: string) => fs.appendFileSync((fs.mkdirSync(repo + "/docs/inbox", { recursive: true }), `${repo}/docs/inbox/eng1.jsonl`), JSON.stringify({ at: new Date().toISOString(), kind, text: kind === "done" ? "T1 landed" : "step" }) + "\n");
    inbox("progress");
    put(dir + "/stop", "");
    await until(() => !fs.existsSync(dir + "/stop"), "the turn's end");
    await new Promise(r => setTimeout(r, 3000));
    expect(slots_("claude", "eng1").status).toBe(0); // not done: still running
    inbox("done");
    put(dir + "/stop", "");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to go free after done");
    expect(fs.readFileSync(`${slots}/eng1.log`, "utf8")).toMatch(/exit 143\n$/);
    expect(fs.readFileSync(state + "/agents.jsonl", "utf8")).toContain(`"event":"slot-exit-done","name":"eng1"`);
  }, 30_000);

  it("done, but its pid file's start time isn't this Claude's (a reused pid): ends nothing", async () => {
    fs.mkdirSync(slots, { recursive: true });
    put(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed" }) + "\n");
    // the hook runs under this shell, whose pid the file names, with a start time that isn't its own
    const sh = spawnSync("bash", ["-c", `echo "$$ 1" > ${slots}/eng1.pid; echo '{"hook_event_name":"Stop","session_id":"s1"}' | node ${CORE}/member-notes.mjs; sleep 3; echo alive`], { env: env({ RINGMASTER_SLOT: "eng1", REPORT_NAME: "eng1" }), encoding: "utf8" });
    expect([sh.status, sh.stdout.trim()]).toEqual([0, "alive"]);
    expect(fs.existsSync(state + "/agents.jsonl") ? fs.readFileSync(state + "/agents.jsonl", "utf8") : "").not.toContain("slot-exit-done");
  }, 15_000);

  it("the slot's Claude is the process recorded at launch: a pid file whose start time differs names no Claude", async () => {
    loop("eng1");
    await until(() => json(`${slots}/eng1.state.json`)?.state === "free", "the slot to read free");
    expect(slots_("assign", "eng1", dir + "/wt/eng1", "feature/a", "-", "sid-a", "", "--", "claude", "A").status).toBe(0);
    await until(() => runs().length === 1, "the stub to start");
    await until(() => slots_("claude", "eng1").status === 0, "the slot to know its Claude");
    const [pid, start] = fs.readFileSync(`${slots}/eng1.pid`, "utf8").trim().split(" ");
    expect(pid).toBe(String(runs()[0].pid));
    expect(start).toBe(fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ")[19]);
    put(`${slots}/eng1.pid`, `${pid} 1`);
    expect(slots_("claude", "eng1").status).toBe(1);
    put(`${slots}/eng1.pid`, `${pid} ${start}`);
    put(`${dir}/release-${pid}`, "");
  }, 30_000);

  it("done, but not my process: a hook whose slot pid file names a process it doesn't run under ends nothing", async () => {
    // the pid file names another process (another slot's Claude, a reused pid): not this hook's ancestor
    const other = spawn("sleep", ["30"]);
    fs.mkdirSync(slots, { recursive: true });
    put(`${slots}/eng1.pid`, String(other.pid));
    put(`${repo}/docs/inbox/eng1.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1 landed" }) + "\n");
    const r = spawnSync("node", [CORE + "/member-notes.mjs"], { env: env({ RINGMASTER_SLOT: "eng1", REPORT_NAME: "eng1" }), input: JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    await new Promise(res => setTimeout(res, 3000));
    expect(other.exitCode).toBe(null);
    expect(other.signalCode).toBe(null);
    expect(fs.existsSync(state + "/agents.jsonl") ? fs.readFileSync(state + "/agents.jsonl", "utf8") : "").not.toContain("slot-exit-done");
    other.kill();
  }, 15_000);
});
