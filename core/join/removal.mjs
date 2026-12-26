// Removing a computer that was added (T989), after Remove was pressed (letGo, approved.mjs): studio stops the jobs there,
// then tries to get in, once a minute, until it can't. Only then is the computer removed, and what is kept about it cleared.
//   "Can't get in" means that this very computer answers and refuses studio's own key. One that is off, slow or out of reach
// has refused nothing: it can still hold the projects' logins, so it stays "removing". And it takes two refusals in a row,
// a minute apart: a server that is starting again, or a computer that is starting up, refuses for a moment too.
//   Nothing here sees that computer's disk. What its undo deleted, only the undo says, in the terminal there.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { stopJobsOn } from "../heavy.mjs";
import { read as machine } from "../machine.mjs";
import { tailscaleArgs } from "../phone.mjs";
import { readJson, writeState } from "../queue-lib.mjs";
import { forget, leaving, noteLeaving } from "./approved.mjs";
import { computersDir, whois } from "./ask.mjs";
import { PORT } from "./jobs.mjs";

const TRY_MS = 60_000, APART_MS = 50_000, KEEP_MS = 60 * 60_000;
// two refusals further apart than this many tries aren't in a row: the board was off or asleep, and the computer may just be starting
const ROW = 5;
// an SSH server shuts out an address that fails to log in several times within seconds, which would look like no answer
const BETWEEN_MS = 6000;

/** studio's own key for jobs. */
const jobsKey = () => path.join(os.homedir(), ".ssh", "ringmaster_jobs");

/** What one login's try says: "in", "refused" (with `closed` when nothing listens there any more), "key" when studio's own
 *  key is what failed, or "off" for anything else that proves nothing. "Permission denied" alone isn't a refusal of studio's
 *  key: ssh says so too when it never showed that key (a broken file), and when the server took it but ssh then couldn't
 *  sign with it (a passphrase, or a file others can read). */
export function readTry({ status, stderr = "" }, key = jobsKey()) {
  if (status !== null && status !== 255) return { state: "in" };
  if (/^ssh: connect to host \S+ port \d+: Connection refused/m.test(stderr)) return { state: "refused", closed: true };
  if (!/^\S+@\S+: Permission denied \(/m.test(stderr)) return { state: "off" };
  const offered = stderr.split("\n").some((l) => l.startsWith(`debug1: Offering public key: ${key} `));
  return offered && !/^debug1: Server accepts key: /m.test(stderr) ? { state: "refused", closed: false } : { state: "key" };
}

const run = (cmd, args, timeout) => new Promise((done) => {
  const child = execFile(cmd, args, { encoding: "utf8", timeout, maxBuffer: 1 << 20, killSignal: "SIGKILL" }, (e, _out, stderr) => done({ status: e ? (typeof e.code === "number" ? e.code : null) : 0, stderr }));
  child.stdin?.end();
});

/** ssh as studio's jobs use it, but to whatever server answers there: it is asked for its answer, and sent nothing. */
const tryArgs = (login, address) => ["-v", "-F", "none", "-T", "-i", jobsKey(), "-p", String(PORT),
  ...["IdentitiesOnly=yes", "PreferredAuthentications=publickey", "StrictHostKeyChecking=no", "UserKnownHostsFile=/dev/null", "GlobalKnownHostsFile=/dev/null", "UpdateHostKeys=no", "BatchMode=yes", "ConnectTimeout=5",
    "ClearAllForwardings=yes", "ForwardAgent=no", "ForwardX11=no", "ControlMaster=no", "ControlPath=none"].flatMap((v) => ["-o", v]), `${login}@${address}`, "true"];

/** Whether studio can still get in to a computer being removed: { state, closed? }, as readTry's. Every project's login
 *  must be refused, and then Tailscale must say that it is this computer that answers at that address now. */
export async function tryIn(id, { address, logins }, { ssh = process.env.HEAVY_SSH || "ssh", cfg = machine().tailscale, between = BETWEEN_MS } = {}) {
  if (!address || !logins.length) return { state: "off" };
  if (!fs.existsSync(jobsKey())) return { state: "key" }; // ssh would offer this person's own keys instead
  let closed = false;
  for (const [i, login] of logins.entries()) {
    if (i) await pause(between);
    const got = readTry(await run(ssh, tryArgs(login, address), 20_000));
    if (got.state !== "refused") return got;
    closed = got.closed;
    if (closed) break; // no server, so no login
  }
  const who = await whois(address, { cfg }), ping = tailscaleArgs(cfg, "ping", "--until-direct=false", "-c", "1", "--timeout", "5s", address);
  return who?.node === id && (await run(ping.cmd, ping.args, 10_000)).status === 0 ? { state: "refused", closed } : { state: "off" };
}

/** Clears what is kept about a computer, and nothing of another's. Its approval too: one can still be in the file, when the
 *  board stopped as Remove was pressed or an old file was put back, and would count again. The removing record goes last, so
 *  a clearing that stopped halfway is done again. */
export function clear(id, at, dir = computersDir()) {
  if (leaving(dir)[id]?.at !== at) return false;
  forget(id, dir);
  for (const f of ["settings.json", "trials.json", "checks.json"]) {
    const all = readJson(path.join(dir, f), {});
    if (!all || typeof all !== "object" || !Object.hasOwn(all, id)) continue;
    delete all[id];
    writeState(dir, f, all, { mode: 0o600, dirMode: 0o700 });
  }
  for (const f of fs.readdirSync(dir)) if (f === `known-${id}` || f.startsWith(`known-${id}.`)) fs.rmSync(path.join(dir, f), { force: true });
  return noteLeaving(id, at, null, dir);
}

/**
 * The board's removals: each computer being removed is tried at once, then every minute, for as long as the board runs.
 * `gone` lists those removed within the hour, for Settings: { id, name, at, answers, bare? }, `answers` when a server still
 * answered there (its undo may not have run, though studio's key opens nothing), `bare` as in types.d.ts.
 */
export function removals({ dir = computersDir(), attempt = tryIn, stopJobs = stopJobsOn, now = Date.now, every = TRY_MS, apart = APART_MS } = {}) {
  const under = new Map(), gone = new Map();
  let timer = null, closed = false;
  async function once(id, r) {
    stopJobs(id); // again each time: a job can have been on its way there when Remove was pressed
    const got = await attempt(id, r), t = now();
    if (closed) return;
    const last = { at: new Date(t).toISOString(), state: got.state }, was = leaving(dir)[id];
    if (was?.at !== r.at) return; // approved again meanwhile
    const row = was.last?.state === "refused" && t - Date.parse(was.last.at) < ROW * every;
    const since = got.state === "refused" ? (row && was.last.since) || t : 0;
    if (!since || t - since < apart) return void noteLeaving(id, r.at, { last: { ...last, ...(since && { since }) } }, dir);
    if (!clear(id, r.at, dir)) return;
    gone.set(id, { id, name: r.name, at: last.at, answers: !got.closed, ...(r.system !== "Linux" && { bare: true }) });
    console.error(`board: ${r.name} was removed: ${got.closed ? "nothing answers on its port for jobs" : "it refuses this computer’s key"}`);
  }
  const go = (id) => {
    const r = leaving(dir)[id];
    if (closed || !r || under.get(id) === r.at) return;
    under.set(id, r.at);
    once(id, r).catch((e) => console.error(`board: trying to get in to ${r.name} failed: ${e.message}`)).finally(() => { if (under.get(id) === r.at) under.delete(id); });
  };
  const all = () => { for (const id of Object.keys(leaving(dir))) go(id); };
  return {
    /** Tries every computer being removed now and each minute from here on. */
    start() { if (timer || closed) return; all(); timer = setInterval(all, every); timer.unref?.(); },
    go,
    gone: () => [...gone.values()].filter((g) => now() - Date.parse(g.at) < KEEP_MS || !gone.delete(g.id)),
    close() { closed = true; clearInterval(timer); },
  };
}
