#!/usr/bin/env node
// One time (T882, D-pcsweep2): removes a fixed list of old members' folders from the PC's /tmp/ringmaster. A run without
// --go only says what it would do. `ringmaster heavy` never runs this: its own sweep leaves /tmp/ringmaster alone.
//
//   node scripts/pc-old-folders.mjs <list> [--keep <file> --save <folder>] [--go]
//
// <list>: a line `# listed <ISO time>`, then one folder or file a line, <project>/<member>/<entry> (a size and a tab may
// come first). Only what the list names goes, never by age; one written since the list was made, a link, or one a process
// uses stays, as does one that can't be looked through. --keep names entries of the list worth keeping: each is copied to
// <folder> here (not under /tmp, links followed), every entry's type, every link's target and every file's checksum are
// compared, and only then does the PC's copy go. A keep that doesn't match stops the run with
// nothing removed.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CONFIG, MACHINE } from "../core/paths.mjs";

const fail = (why) => { console.error("pc-old-folders: " + why); process.exit(1); };
const args = process.argv.slice(2), go = args.includes("--go");
// an option with its value missing, or anything not known here, stops the run: a cut-off --keep must not delete what it names
const known = args.filter((a, i) => (i === 0 && !a.startsWith("-")) || a === "--go" || (["--keep", "--save"].includes(a) && args.indexOf(a) === i && args[i + 1] && !args[i + 1].startsWith("-")) || (i > 1 && ["--keep", "--save"].includes(args[i - 1])));
if (known.length !== args.length) fail(`not understood: ${args.filter((a) => !known.includes(a)).join(" ")}`);
const opt = (k) => { const i = args.indexOf(k); return i < 0 ? "" : args[i + 1]; };
const list = args[0]?.startsWith("--") ? "" : args[0], keepFile = opt("--keep"), save = opt("--save") && path.resolve(opt("--save"));
if (!list) fail("usage: node scripts/pc-old-folders.mjs <list> [--keep <file> --save <folder>] [--go]");
if (Boolean(keepFile) !== Boolean(save)) fail("--keep and --save go together");
const tmp = process.env.HEAVY_TMP || "/tmp"; // HEAVY_TMP: the tests' stand-in
/** A path with every link in it followed, as far as it exists. */
const real = (p) => { try { return fs.realpathSync(p); } catch { const up = path.dirname(p); return up === p ? p : path.join(real(up), path.basename(p)); } };
if (save && [tmp, ...(process.env.VITEST ? [] : ["/tmp", os.tmpdir()])].some((t) => [save, real(save)].some((s) => [t, real(t)].some((x) => (s + "/").startsWith(x + "/"))))) fail("--save must be outside /tmp");

const read = (f) => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#")).map((l) => {
  const p = l.split("\t").at(-1), parts = p.split("/");
  if (parts.length !== 3 || parts.some((x) => !x || x === "." || x === "..")) fail(`${f}: not <project>/<member>/<entry>: ${l}`);
  return p;
});
const since = Date.parse(/^# listed (\S+)$/m.exec(fs.readFileSync(list, "utf8"))?.[1] ?? "");
if (!since) fail(`${list} has no "# listed <ISO time>" line`);
const all = [...new Set(read(list))], keep = keepFile ? read(keepFile) : [];
const stray = keep.filter((k) => !all.includes(k));
if (stray.length) fail(`not on the list: ${stray.join(", ")}`);

const pc = process.env.RINGMASTER_PC || CONFIG.heavy?.pc || MACHINE.pc, ssh = process.env.HEAVY_SSH || "ssh", root = tmp + "/ringmaster";
if (!pc) fail("no PC in the machine config");
if (process.env.VITEST && real(tmp) === real("/tmp")) fail("a test without a temp folder of its own");
const quote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
/** A bash script on the PC, in `root` (a real folder of this user's, right in the real /tmp), its input the paths, NUL-ended. */
const there = (script, paths) => {
  const r = spawnSync(ssh, ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", pc, "bash -c " + quote(`set -u; t=$(cd ${quote(tmp)} && pwd -P) && [ ! -L ${quote(root)} ] && [ -O ${quote(root)} ] && cd ${quote(root)} && [ "$(pwd -P)" = "$t/ringmaster" ] || { echo "${root} isn't a real folder of this user's" >&2; exit 1; }\n${script}`)], { input: paths.map((p) => p + "\0").join(""), encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) fail(`the PC: ${r.stderr.trim() || "exit " + r.status}`);
  return r.stdout;
};
/** Each path's state there, a line each: `<state> <MB> <path>`; with `rm`, an "ok" one goes at once and reads "gone". */
const states = (paths, rm = false) => there(`
nl=$'\\n'; me=$(id -un) || exit 1; used="$nl$(find /proc/[0-9]*/cwd /proc/[0-9]*/fd -maxdepth 1 -type l -printf '%l\\n' 2>/dev/null)$nl"; here=$(pwd -P)
# this very shell isn't on the list: nothing is known to be unused
[[ "$used" == *"$nl$here$nl"* ]] || { echo "can't see what its processes use" >&2; exit 1; }
while IFS= read -r -d '' p; do
  s=ok; mb=0; d=$p
  while [ "$d" != "\${d%/*}" ]; do d=\${d%/*}; [ ! -L "$d" ] || s=link; done
  if [ "$s" = link ] || [ -L "$p" ]; then s=link
  elif [ ! -e "$p" ]; then s=missing
  elif ! theirs=$(find "$p" ! -user "$me" -print -quit) || ! new=$(find "$p" -newermt "@${Math.floor(since / 1000)}" -print -quit); then s=unread
  elif [ -n "$theirs" ]; then s=notours
  elif [ -n "$new" ]; then s=written
  elif [[ "$used" == *"$nl$here/$p"[/$nl]* ]]; then s=used
  else mb=$(du -sm -- "$p" | cut -f1); ${rm ? 'rm -rf -- "$p" && s=gone || s=failed' : ":"}; fi
  printf '%s %s %s\\n' "$s" "$mb" "$p"
done`, paths).split("\n").filter(Boolean).map((l) => { const [, state, mb, p] = /^(\S+) (\d+) (.*)$/.exec(l) ?? fail(`the PC said: ${l}`); return { state, mb: Number(mb), p }; });
const say = (rows, what) => { for (const s of [...new Set(rows.map((r) => r.state))]) { const of = rows.filter((r) => r.state === s); console.log(`${what} ${s}: ${of.length}, ${of.reduce((n, r) => n + r.mb, 0)} MB${s === "ok" || s === "gone" || of.length > 20 ? "" : " (" + of.map((r) => r.p).join(", ") + ")"}`); } };

const rest = all.filter((p) => !keep.includes(p));
if (!go) {
  say(states(rest), "to remove,"); if (keep.length) say(states(keep), "to copy here first,");
  console.log("Nothing was copied or removed. --go does it.");
} else {
  if (keep.length) {
    // every entry's type and link target, then every file's checksum; the same script on both sides
    const SUMS = `set -o pipefail; P=(); while IFS= read -r -d '' p; do P+=("./$p"); done
find "\${P[@]}" -printf '%y %p -> %l\\n' | LC_ALL=C sort || exit 1
find "\${P[@]}" -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum -- || exit 1`;
    const lost = states(keep).filter((r) => r.state !== "ok");
    if (lost.length) fail(`these to keep aren't as they were listed, so nothing was removed: ${lost.map((r) => `${r.p} (${r.state})`).join(", ")}`);
    fs.mkdirSync(save, { recursive: true });
    const at = fs.mkdtempSync(path.join(os.tmpdir(), "pc-old-folders-")), files = at + "/keep";
    fs.writeFileSync(files, keep.map((p) => p + "\0").join(""));
    const c = spawnSync(process.env.HEAVY_RSYNC || "rsync", ["-a", "-r", "--checksum", "--from0", "--files-from=" + files, "-e", ssh + " -o BatchMode=yes", `${pc}:${root}/`, save + "/"], { stdio: "inherit" });
    if (c.status !== 0) fail("the folders to keep couldn't be copied, so nothing was removed");
    const mine = spawnSync("bash", ["-c", SUMS], { cwd: save, input: fs.readFileSync(files), encoding: "utf8", maxBuffer: 1 << 28 }), theirs = there(SUMS, keep);
    fs.rmSync(at, { recursive: true });
    if (mine.status !== 0 || !theirs || mine.stdout !== theirs) fail(`the copies in ${save} don't match the PC's, so nothing was removed`);
    const sums = theirs.split("\n").filter((l) => /^\\?[0-9a-f]{64} /.test(l));
    fs.rmSync(path.join(save, "SHA256SUMS"), { force: true }); // a link there goes, not what it leads to
    fs.writeFileSync(path.join(save, "SHA256SUMS"), sums.map((l) => l + "\n").join(""), { flag: "wx" });
    console.log(`copied and checked: ${sums.length} files in ${save}`);
  }
  const rows = states([...keep, ...rest], true);
  say(rows, "the PC,");
  process.exitCode = rows.some((r) => r.state === "failed") ? 1 : 0;
}
