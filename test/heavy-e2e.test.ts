// `ringmaster heavy` (core/heavy.mjs) end to end: the PC path with SSH stubbed by a script that runs the "remote" command
// locally under a fake home holding the PC's bare repo and checkouts (split from heavy.test.ts, T335; the link-drop
// tests are test/heavy-link-drop.test.ts).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { heavyE2E } from "./helpers/heavy-e2e";

describe("ringmaster heavy end to end, ssh stubbed", () => {
  const h = heavyE2E();
  let dir: string, laptop: string, home: string;
  beforeEach(() => ({ dir, laptop, home } = h.paths()));
  const { sh, env, heavyAsync, wait, hold, heavy, lockHash } = h;

  it("runs a suite on the pc: the uncommitted tree, live output, the exit code, --out brought back, the time", () => {
    fs.writeFileSync(laptop + "/job.sh", fs.readFileSync(laptop + "/job.sh", "utf8").replace("v1", "v2 uncommitted"));
    const r = heavy(["t", "--kind", "suite", "--out", "out", "bash", "job.sh", "out"]);
    expect(r.err).not.toMatch(/installing/);
    expect(r.out.split("\n")[0]).toBe("on pc: reachable, suite");
    // no slots in the info file: one suite at a time, so it gets all 32 of the PC's threads (T357), not the info's workers
    expect(r.out).toContain("ran on pc workers=32 v2 uncommitted");
    // its PC slot is marked with the project, its repo name there (T357)
    expect(fs.readFileSync(home + "/.heavy-slots/0.proj", "utf8")).toBe("proj\n");
    expect(r.code).toBe(3);
    expect(fs.readFileSync(laptop + "/out/result.txt", "utf8")).toBe("made\n");
    expect(r.out).toMatch(/on the pc \(exit 3\); no laptop time yet/);
    // the laptop's tree and index are untouched by the snapshot
    expect(sh(laptop, "git", "status", "--porcelain")).toBe(" M job.sh\n?? out/\n");
  });

  it("its push to the pc passes the push check (T310); a hand push of the same commits to the pc is refused", () => {
    // the push check in the laptop's repo, this checkout as the harness, and a private name in a commit
    fs.mkdirSync(dir + "/harness"); fs.symlinkSync(path.resolve(__dirname, ".."), dir + "/harness/current");
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ pc: "pc-host", privateNames: ["wombat"] }));
    const e = env({ RINGMASTER_HARNESS: dir + "/harness" });
    execFileSync("node", [path.resolve(__dirname, "../core/pre-push.mjs"), "install", laptop], { env: e, stdio: "ignore" });
    fs.writeFileSync(laptop + "/notes.md", "the wombat build\n");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "notes");
    const r = heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"], { RINGMASTER_HARNESS: dir + "/harness" });
    expect(r.err).not.toContain("Push refused");
    expect(r.out).toContain("ran on pc");
    expect(r.code).toBe(3);
    const hand = spawnSync("git", ["push", "-q", "pc-host:proj.git", "HEAD:refs/heads/by-hand"], { cwd: laptop, env: { ...e, GIT_SSH_COMMAND: dir + "/ssh" }, encoding: "utf8" });
    expect(hand.status).not.toBe(0);
    expect(hand.stderr).toContain("Push refused (T306)");
  });

  it("falls back to the laptop when the pc is off, and gives each machine's time beside the other's", () => {
    const off = heavy(["t", "--kind", "suite", "bash", "job.sh"], { STUB_PC: "off" });
    expect(off.out.split("\n")[0]).toBe("on laptop: pc off");
    expect(off.out).toContain("ran on laptop workers=none");
    expect(off.code).toBe(3);
    const pc = heavy(["t", "--kind", "suite", "bash", "job.sh"]);
    expect(pc.out).toMatch(/on the pc \(exit 3\); no laptop time yet/); // failed runs aren't a time to compare against
    fs.writeFileSync(laptop + "/ok.sh", "echo ok\n");
    heavy(["t", "--kind", "suite", "--on", "laptop", "bash", "ok.sh"]);
    expect(heavy(["t", "--kind", "suite", "bash", "ok.sh"]).out).toMatch(/on the pc \(exit 0\); laptop last: [\d.]+s/);
  });

  it("puts one item on the board while a set-up pc doesn't answer, and clears it when it does", () => {
    const watchFile = laptop + "/.ringmaster/watch.json";
    fs.writeFileSync(watchFile, JSON.stringify({ at: "x", runs: [{ id: "W-eng1", title: "eng1 silent" }] }));
    const runs = () => JSON.parse(fs.readFileSync(watchFile, "utf8")).runs.map((r: { id: string; title: string }) => r.id === "PC-down" ? r.title : r.id);
    // HEAVY_SSH failing outright, as an unreachable host does
    fs.writeFileSync(dir + "/ssh-down", `#!/usr/bin/env bash
for a; do [ "$a" = -G ] && { echo "hostname 10.9.9.9"; exit 0; }; done
exit 255
`, { mode: 0o755 });
    const first = heavy(["t", "--kind", "suite", "bash", "job.sh"], { HEAVY_SSH: dir + "/ssh-down" });
    expect(first.out.split("\n")[0]).toBe("on laptop: pc off");
    expect(first.out).toContain("ran on laptop");
    expect(first.err).toContain("the board says so");
    const since = JSON.parse(fs.readFileSync(dir + "/state/pc-down.json", "utf8")).since;
    const hhmm = new Date(since).toTimeString().slice(0, 5);
    expect(runs()).toEqual(["W-eng1", `PC set up but unreachable since ${hhmm}; jobs running on the laptop`]);
    // a second job while it's down: the same one item, the same time
    heavy(["t", "--kind", "suite", "bash", "job.sh"], { HEAVY_SSH: dir + "/ssh-down" });
    expect(runs()).toHaveLength(2);
    expect(JSON.parse(fs.readFileSync(dir + "/state/pc-down.json", "utf8")).since).toBe(since);
    // a job kept on the laptop doesn't probe, so it changes nothing
    heavy(["t", "--on", "laptop", "bash", "job.sh"]);
    expect(runs()).toHaveLength(2);
    // the pc answers: the item and the state go
    expect(heavy(["t", "--kind", "suite", "bash", "job.sh"]).out).toContain("ran on pc");
    expect(runs()).toEqual(["W-eng1"]);
    expect(fs.existsSync(dir + "/state/pc-down.json")).toBe(false);
  });

  it("brings back CAPDIR from the pc without --out, and refuses a capture with neither", () => {
    fs.writeFileSync(laptop + "/cap.sh", 'mkdir -p "$CAPDIR"; echo shot > "$CAPDIR/a.png"; echo "on $HEAVY_MACHINE"\n');
    const capdir = dir + "/caps/bn2";
    const r = heavy(["t", "--kind", "capture", "bash", "cap.sh"], { CAPDIR: capdir });
    expect(r.out).toContain("on pc");
    expect(fs.readFileSync(capdir + "/a.png", "utf8")).toBe("shot\n");
    const bare = heavy(["t", "--kind", "capture", "bash", "cap.sh"], { CAPDIR: "" });
    expect(bare.code).toBe(2);
    expect(bare.err).toContain("needs --out <dir> (or CAPDIR)");
    expect(heavy(["t", "bash", "job.sh"]).err).toContain("files the job writes stay on the pc");
  });

  it("keeps a capture on the laptop when the pc's gpu is software; --on pc fails when the pc is off", () => {
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "software", workers: 7 }));
    expect(heavy(["t", "--kind", "capture", "bash", "job.sh"]).out.split("\n")[0]).toBe("on laptop: pc has no hardware gpu (software), capture");
    const r = heavy(["t", "--on", "pc", "bash", "job.sh"], { STUB_PC: "off" });
    expect(r.code).toBe(75);
    expect(r.err).toContain("asked for the pc, but pc off");
    expect(heavy(["t", "--kind", "suite", "bash", "job.sh"], { STUB_HOSTNAME: "pc-host" }).out.split("\n")[0]).toBe("on laptop: no pc set up");
  });

  it("queues two jobs on one machine, but runs one per machine at once, on locks any other tool may share", { timeout: 30_000 }, async () => {
    // a job holds the laptop's lock until killed
    const holder = hold("heavy", "eng1 bench (pid 1, since 10:00:00)");
    try {
      await new Promise((r) => setTimeout(r, 300));
      const waiting = heavy(["t", "--on", "laptop", "bash", "job.sh"], { HEAVY_WAIT: "0" });
      expect(waiting.err).toContain("waiting for the laptop: eng1 bench");
      expect(waiting.code).toBe(75);
      // a call without flags goes to the pc when it answers, and waits on the laptop's lock when it doesn't
      expect(heavy(["t", "bash", "job.sh"], { HEAVY_WAIT: "0" }).out).toContain("ran on pc");
      const plain = heavy(["t", "bash", "job.sh"], { HEAVY_WAIT: "0", STUB_PC: "off" });
      expect(plain.err).toContain("waiting for the laptop: eng1 bench");
      expect(plain.code).toBe(75);
      // the pc's lock is its own
      const pc = heavy(["t", "--kind", "suite", "bash", "job.sh"], { HEAVY_WAIT: "0" });
      expect(pc.out).toContain("ran on pc");
    } finally { holder.kill(); }
  });
  it("leaves a card for the watchdog naming its worktree: waiting, then running, gone when it ends (T96)", { timeout: 15_000 }, async () => {
    const cards = dir + "/locks/heavy-jobs";
    const read = () => fs.readdirSync(cards).map((f) => JSON.parse(fs.readFileSync(`${cards}/${f}`, "utf8")));
    fs.writeFileSync(laptop + "/card.sh", 'cat "$HEAVY_LOCK_DIR"/heavy-jobs/*.json\n');
    const holder = hold("heavy", "eng1 bench (pid 1, since 10:00:00)");
    let job: ReturnType<typeof heavyAsync> | null = null;
    try {
      await wait(200);
      job = heavyAsync(["t96-suite", "--kind", "suite", "--on", "laptop", "bash", "card.sh"], { HEAVY_WAIT: "10" });
      const t = Date.now() + 5000;
      while (!(fs.existsSync(cards) && fs.readdirSync(cards).length)) { if (Date.now() > t) throw new Error("no card"); await wait(50); }
      await wait(100);
      expect(read()).toEqual([expect.objectContaining({ tree: fs.realpathSync(laptop), label: "t96-suite", kind: "suite", machine: "laptop", state: "waiting" })]);
    } finally { holder.kill(); }
    const r = await job!;
    expect(JSON.parse(r.out.split("\n")[1])).toMatchObject({ tree: fs.realpathSync(laptop), label: "t96-suite", machine: "laptop", state: "running" });
    expect(fs.readdirSync(cards)).toEqual([]);
  });

  it("tags a bench's --out with its machine", () => {
    fs.writeFileSync(laptop + "/bench.sh", 'echo "{\\"fps\\": $FPS}" > "$1/fps.json"\n');
    const pc = heavy(["t", "--kind", "bench", "--out", "pcb", "bash", "bench.sh", "pcb"], { FPS: "120", HEAVY_ENV: "FPS" });
    expect(pc.out.split("\n")[0]).toBe("on pc: reachable, bench");
    expect(JSON.parse(fs.readFileSync(laptop + "/pcb/machine.json", "utf8"))).toMatchObject({ machine: "pc", renderer: "Stub GPU" });
    expect(JSON.parse(fs.readFileSync(laptop + "/pcb/fps.json", "utf8"))).toEqual({ fps: 120 });
    heavy(["t", "--kind", "bench", "--on", "laptop", "--out", "lb", "bash", "bench.sh", "lb"], { FPS: "60" });
    expect(JSON.parse(fs.readFileSync(laptop + "/lb/machine.json", "utf8")).machine).toBe("laptop");
  });
  it("runs two jobs at once on a pc with two slots, each in its own checkout; a third waits, or takes a free laptop", { timeout: 30_000 }, async () => {
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", workers: 12, slots: 2 }));
    fs.writeFileSync(laptop + "/slow.sh", 'sleep 1.5; echo "in $(basename "$(pwd)")"\n');
    const laptopBusy = hold("heavy", "eng2 build (pid 2, since 10:00:00)");
    try {
      await wait(200);
      const a = heavyAsync(["a", "--kind", "suite", "bash", "slow.sh"]);
      await wait(400);
      const b = heavyAsync(["b", "--kind", "suite", "bash", "slow.sh"]);
      await wait(500);
      const third = await heavyAsync(["c", "--kind", "suite", "bash", "slow.sh"], { HEAVY_WAIT: "0" });
      expect(third.code).toBe(75);
      expect(third.err).toMatch(/waiting for the pc: a \(pid \d+.*; b \(pid \d+.*; or the laptop: eng2 build/);
      const [ra, rb] = await Promise.all([a, b]);
      expect([ra.out.split("\n")[0], rb.out.split("\n")[0]]).toEqual(["on pc: reachable, suite", "on pc: reachable, suite"]);
      expect([ra.out, rb.out].map((o) => /in (proj\S*)/.exec(o)?.[1]).sort()).toEqual(["proj", "proj-1"]);
    } finally { laptopBusy.kill(); }
    // both pc slots busy, the laptop free: the job takes the laptop
    const holders = [hold("heavy-pc", "x"), hold("heavy-pc-1", "y")];
    try {
      await wait(200);
      const r = heavy(["d", "--kind", "suite", "bash", "slow.sh"], { HEAVY_WAIT: "0" });
      expect(r.out.split("\n")[0]).toBe("on laptop: pc busy, suite");
      expect(r.out).toContain("in laptop");
      expect(heavy(["e", "bash", "slow.sh"], { HEAVY_WAIT: "0" }).out.split("\n")[0]).toBe("on laptop: pc busy");
    } finally { holders.forEach((h) => h.kill()); }
  });

  it("gives a --close-pc bench the whole pc: it waits for the running job, and a later job queues behind it", { timeout: 30_000 }, async () => {
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", workers: 12, slots: 2 }));
    const running = hold("heavy-pc", "eng1 suite (pid 3, since 10:00:00)");
    await wait(200);
    // --close-pc (T516): the gate at once
    const bench = heavyAsync(["perf", "--kind", "bench", "--close-pc", "bash", "job.sh"]);
    await wait(600);
    // slot 2 is free, but the bench is first in line
    const later = await heavyAsync(["later", "--kind", "suite", "--on", "pc", "bash", "job.sh"], { HEAVY_WAIT: "0" });
    expect(later.code).toBe(75);
    expect(later.err).toContain("next: perf, a bench, for the whole machine");
    running.kill();
    const r = await bench;
    expect(r.err).toContain("waiting for the pc's jobs to finish: eng1 suite");
    expect(r.out.split("\n")[0]).toBe("on pc: reachable, bench");
    expect(r.out).toContain("ran on pc");
    // the machine is free again
    expect(heavy(["after", "--kind", "suite", "--on", "pc", "bash", "job.sh"], { HEAVY_WAIT: "0" }).out).toContain("ran on pc");
  });

  it("a bench whose PC stops answering while it waits exits 75 (down), not 76 (a lost link) (T516 round 1)", { timeout: 30_000 }, async () => {
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", workers: 12, slots: 2 }));
    // the stub ssh, failing once <dir>/pc-off exists, as a PC switched off does
    fs.writeFileSync(dir + "/ssh-off", `#!/usr/bin/env bash
for a; do [ "$a" = -G ] && exec "${dir}/ssh" "$@"; done
[ -e "${dir}/pc-off" ] && exit 255
exec "${dir}/ssh" "$@"
`, { mode: 0o755 });
    const running = hold("heavy-pc", "eng1 suite (pid 3, since 10:00:00)");
    await wait(200);
    const bench = heavyAsync(["perf", "--kind", "bench", "bash", "job.sh"], { HEAVY_SSH: dir + "/ssh-off", HEAVY_POLL_MS: "100" });
    await wait(1000);
    fs.writeFileSync(dir + "/pc-off", "");
    running.kill();
    const r = await bench;
    expect(r.code).toBe(75);
    expect(r.err).toContain("the pc stopped answering while this bench waited for it; nothing ran");
    expect(r.out).not.toContain("ran on pc");
  });

  it("runs a given commit instead of the working tree with HEAVY_COMMIT", () => {
    fs.writeFileSync(laptop + "/job.sh", fs.readFileSync(laptop + "/job.sh", "utf8").replace("v1", "v2 uncommitted"));
    expect(heavy(["t", "--kind", "build", "--on", "pc", "bash", "job.sh"], { HEAVY_COMMIT: "HEAD" }).out).toContain("ran on pc workers=none v1");
    expect(heavy(["t", "--kind", "build", "--on", "pc", "bash", "job.sh"]).out).toContain("v2 uncommitted");
  });

  it("installs a folder one down by its own lockfile (T331): a change to board's alone installs there, none installs nothing", () => {
    fs.mkdirSync(laptop + "/board");
    fs.writeFileSync(laptop + "/board/package.json", JSON.stringify({ name: "board", private: true }));
    fs.copyFileSync(laptop + "/pnpm-lock.yaml", laptop + "/board/pnpm-lock.yaml");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "board");
    // the PC as an earlier run left it: both folders installed for these lockfiles
    for (const d of ["proj", "proj-1"]) {
      fs.mkdirSync(`${home}/${d}/board/node_modules`, { recursive: true });
      fs.writeFileSync(`${home}/${d}/.git/heavy-lockfile`, lockHash(["pnpm-lock.yaml", "board/pnpm-lock.yaml"]) + "\n");
    }
    const same = heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"]);
    expect(same.out).toContain("ran on pc");
    expect(same.err).not.toMatch(/installing/);
    // board's lockfile alone changes (uncommitted: the run takes the working tree)
    fs.appendFileSync(laptop + "/board/pnpm-lock.yaml", "# changed\n");
    const changed = heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"]);
    expect(changed.err).toContain("installing (the lockfile changed)");
    expect(changed.err).toContain("installing in board/");
    expect(changed.out).toContain("ran on pc");
    // installed once: the next run installs nothing
    expect(heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"]).err).not.toMatch(/installing/);
  });

  it("installs a folder with a lockfile that has no node_modules yet, with nothing changed (T331)", () => {
    fs.mkdirSync(laptop + "/board");
    fs.writeFileSync(laptop + "/board/package.json", JSON.stringify({ name: "board", private: true }));
    fs.copyFileSync(laptop + "/pnpm-lock.yaml", laptop + "/board/pnpm-lock.yaml");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "board");
    for (const d of ["proj", "proj-1"]) fs.writeFileSync(`${home}/${d}/.git/heavy-lockfile`, lockHash(["pnpm-lock.yaml", "board/pnpm-lock.yaml"]) + "\n");
    const r = heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"]);
    expect(r.err).toContain("installing in board/");
    expect(r.out).toContain("ran on pc");
    expect(heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"]).err).not.toMatch(/installing/);
  });

  // a pnpm on the PC's PATH that logs where it installs, makes node_modules there, and fails in board/ while
  // ~/pnpm-fails exists
  const stubPnpm = () => {
    fs.mkdirSync(dir + "/bin");
    fs.writeFileSync(dir + "/bin/pnpm", `#!/usr/bin/env bash
echo "\${PWD#$HOME/}" >> "$HOME/pnpm.log"
[ -f "$HOME/pnpm-fails" ] && [ "\${PWD##*/}" = board ] && { echo "pnpm stub: install failed" >&2; exit 1; }
mkdir -p node_modules
`, { mode: 0o755 });
    return { PATH: `${dir}/bin:${process.env.PATH}` };
  };
  const installs = () => { try { return fs.readFileSync(home + "/pnpm.log", "utf8").trim().split("\n"); } catch { return []; } };
  const addBoard = (drop: string[] = []) => {
    fs.mkdirSync(laptop + "/board");
    fs.writeFileSync(laptop + "/board/package.json", JSON.stringify({ name: "board", private: true }));
    fs.copyFileSync(laptop + "/pnpm-lock.yaml", laptop + "/board/pnpm-lock.yaml");
    for (const f of drop) fs.rmSync(laptop + "/" + f);
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "board");
  };

  it("a failed install fails the job and keeps the old hash, so the next run installs again (T331)", () => {
    const e = stubPnpm();
    addBoard();
    const old = lockHash(["pnpm-lock.yaml", "board/pnpm-lock.yaml"]) + "\n";
    for (const d of ["proj", "proj-1"]) {
      fs.mkdirSync(`${home}/${d}/board/node_modules`, { recursive: true });
      fs.writeFileSync(`${home}/${d}/.git/heavy-lockfile`, old);
    }
    fs.appendFileSync(laptop + "/board/pnpm-lock.yaml", "# changed\n");
    fs.writeFileSync(home + "/pnpm-fails", "");
    const failed = heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"], e);
    expect(failed.err).toContain("installing in board/");
    expect(failed.err).toContain("pnpm stub: install failed");
    expect(failed.out).not.toContain("ran on pc");
    expect(failed.code).not.toBe(3);
    expect(failed.code).not.toBe(0);
    for (const d of ["proj", "proj-1"]) expect(fs.readFileSync(`${home}/${d}/.git/heavy-lockfile`, "utf8")).toBe(old);
    fs.rmSync(home + "/pnpm-fails");
    const again = heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"], e);
    expect(again.err).toContain("installing in board/");
    expect(again.out).toContain("ran on pc");
  });

  it("with its only lockfile one folder down, installs there alone, and only when it changed (T331)", () => {
    const e = stubPnpm();
    addBoard(["pnpm-lock.yaml"]);
    for (const d of ["proj", "proj-1"]) fs.rmSync(`${home}/${d}/node_modules`, { recursive: true });
    const first = heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"], e);
    expect(first.out).toContain("ran on pc");
    expect(first.err).toContain("installing in board/");
    expect(first.err).not.toContain("installing in ./");
    expect(installs()).toHaveLength(1);
    expect(installs()[0]).toMatch(/^proj(-1)?\/board$/);
    // the root has no lockfile and no node_modules: nothing installs on the next runs
    for (let i = 0; i < 2; i++) expect(heavy(["t", "--kind", "suite", "--on", "pc", "bash", "job.sh"], e).err).not.toMatch(/installing/);
    expect(installs()).toHaveLength(1);
  });

  it("reads the PC's info from the machine config's pcInfo", () => {
    fs.rmSync(home + "/.ringmaster-pc.json");
    fs.writeFileSync(home + "/other-info.json", JSON.stringify({ gpu: "software", slots: 8 }));
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ pcInfo: "other-info.json", pcLimits: { suite: 3 } }));
    expect(heavy(["t", "--kind", "capture", "bash", "job.sh"]).out.split("\n")[0]).toBe("on laptop: pc has no hardware gpu (software), capture");
    // its 8 slots, the suite cap of 3: 32 threads / 3 = 10 workers a suite (T357)
    expect(heavy(["t", "--kind", "suite", "bash", "job.sh"]).out).toContain("ran on pc workers=10");
    // a caller's TEST_WORKERS wins
    expect(heavy(["t", "--kind", "suite", "bash", "job.sh"], { TEST_WORKERS: "4" }).out).toContain("ran on pc workers=4");
  });

  it("makes the project's bare repo on the PC the first time, and stays on the laptop with no PC named", () => {
    fs.rmSync(home + "/proj.git", { recursive: true });
    fs.rmSync(home + "/proj", { recursive: true });
    const r = heavy(["t", "--kind", "suite", "bash", "job.sh"]);
    expect(r.out).toContain("ran on pc");
    expect(fs.existsSync(home + "/proj.git/HEAD")).toBe(true);
    expect(r.err).toContain("installing (the lockfile changed)");
    const none = heavy(["t", "--kind", "suite", "bash", "job.sh"], { RINGMASTER_PC: "" });
    expect(none.out.split("\n")[0]).toBe("on laptop: no pc set up");
  });
});
