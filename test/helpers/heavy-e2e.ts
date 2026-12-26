// The setup of "ringmaster heavy end to end, ssh stubbed": an ssh stand-in that runs the "remote" command locally under
// a fake home holding the PC's bare repo and checkouts, the laptop's repo, and ways to run `ringmaster heavy` against
// them. Shared by test/heavy-e2e.test.ts and test/heavy-link-drop.test.ts (T335 split heavy.test.ts's describe). Call
// heavyE2E() inside the describe: it adds the beforeEach that builds the scratch folder and the afterEach that removes
// it; paths() reads that test's folders.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";

const BIN = path.resolve(__dirname, "../../bin/ringmaster");

export function heavyE2E() {
  let dir: string, laptop: string, home: string;
  const sh = (cwd: string, ...cmd: string[]) => execFileSync(cmd[0], cmd.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const env = (extra: Record<string, string> = {}) => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "HEAVY_LANDS") e[k] = v;
    return {
      ...e, HEAVY_SSH: dir + "/ssh", RINGMASTER_PC: "pc-host", STUB_HOME: home, RINGMASTER_PROJECT: laptop, RINGMASTER_CONFIG: dir + "/machine.json",
      HEAVY_LOCK_DIR: dir + "/locks", HEAVY_STATE: dir + "/state", RINGMASTER_STATE: dir + "/state", TEST_WORKERS: "", HEAVY_TMP: dir + "/pc-tmp",
      PATH: `${dir}/pc-bin:${process.env.PATH}`, ...extra,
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
  /** Runs `ringmaster heavy` in the laptop repo; returns its output and exit code. Killed after 2 min, so a job that
   *  never ends fails its test (a null code) rather than hanging the suite: spawnSync blocks vitest's own timeout. */
  const heavy = (args: string[], extra: Record<string, string> = {}) => {
    const e: NodeJS.ProcessEnv = env(extra); if (!extra.TEST_WORKERS) delete e.TEST_WORKERS;
    const r = spawnSync(BIN, ["heavy", ...args], { cwd: laptop, env: e, encoding: "utf8", timeout: 120_000, killSignal: "SIGINT" });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-test-"));
    laptop = dir + "/laptop"; home = dir + "/home";
    fs.mkdirSync(laptop); fs.mkdirSync(home); fs.mkdirSync(dir + "/pc-tmp"); // the PC's /tmp (T882)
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
    // the PC's threads (T357): the stub's "remote" command finds this nproc first
    fs.mkdirSync(dir + "/pc-bin");
    fs.writeFileSync(dir + "/pc-bin/nproc", "#!/bin/sh\necho 32\n", { mode: 0o755 });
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
    for (const d of ["proj", "proj-1"]) {
      sh(home, "git", "clone", "-q", "proj.git", d);
      fs.mkdirSync(`${home}/${d}/node_modules`);
      fs.writeFileSync(`${home}/${d}/.git/heavy-lockfile`, lockHash(["pnpm-lock.yaml"]) + "\n");
    }
    fs.writeFileSync(home + "/.ringmaster-pc.json", JSON.stringify({ gpu: "hardware", renderer: "Stub GPU", workers: 7 }));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const paths = () => ({ dir, laptop, home });
  // what the PC's script hashes: each lockfile's name and contents, as on the laptop (T331)
  const lockHash = (files: string[]) => crypto.createHash("sha256").update(files.map((f) => `== ${f}\n` + fs.readFileSync(`${laptop}/${f}`, "utf8")).join("")).digest("hex");
  return { paths, sh, env, heavyAsync, wait, hold, heavy, lockHash };
}
