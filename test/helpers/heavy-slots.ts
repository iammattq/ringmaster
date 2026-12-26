// The setup of heavy's "the PC's slot locks, run in bash under a fake home" tests (core/heavy.mjs's slotLockLines),
// shared by test/heavy-slot-locks.test.ts and test/heavy-bench-order-*.test.ts (T335 split heavy.test.ts's describe
// over those files). Call slotLocks() inside the describe: it adds the beforeEach that makes a fresh fake home (each
// file its own mkdtemp) and the afterEach that kills the jobs and removes it; paths() reads that test's home.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect } from "vitest";
import { guardLines, runLines, slotLockLines } from "../../core/heavy.mjs";

export function slotLocks() {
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
  const job = (name: string, o: { kind: string; slots: number; cap?: number; project?: string; closePc?: boolean; tryFor?: number }, tail = "", body = "") =>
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
  const paths = () => ({ home, d });
  return { paths, wait, bash, job, lockFds, ci, started, stop, held, until };
}

/** One round of "a bench queued behind a bench runs before a suite queued after it, every time": heavy.test.ts ran 5
 *  rounds in turn in one test; T335 gave each round its own file (test/heavy-bench-order-<n>.test.ts) and fake home; T1012 kept two. */
export async function benchOrderRound(s: ReturnType<typeof slotLocks>, round: number) {
  const { job, started, stop, until, wait } = s;
  const { home } = s.paths();
    fs.rmSync(home + "/started", { force: true });
    const t = (n: string) => `${n}${round}`;
    // s0 runs; bench A waits for it (holding the gate); bench B queues behind A; then a suite
    const s0 = job(t("s0"), { kind: "suite", slots: 2 });
    await until(() => started().includes(t("s0")));
    const a = job(t("A"), { kind: "bench", slots: 2, closePc: true });
    await until(() => a.err.includes("this bench has the pc next"));
    const b = job(t("B"), { kind: "bench", slots: 2, closePc: true });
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
