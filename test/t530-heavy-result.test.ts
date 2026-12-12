// T530: heavy's result file (HEAVY_RESULT): { ran: true, code, machine, secs } only when the command itself ran to its
// end on its machine; else { ran: false, why }. On the PC, "ran" needs the PC side's end line with this run's token
// (a command printing a look-alike line doesn't count), end to end with ssh stubbed (test/helpers/heavy-e2e.ts).
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { heavyE2E } from "./helpers/heavy-e2e";
import { pcEnded, runLines, verdictOf } from "../core/heavy.mjs";

describe("heavy's result file (T530)", () => {
  const h = heavyE2E();
  let dir: string, laptop: string;
  beforeEach(() => ({ dir, laptop } = h.paths()));
  const result = (args: string[], extra: Record<string, string> = {}) => {
    const f = dir + "/result.json";
    const r = h.heavy(args, { HEAVY_RESULT: f, ...extra });
    return { ...r, file: f, res: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null };
  };

  it("on the pc: ran with the command's own code, its own 255 and 76 included", () => {
    fs.writeFileSync(laptop + "/x255.sh", "exit 255\n");
    fs.writeFileSync(laptop + "/x76.sh", "exit 76\n");
    for (const [cmd, code] of [["job.sh", 3], ["x255.sh", 255], ["x76.sh", 76]] as const) {
      const r = result(["t", "--on", "pc", "bash", cmd]);
      expect(r.code).toBe(code);
      expect(r.res).toMatchObject({ ran: true, code, machine: "pc", secs: expect.any(Number) });
      expect(verdictOf(r.file)).toEqual({ state: "red", code });
    }
  });

  it("on the pc: a command whose last stderr write has no newline still ran (the end line is on a line of its own)", () => {
    fs.writeFileSync(laptop + "/nonl.sh", "printf x >&2; exit 1\n");
    const r = result(["t", "--on", "pc", "bash", "nonl.sh"]);
    expect(r.code).toBe(1);
    expect(r.res).toMatchObject({ ran: true, code: 1, machine: "pc" });
    expect(verdictOf(r.file)).toEqual({ state: "red", code: 1 });
  });

  it("on the pc: a failing step before the command (the install) didn't run it, whatever its exit", () => {
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "exit 3" } }));
    for (const d of ["proj", "proj-1"]) fs.rmSync(`${dir}/home/${d}/.git/heavy-lockfile`, { force: true });
    const r = result(["t", "--on", "pc", "bash", "job.sh"]);
    expect(r.code).toBe(3);
    expect(r.res).toMatchObject({ ran: false, taken: true, why: expect.stringContaining("without the command's end") });
    // the PC took it (its slot): the landing queue counts it towards a ring (T530 ruling)
    expect(verdictOf(r.file)).toMatchObject({ state: "unrun", taken: true });
  });

  it("on the pc: a command printing an end line of its own (another token) doesn't make a lost run ran", () => {
    fs.writeFileSync(laptop + "/fake.sh", 'echo "ringmaster heavy: the job ended 0123456789abcdef01234567 rc=0" >&2; sleep 30\n');
    const r = result(["t", "--kind", "suite", "--on", "pc", "bash", "fake.sh"], { STUB_DROP: "1", STUB_DROP_ON: "fake.sh", STUB_SCALE: "60" });
    expect(r.code).toBe(76);
    expect(r.res).toMatchObject({ ran: false, why: expect.stringContaining("the link to the PC dropped") });
  });

  it("the pc down: not ran, with why", () => {
    const r = result(["t", "--on", "pc", "bash", "job.sh"], { STUB_PC: "off" });
    expect(r.code).toBe(75);
    expect(r.res).toMatchObject({ ran: false });
    expect(r.res.taken).toBeUndefined();
    expect(verdictOf(r.file)).toMatchObject({ state: "unrun", taken: false });
    expect(r.res.why).toBeTruthy();
  });

  it("on the laptop: ran with its code; ended by a signal, or not startable, didn't", () => {
    let r = result(["t", "--on", "laptop", "bash", "job.sh"]);
    expect(r.res).toMatchObject({ ran: true, code: 3, machine: "laptop" });
    fs.writeFileSync(laptop + "/sig.sh", "kill -KILL $$\n");
    r = result(["t", "--on", "laptop", "bash", "sig.sh"]);
    expect(r.res).toMatchObject({ ran: false, why: "the command was ended by SIGKILL" });
    r = result(["t", "--on", "laptop", "no-such-program-t530"]);
    expect(r.res).toMatchObject({ ran: false });
  });

  it("a stale file never stands for this run, and no file is unrun", () => {
    const f = dir + "/result.json";
    fs.writeFileSync(f, JSON.stringify({ ran: true, code: 0 }));
    const r = h.heavy(["t", "--on", "pc", "bash", "job.sh"], { HEAVY_RESULT: f, STUB_PC: "off" });
    expect(r.code).toBe(75);
    expect(JSON.parse(fs.readFileSync(f, "utf8")).ran).toBe(false);
    expect(verdictOf(dir + "/none.json")).toEqual({ state: "unrun", taken: false, why: "heavy left no result: it was killed or never started" });
  });
});

describe("the PC side's end line (T530)", () => {
  it("is written after the command's wait with the token, never exported to the command", () => {
    const l = runLines(["x"], 0, "tok123").join("\n");
    expect(l).toContain(`printf '\\n%s %s rc=%s%s\\n' "ringmaster heavy: the job ended" "tok123" "$rc" "\${sig:+ sig=$sig}" >&2`);
    expect(l).not.toMatch(/export[^\n]*tok123/);
    expect(runLines(["x"], 0).join("\n")).not.toContain("the job ended");
  });
  it("pcEnded reads only this run's token, the last line winning", () => {
    const t = "ringmaster heavy: the job ended aaa rc=1\nringmaster heavy: the job ended bbb rc=0\n";
    expect(pcEnded(t, "aaa")).toBe(1);
    expect(pcEnded(t, "ccc")).toBe(null);
    expect(pcEnded("x ringmaster heavy: the job ended aaa rc=0\n", "aaa")).toBe(null);
    expect(pcEnded(t, "")).toBe(null);
  });
});
