// A job on a computer that was added (T988), from this computer's side. core/heavy.mjs runs it; what decides whether it may
// go there, what is sent and what is taken back is here.
//   A computer that was added is trusted with the projects picked for it and nothing else. So before each job: the project
// must be one the designer's key signed for that computer (mayRun), its SSH server must hold the key signed with it, and
// `ringmaster-computer check` there must name that same approval and find the login's limits in place. Only the files of
// the version being tested go there, never the Git history: there they are one commit of a repo made on the spot. What
// comes back is files, read here as nothing but a name, a size and that many bytes: a link, a device or a program's
// rights can't be said in it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { INSTALL, JOB_START_MARK, KEEPALIVE, guardLines, runLines } from "../heavy.mjs";
import { bareRepo } from "../knowledge.mjs";
import { place } from "../press-sign.mjs";
import { readJson, writeState } from "../queue-lib.mjs";
import { gitIn } from "../tree-git.mjs";
import { leaving, mayRun } from "./approved.mjs";
import { computersDir } from "./ask.mjs";
import { loginFor } from "./computer.mjs";

const q = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
const SCRIPT = "/etc/ringmaster/computer/ringmaster-computer";
/** Where an added computer's own SSH server for jobs listens. */
export const PORT = 2222;
const save = (dir, name, v) => writeState(dir, name, v, { mode: 0o600, dirMode: 0o700 });
const record = (dir, file) => { const v = readJson(path.join(dir, file), {}); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; };

/** The kinds of job an added computer can take. A run of the same test again, and one with no kind, count as tests. */
export const PLACES = ["suite", "build", "capture"];
const placeOf = (kind) => (!kind || kind === "repeat" || kind === "files" ? "suite" : kind);

/** What a computer's last trial found (core/join/trial.mjs): { at, threads, memory, kinds: { suite: { ok, why? }, … } }. */
export const trialOf = (id, dir = computersDir()) => record(dir, "trials.json")[id] ?? null;
/** The most of one kind at once, whatever the computer. */
export const MOST = 8;
/** How many jobs of each kind the designer wants at once on a computer, 0 for a kind that is off; null before its trial. */
export function wantedOf(id, dir = computersDir()) {
  const k = record(dir, "settings.json")[id]?.kinds;
  return k ? Object.fromEntries(PLACES.map((p) => [p, Math.max(0, Math.min(MOST, Math.floor(Number(k[p]) || 0)))])) : null;
}
/** How many it takes: what is wanted, and none of a kind its last trial couldn't run. */
export function kindsOf(id, dir = computersDir()) {
  const k = wantedOf(id, dir), t = trialOf(id, dir)?.kinds;
  return k && Object.fromEntries(PLACES.map((p) => [p, t?.[p]?.ok === false ? 0 : k[p]]));
}
/** What a computer starts with (T976): a test run takes about 10 threads, a build 12, a browser 8, and each 8 GB. */
export const startWith = ({ threads, memory }) => Object.fromEntries(Object.entries({ suite: 10, build: 12, capture: 8 }).map(([p, each]) => [p, Math.max(1, Math.min(MOST, Math.floor(threads / each), Math.floor(memory / 8)))]));
/** The most at once of all kinds together: a third of its threads, and never under one of each kind. */
export const mostAtOnce = (threads) => Math.max(PLACES.length, Math.floor(threads / 3));
/** Saves how many the designer wants: "" or why not. */
export function saveKinds(id, kinds, dir = computersDir()) {
  const t = trialOf(id, dir);
  if (!t) return "It hasn’t had its trial yet";
  if (!PLACES.every((p) => Number.isInteger(kinds?.[p]) && kinds[p] >= 0 && kinds[p] <= MOST)) return "That isn’t a number of jobs";
  const most = mostAtOnce(t.threads), all = PLACES.reduce((n, p) => n + (t.kinds[p]?.ok ? kinds[p] : 0), 0);
  if (all > most) return `It can run ${most} jobs at once, all kinds together`;
  save(dir, "settings.json", { ...record(dir, "settings.json"), [id]: { kinds: Object.fromEntries(PLACES.map((p) => [p, kinds[p]])) } });
  return "";
}
/** Keeps a trial's findings, and what the computer starts with when nothing was set for it yet, or when that is more than
 *  it can run by these findings (a kind that works again, fewer threads). */
export function saveTrial(id, found, dir = computersDir()) {
  save(dir, "trials.json", { ...record(dir, "trials.json"), [id]: found });
  const now = kindsOf(id, dir);
  if (!now || PLACES.reduce((n, p) => n + now[p], 0) > mostAtOnce(found.threads)) save(dir, "settings.json", { ...record(dir, "settings.json"), [id]: { kinds: startWith(found) } });
}
/** The last check of a computer: { at, state: "ok" | "off" | "failed", why }. */
export const lastCheck = (id, dir = computersDir()) => record(dir, "checks.json")[id] ?? null;

/** How studio reaches a login there: its own key and nothing of this person's SSH settings, only the server key that was
 *  signed, and no way back in. */
export function sshArgs(computer, login, dir = computersDir()) {
  if (!/^\w+$/.test(computer.id)) throw new Error("a computer’s Tailscale id isn’t one");
  const known = path.join(dir, `known-${computer.id}`), line = `[${computer.address}]:${PORT} ${computer.hostKey}\n`;
  let has = ""; try { has = fs.readFileSync(known, "utf8"); } catch {}
  if (has !== line) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const next = `${known}.${process.pid}`; fs.writeFileSync(next, line, { mode: 0o600 }); fs.renameSync(next, known); }
  const o = ["IdentitiesOnly=yes", "PreferredAuthentications=publickey", "StrictHostKeyChecking=yes", `UserKnownHostsFile="${known}"`, "GlobalKnownHostsFile=/dev/null", "HostKeyAlgorithms=ssh-ed25519", "UpdateHostKeys=no",
    "BatchMode=yes", "ConnectTimeout=5", "ClearAllForwardings=yes", "ForwardAgent=no", "ForwardX11=no", "ControlMaster=no", "ControlPath=none"];
  return ["-F", "none", "-T", "-i", path.join(os.homedir(), ".ssh", "ringmaster_jobs"), "-p", String(PORT), ...o.flatMap((v) => ["-o", v]), ...KEEPALIVE, `${login}@${computer.address}`];
}

// join.sh's `found` has its own words for whoever sets the computer up
const FOUND = {
  "no rights": "a project’s login has more rights than its own there", "no home": "a project’s login can open someone’s home folder there",
  "no tailscale": "a project’s login can use its Tailscale", "no firewall": "its firewall rules are gone, so a job could reach your other devices",
};
/** What a check's answer means: { state, why }. `off` is a computer that isn't there, `failed` one that isn't as approved. */
export function readCheck({ status, stdout = "", stderr = "" }, approval) {
  const failed = (why) => ({ state: "failed", why });
  if (/Host key verification failed|HOST IDENTIFICATION HAS CHANGED/.test(stderr)) return failed("its SSH server isn’t the one you approved");
  if (/Permission denied/.test(stderr)) return failed("it no longer lets this computer in");
  const [first = "", last = "", ...more] = String(stdout).trim().split("\n");
  if (!first.startsWith("approval ")) return status === 255 || status === null ? { state: "off", why: "it doesn’t answer" } : failed("it couldn’t be checked");
  if (first !== `approval ${approval}`) return failed("it was set up with another approval than your newest");
  if (status === 0 && last === "ok" && !more.length) return { state: "ok", why: "" };
  return failed(FOUND[last] ?? "it couldn’t be checked");
}

/** Asks a computer, as this project's login there, and keeps the answer for Settings. */
export function check(computer, login, { dir = computersDir(), ssh = process.env.HEAVY_SSH || "ssh", now = Date.now() } = {}) {
  const r = spawnSync(ssh, [...sshArgs(computer, login, dir), `bash ${SCRIPT} check studio`], { encoding: "utf8", timeout: 40_000, maxBuffer: 64 << 10, stdio: ["ignore", "pipe", "pipe"] });
  return keepCheck(computer.id, readCheck(r, computer.approval), { dir, now });
}
export function keepCheck(id, got, { dir = computersDir(), now = Date.now() } = {}) {
  save(dir, "checks.json", { ...record(dir, "checks.json"), [id]: { at: new Date(now).toISOString(), ...got } });
  return got;
}

/**
 * Why a job may not go to `computer`, or "". Every job asks, right before anything is sent. The signature comes first: a
 * computer it doesn't name this project for is never even connected to.
 */
export function refusal(computer, { project, kind, keys, dir = computersDir(), look = check }) {
  const removed = () => (Object.hasOwn(leaving(dir), computer.id) ? `${computer.name} is being removed` : "");
  if (removed()) return removed();
  if (!mayRun(computer.id, project.root, keys, dir)) return `you didn’t pick ${project.name} for ${computer.name}`;
  if (computer.system !== "Linux") return `${computer.name} runs ${computer.system || "a system nobody named"}, and jobs go only to an added computer with Linux`;
  const why = noPlace(computer, kind, dir);
  if (why) return why;
  const got = look(computer, loginFor(project), { dir });
  // again: Remove can have been pressed while it answered
  return removed() || (got.state === "ok" ? "" : `${computer.name}: ${got.why}`);
}
/** Why a computer has no place for a kind of job, or "". */
export function noPlace(computer, kind, dir = computersDir()) {
  if (kind === "bench") return "benchmarks don’t run on an added computer: their numbers belong to the PC";
  if (kind === "ios") return "iOS builds don’t run on an added computer";
  const kinds = kindsOf(computer.id, dir);
  if (!kinds) return `${computer.name} hasn’t had its trial yet`;
  return kinds[placeOf(kind)] ? "" : `${computer.name} takes no ${{ suite: "tests", build: "builds", capture: "captures" }[placeOf(kind)] ?? "such jobs"} (Settings, Computers)`;
}
export const placesFor = (computer, kind, dir) => kindsOf(computer.id, dir)?.[placeOf(kind)] ?? 0;
/** The name its places' lock files start with here: a kind's places are its own. */
export const lockName = (computer, kind) => `heavy-${computer.id}-${placeOf(kind)}`;
/** The job's folder there: one for each place, so two jobs never share one. */
export const slotName = (kind, slot) => `${placeOf(kind)}-${slot}`;

/** What a folder has in it, at any depth, that files from another computer never lie beside, or "": a repo or installed
 *  packages. Links aren't followed: nothing is written through one (land). */
function holdsRepo(dir) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return e.code === "ENOENT" ? "" : `can’t be looked into: ${e.message}`; }
  const names = new Set(list.map((f) => f.name));
  if (names.has(".git") || names.has("node_modules") || (names.has("HEAD") && (names.has("objects") || names.has("commondir")))) return "holds a project’s own files";
  for (const f of list) if (f.isDirectory()) { const why = holdsRepo(path.join(dir, f.name)); if (why) return why; }
  return "";
}

/** Copies the files that came back from `from` into `to`, and never through a link that lies there: it could lead into a repo.
 *  A file there before is replaced, not written into: it can be a hard link to one elsewhere. */
export function land(from, to) {
  const files = fs.readdirSync(from, { recursive: true }).map((rel) => [rel, fs.lstatSync(path.join(to, rel), { throwIfNoEntry: false })]);
  const link = files.find(([, s]) => s?.isSymbolicLink());
  if (link) throw new Error(`${link[0]} is a link in that folder`);
  for (const [rel, s] of files) if (s?.isFile()) fs.rmSync(path.join(to, rel));
  fs.cpSync(from, to, { recursive: true });
}

/** Why files can't come back to `out`, or "". They come from a computer that isn't trusted with it: never into a folder
 *  that holds a repo's files, tracked or new, whichever checkout it is in (ignored ones are fine: past results are, and a
 *  build's own `dist`), nor one with a repo or installed packages anywhere below it or in a folder of those, nor one that
 *  holds this checkout or this person's home. What came back before may be lying there: git runs nothing its settings
 *  name, and not at all in a bare repo. A folder git can't answer for is refused, unless it is in no repo. */
export function outProblem(top, out) {
  const folder = (p) => { try { if (fs.statSync(p).isDirectory()) return p; } catch {} return folder(path.dirname(p)); };
  const real = (p) => { try { return fs.realpathSync(p); } catch { const up = path.dirname(p); return up === p ? p : path.join(real(up), path.basename(p)); } };
  const o = real(path.resolve(out)), t = real(top), holds = (a, b) => a === b || b.startsWith(a === "/" ? a : a + "/");
  if (holds(o, t) || holds(o, real(os.homedir()))) return `--out ${out} holds more than this job’s files`;
  if (o.split("/").some((p) => p === ".git" || p === "node_modules")) return `--out ${out} holds a project’s own files`;
  const at = folder(o);
  try { if (bareRepo(at)) return `--out ${out} is in a bare Git repo`; } catch (e) { return `--out ${out} can’t be looked into: ${e.message}`; }
  const below = holdsRepo(o);
  if (below) return `--out ${out} ${below}`;
  const { status, stdout, stderr } = gitIn(at, "ls-files", "--cached", "--others", "--exclude-standard", "--", o);
  if (stdout?.trim()) return `--out ${out} holds a project’s own files`;
  // "(or any": git's words for no repo at all, not for one it can't open
  return status === 0 || /^fatal: not a git repository \(or any/m.test(stderr ?? "") ? "" : `--out ${out}: Git can’t say whether it holds a project’s own files`;
}

/** Takes the tree in on its stdin. */
export const intoLines = (token) => `umask 022; in="$HOME/home/.in-${token}"; mkdir "$in" && tar -xf - --no-same-owner -C "$in" && cat >/dev/null || { rm -rf "$in"; exit 1; }`;

/** Exit codes of a job that ended before its command: why nothing ran. */
export const NOT_STARTED = { 91: "this place’s last job there is still stopping", 92: "its files couldn’t be made a Git repo there", 93: "the project’s dependencies couldn’t be installed there" };

/** The files there as one commit of a repo of their own: a project's tests and scripts ask git what its files are. No
 *  settings of that computer's and no hooks; nothing of the real repo but the files is in it. */
const REPO = 'export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1; git init -q --template= -b run && git add -A -f && git -c user.name=ringmaster -c user.email=ringmaster@localhost -c core.hooksPath=/dev/null -c commit.gpgSign=false -c gc.auto=0 -c maintenance.auto=false commit -q --no-verify --allow-empty -m "The version being tested"';

/** `local` as a command can name it: whole, or from the home folder. From where a path starts to where a word or a path
 *  part ends, so neither `/x/a/out` nor `/a/out-2` is read as `/a/out`. */
function named(local) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), rel = path.relative(os.homedir(), local);
  const inHome = rel && !rel.startsWith("..") && !path.isAbsolute(rel), start = "(?:(?<![^\\s\"'`;&|<>(){$:,=@\\\\\\[])|(?<=file://|:[-+]|(?:^|\\s)-\\w))";
  const home = inHome ? `|(?:(?<![^\\s=:;|&(<>])|(?<=:[-+]))~/${esc(rel)}|${start}(?:\\$HOME|\\$\\{HOME\\})/${esc(rel)}` : "";
  return new RegExp(`(?:${start}${esc(local)}${home})(?=$|[\\s/"'\`;&|<>(){}$:,=\\\\\\]])`);
}

/**
 * The job there: the uploaded files in the place's own folder, the dependencies, then the command, both tied to its ssh
 * and stopped at its end like a PC job (guardLines, runLines). The folder goes when the job ends, however it does; only
 * when files are asked for and the command ran to its end is it kept, until they are fetched (backLines). `out` is
 * where they are in that folder; `local`, the same place here, is read as that one in the command and in CAPDIR.
 */
export function jobScript({ slot, cmd, env = {}, cwdRel = "", out = "", local = "", limit = 0, token, install = "" }) {
  const at = local && named(local);
  const there = (s) => (at ? String(s).split(at) : [s]).map(q).join('"$HEAVY_OUT"');
  const say = (s) => `echo ${q("ringmaster heavy: " + s)} >&2`;
  return [
    "set -e; umask 022",
    ...guardLines(),
    `top=$HOME; in="$top/home/.in-${token}"; w="$top/home/${slot}"; t=; own=`,
    `droptmp() { local d; for d in "$in" "$t" "$own"; do [ -z "$d" ] || rm -rf -- "$d" 2>/dev/null || { chmod -R u+rwX "$d"; rm -rf -- "$d"; } 2>/dev/null || :; done; }`,
    ...(out ? ["endjob() { own=; }"] : []),
    // this place's last job, when its link dropped, can still be stopping: its folder isn't this one's to remove yet
    `exec {held}>>"$w.lock"; flock -w 60 "$held" || exit 91; locks=" $held"; own="$w"`,
    'find "$top/home" -mindepth 1 -maxdepth 1 -name ".in-*" -mmin +120 -exec rm -rf {} + || :',
    'chmod -R u+rwX "$w" 2>/dev/null || :; rm -rf -- "$w"; mkdir "$w" "$w/out"; mv "$in" "$w/tree"; t=$(mktemp -d "$top/tmp/j-XXXXXX")',
    'export HOME="$top/home" TMPDIR="$t" HEAVY_MACHINE=added HEAVY_OUT="$w/"' + q(out || "out") + '; cd "$w/tree"; mkdir -p "$HEAVY_OUT"',
    `( ${REPO} ) </dev/null >&2 || exit 92`,
    // a test that commits needs a name: the login's own file, which a repo's settings, another HOME or GIT_* variables override. What an earlier job left in its place goes first, a folder or a link too
    `${gone('"$HOME/.gitconfig"')}; printf '[user]\\n\\tname = ringmaster\\n\\temail = ringmaster@localhost\\n' > "$t/gitconfig"; mv -fT "$t/gitconfig" "$HOME/.gitconfig"`,
    `n=$(nproc); export TEST_WORKERS=$(( n < 10 ? n : 10 ))`,
    `${say("installing the dependencies")}; ( for n in $locks $hin; do eval "exec $n>&-"; done; export RINGMASTER_HEAVY_TAG="$tag"; exec setsid timeout -k 10 1200 bash -c ${q(install || INSTALL)} ) </dev/null >&2 & job=$!; wait "$job" || exit 93; stopjob`,
    `cd ${q("./" + cwdRel)}`,
    ...Object.entries(env).map(([k, v]) => `export ${k}=${there(v)}`),
    `echo ${q(`${JOB_START_MARK} ${token}`)} >&2`,
    ...runLines(at && cmd.some((c) => at.test(c)) ? ["bash", "-c", "exec " + cmd.map(there).join(" ")] : cmd, limit, token),
  ].join("\n");
}

const gone = (d) => `rm -rf -- ${d} 2>/dev/null || { chmod -R u+rwX ${d}; rm -rf -- ${d}; } 2>/dev/null || :`;
/** Removes what a job left there: one that never started, or whose files aren't fetched. One still stopping removes its own. */
export const dropLines = (slot, token) => `w="$HOME/home/"${q(slot)}; ${gone(`"$HOME/home/.in-${token}"`)}; exec {held}>>"$w.lock"; flock -w 10 "$held" || exit 0; ${gone('"$w"')}`;

/** Sends the files of a job's folder, each as `<bytes> <name>`, a zero byte and its bytes, then `end`. The job's
 *  folder goes then, and when they couldn't be sent, all under the place's lock: after a dead link this can end late, and
 *  the folder of the place's next job isn't its to remove. */
export const backLines = (slot, out) => `w="$HOME/home/"${q(slot)}; exec {held}>>"$w.lock"; flock -w 10 "$held" || exit 1; trap 'cd /; ${gone('"$w"')}' EXIT; trap 'exit 1' PIPE HUP TERM; cd "$w/"${q(out)} && find . -type f -printf '%s %P\\0' -exec cat {} \\; && printf 'end\\0'`;

/** The most a job may send back: its files, how many, and what it prints. */
export const BACK = { bytes: 1 << 30, files: 5000, printed: 64 << 20 };
/** Reads backLines' answer into `dir`, a new empty folder: { files, dropped }. Throws when it isn't that, or is more than
 *  a job may send. Dropped: a name that starts with a dot, so none leads out of the folder or is settings a program here reads;
 *  and a file called HEAD, which every Git repo needs, so no files sent, in one job or over several, make a folder one
 *  whose settings name a command for git to run. */
export async function takeBack(stream, dir, { bytes = BACK.bytes, files = BACK.files } = {}) {
  let head = Buffer.alloc(0), left = 0, fd = null, total = 0, ended = false;
  const got = { files: 0, dropped: 0 };
  const plain = (name) => Buffer.byteLength(name) < 1024 && name.split("/").every((p) => p && !p.startsWith(".") && Buffer.byteLength(p) < 256) && !/[\u0000-\u001f\u007f\ufffd]|\p{Default_Ignorable_Code_Point}/u.test(name) && !/(^|\/)head$/i.test(name);
  const close = () => { if (fd !== null) fs.closeSync(fd); fd = null; };
  try {
    for await (let b of stream) {
      while (b.length) {
        if (ended) throw new Error("it sent more after its last file");
        if (left) {
          const part = b.subarray(0, left); b = b.subarray(part.length); left -= part.length;
          if (fd !== null) fs.writeSync(fd, part);
          if (!left) close();
          continue;
        }
        const z = b.indexOf(0), part = z < 0 ? b : b.subarray(0, z);
        if (head.length + part.length > 8192) throw new Error("what it sent isn’t files");
        head = Buffer.concat([head, part]); b = z < 0 ? b.subarray(b.length) : b.subarray(z + 1);
        if (z < 0) continue;
        const text = head.toString("utf8"); head = Buffer.alloc(0);
        if (text === "end") { ended = true; continue; }
        const [, size, name] = /^(\d{1,15}) (.+)$/s.exec(text) ?? [];
        if (!name) throw new Error("what it sent isn’t files");
        left = Number(size); total += left;
        if (total > bytes) throw new Error(`its files are over ${Math.round(bytes / (1 << 20))} MB`);
        if (got.files + got.dropped >= files) throw new Error(`it sent more than ${files} files`);
        if (!plain(name)) { got.dropped++; continue; }
        const to = path.join(dir, name);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fd = fs.openSync(to, "wx", 0o644); got.files++;
        if (!left) close();
      }
    }
  } finally { close(); }
  if (!ended) throw new Error("it stopped before its last file");
  return got;
}
