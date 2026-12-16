// T484: `ringmaster team`'s fresh start writes the member's first board line, "<id>: <brief title>", and its `since`
// (core/commit-hook.mjs start), so its card reads Building at once; a resume (CONTINUE=1) or a WAIT=1 open leaves it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, BIN, dir, env, teamEnv, PM, data, write, read, git } from "./helpers/harness";

const BRIEF = (id: string, title: string) => `# ${id}: ${title}\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n`;
const board = () => read(data("team-status.json"));
const person = (name: string) => board().people.find((p: { who: string }) => p.who.split(" ")[0] === name);

describe("commit-hook.mjs start: a member's first board line (T484)", () => {
  const start = (name: string, file: string, input = "") => spawnSync("node", [CORE + "/commit-hook.mjs", "start", name, file], { env: env(), encoding: "utf8", input });

  it("sets '<id>: <title>' and since on the member's own card, from the brief's file; others untouched, updated kept", () => {
    write(data("tasks/T7-rim.md"), BRIEF("T7", "The glass rim"));
    write(data("team-status.json"), { updated: "u0", done: [], people: [
      // eng10 first: a match on the name's start would take its card
      { who: "eng10", now: "T9: other — step", since: "s9" }, { who: "eng1 (interface)" }, { who: "PM", now: "reviewing" },
    ] });
    const before = Date.now();
    const r = start("eng1", "tasks/T7-rim.md");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("eng1's board line: T7: The glass rim");
    const b = board();
    expect(b.updated).toBe("u0");
    expect(b.people[1]).toMatchObject({ who: "eng1 (interface)", now: "T7: The glass rim" });
    expect(Date.parse(b.people[1].since)).toBeGreaterThanOrEqual(before - 1000);
    expect(b.people[0]).toEqual({ who: "eng10", now: "T9: other — step", since: "s9" });
    expect(b.people[2]).toEqual({ who: "PM", now: "reviewing" });
  });

  it("replaces a line for another task, and lifts a park; keeps one already naming this task", () => {
    write(data("tasks/T7-rim.md"), BRIEF("T7", "The glass rim"));
    write(data("team-status.json"), { updated: "u0", done: [], people: [{ who: "eng2", now: "T3: old — done", since: "s3", park: "held" }] });
    expect(start("eng2", "tasks/T7-rim.md").status).toBe(0);
    expect(person("eng2")).toMatchObject({ now: "T7: The glass rim" });
    expect(person("eng2").since).not.toBe("s3");
    expect(person("eng2").park).toBeUndefined();
    // the PM's own line for this task, set before the start: kept as it is
    write(data("team-status.json"), { updated: "u0", done: [], people: [{ who: "eng2", now: "T7: rim, the PM's words", since: "s7" }] });
    expect(start("eng2", "tasks/T7-rim.md").status).toBe(0);
    expect(person("eng2")).toEqual({ who: "eng2", now: "T7: rim, the PM's words", since: "s7" });
  });

  it("takes the brief's text on stdin (a brief read from git) and its codes from the path", () => {
    expect(start("eng1", ".ringmaster/tasks/T8-git.md", BRIEF("T8", "Only in git")).status).toBe(0);
    expect(person("eng1").now).toBe("T8: Only in git");
  });

  it("adds a pool member's missing row; a name with no card, a missing board file or brief: nothing, and no failure", () => {
    write(data("tasks/T7-rim.md"), BRIEF("T7", "The glass rim"));
    expect(start("eng3", "tasks/T7-rim.md").status).toBe(0);
    expect(person("eng3")).toMatchObject({ now: "T7: The glass rim" });
    // not a pool name and no card; nor a card that only starts with the name
    write(data("team-status.json"), { updated: "u0", done: [], people: [{ who: "eng10" }] });
    const before = fs.readFileSync(data("team-status.json"), "utf8");
    expect(start("lev", "tasks/T7-rim.md").status).toBe(0);
    expect(start("eng1", "tasks/T7-rim.md").status).toBe(0);
    expect(fs.readFileSync(data("team-status.json"), "utf8")).toBe(before);
    // no brief anywhere
    expect(start("eng10", "tasks/T99-none.md").status).toBe(0);
    expect(person("eng10").now).toBeUndefined();
    fs.rmSync(data("team-status.json"));
    const r = start("eng1", "tasks/T7-rim.md");
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(fs.existsSync(data("team-status.json"))).toBe(false);
  });
});

describe("ringmaster team sets the line on a fresh start only (T484)", () => {
  let rec: string;
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    write(data("tasks/T5-y.md"), BRIEF("T5", "The y thing"));
    git("add", "-A"); git("commit", "-q", "-m", "brief");
    const term = dir + "/term"; rec = dir + "/term.args";
    write(term, `#!/bin/bash\n{ printf '%s\\n' "$@"; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
    fs.chmodSync(term, 0o755);
    write(dir + "/machine.json", { terminal: term });
    write(data("team-status.json"), { updated: "u0", done: [], people: [{ who: "lev", now: "T1: the last task — merged", since: "s1" }] });
  });
  const team = (extra: Record<string, string> = {}) => spawnSync(BIN, ["team", "lev", "feature/y", ".ringmaster/tasks/T5-y.md"], { env: teamEnv({ ...PM, ...extra }), encoding: "utf8" });
  const opened = async () => { for (let i = 0; i < 50 && !fs.existsSync(rec); i++) await new Promise(res => setTimeout(res, 100)); fs.rmSync(rec, { force: true }); };
  const close = () => spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });

  it("a fresh start puts '<id>: <title>' on the member's line at once; CONTINUE=1 and WAIT=1 leave the PM's line", { timeout: 60_000 }, async () => {
    const r = team();
    expect(r.status, r.stderr).toBe(0);
    expect(person("lev")).toMatchObject({ now: "T5: The y thing" });
    expect(person("lev").since).not.toBe("s1");
    expect(board().updated).toBe("u0");
    await opened(); close();
    // a resume and a WAIT open leave the line, even one naming another task (a fresh start would replace it)
    write(data("team-status.json"), { updated: "u0", done: [], people: [{ who: "lev", now: "T1: the PM's words", since: "s5" }] });
    const c = team({ CONTINUE: "1" });
    expect(c.status, c.stderr).toBe(0);
    await opened(); close();
    expect(person("lev")).toEqual({ who: "lev", now: "T1: the PM's words", since: "s5" });
    write(data("team-status.json"), { updated: "u0", done: [], people: [{ who: "lev", now: "T1: another task", since: "s1" }] });
    const w = team({ WAIT: "1" });
    expect(w.status, w.stderr).toBe(0);
    await opened(); close();
    expect(person("lev")).toEqual({ who: "lev", now: "T1: another task", since: "s1" });
  });
});
