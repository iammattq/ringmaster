// T350: stopping `ringmaster heavy` on the laptop (SIGTERM, SIGINT, SIGHUP to its pid, or its terminal closing) always
// frees the PC: its ssh ends, so the PC side's watcher sees its stdin close and stops the job; the laptop's slot and the
// job's card go, and heavy exits 128 + the signal. End to end with ssh stubbed by a stand-in that, like ssh, relays its
// stdin to the "remote" script and closes it when it is itself stopped (so the PC side runs on after the stand-in dies,
// as a real PC's does, until its watcher notices).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const HEAVY = path.resolve(__dirname, "../core/heavy.mjs");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 10_000) => { const t = Date.now() + ms; while (!f()) { if (Date.now() > t) throw new Error("timed out"); await wait(50); } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readPid = (f: string) => { try { return Number(fs.readFileSync(f, "utf8").trim()) || 0; } catch { return 0; } };

describe("stopping ringmaster heavy on the laptop frees the PC (T350)", () => {
  let dir: string, laptop: string, home: string;
  const strays: number[] = [];
  const sh = (cwd: string, ...cmd: string[]) => execFileSync(cmd[0], cmd.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const env = (extra: Record<string, string> = {}) => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "TEST_WORKERS") e[k] = v;
    return { ...e, HEAVY_SSH: dir + "/ssh", RINGMASTER_PC: "pc-host", STUB_HOME: home, RINGMASTER_PROJECT: laptop, RINGMASTER_CONFIG: dir + "/machine.json",
      HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: dir + "/state", RINGMASTER_STATE: dir + "/state", HEAVY_POLL_MS: "100", ...extra };
  };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-stop-"));
    laptop = dir + "/laptop"; home = dir + "/home";
    fs.mkdirSync(laptop); fs.mkdirSync(home);
    // the job's command (it names job.sh): the remote script runs on a relay of ssh's stdin (cat), which the stand-in
    // stops when it is stopped, closing the script's stdin as a real ssh's channel closing does. Anything else (the
    // bare repo's test, git's push) runs straight through.
    fs.writeFileSync(dir + "/ssh", `#!/usr/bin/env bash
G=; while [ $# -gt 0 ]; do case "$1" in -o|-p|-l|-E) shift 2;; -G) G=1; shift;; -*) shift;; *) break;; esac; done
shift
if [ -n "$G" ]; then echo "hostname 10.9.9.9"; exit 0; fi
if [[ "$*" != *job.sh* ]]; then cd "$STUB_HOME" && HOME="$STUB_HOME" exec bash -c "$*"; fi
echo $$ > "$STUB_HOME/ssh.pid"
exec 3< <(exec cat); relay=$!
( cd "$STUB_HOME" && HOME="$STUB_HOME" exec bash -c "$*" ) <&3 & pc=$!
exec 3<&-
trap 'kill $relay 2>/dev/null; exit 255' TERM INT HUP
wait $pc
`, { mode: 0o755 });
    fs.mkdirSync(laptop + "/.ringmaster");
    fs.writeFileSync(laptop + "/.ringmaster/config.json", JSON.stringify({ name: "proj", heavy: { repo: "proj", install: "true" } }));
    // a job that starts a server, then waits (until <home>/stop, which no test writes)
    fs.writeFileSync(laptop + "/job.sh", `sleep 9999 >/dev/null 2>&1 & echo $! > "$HOME/server"\nuntil [ -e "$HOME/stop" ]; do sleep 0.05; done\nexit 0\n`);
    sh(laptop, "git", "init", "-q", "-b", "main");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
    sh(laptop, "git", "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
    sh(home, "git", "init", "-q", "--bare", "proj.git");
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", workers: 2, slots: 1 }));
  });
  afterEach(() => {
    for (const p of strays.splice(0)) { try { process.kill(p, "SIGKILL"); } catch {} }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** heavy.mjs in the background, its own group (so the test's signal goes to it alone): its exit code and stderr. */
  const start = (args: string[], extra: Record<string, string> = {}) => {
    const c = spawn("node", [HEAVY, ...args], { cwd: laptop, env: env(extra), stdio: ["ignore", "ignore", "pipe"], detached: true });
    const j = { c, err: "", code: new Promise<number | null>((r) => c.on("exit", (code) => r(code))) };
    c.stderr!.on("data", (x) => (j.err += x));
    return j;
  };
  const free = (lock: string) => spawnSync("flock", ["-n", `${dir}/locks/${lock}`, "true"]).status === 0;
  const cards = () => { try { return fs.readdirSync(dir + "/locks/heavy-jobs"); } catch { return []; } };
  const tickets = (m: string) => { try { return fs.readdirSync(`${dir}/locks/${m}.queue`); } catch { return []; } };

  for (const [sig, code] of [["SIGTERM", 143], ["SIGINT", 130], ["SIGHUP", 129]] as const) {
    it(`${sig} to a running PC job: its ssh is gone, the PC side stopped, the slot free, the card gone, exit ${code}`, { timeout: 30_000 }, async () => {
      const j = start(["t350", "--kind", "suite", "--on", "pc", "bash", "job.sh"]);
      await until(() => readPid(home + "/server") > 0 && readPid(home + "/ssh.pid") > 0, 15_000);
      const ssh = readPid(home + "/ssh.pid"), server = readPid(home + "/server");
      strays.push(ssh, server);
      expect(alive(ssh)).toBe(true);
      expect(free("heavy-pc.lock")).toBe(false);
      expect(cards()).toHaveLength(1);
      const t = Date.now();
      process.kill(j.c.pid!, sig);
      expect(await j.code).toBe(code);
      expect(Date.now() - t).toBeLessThan(4000); // ssh went on the signal, not the SIGKILL fallback
      expect(alive(ssh)).toBe(false);
      expect(free("heavy-pc.lock")).toBe(true);
      expect(cards()).toEqual([]);
      expect(j.err).toContain(`ringmaster heavy: stopped (${sig})`);
      // the PC side's watcher saw its stdin close: the job and the server it started are stopped, its slot there free
      await until(() => !alive(server), 8000);
      await until(() => spawnSync("flock", ["-n", `${home}/.heavy-slots/0.lock`, "true"]).status === 0, 8000);
    });
  }

  it("SIGTERM to a laptop job stops its command too, with the slot free and exit 143", { timeout: 20_000 }, async () => {
    const j = start(["t350", "--on", "laptop", "bash", "job.sh"], { HOME: home });
    await until(() => readPid(home + "/server") > 0);
    strays.push(readPid(home + "/server"));
    const cmd = Number(spawnSync("pgrep", ["-P", String(j.c.pid), "-f", "job.sh"], { encoding: "utf8" }).stdout.trim().split("\n")[0]);
    expect(cmd).toBeGreaterThan(0);
    strays.push(cmd);
    process.kill(j.c.pid!, "SIGTERM");
    expect(await j.code).toBe(143);
    expect(alive(cmd)).toBe(false);
    expect(free("heavy.lock")).toBe(true);
    expect(cards()).toEqual([]);
  });

  it("SIGHUP while waiting for a slot drops its ticket and exits 129, as SIGINT (130) and SIGTERM (143) do", { timeout: 20_000 }, async () => {
    fs.mkdirSync(dir + "/locks", { recursive: true });
    const holder = spawn("flock", [`${dir}/locks/heavy-pc.lock`, "sleep", "30"], { stdio: "ignore", detached: true });
    strays.push(holder.pid!);
    try {
      await until(() => !free("heavy-pc.lock"));
      const j = start(["t350", "--kind", "suite", "--on", "pc", "bash", "job.sh"]);
      await until(() => j.err.includes("waiting for"));
      expect(tickets("heavy-pc")).toHaveLength(1);
      process.kill(j.c.pid!, "SIGHUP");
      expect(await j.code).toBe(129);
      expect(tickets("heavy-pc")).toEqual([]);
      expect(cards()).toEqual([]);
      expect(fs.existsSync(home + "/ssh.pid")).toBe(false);
    } finally { try { process.kill(-holder.pid!, "SIGKILL"); } catch {} }
  });
});
