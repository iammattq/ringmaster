// T298: every test run on the PC, touched files too; typechecks and lint (and, while the PC is down, everything) in the
// laptop's one slot (`ringmaster laptop`); the watchdog's alarm when the laptop stays pinned.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { laptopRefusal, scriptKind } from "../core/tool-guard.mjs";
import { trySlot } from "../core/heavy.mjs";
import { LOAD_ID, ownerOf, pinnedItem, shortCmd, topProcs, twoInARow } from "../core/load.mjs";
import { CORE, data, dir, env, read, repo, state, write } from "./helpers/harness";

/** The guard's deny reason for a member's Bash call ("" if it goes ahead), a PC set up. */
const bash = (command: string, extra: Record<string, string> = {}) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: "/x" }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const down = () => write(state + "/pc-down.json", { since: "2026-11-28T09:00:00" });

describe("the guard: test runs go to the PC, touched files too", () => {
  const touched = ["pnpm vitest run --maxWorkers=2 test/a.test.ts", "npx jest --maxWorkers=2 src/a.test.ts", "pnpm test test/a.test.ts", "node --test scripts/version.test.mjs", "pnpm check:test", "turbo run test"];
  it("refuses a touched-file run while the PC is up, naming the PC line with the same command", () => {
    for (const c of touched) {
      const why = bash(c);
      expect(why, c).toContain("No test runs, touched files included, on the laptop while the PC is up");
      expect(why, c).toContain("ringmaster heavy <label> --kind suite --on pc <command>, the same command");
      expect(bash(`ringmaster laptop ${c}`), c).toContain("No test runs");
      expect(bash(`ringmaster heavy t --kind suite --on pc ${c}`), c).toBe("");
    }
  });
  it("while the PC is down, lets it through the laptop's one slot, and only there", () => {
    down();
    for (const c of touched) {
      expect(bash(c), c).toContain("run it as ringmaster laptop <the same command>");
      expect(bash(`ringmaster laptop ${c}`), c).toBe("");
    }
  });
  it("catches the short names for test: npm t, npm tst, pnpm t, bun run test", () => {
    for (const c of ["npm t", "npm tst", "pnpm t", "bun run test", "npm t -- test/a.test.ts", "bun test test/a.test.ts"]) expect(bash(c), c).toMatch(/No (whole-suite )?test runs/);
    // `npm run t` runs a script named t; `pnpm tst` isn't an alias
    for (const c of ["npm run t", "pnpm tst"]) expect(laptopRefusal(c, "/x", {}, false, true), c).toBeNull();
  });
  it("refuses a heavy wrapper inside ringmaster laptop: it would wait behind its own slot", () => {
    for (const c of ["ringmaster laptop ringmaster heavy s --kind suite pnpm test", "ringmaster laptop bin/ringmaster heavy s pnpm build"])
      expect(bash(c), c).toContain("waits for that slot behind itself");
    expect(laptopRefusal("ringmaster laptop scripts/heavy.sh t pnpm lint", "/x", { wrappers: { "heavy.sh": { args: 1 } } }, false, true)?.kind).toBe("nested");
    // a word that only says heavy isn't a wrapper
    for (const c of ["ringmaster laptop eslint src/heavy", "ringmaster laptop grep heavy x", "ringmaster laptop tsc -p heavy/tsconfig.json"]) expect(bash(c), c).toBe("");
    expect(laptopRefusal("ringmaster laptop eslint heavy.sh", "/x", { wrappers: { "heavy.sh": { args: 1 } } }, false, true)).toBeNull();
  });
  it("reads script and task names: tests, typechecks and lint", () => {
    expect(["test", "test:all", "test:root", "check:test", "test-unit", "spec"].map(scriptKind)).toEqual(Array(6).fill("test"));
    expect(["typecheck", "check:types", "lint", "lint:fix", "tsc"].map(scriptKind)).toEqual(Array(5).fill("check"));
    expect(["build", "dev", "install", "check:version", "latest", "check:format", "pipeline:verify"].map(scriptKind)).toEqual(Array(7).fill(""));
  });
});

describe("the guard: typechecks and lint wait for the laptop's slot", () => {
  const checks = ["tsc --noEmit", "npx tsc --noEmit -p board", "pnpm typecheck", "pnpm check:types", "pnpm lint", "eslint src", "npx biome check .", "pnpm exec vue-tsc --noEmit", "turbo run check:types"];
  it("refuses them bare, PC up or down; through ringmaster laptop (or a heavy wrapper) they go", () => {
    for (const up of [true, false]) {
      if (!up) down();
      for (const c of checks) {
        expect(bash(c), c).toContain("its one slot shared by every session and project");
        expect(bash(`ringmaster laptop ${c}`), c).toBe("");
        expect(bash(`cd board && ringmaster laptop ${c}`), c).toBe("");
      }
    }
  }, 30_000);
  it("leaves what isn't one alone", () => {
    for (const c of ["pnpm install", "grep tsc package.json", "git log --grep lint", "tsc --version", "eslint --version", "pnpm add -D eslint"])
      expect(laptopRefusal(c, "/x", {}, false, true), c).toBeNull();
  });
});

describe("ringmaster laptop: one at a time across sessions", () => {
  const locks = () => dir + "/locks";
  afterEach(() => { delete process.env.HEAVY_LOCK_DIR; });
  /** Runs `ringmaster laptop sh -c <script>`; resolves with its stderr and exit code. */
  const run = (script: string) => new Promise<{ err: string; code: number | null }>((resolve) => {
    const p = spawn("node", [CORE + "/laptop.mjs", "sh", "-c", script], { env: env({ HEAVY_LOCK_DIR: locks(), HEAVY_POLL_MS: "50" }) });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (code) => resolve({ err, code }));
  });
  const waiting = () => { try { return fs.readdirSync(locks() + "/heavy.queue").length; } catch { return 0; } };
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 25)); };

  it("the second waits for the first, says so once, and runs after it; a heavy job on the laptop holds the same slot", async () => {
    const log = dir + "/order.log";
    fs.writeFileSync(log, "");
    // a heavy job holds the laptop's slot
    process.env.HEAVY_LOCK_DIR = locks();
    const heavy = trySlot("laptop", 1, "suite run by heavy");
    expect(heavy).not.toBeNull();
    const a = run(`echo a-start >> ${log}; sleep 0.4; echo a-end >> ${log}`);
    await until(() => waiting() === 1);
    const b = run(`echo b-start >> ${log}; echo b-end >> ${log}`);
    await until(() => waiting() === 2);
    await new Promise((r) => setTimeout(r, 300));
    // nothing has run while heavy holds the slot
    expect(fs.readFileSync(log, "utf8")).toBe("");
    heavy!.release();
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.code, rb.code]).toEqual([0, 0]);
    expect(fs.readFileSync(log, "utf8").trim().split("\n")).toEqual(["a-start", "a-end", "b-start", "b-end"]);
    expect(ra.err).toContain("waiting for the laptop: suite run by heavy");
    // b moved up the line (2nd, then next) and was told once
    expect(rb.err.match(/waiting/g)).toHaveLength(1);
    // their cards are gone
    expect(fs.readdirSync(locks() + "/heavy-jobs")).toEqual([]);
  });

  it("runs straight away when the slot is free, with the command's exit code", async () => {
    const r = await run("exit 3");
    expect(r).toEqual({ err: "", code: 3 });
  });

  it("won't wrap ringmaster heavy", () => {
    const r = spawnSync("node", [CORE + "/laptop.mjs", "ringmaster", "heavy", "s", "true"], { env: env({ HEAVY_LOCK_DIR: locks() }), encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("not around ringmaster heavy");
  });
});

describe("the pinned-laptop alarm", () => {
  // a constant load L from idle: the kernel's 5-minute average after t minutes, and back down after it stops
  const rising = (L: number, t: number) => L * (1 - Math.exp(-t / 5));
  const falling = (from: number, to: number, t: number) => to + (from - to) * Math.exp(-t / 5);

  it("comes up after about 3 minutes over the core count, not before, and goes once the load stays under", () => {
    const at = (load5: number) => pinnedItem({ load1: 18, load5, cores: 8 });
    expect(at(rising(18, 2))).toBeNull();
    expect(at(rising(18, 3))?.id).toBe(LOAD_ID);
    // back down to 1: still up 2 minutes on, gone 5 minutes on
    expect(at(falling(18, 1, 2))?.id).toBe(LOAD_ID);
    expect(at(falling(18, 1, 5))).toBeNull();
  });

  it("names the top processes, whose they are, and keeps a Not now while it stays up", () => {
    const procs = [{ pid: 1, cpu: 310.4, cmd: "node vitest.mjs run", owner: "ringmaster eng3" }, { pid: 2, cpu: 95, cmd: "tsc --noEmit", owner: "sample-game" }, { pid: 3, cpu: 40, cmd: "firefox", owner: "" }];
    const item = pinnedItem({ load1: 14.2, load5: 11.5, cores: 8 }, procs)!;
    expect(item.title).toBe("Laptop pinned: load 11.5 on 8 cores; top: node vitest.mjs run (ringmaster eng3) 310%");
    expect(item.what).toContain("node vitest.mjs run (ringmaster eng3) 310%; tsc --noEmit (sample-game) 95%; firefox 40%");
    expect(pinnedItem({ load1: 9, load5: 9.1, cores: 8 }, procs)!.snooze).toBe(item.snooze);
  });

  it("needs two readings in a row over the core count, the last no more than two ticks old (T365)", () => {
    const now = Date.parse("2026-11-28T19:24:00Z"), min = 60_000;
    const prev = (load5: number, ago = 5) => ({ at: now - ago * min, load1: 9, load5, cores: 8 });
    const load = (load5: number) => ({ load1: 9, load5, cores: 8 });
    // 2026-11-28 19:24: 8.0 alone, the tick before under: no alarm
    expect(twoInARow(prev(7.6), load(8.04), now)).toBe(false);
    expect(twoInARow(null, load(9.6), now)).toBe(false);
    expect(twoInARow(prev(9.4), load(9.6), now)).toBe(true);
    // now under: gone at once
    expect(twoInARow(prev(9.4), load(7.9), now)).toBe(false);
    // a reading from before a gap (the laptop asleep) isn't the last tick
    expect(twoInARow(prev(9.4, 12), load(9.6), now)).toBe(false);
    expect(twoInARow(prev(9.4, 10), load(9.6), now)).toBe(true);
    // nor one under 4 minutes old (a hand watchdog run just after a tick) or in the future (the clock set back)
    expect(twoInARow(prev(9.4, 0.5), load(9.6), now)).toBe(false);
    expect(twoInARow(prev(9.4, 3.9), load(9.6), now)).toBe(false);
    expect(twoInARow(prev(9.4, 4), load(9.6), now)).toBe(true);
    expect(twoInARow(prev(9.4, -5), load(9.6), now)).toBe(false);
    expect(twoInARow({ load5: 9.4, cores: 8 } as never, load(9.6), now)).toBe(false);
  });

  it("reads the user's processes by CPU from ps, and who owns each by its folder", () => {
    const P = "/srv/u/Projects";
    expect(ownerOf(`${P}/ringmaster-team/eng3/board`, [`${P}/ringmaster`, `${P}/sample-game`])).toBe("ringmaster eng3");
    expect(ownerOf(`${P}/sample-game/src`, [`${P}/ringmaster`, `${P}/sample-game`])).toBe("sample-game");
    expect(ownerOf("/usr/lib", [`${P}/ringmaster`])).toBe("");
    expect(shortCmd(`node ${P}/ringmaster-team/eng3/node_modules/vitest/vitest.mjs run --maxWorkers=2`)).toBe("node vitest.mjs run --maxWorkers=2");
    write(dir + "/ps", `#!/bin/sh\nprintf '%s\\n' '  11  12.0 /usr/bin/firefox' '  12 250.5 node ${P}/ringmaster-team/eng3/node_modules/vitest/vitest.mjs run' '  13   0.0 bash' '  14  80.1 tsc -p ${P}/sample-game/tsconfig.json'\n`);
    fs.chmodSync(dir + "/ps", 0o755);
    const top = topProcs([`${P}/ringmaster`, `${P}/sample-game`], 5, { WATCHDOG_PS: dir + "/ps" });
    expect(top.map(p => [p.pid, p.cpu, p.owner])).toEqual([[12, 250.5, "ringmaster eng3"], [14, 80.1, "sample-game"], [11, 12, ""]]);
  });

  it("the watchdog puts it on the board in the machine's Ringmaster project, and takes it down", () => {
    write(data("team-status.json"), { people: [] });
    write(dir + "/ps", `#!/bin/sh\nprintf '%s\\n' '  12 250.5 node ${repo}-team/eng3/node_modules/vitest/vitest.mjs run'\n`);
    fs.chmodSync(dir + "/ps", 0o755);
    const tick = (load: string) => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ WATCHDOG_LOAD: load, WATCHDOG_PS: dir + "/ps", WATCHDOG_SYSTEMCTL: "/nonexistent" }) }); const w = read(data("watch.json")); expect(w.runs.map((r: { id: string }) => r.id)).not.toContain(LOAD_ID); return (w.pm ?? []).filter((r: { id: string }) => r.id === LOAD_ID); };
    // not the source project: never raised
    write(dir + "/machine.json", { source: dir + "/elsewhere", projects: [repo] });
    expect(tick("12 9.5 8")).toEqual([]);
    write(dir + "/machine.json", { source: repo, projects: [repo] });
    // the last reading, made a tick (5 minutes) old
    const aged = () => { const f = state + "/laptop-load.json"; write(f, { ...read(f), at: Date.now() - 5 * 60_000 }); };
    // one reading over is not enough (T365): the second in a row raises it, not a hand run seconds after the first
    expect(tick("12 9.5 8")).toEqual([]);
    expect(read(state + "/laptop-load.json")).toMatchObject({ load5: 9.5, cores: 8 });
    expect(tick("12 9.5 8")).toEqual([]);
    aged();
    const [item] = tick("12 9.5 8");
    expect(item.title).toBe("Laptop pinned: load 9.5 on 8 cores; top: node vitest.mjs run (proj eng3) 251%");
    // the PM's alone (T1096): a Not now from before is dropped and hides nothing
    write(data("watch-dismissed.json"), [{ id: LOAD_ID, title: "laptop pinned" }]);
    // and a Silence with it, another alarm's kept
    const until = Date.now() + 3_600_000;
    write(state + "/repeat.json", { items: {}, silences: { [`Alarm:${LOAD_ID}`]: until, "Alarm:PC-down": until } });
    aged();
    expect(tick("13 10.2 8")).toHaveLength(1);
    expect(read(state + "/repeat.json").silences).toEqual({ "Alarm:PC-down": until });
    expect(read(data("watch-dismissed.json"))).toEqual([]);
    expect(tick("3 7.9 8")).toEqual([]);
    expect(tick("12 9 8")).toEqual([]);
    aged();
    expect(tick("12 9 8")).toHaveLength(1);
  });
});
