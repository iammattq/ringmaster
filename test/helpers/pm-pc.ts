// The setup of "ringmaster pm never waits on the PC (HF9)", shared by test/harness-pc-start-*.test.ts (T126 spread the
// describe's tests over four files): a scratch harness source with a stub board, a stub PC behind an ssh stand-in, and
// ways to run pm and sync against them. Call pmPcSetup() inside the describe; it runs after test/helpers/harness.ts's
// scratch project is made.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, expect } from "vitest";
import { BIN, ROOT, config, dir, env, read, write } from "./harness";

let src: string;
const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
/** board/ builds `what` into dist/index.html after `ms`, logging each build and where it ran (pc or laptop) in
 *  <dir>/builds; "fail" fails. Like the real board (update.ts, core/types), it reads ../core. */
export const page = (what: string, ms = 0) => {
  write(src + "/board/build.cjs", `const fs = require("fs");
fs.appendFileSync(${JSON.stringify(dir + "/builds")}, (process.env.HEAVY_MACHINE || "laptop") + "\\n");
const core = fs.readFileSync("../core/board/reload.mjs", "utf8").length;
setTimeout(() => { fs.mkdirSync("dist", { recursive: true }); fs.writeFileSync("dist/index.html", ${JSON.stringify(what)}); process.exit(${what === "fail" ? 1 : 0}); }, ${ms});
`);
  g("add", "-A"); g("commit", "-qm", what);
};
export const builds = () => fs.existsSync(dir + "/builds") ? fs.readFileSync(dir + "/builds", "utf8").trim().split("\n") : [];
export const shown = () => fs.readFileSync(dir + "/h/current/board/dist/index.html", "utf8");
export const sj = () => read(dir + "/h/sync.json");
export const failed = () => { try { return read(dir + "/h/current/.page.failed"); } catch { return null; } };
// HEAVY_MACHINE cleared: the PC suite runs with it set, and the stub board names a laptop build by its absence
export const base = (extra: Record<string, string> = {}) => env({ RINGMASTER_SOURCE: src, PATH: dir + "/bin:" + process.env.PATH, CLAUDE_AT: dir + "/claude-at", HEAVY_MACHINE: "", ...extra });
/** `ringmaster pm`, timed to the moment the stub claude runs. */
export const pm = (extra: Record<string, string> = {}) => {
  const t0 = Date.now();
  const r = spawnSync(BIN, ["pm"], { env: base(extra), encoding: "utf8", timeout: 60_000 });
  return { ...r, launchedMs: Number(fs.readFileSync(dir + "/claude-at", "utf8")) - t0 };
};
export const sync = (extra: Record<string, string> = {}) => spawnSync(BIN, ["sync"], { env: base(extra), encoding: "utf8", timeout: 120_000 });
export const until = async (ok: () => boolean, ms = 60_000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) throw new Error("timed out"); await new Promise(r => setTimeout(r, 200)); } };
/** A PC set up with two slots, through an ssh stub that runs the "remote" command in a fake home (STUB_PC=off: down). */
export const pc = () => {
  const home = dir + "/pchome", locks = dir + "/locks";
  write(home + "/.ringmaster-pc.json", { gpu: "hardware", workers: 6, slots: 2 });
  write(dir + "/ssh", `#!/usr/bin/env bash
G=; while [ $# -gt 0 ]; do case "$1" in -o|-p|-l|-E) shift 2;; -G) G=1; shift;; -*) shift;; *) break;; esac; done
shift
if [ -n "$G" ]; then echo "hostname 10.9.9.9"; exit 0; fi
if [ "$STUB_PC" = off ]; then echo "ssh: connect to host 10.9.9.9 port 22: Connection timed out" >&2; exit 255; fi
cd "${home}" && HOME="${home}" exec bash -c "$*"
`);
  fs.chmodSync(dir + "/ssh", 0o755);
  fs.mkdirSync(locks, { recursive: true });
  return { RINGMASTER_PC: "pc-host", HEAVY_SSH: dir + "/ssh", HEAVY_LOCK_DIR: locks };
};
/** Both PC slots held by other jobs until released. */
export const holdPc = async () => {
  const held = ["heavy-pc", "heavy-pc-1"].map((n, i) => {
    fs.writeFileSync(`${dir}/locks/${n}.who`, `eng${i + 1} suite (pid 1, since 10:00:00)\n`);
    return spawn("flock", [`${dir}/locks/${n}.lock`, "sleep", "120"], { stdio: "ignore", detached: true });
  });
  await new Promise(r => setTimeout(r, 300));
  return () => held.forEach((c) => { try { process.kill(-c.pid!); } catch {} });
};

/** The describe's setup: a harness source cloned from this repo with a stub board, synced once (page one). */
export function pmPcSetup() {
  beforeEach(() => {
    // the PC's checkout installs nothing at its root (the board build installs its own)
    config({ heavy: { install: "true" } });
    src = dir + "/src";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    g("checkout", "-q", "-B", "main", "HEAD");
    write(src + "/board/package.json", { name: "board", private: true, scripts: { build: "node build.cjs" } });
    write(src + "/board/pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n");
    write(dir + "/bin/claude", "#!/bin/sh\nnode -e 'process.stdout.write(String(Date.now()))' > \"$CLAUDE_AT\"\n");
    fs.chmodSync(dir + "/bin/claude", 0o755);
    page("page one");
    expect(sync().status).toBe(0);
    expect(shown()).toBe("page one");
    fs.rmSync(dir + "/builds");
  });
}
