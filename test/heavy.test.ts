// `ringmaster heavy` (core/heavy.mjs): the choice of machine, the PC's script, and the per-machine waiting line. T335
// split the rest out: the PC's slot locks are test/heavy-slot-locks.test.ts and test/heavy-bench-order-<n>.test.ts, the
// PC path end to end (SSH stubbed) test/heavy-e2e.test.ts and test/heavy-link-drop.test.ts.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choose, parseArgs, outPaths, impliedOut, remoteScript, slotLockLines, guardLines, runLines, pcLimits, acquire, trySlot, takeTicket, line, linkOpts, linkLost, lostWords, KEEPALIVE } from "../core/heavy.mjs";
const on = { configured: true, reachable: true, provisioned: true, gpu: "hardware" };

describe("parseArgs", () => {
  it("reads the flags up to the command, and keeps the command's own flags", () => {
    expect(parseArgs(["l", "--kind", "suite", "--out", "o", "pnpm", "vitest", "--on", "x"])).toEqual({ label: "l", kind: "suite", on: null, out: "o", limit: null, cmd: ["pnpm", "vitest", "--on", "x"] });
    expect(() => parseArgs(["l", "--kind", "fast", "x"])).toThrow(/--kind/);
    expect(() => parseArgs(["l", "--on", "--kind", "x"])).toThrow(/--on/);
    expect(() => parseArgs(["l", "--kind", "suite"])).toThrow(/no command/);
  });
});

describe("the job's link to the pc (T284)", () => {
  it("is its own connection with the keepalive; an ssh config's own keepalive stays", () => {
    const own = ["-o", "ControlMaster=no", "-o", "ControlPath=none"];
    expect(linkOpts("hostname 10.0.0.5\nserveraliveinterval 0\n")).toEqual([...own, ...KEEPALIVE]);
    expect(linkOpts("")).toEqual([...own, ...KEEPALIVE]);
    expect(linkOpts("hostname 10.0.0.5\nserveraliveinterval 5\nserveralivecountmax 2\n")).toEqual(own);
    expect(KEEPALIVE).toEqual(["-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4"]);
  });
  it("is lost only when ssh ends 255 and says the link went; a command's own 255 says nothing", () => {
    expect(linkLost(255, "Timeout, server my-pc not responding.\n")).toBe(true);
    expect(linkLost(255, "client_loop: send disconnect: Broken pipe\n")).toBe(true);
    expect(linkLost(255, "Connection to 172.16.10.50 closed by remote host.\n")).toBe(true);
    expect(linkLost(255, "")).toBe(false);
    expect(linkLost(1, "Timeout, server my-pc not responding.\n")).toBe(false);
    expect(lostWords(41 * 60 + 10)).toBe("lost the PC after 41 min");
    expect(lostWords(5)).toBe("lost the PC after 1 min");
  });
});

describe("choose", () => {
  it("sends a kind to the pc when it answers", () => {
    expect(choose({ kind: "suite" }, on)).toEqual({ machine: "pc", reason: "reachable, suite" });
    expect(choose({ kind: "capture" }, on)).toEqual({ machine: "pc", reason: "reachable, capture" });
  });
  it("falls back to the laptop when the pc is off, unset or unprovisioned", () => {
    expect(choose({ kind: "suite" }, { configured: true, reachable: false })).toEqual({ machine: "laptop", reason: "pc off" });
    expect(choose({ kind: "suite" }, { configured: false })).toEqual({ machine: "laptop", reason: "no pc set up" });
    expect(choose({ kind: "build" }, { configured: true, reachable: true, provisioned: false })).toEqual({ machine: "laptop", reason: "pc not provisioned" });
  });
  it("keeps captures and benches on the laptop without a hardware gpu, but not suites", () => {
    const soft = { ...on, gpu: "software" };
    expect(choose({ kind: "bench" }, soft)).toEqual({ machine: "laptop", reason: "pc has no hardware gpu (software), bench" });
    expect(choose({ kind: "capture" }, soft).machine).toBe("laptop");
    expect(choose({ kind: "suite" }, soft).machine).toBe("pc");
  });
  it("follows --on, and refuses --on pc when the pc can't run it", () => {
    expect(choose({ kind: "suite", on: "laptop" }, on)).toEqual({ machine: "laptop", reason: "asked" });
    expect(choose({ kind: "bench", on: "pc" }, { ...on, gpu: "software" })).toEqual({ machine: "pc", reason: "asked, bench" });
    expect(choose({ kind: "suite", on: "pc" }, { configured: true, reachable: false }).error).toMatch(/pc off/);
    expect(choose({ kind: null, on: "laptop" }, on)).toEqual({ machine: "laptop", reason: "asked" });
  });
  it("sends a job without a kind to the pc too, and to the laptop only while the pc can't take it", () => {
    expect(choose({ kind: null }, on)).toEqual({ machine: "pc", reason: "reachable" });
    expect(choose({ kind: null }, { ...on, gpu: "software" })).toEqual({ machine: "pc", reason: "reachable" });
    expect(choose({ kind: null }, { configured: true, reachable: false })).toEqual({ machine: "laptop", reason: "pc off" });
    expect(choose({ kind: null }, { configured: false })).toEqual({ machine: "laptop", reason: "no pc set up" });
  });
  it("takes a job's output folder from CAPDIR or a ~/.cache/pm-out path when it has no --out", () => {
    expect(impliedOut(["node", "x.mjs"], { CAPDIR: "/tmp/caps" }, "/h")).toBe("/tmp/caps");
    expect(impliedOut(["node", "x.mjs"], { CAPDIR: "~/c" }, "/h")).toBe("/h/c");
    expect(impliedOut(["node", "x.mjs", "/h/.cache/pm-out/bn2/shots/a.png"], {}, "/h")).toBe("/h/.cache/pm-out/bn2");
    expect(impliedOut(["env", "OUT=~/.cache/pm-out/ir1/x", "node"], {}, "/h")).toBe("/h/.cache/pm-out/ir1");
    expect(impliedOut(["node", "x.mjs", "/tmp/y"], {}, "/h")).toBeNull();
  });
  it("maps --out inside the repo to the pc's checkout, and elsewhere to the same path", () => {
    expect(outPaths("/w/repo", "/w/repo/caps/a", "proj")).toMatchObject({ remote: "proj/caps/a", inRepo: true });
    expect(outPaths("/w/repo", "/tmp/x")).toMatchObject({ remote: "/tmp/x", inRepo: false });
  });
});

describe("the PC's script", () => {
  it("uses the project's repo and slot, and installs by the lockfile there is, or the config's command", () => {
    const s = remoteScript({ cwdRel: "apps/x", cmd: ["pnpm", "test"], env: { HEAVY_MACHINE: "pc" }, out: null, slot: 1, r: "example-app" });
    expect(s).toContain("git clone -q --shared ~/example-app.git ~/example-app-1");
    expect(s).toContain("git fetch -q ~/example-app.git run-1");
    expect(s).toContain("pnpm install --frozen-lockfile");
    expect(s).toContain("npm ci");
    expect(s).toMatch(/cd apps\/x\n/);
    // Claude Code on the PC is in ~/.local/bin, which a plain ssh command's PATH lacks (plugin tests, T298)
    expect(s).toContain('export PATH="$PATH:$HOME/.local/bin"');
    // after nvm, and appended: nvm's node and pnpm win over anything in ~/.local/bin
    expect(s.indexOf("nvm.sh")).toBeLessThan(s.indexOf('export PATH="$PATH:$HOME/.local/bin"'));
    expect(s).not.toContain('export PATH="$HOME/.local/bin:$PATH"');
    expect(remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, r: "p", install: "make deps" })).toContain("( make deps )");
  });
  it("takes a pc slot before anything else, on fds from 10 up, held through the exec", () => {
    const s = remoteScript({ cwdRel: "", cmd: ["x"], env: {}, out: null, slot: 1, locks: { kind: "suite", slots: 10, cap: 5 }, label: "suite run", r: "p" });
    const lines = s.split("\n");
    const g = guardLines().length;
    expect(lines.slice(0, 1 + g)).toEqual(["set -e", ...guardLines()]);
    expect(lines[1 + g]).toBe('d=~/.heavy-slots; mkdir -p "$d"');
    expect(lines.findIndex((l) => l.includes("git clone"))).toBeGreaterThan(lines.findIndex((l) => l.includes('> "$d/$slot.kind"')));
    // no fixed fd at all: bash's {var} allocation starts at 10
    expect(s).not.toMatch(/exec [0-9]+[<>]/);
    expect(s).toContain("git clone -q --shared ~/p.git ~/p-1");
    expect(lines.slice(-runLines(["x"]).length)).toEqual(runLines(["x"]));
    expect(runLines(["x"])[0]).toBe('( for n in $locks ${hin:-}; do eval "exec $n>&-"; done; export RINGMASTER_HEAVY_TAG="$tag"; exec setsid x ) </dev/null & job=$!');
    expect(slotLockLines({ dir: "/srv/slots" })[0]).toBe('d=/srv/slots; mkdir -p "$d"');
    expect(slotLockLines({ dir: "my slots" })[0]).toBe(`d=~/'my slots'; mkdir -p "$d"`);
  });
  it("reads the kinds' caps from the machine config's pcLimits", () => {
    expect(pcLimits({})).toEqual({ suite: 3, files: 2, repeat: 1, capture: 4, build: 4 });
    expect(pcLimits({ pcLimits: { suite: 5 } })).toEqual({ suite: 5, files: 2, repeat: 1, capture: 4, build: 4 });
  });
});

describe("the waiting line (HF7)", () => {
  let dir = "", saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-line-"));
    saved = { L: process.env.HEAVY_LOCK_DIR, P: process.env.HEAVY_POLL_MS, W: process.env.HEAVY_WAIT };
    process.env.HEAVY_LOCK_DIR = dir; process.env.HEAVY_POLL_MS = "20"; delete process.env.HEAVY_WAIT;
  });
  afterEach(() => {
    for (const [k, v] of [["HEAVY_LOCK_DIR", saved.L], ["HEAVY_POLL_MS", saved.P], ["HEAVY_WAIT", saved.W]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const slots = () => 1;

  it("gives a freed slot to waiters in arrival order, A then B then C", { timeout: 15_000 }, async () => {
    const holder = trySlot("laptop", 1, "holder")!;
    expect(holder).toBeTruthy();
    const order: string[] = [];
    const waiter = (name: string) => acquire(["laptop"], slots, name, false).then((g: any) => { order.push(name); return g; });
    const a = waiter("A"); await sleep(30);
    const b = waiter("B"); await sleep(30);
    const c = waiter("C"); await sleep(100);
    holder.release();
    // each, once it has the slot, holds it a moment, then lets go
    for (const p of [a, b, c]) { const g: any = await p; await sleep(80); g.release(); }
    expect(order).toEqual(["A", "B", "C"]);
    expect(line("laptop")).toEqual([]);
  });

  it("skips the ticket of a dead pid", async () => {
    const dead = spawnSync("node", ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;
    fs.mkdirSync(path.join(dir, "heavy.queue"), { recursive: true });
    fs.writeFileSync(path.join(dir, "heavy.queue", `1-${dead}-0`), "");
    const mine = takeTicket("laptop");
    expect(line("laptop")).toEqual([mine]);
    expect(fs.readdirSync(path.join(dir, "heavy.queue"))).toEqual([mine]);
    expect(trySlot("laptop", 1, "x", mine)).toBeTruthy();
  });

  it("orders tickets by a clock that never steps back: a wall clock set back doesn't put a later ticket first", () => {
    const now = vi.spyOn(Date, "now");
    try {
      now.mockReturnValue(2_000_000_000_000);
      const first = takeTicket("laptop");
      now.mockReturnValue(1_999_999_999_000);
      const second = takeTicket("laptop");
      expect(line("laptop")).toEqual([first, second]);
    } finally { now.mockRestore(); }
  });

  it("holds a slot back from a job that isn't oldest, even when one is free", () => {
    const first = takeTicket("laptop"), second = takeTicket("laptop");
    expect(trySlot("laptop", 1, "second", second)).toBeNull();
    const s = trySlot("laptop", 1, "first", first)!;
    expect(s).toBeTruthy(); s.release();
  });

  it("drops a job's ticket when it gives up", async () => {
    const holder = trySlot("laptop", 1, "holder")!;
    process.env.HEAVY_WAIT = "0";
    await expect(acquire(["laptop"], slots, "quitter", false)).rejects.toMatchObject({ gaveUp: true });
    expect(line("laptop")).toEqual([]);
    holder.release();
  });

  it("drops the other machine's ticket when a job gets a slot on one", async () => {
    const holder = trySlot("pc", 1, "holder")!;
    const g: any = await acquire(["pc", "laptop"], slots, "two", false);
    expect(g.machine).toBe("laptop");
    expect(line("pc")).toEqual([]); expect(line("laptop")).toEqual([]);
    g.release(); holder.release();
  });

  it("still gives a free slot to a job without tickets (raw flock)", () => {
    // a tool that doesn't know tickets calls no ticket; one waiting job doesn't block it
    takeTicket("laptop");
    const s = trySlot("laptop", 1, "raw")!;
    expect(s).toBeTruthy(); s.release();
  });

  it("says the place in line while waiting", { timeout: 10_000 }, async () => {
    const holder = trySlot("laptop", 1, "holder")!;
    const lines: string[] = [];
    const orig = console.error; console.error = (m: string) => { lines.push(String(m)); };
    try {
      const a = acquire(["laptop"], slots, "A", false); await sleep(30);
      const b = acquire(["laptop"], slots, "B", false); await sleep(100);
      holder.release();
      const ga: any = await a; await sleep(60); ga.release();
      (await b as any).release();
    } finally { console.error = orig; }
    expect(lines.some((l) => l.includes("next in line"))).toBe(true);
    expect(lines.some((l) => l.includes("2nd in line"))).toBe(true);
  });
});
