// `ringmaster heavy` (core/heavy.mjs): the choice of machine, the
// per-machine locks, and the PC path end to end, with SSH stubbed by a script that runs the "remote" command locally
// under a fake home holding the PC's bare repo and checkouts.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { choose, parseArgs, outPaths, impliedOut, remoteScript, slotLockLines, guardLines, runLines, pcLimits, acquire, trySlot, takeTicket, line, linkOpts, linkLost, lostWords, KEEPALIVE } from "../core/heavy.mjs";

const BIN = path.resolve(__dirname, "../bin/ringmaster");
const on = { configured: true, reachable: true, provisioned: true, gpu: "hardware" };

describe("parseArgs", () => {
  it("reads the flags up to the command, and keeps the command's own flags", () => {
    expect(parseArgs(["l", "--kind", "suite", "--out", "o", "pnpm", "vitest", "--on", "x"])).toEqual({ label: "l", kind: "suite", on: null, out: "o", cmd: ["pnpm", "vitest", "--on", "x"] });
    expect(() => parseArgs(["l", "--kind", "fast", "x"])).toThrow(/--kind/);
    expect(() => parseArgs(["l", "--on", "mars", "x"])).toThrow(/--on/);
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
    expect(s).toContain("git clone -q ~/example-app.git ~/example-app-1");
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
    expect(s).toContain("git clone -q ~/p.git ~/p-1");
    expect(lines.slice(-runLines(["x"]).length)).toEqual(runLines(["x"]));
    expect(runLines(["x"])[0]).toBe('( for n in $locks ${hin:-}; do eval "exec $n>&-"; done; export RINGMASTER_HEAVY_TAG="$tag"; exec setsid x ) </dev/null & job=$!');
    expect(slotLockLines({ dir: "/srv/slots" })[0]).toBe('d=/srv/slots; mkdir -p "$d"');
    expect(slotLockLines({ dir: "my slots" })[0]).toBe(`d=~/'my slots'; mkdir -p "$d"`);
  });
  it("reads the kinds' caps from the machine config's pcLimits", () => {
    expect(pcLimits({})).toEqual({ suite: 5, capture: 4, build: 4 });
    expect(pcLimits({ pcLimits: { suite: 3 } })).toEqual({ suite: 3, capture: 4, build: 4 });
  });
});

describe("the PC's slot locks, run in bash under a fake home", () => {
  let home: string, d: string;
  const kids: ReturnType<typeof spawn>[] = [];
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), "slots-")); d = home + "/.heavy-slots"; fs.mkdirSync(d); });
  afterEach(() => { for (const k of kids.splice(0)) k.kill("SIGKILL"); fs.rmSync(home, { recursive: true, force: true }); });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  type Job = { c: ReturnType<typeof spawn>; out: string; err: string; done: Promise<number | null> };
  const bash = (script: string): Job => {
    const c = spawn("bash", ["-c", script], { env: { ...process.env, HOME: home } });
    kids.push(c);
    const j: Job = { c, out: "", err: "", done: new Promise((r) => c.on("exit", (code) => r(code))) };
    c.stdout!.on("data", (x) => (j.out += x)); c.stderr!.on("data", (x) => (j.err += x));
    return j;
  };
  /** A job under slotLockLines that logs when it starts and holds its slot until `<home>/stop-<name>` exists: `tail` runs
   *  in the script's shell, `body` in the command (runLines, as a PC job's command runs). */
  const job = (name: string, o: { kind: string; slots: number; cap?: number }, tail = "", body = "") =>
    bash(["set -e", ...guardLines(), ...slotLockLines({ ...o, label: name }), `echo ${name} >> ${home}/started`, tail,
      ...runLines(["bash", "-c", `${body}\nuntil [ -e ${home}/stop-${name} ]; do sleep 0.05; done`])].join("\n"));
  const lockFds = (tag: string) => `for f in /proc/$$/fd/*; do t=$(readlink "$f"); case "$t" in *.lock) echo "${tag} \${f##*/}";; esac; done`;
  /** A CI holder, as another project's CI slot script: a sleep with the slot's lock on its fd 9, then a .who and no kind
   *  (it retries, since held() below takes a free lock for a moment). */
  const ci = (i: number) => { const c = bash(`exec 9>"${d}/${i}.lock"; until flock -n 9; do sleep 0.02; done; echo "CI since now" > "${d}/${i}.who"; exec sleep 60`); return c; };
  const started = () => { try { return fs.readFileSync(home + "/started", "utf8").trim().split("\n"); } catch { return []; } };
  const stop = (name: string) => fs.writeFileSync(`${home}/stop-${name}`, "");
  const held = (i: number) => spawnSync("flock", ["-n", `${d}/${i}.lock`, "true"]).status === 1;
  const until = async (f: () => boolean, ms = 5000) => { const t = Date.now() + ms; while (!f()) { if (Date.now() > t) throw new Error("timed out"); await wait(50); } };

  it("takes any free slot at once, not the one the laptop named, when CI holds another", async () => {
    const c = ci(0); await until(() => held(0));
    const j = job("a", { kind: "suite", slots: 3 });
    await until(() => started().includes("a"), 1500);
    expect(held(1)).toBe(true);
    expect(fs.readFileSync(`${d}/1.kind`, "utf8")).toBe("suite\n");
    expect(fs.readFileSync(`${d}/1.who`, "utf8")).toMatch(/^ringmaster heavy a since/);
    stop("a"); await j.done; c.c.kill();
  });

  it("caps each kind, counting CI as a suite and ignoring a .kind older than its .who", { timeout: 15_000 }, async () => {
    // slot 0: a stale capture mark, then CI takes the slot and writes its .who: a suite
    fs.writeFileSync(`${d}/0.kind`, "capture\n"); await wait(20);
    const c = ci(0); await until(() => held(0));
    const s1 = job("s1", { kind: "suite", slots: 5, cap: 2 });
    await until(() => started().includes("s1"));
    const s2 = job("s2", { kind: "suite", slots: 5, cap: 2 });
    const k1 = job("k1", { kind: "capture", slots: 5, cap: 1 });
    await until(() => started().includes("k1"));
    const k2 = job("k2", { kind: "capture", slots: 5, cap: 1 });
    await wait(1500);
    expect(started()).toEqual(["s1", "k1"]);
    expect(s2.err).toContain("2 suite jobs already run on the pc (its cap)");
    expect(s2.err).toContain("CI since now");
    expect(k2.err).toContain("1 capture jobs already run");
    c.c.kill(); await until(() => started().includes("s2"), 3000);
    stop("k1"); await until(() => started().includes("k2"), 3000);
    for (const n of ["s1", "s2", "k2"]) stop(n);
    await Promise.all([s1.done, s2.done, k1.done, k2.done]);
  });

  it("a bench waits for the running jobs, nothing starts behind it, and with 10 slots its stdio stays whole", { timeout: 15_000 }, async () => {
    const s1 = job("s1", { kind: "suite", slots: 10, cap: 5 });
    const c = ci(9);
    await until(() => started().includes("s1") && held(9));
    // in the script's shell its locks are on fd 10 and up (0-2 untouched); in its command there are none
    const b = job("b", { kind: "bench", slots: 10 }, lockFds("shell-lock"), `${lockFds("cmd-lock")}; echo bench-out; echo bench-err >&2`);
    await wait(1200);
    expect(b.err).toContain("this bench has the pc next; waiting for its jobs to end");
    expect(b.err).toMatch(/ringmaster heavy s1 since .*CI since now/);
    const later = job("later", { kind: "suite", slots: 10, cap: 5 });
    await wait(2600); // it tries the gate for 2 s before it says so
    expect(started()).toEqual(["s1"]);
    expect(later.err).toContain("waiting for the pc: a bench is next: ringmaster heavy b (bench) since");
    stop("s1"); c.c.kill();
    await until(() => started().includes("b"), 4000);
    expect([...Array(10).keys()].every(held)).toBe(true);
    await wait(1200);
    expect(started()).toEqual(["s1", "b"]);
    stop("b"); await b.done;
    const fds = b.out.split("\n").filter((l) => l.startsWith("shell-lock")).map((l) => Number(l.split(" ")[1]));
    expect(fds).toHaveLength(10); // the ten slots; the gate is let go once it has them
    expect(Math.min(...fds)).toBeGreaterThanOrEqual(10);
    expect(b.out).not.toContain("cmd-lock");
    expect(b.out).toContain("bench-out\n");
    expect(b.err).toContain("bench-err\n");
    await until(() => started().includes("later"), 4000);
    stop("later"); await later.done;
  });

  it("a cap holds when jobs of a kind arrive at once (each marks its slot before it lets the gate go)", { timeout: 15_000 }, async () => {
    const js = ["a", "b", "c", "d"].map((n) => job(n, { kind: "capture", slots: 4, cap: 1 }));
    await until(() => started().length > 0);
    await wait(1500);
    expect(started()).toHaveLength(1);
    for (const n of ["a", "b", "c", "d"]) stop(n);
    await Promise.all(js.map((j) => j.done));
  });

  it("a bench queued behind a bench runs before a suite queued after it, every time", { timeout: 90_000 }, async () => {
    for (let round = 0; round < 5; round++) {
      fs.rmSync(home + "/started", { force: true });
      const t = (n: string) => `${n}${round}`;
      // s0 runs; bench A waits for it (holding the gate); bench B queues behind A; then a suite
      const s0 = job(t("s0"), { kind: "suite", slots: 2 });
      await until(() => started().includes(t("s0")));
      const a = job(t("A"), { kind: "bench", slots: 2 });
      await until(() => a.err.includes("this bench has the pc next"));
      const b = job(t("B"), { kind: "bench", slots: 2 });
      await until(() => b.err.includes("the pc's next bench is"));
      const s1 = job(t("s1"), { kind: "suite", slots: 2 });
      await wait(300);
      stop(t("s0")); await until(() => started().includes(t("A")));
      await wait(2500); // s1 polls the gate meanwhile
      stop(t("A")); await until(() => started().includes(t("B")) || started().includes(t("s1")));
      await wait(1500);
      expect(started()).toEqual([t("s0"), t("A"), t("B")]);
      stop(t("B")); await until(() => started().includes(t("s1")));
      stop(t("s1"));
      await Promise.all([s0.done, a.done, b.done, s1.done]);
    }
  });

  it("a child the command leaves behind keeps neither its slot nor a bench's gate", { timeout: 15_000 }, async () => {
    const stray = `sleep 30 >/dev/null 2>&1 & echo $! > ${home}/stray-$1`;
    const a = job("a", { kind: "suite", slots: 2 }, "", stray.replace("$1", "a"));
    await until(() => fs.existsSync(home + "/stray-a"));
    stop("a"); await a.done;
    expect(held(0)).toBe(false);
    const b = job("b", { kind: "bench", slots: 2 }, "", stray.replace("$1", "b"));
    await until(() => fs.existsSync(home + "/stray-b"));
    stop("b"); await b.done;
    expect([held(0), held(1)]).toEqual([false, false]);
    const s = job("s", { kind: "suite", slots: 2 });
    await until(() => started().includes("s"), 3000);
    stop("s"); await s.done;
    for (const n of ["a", "b"]) { try { process.kill(Number(fs.readFileSync(`${home}/stray-${n}`, "utf8"))); } catch {} }
  });
});

describe("ringmaster heavy end to end, ssh stubbed", () => {
  let dir: string, laptop: string, home: string;
  const sh = (cwd: string, ...cmd: string[]) => execFileSync(cmd[0], cmd.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const env = (extra: Record<string, string> = {}) => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    return {
      ...e, HEAVY_SSH: dir + "/ssh", RINGMASTER_PC: "pc-host", STUB_HOME: home, RINGMASTER_PROJECT: laptop, RINGMASTER_CONFIG: dir + "/machine.json",
      HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: dir + "/state", RINGMASTER_STATE: dir + "/state", TEST_WORKERS: "", ...extra,
    };
  };
  /** `ringmaster heavy` in the background: resolves with its output and exit code. */
  const heavyAsync = (args: string[], extra: Record<string, string> = {}) => new Promise<{ out: string; err: string; code: number | null }>((resolve) => {
    const e: NodeJS.ProcessEnv = env(extra); if (!extra.TEST_WORKERS) delete e.TEST_WORKERS;
    const c = spawn(BIN, ["heavy", ...args], { cwd: laptop, env: e });
    let out = "", err = "";
    c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (err += d));
    c.on("exit", (code) => resolve({ out, err, code }));
  });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Holds a lock file (as another job would) until killed. */
  const hold = (name: string, who: string) => {
    fs.mkdirSync(dir + "/locks", { recursive: true });
    fs.writeFileSync(`${dir}/locks/${name}.who`, who + "\n");
    const c = spawn("flock", [`${dir}/locks/${name}.lock`, "sleep", "30"], { stdio: "ignore", detached: true });
    return { kill: () => { try { process.kill(-c.pid!); } catch {} } }; // the group: sleep holds the lock too
  };
  /** Runs `ringmaster heavy` in the laptop repo; returns its output and exit code. */
  const heavy = (args: string[], extra: Record<string, string> = {}) => {
    const e: NodeJS.ProcessEnv = env(extra); if (!extra.TEST_WORKERS) delete e.TEST_WORKERS;
    const r = spawnSync(BIN, ["heavy", ...args], { cwd: laptop, env: e, encoding: "utf8" });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-test-"));
    laptop = dir + "/laptop"; home = dir + "/home";
    fs.mkdirSync(laptop); fs.mkdirSync(home);
    // the stub: `ssh -G` names a host; otherwise the command after the host runs in the fake home (STUB_PC=off: no answer)
    fs.writeFileSync(dir + "/ssh", `#!/usr/bin/env bash
G=; E=/dev/stderr; every=0; count=3
while [ $# -gt 0 ]; do case "$1" in
  -o) case "$2" in ServerAliveInterval=*) every=\${2#*=};; ServerAliveCountMax=*) count=\${2#*=};; esac; shift 2;;
  -E) E=$2; shift 2;; -p|-l) shift 2;; -G) G=1; shift;; -*) shift;; *) break;; esac; done
shift
if [ -n "$G" ]; then echo "hostname \${STUB_HOSTNAME:-10.9.9.9}"; exit 0; fi
if [ "$STUB_PC" = off ]; then echo "ssh: connect to host 10.9.9.9 port 22: Connection timed out" >> "$E"; exit 255; fi
# STUB_DROP=<s>: the PC stops answering <s> seconds in; like ssh, give up after the keepalive's every*count seconds of
# silence (STUB_SCALE of them to the real second), with ssh's own line in its log
if [ -n "$STUB_DROP" ] && [[ "$*" == *"$STUB_DROP_ON"* ]]; then
  exec 3<&0; ( cd "$STUB_HOME" && HOME="$STUB_HOME" exec bash -c "$*" <&3 ) & pc=$! # stdin kept: the PC's watcher reads it
  [ "$every" -gt 0 ] || { wait $pc; exit; } # no keepalive: hangs as long as the job does
  sleep "$STUB_DROP"; date +%s.%N > "$STUB_HOME/dropped-at"
  sleep "$(awk "BEGIN { print $every * $count / \${STUB_SCALE:-1} }")"
  echo "Timeout, server pc-host not responding." >> "$E"; exit 255
fi
cd "$STUB_HOME" && HOME="$STUB_HOME" exec bash -c "$*"
`, { mode: 0o755 });
    // the laptop's repo: a lockfile and a job that says where it ran and leaves a file in its --out
    fs.mkdirSync(laptop + "/.ringmaster");
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj" } }));
    fs.writeFileSync(laptop + "/package.json", JSON.stringify({ name: "proj", private: true }));
    fs.writeFileSync(laptop + "/pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n");
    fs.writeFileSync(laptop + "/job.sh", 'echo "ran on $HEAVY_MACHINE workers=${TEST_WORKERS:-none} v1"\n[ -n "$1" ] && echo made > "$1/result.txt"\nexit 3\n');
    sh(laptop, "git", "init", "-q", "-b", "main");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
    // the PC: the bare repo, its checkout with node_modules for this lockfile, and what pc-provision records
    sh(home, "git", "init", "-q", "--bare", "proj.git");
    const hash = crypto.createHash("sha256").update(fs.readFileSync(laptop + "/pnpm-lock.yaml")).digest("hex");
    for (const d of ["proj", "proj-1"]) {
      sh(home, "git", "clone", "-q", "proj.git", d);
      fs.mkdirSync(`${home}/${d}/node_modules`);
      fs.writeFileSync(`${home}/${d}/.git/heavy-lockfile`, hash + "\n");
    }
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", renderer: "Stub GPU", workers: 7 }));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("runs a suite on the pc: the uncommitted tree, live output, the exit code, --out brought back, the time", () => {
    fs.writeFileSync(laptop + "/job.sh", fs.readFileSync(laptop + "/job.sh", "utf8").replace("v1", "v2 uncommitted"));
    const r = heavy(["t", "--kind", "suite", "--out", "out", "bash", "job.sh", "out"]);
    expect(r.err).not.toMatch(/installing/);
    expect(r.out.split("\n")[0]).toBe("on pc: reachable, suite");
    expect(r.out).toContain("ran on pc workers=7 v2 uncommitted");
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

  describe("a job whose link to the pc drops (T284)", () => {
    const cards = () => dir + "/locks/heavy-jobs";
    const cardsNow = () => (fs.existsSync(cards()) ? fs.readdirSync(cards()).map((f) => JSON.parse(fs.readFileSync(`${cards()}/${f}`, "utf8"))) : []);
    beforeEach(() => fs.writeFileSync(laptop + "/long.sh", "echo started; sleep 30; echo never\n"));

    it("stops within the keepalive's window with exit 76 and the line, and leaves a lost card", { timeout: 20_000 }, () => {
      // 15 s x 4 keepalives at 60 to the second: ssh gives up 1 s after the pc goes silent
      const r = heavy(["t284", "--kind", "suite", "--on", "pc", "bash", "long.sh"], { STUB_DROP: "2.5", STUB_DROP_ON: "long.sh", STUB_SCALE: "60" });
      const gaveUp = Date.now() / 1000 - Number(fs.readFileSync(home + "/dropped-at", "utf8"));
      expect(r.code).toBe(76);
      expect(r.out).toContain("started");
      expect(r.out).not.toContain("never");
      expect(r.err).toContain("Timeout, server pc-host not responding.");
      expect(r.err).toContain("ringmaster heavy: lost the PC after 1 min: the link dropped");
      expect(r.err).toContain("Exit 76.");
      expect(r.out).toMatch(/on the pc \(exit 76\)/);
      expect(gaveUp).toBeLessThan(5);
      expect(cardsNow()).toEqual([expect.objectContaining({ tree: fs.realpathSync(laptop), label: "t284", machine: "pc", state: "lost", lost: "lost the PC after 1 min" })]);
      // the laptop's pc slot went with it
      expect(execFileSync("flock", ["-n", dir + "/locks/heavy-pc.lock", "true"]).toString()).toBe("");
      // the member's next job in that tree takes the lost card down
      fs.writeFileSync(laptop + "/ok.sh", "echo ok\n");
      expect(heavy(["t284", "--kind", "suite", "--on", "pc", "bash", "ok.sh"]).code).toBe(0);
      expect(cardsNow()).toEqual([]);
    });

    it("passes the keepalive to the job's ssh: without one the stand-in hangs, as a real dropped link does", { timeout: 20_000 }, () => {
      // the stand-in gives up only when told a keepalive; heavy tells it, so this ends rather than hanging 30 s
      const t = Date.now();
      const r = heavy(["t284", "--on", "pc", "bash", "long.sh"], { STUB_DROP: "0.2", STUB_DROP_ON: "long.sh", STUB_SCALE: "60" });
      expect(r.code).toBe(76);
      expect(Date.now() - t).toBeLessThan(15_000);
    });

    it("keeps a command's own exit codes: 0, a failure, even its own 255", () => {
      fs.writeFileSync(laptop + "/ok.sh", "echo ok\n");
      fs.writeFileSync(laptop + "/x255.sh", "exit 255\n");
      expect(heavy(["t", "--on", "pc", "bash", "ok.sh"]).code).toBe(0);
      expect(heavy(["t", "--on", "pc", "bash", "job.sh"]).code).toBe(3);
      const own = heavy(["t", "--on", "pc", "bash", "x255.sh"]);
      expect(own.code).toBe(255);
      expect(own.err).not.toContain("lost the PC");
      expect(cardsNow()).toEqual([]);
    });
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

  it("gives a bench the whole pc: it waits for the running job, and a later job queues behind it", { timeout: 30_000 }, async () => {
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", workers: 12, slots: 2 }));
    const running = hold("heavy-pc", "eng1 suite (pid 3, since 10:00:00)");
    await wait(200);
    const bench = heavyAsync(["perf", "--kind", "bench", "bash", "job.sh"]);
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

  it("runs a given commit instead of the working tree with HEAVY_COMMIT", () => {
    fs.writeFileSync(laptop + "/job.sh", fs.readFileSync(laptop + "/job.sh", "utf8").replace("v1", "v2 uncommitted"));
    expect(heavy(["t", "--kind", "build", "--on", "pc", "bash", "job.sh"], { HEAVY_COMMIT: "HEAD" }).out).toContain("ran on pc workers=none v1");
    expect(heavy(["t", "--kind", "build", "--on", "pc", "bash", "job.sh"]).out).toContain("v2 uncommitted");
  });

  it("reads the PC's info from the machine config's pcInfo", () => {
    fs.rmSync(home + "/.ringmaster-pc.json");
    fs.writeFileSync(home + "/other-info.json", JSON.stringify({ gpu: "software", workers: 3 }));
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ pcInfo: "other-info.json" }));
    expect(heavy(["t", "--kind", "capture", "bash", "job.sh"]).out.split("\n")[0]).toBe("on laptop: pc has no hardware gpu (software), capture");
    expect(heavy(["t", "--kind", "suite", "bash", "job.sh"]).out).toContain("ran on pc workers=3");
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
