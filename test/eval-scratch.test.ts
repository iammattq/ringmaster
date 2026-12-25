// T183: the eval's scratch project: a repo holding only the card's base (no later history), its own origin, config,
// machine file, state and harness copy, so its team never touches the designer's board, pool or data folder; the
// card's idea queued on its own board; and its teardown.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { heavyJobs, queueIdea, scratchEnv, scratchPaths, setup, teardown } from "../core/eval/scratch.mjs";

const HERE = path.resolve(__dirname, "..");
let dir: string, src: string, base: string, later: string;
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-scratch-"));
  src = `${dir}/src`;
  fs.mkdirSync(src);
  git(src, "init", "-q", "-b", "main");
  git(src, "config", "user.name", "T"); git(src, "config", "user.email", "t@example.com");
  fs.writeFileSync(`${src}/a.txt`, "base\n");
  git(src, "add", "."); git(src, "commit", "-q", "-m", "base");
  base = git(src, "rev-parse", "HEAD");
  fs.writeFileSync(`${src}/a.txt`, "the fix\n");
  git(src, "commit", "-q", "-am", "the fix");
  later = git(src, "rev-parse", "HEAD");
  fs.mkdirSync(`${dir}/realdata/attachments`, { recursive: true });
  fs.writeFileSync(`${dir}/realdata/attachments/shot.jpg`, "jpg");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const card = () => ({ id: "T9", idea: "Make the thing better", images: ["attachments/shot.jpg"], base });
const make = (pcOn = false) => setup({
  root: `${dir}/run`, card: card(), name: "rmeval-T9-1", source: src, harnessSource: HERE,
  realMachine: { pc: "the-pc", pcInfo: ".the-pc.json", pcLockDir: ".slots", pcLimits: { suite: 5 }, remoteHost: "laptop.ts.net", projects: ["/real/project"], workspace: 9, terminal: "ghostty" },
  pcOn, realData: `${dir}/realdata`, install: false,
});

describe("the scratch project", () => {
  it("holds the card's base and none of what came after, with its own origin and config", () => {
    const s = make();
    expect(git(s.proj, "cat-file", "-t", base)).toBe("commit");
    expect(() => git(s.proj, "cat-file", "-t", later)).toThrow();
    expect(fs.readFileSync(`${s.proj}/a.txt`, "utf8")).toBe("base\n");
    expect(git(s.proj, "remote", "get-url", "origin")).toBe(s.origin);
    expect(git(s.origin, "rev-parse", "main")).toBe(git(s.proj, "rev-parse", "HEAD"));
    const config = JSON.parse(fs.readFileSync(`${s.proj}/.ringmaster/config.json`, "utf8"));
    expect(config).toMatchObject({ name: "rmeval-T9-1", dataDir: "private", pool: 1, teamDir: "../team" });
    expect(git(s.proj, "status", "--porcelain")).toBe("");
  });

  it("has its own machine file (this project only, windows in its tmux server, the PC down while it's off), state and harness copy", () => {
    const s = make();
    expect(s.pc).toBe("off");
    const m = JSON.parse(fs.readFileSync(s.machine, "utf8"));
    expect(m.projects).toEqual([s.proj]);
    expect(m.workspace).toBeUndefined();
    expect(m).toMatchObject({ pc: "the-pc", pcInfo: ".the-pc.json", pcLockDir: ".slots" });
    expect(JSON.parse(fs.readFileSync(`${s.state}/pc-down.json`, "utf8")).since).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(m.remoteHost).toBeUndefined();
    expect(m.scratch).toBe(true); // ringmaster phone refuses here (T956)
    expect(m.terminal).toBe(s.term);
    expect(fs.readFileSync(s.term, "utf8")).toContain(`tmux -L ${s.sock} new-window`);
    expect(fs.existsSync(`${s.harness}/current/core/init.mjs`)).toBe(true);
    expect(fs.existsSync(`${s.harness}/current/bin/ringmaster`)).toBe(true);
    expect(fs.existsSync(`${s.data}/decided.md`)).toBe(true);
    expect(git(s.data, "status", "--porcelain")).toBe("");
    expect(fs.readFileSync(`${s.data}/attachments/shot.jpg`, "utf8")).toBe("jpg");
  });

  it("keeps the PC (pc, pcInfo, pcLockDir) when it answers, so the team's heavy jobs go there as a real team's do (T244)", () => {
    const s = make(true);
    expect(s.pc).toBe("on");
    const m = JSON.parse(fs.readFileSync(s.machine, "utf8"));
    expect(m).toMatchObject({ pc: "the-pc", pcInfo: ".the-pc.json", pcLockDir: ".slots", pcLimits: { suite: 5 }, projects: [s.proj], terminal: s.term, previewsDir: `${s.root}/previews` });
    expect(m.workspace).toBeUndefined();
    expect(m.remoteHost).toBeUndefined();
    expect(fs.existsSync(`${s.state}/pc-down.json`)).toBe(false);
  });

  it("keeps no PC when the machine has none, even with the probe saying on", () => {
    const s = setup({ root: `${dir}/run`, card: card(), name: "rmeval-T9-1", source: src, harnessSource: HERE, realMachine: { terminal: "ghostty" }, pcOn: true, install: false });
    expect(s.pc).toBe("off");
    expect(JSON.parse(fs.readFileSync(s.machine, "utf8")).pc).toBeUndefined();
    expect(fs.existsSync(`${s.state}/pc-down.json`)).toBe(false);
  });

  it("counts where the team's heavy jobs ran from heavy's times in its state", () => {
    const s = make();
    expect(heavyJobs(s.root)).toEqual({ pc: 0, laptop: 0 });
    fs.writeFileSync(`${s.state}/heavy-times.jsonl`, [{ machine: "pc" }, { machine: "laptop" }, { machine: "pc" }].map(x => JSON.stringify(x)).join("\n") + "\nnot json\n");
    expect(heavyJobs(s.root)).toEqual({ pc: 2, laptop: 1 });
  });

  describe("with the PC off (a set-up PC that doesn't answer)", () => {
    // ssh as heavy probes it: the host resolves (ssh -G), but nothing answers
    const offEnv = () => {
      const ssh = `${dir}/ssh`;
      fs.writeFileSync(ssh, '#!/bin/sh\n[ "$1" = "-G" ] && { echo "hostname 192.0.2.9"; exit 0; }\nexit 255\n', { mode: 0o755 });
      return { ...scratchEnv(`${dir}/run`), HEAVY_SSH: ssh, HEAVY_LOCK_DIR: `${dir}/locks` };
    };
    const heavy = (s: { harness: string; proj: string }, ...a: string[]) =>
      spawnSync("node", [`${s.harness}/current/core/heavy.mjs`, ...a], { cwd: s.proj, env: offEnv(), encoding: "utf8" });

    it("the team sees the PC down, as heavy's own probe leaves it, so the tool guard allows the work on the laptop", () => {
      const s = make();
      const r = spawnSync("node", ["--input-type=module", "-e", 'const h = await import(process.env.HEAVY_MJS); console.log(JSON.stringify({ down: h.pcDown(), item: h.pcDownItem()?.id }))'],
        { cwd: s.proj, env: { ...offEnv(), HEAVY_MJS: `${s.harness}/current/core/heavy.mjs` }, encoding: "utf8" });
      expect(r.stderr).toBe("");
      expect(JSON.parse(r.stdout)).toEqual({ down: true, item: "PC-down" });
    });

    it("a capture (no --on pc) runs on the laptop, and the run counts it there", () => {
      const s = make();
      const r = heavy(s, "t9-capture", "--kind", "capture", "sh", "-c", "touch ran");
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain("on laptop: pc off");
      expect(fs.existsSync(`${s.proj}/ran`)).toBe(true);
      expect(heavyJobs(s.root)).toEqual({ pc: 0, laptop: 1 });
      expect(fs.existsSync(`${s.state}/pc-down.json`)).toBe(true);
    });

    it("starts no PC job: a merge's suite (heavy --on pc) is refused, and nothing runs", () => {
      const s = make();
      expect(JSON.parse(fs.readFileSync(`${s.proj}/.ringmaster/config.json`, "utf8")).heavy).toBeUndefined();
      // what suite.mjs runs after an S merge, in the scratch environment with the scratch harness
      const r = heavy(s, "t9-merge", "--kind", "suite", "--on", "pc", "sh", "-c", "touch ran");
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/ringmaster heavy: asked for the pc, but pc off/);
      expect(fs.existsSync(`${s.proj}/ran`)).toBe(false);
    });
  });

  it("runs everything with the scratch environment, none of the designer's but the machine's slot locks", () => {
    const s = scratchPaths(`${dir}/run`);
    const e = scratchEnv(`${dir}/run`, { PATH: "/usr/bin", HOME: "/h", RINGMASTER_PROJECT: "/real", RINGMASTER_PM: "1", CLAUDECODE: "1", HEAVY_JOB: "x", HEAVY_LOCK_DIR: "/locks" });
    expect(e).toEqual({
      HOME: "/h", HEAVY_LOCK_DIR: "/locks", PATH: `${s.harness}/current/bin:/usr/bin`, RINGMASTER_PROJECT: s.proj, RINGMASTER_CONFIG: s.machine,
      RINGMASTER_STATE: s.state, RINGMASTER_HARNESS: s.harness, RINGMASTER_NO_SYNC: "1",
    });
  });

  it("queues the card's idea under its number on the scratch board, and rings the scratch bell", () => {
    const s = make();
    queueIdea(s.root, card());
    const next = JSON.parse(fs.readFileSync(`${s.data}/next.json`, "utf8"));
    expect(next.map((x: { id: string }) => x.id)).toEqual(["T9"]);
    expect(next[0].text).toBe("Make the thing better");
    expect(next[0]).not.toHaveProperty("model");
    const bell = fs.readFileSync(`${s.data}/bell.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(bell.at(-1)).toMatchObject({ kind: "next", id: "T9" });
  });

  it("queues the card with the members' pinned model and effort, as a pick on New task (T470)", () => {
    const s = make();
    queueIdea(s.root, card(), undefined, { model: "sonnet", effort: "high" });
    const next = JSON.parse(fs.readFileSync(`${s.data}/next.json`, "utf8"));
    expect(next[0]).toMatchObject({ id: "T9", model: "sonnet", effort: "high" });
  });

  it("refuses a root that exists, and teardown removes it", () => {
    const s = make();
    expect(make).toThrow(/exists already/);
    teardown(s.root);
    expect(fs.existsSync(s.root)).toBe(false);
  });
});
