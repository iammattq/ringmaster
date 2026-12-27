// T269: the laptop's scripts run on macOS (bash 3.2, BSD tools) as on Linux. core/swap.mjs (mv -T and --exchange) and
// core/detach.mjs (setsid -f) in node, and a guard that keeps the GNU and bash 4 constructs the scripts dropped from
// creeping back.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const node = (script: string, ...a: string[]) => spawnSync("node", [`${ROOT}/core/${script}`, ...a], { encoding: "utf8" });
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "portable-test-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (f: string, s: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

describe("core/swap.mjs", () => {
  it("rename replaces a symlink with another in one step, the link itself, not the folder it points to", () => {
    fs.mkdirSync(`${dir}/r1`); fs.mkdirSync(`${dir}/r2`);
    fs.symlinkSync("r1", `${dir}/current`); fs.symlinkSync("r2", `${dir}/current.new`);
    expect(node("swap.mjs", "rename", `${dir}/current.new`, `${dir}/current`).status).toBe(0);
    expect(fs.readlinkSync(`${dir}/current`)).toBe("r2");
    expect(fs.existsSync(`${dir}/current.new`)).toBe(false);
    expect(fs.readdirSync(`${dir}/r1`)).toEqual([]);
  });

  it("exchange puts the new folder live; the old one is left in the work folder", () => {
    put(`${dir}/live/dist/index.html`, "old"); put(`${dir}/work/dist/index.html`, "new");
    expect(node("swap.mjs", "exchange", `${dir}/work/dist`, `${dir}/live/dist`, `${dir}/work/dist.old`).status).toBe(0);
    expect(fs.readFileSync(`${dir}/live/dist/index.html`, "utf8")).toBe("new");
    // on Linux the exchange is atomic (the old in the new's place); elsewhere it's renamed aside
    const old = fs.existsSync(`${dir}/work/dist/index.html`) ? `${dir}/work/dist` : `${dir}/work/dist.old`;
    expect(fs.readFileSync(`${old}/index.html`, "utf8")).toBe("old");
  });

  it("fails (1) with the error when the rename can't be done, and refuses a bad call (2)", () => {
    const r = node("swap.mjs", "rename", `${dir}/nothing`, `${dir}/x`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("swap.mjs: ENOENT");
    expect(node("swap.mjs", "exchange", "a", "b").status).toBe(2);
  });
});

describe("core/detach.mjs", () => {
  it("starts the command in a session of its own, in this cwd, and returns before it ends", () => {
    const t0 = Date.now();
    const r = spawnSync("node", [`${ROOT}/core/detach.mjs`, "sh", "-c", `sleep 0.5; ps -o sid= -p $$ > ${dir}/sid; echo $$ > ${dir}/pid; pwd > ${dir}/cwd`], { cwd: dir, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(Date.now() - t0).toBeLessThan(450);
    for (let i = 0; i < 100 && !fs.existsSync(`${dir}/cwd`); i++) spawnSync("sleep", ["0.05"]);
    // its own session: the session id is its own pid
    expect(fs.readFileSync(`${dir}/sid`, "utf8").trim()).toBe(fs.readFileSync(`${dir}/pid`, "utf8").trim());
    expect(fs.realpathSync(fs.readFileSync(`${dir}/cwd`, "utf8").trim())).toBe(fs.realpathSync(dir));
  });

  it("exits 127 for a command that isn't there", () => {
    expect(node("detach.mjs", "no-such-command-t269").status).toBe(127);
  });
});

// The scripts that run on the laptop (a Mac too, later): no bash 4 constructs (bash 3.2 is macOS's), no GNU-only
// tools or flags. The PC's script (heavy.mjs's) stays Linux and isn't here, nor core/setup/record.sh (it records the
// setup's tapes in Linux containers, a developer's tool). Comment lines are skipped.
const SCRIPTS = ["bin/ringmaster", "core/team.sh", "core/slot.sh", "core/open-window", "core/report.sh", "core/pm-commit.sh", "install.sh"];
const BANNED: [RegExp, string][] = [
  [/\b(mapfile|readarray)\b/, "mapfile (bash 4): a while-read loop"],
  [/\{[A-Za-z_][A-Za-z0-9_]*\}[<>]/, "{fd}> redirection (bash 4.1): a fixed fd number"],
  [/\$\{[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?(,,?|\^\^?)\}/, "${var,,} / ${var^^} (bash 4): tr"],
  [/\b(declare|local) -[a-zA-Z]*[An]/, "associative arrays or namerefs (bash 4)"],
  [/\bcoproc\b|\bwait -n\b|\$BASHPID|\$\{[^}]*@[QEPAa]\}|;;&|\|&|&>>/, "a bash 4 construct"],
  [/(^|[\s;&|(])timeout\s/, "timeout (GNU coreutils): node core/timeout.mjs"],
  [/(^|[\s;&|(=])setsid\b/, "setsid (util-linux): node core/detach.mjs"],
  [/\bmv\s+(-\w+\s+)*-[a-zA-Z]*T\b|--exchange/, "mv -T / --exchange (GNU): node core/swap.mjs"],
  [/date\s+\+%s%3N|%[0-9]?N|date\s+-I/, "GNU date (%N, -I)"],
  [/\bstat\s+-c\b(?!.*\|\|\s*stat -f)/, "GNU stat -c with no BSD stat -f after it"],
  [/\/proc\/\$\$\/fd/, "/proc/$$/fd"],
];

/** heavy.mjs's PC script, as [first, last] line indexes: from slotLockLines to the end of remoteScript (the functions
 *  that write the script the PC runs). */
function pcBlock(lines: string[]): [number, number] {
  const start = lines.findIndex((l) => /^export function slotLockLines\(/.test(l));
  const last = lines.findIndex((l) => /^export function remoteScript\(/.test(l));
  const end = lines.findIndex((l, i) => i > last && /^}/.test(l));
  if (start < 0 || last < start || end < 0) throw new Error("core/heavy.mjs: the PC script's block (slotLockLines … remoteScript) isn't where the guard looks");
  return [start, end];
}

/** A file's lines that read /proc: comments aside, and heavy.mjs's PC script (its quoted shell lines inside pcBlock,
 *  run over ssh on the Linux PC; T271: only there). bubblewrap's `"--proc", "/proc"` reads nothing: it's the box's own,
 *  new one, and bubblewrap is Linux's alone (T1042). */
function procReads(f: string, lines: string[]) {
  const pc = f === "core/heavy.mjs" ? pcBlock(lines) : [0, -1];
  const found: string[] = [];
  lines.forEach((line, i) => {
    if (/^\s*(#|\/\/|\*|\/\*\*)/.test(line)) return;
    if (i >= pc[0] && i <= pc[1] && /^\s*["'`]/.test(line)) return;
    if (/\/proc(\/|["'`\s)]|$)/.test(line.replaceAll('"--proc", "/proc"', ""))) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
  return found;
}

describe("the laptop's scripts stay portable (T269)", () => {
  it("each has none of the GNU or bash 4 constructs", () => {
    const found: string[] = [];
    for (const f of SCRIPTS) {
      fs.readFileSync(`${ROOT}/${f}`, "utf8").split("\n").forEach((line, i) => {
        if (/^\s*#/.test(line)) return;
        for (const [re, what] of BANNED) if (re.test(line.replaceAll('"--proc", "/proc"', ""))) found.push(`${f}:${i + 1}: ${what}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(found).toEqual([]);
  });

  it("nothing reads /proc but core/proc.mjs (T270), heavy.mjs's PC script aside", () => {
    const files = [...SCRIPTS, ...fs.readdirSync(`${ROOT}/core`, { recursive: true }).map(String).filter((f) => /\.(mjs|sh)$/.test(f) && !f.includes("node_modules")).map((f) => `core/${f}`)];
    const found = files.filter((f) => f !== "core/proc.mjs").flatMap((f) => procReads(f, fs.readFileSync(`${ROOT}/${f}`, "utf8").split("\n")));
    expect(found).toEqual([]);
  });

  it("heavy.mjs's skip covers only the PC script's block: a quoted /proc read on the laptop's side still counts (T271)", () => {
    const lines = fs.readFileSync(`${ROOT}/core/heavy.mjs`, "utf8").split("\n");
    const [s] = pcBlock(lines);
    // the block holds quoted /proc reads, and they're skipped
    expect(lines.some((l, i) => i >= s && /^\s*["'].*\/proc\//.test(l))).toBe(true);
    expect(procReads("core/heavy.mjs", lines)).toEqual([]);
    // bubblewrap's own new /proc isn't a read; one beside it is
    expect(procReads("core/x.mjs", ['  "--proc", "/proc", "--dev", "/dev",'])).toEqual([]);
    expect(procReads("core/x.mjs", ['  "--proc", "/proc", fs.readFileSync("/proc/1/stat"),'])).toHaveLength(1);
    // the same quoted read before the block, or after it, is found
    const read = `    'pst() { cat "/proc/$1/stat"; }',`;
    expect(procReads("core/heavy.mjs", [read, ...lines])).toEqual([`core/heavy.mjs:1: ${read.trim()}`]);
    expect(procReads("core/heavy.mjs", [...lines, read])).toEqual([`core/heavy.mjs:${lines.length + 1}: ${read.trim()}`]);
  });

  it("the guard catches each construct it names", () => {
    const bad = ["mapfile -t a <x", "exec {fd}>f", 'echo "${v,,}"', "declare -A m", "timeout -k 5 9 x", "setsid -f x", "mv -T a b",
      "mv -T --exchange a b", "date +%s%3N", "date -Is", 'stat -c %Y "$a"', 'readlink /proc/$$/fd/1'];
    for (const l of bad) expect(BANNED.some(([re]) => re.test(l)), l).toBe(true);
    const fine = ['node "$core/timeout.mjs" -k 5 9 x', 'stat -c %Y "$a" 2>/dev/null || stat -f %m "$a"', 'mv -f a b', 'echo "${v}"', "local t=1", 'ln -sfn a b'];
    for (const l of fine) expect(BANNED.some(([re]) => re.test(l)), l).toBe(false);
  });
});
