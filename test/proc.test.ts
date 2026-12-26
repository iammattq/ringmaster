// core/proc.mjs (T270): one process layer. The Linux backend against a scratch /proc and against the real one (the same
// answers the harness always had: start times are /proc stat field 22), the macOS backend against ps/lsof output
// written from the documented formats (test/fixtures/proc-darwin, README there: not recorded on a Mac), and the rules
// shared by both: a Claude by its session file first, its name second; a session file live by its start time.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STARTED_SLACK_MS, darwinBackend, linuxBackend, lstartSeconds, parseComm, parseLsof, parsePs, proc, procApi } from "../core/proc.mjs";
import { tmpUsage } from "../core/sessions.mjs";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "t270-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const realStat = (pid: number) => { const f = fs.readFileSync(`/proc/${pid}/stat`, "utf8"); return f.slice(f.lastIndexOf(")") + 2).split(" "); };

describe("Linux backend: /proc", () => {
  /** A scratch /proc process: stat (start = field 22), cmdline (NUL-separated), cwd. */
  const fake = (pid: number, o: { comm?: string; ppid?: number; state?: string; start?: string; argv?: string[]; cwd?: string } = {}) => {
    const d = `${dir}/proc/${pid}`;
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(d + "/stat", `${pid} (${o.comm ?? "bash"}) ${o.state ?? "S"} ${o.ppid ?? 1} ${pid} ${pid} 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${o.start ?? "1000"} 0 0\n`);
    fs.writeFileSync(d + "/cmdline", (o.argv ?? [o.comm ?? "bash"]).join("\0") + "\0");
    if (o.cwd) fs.symlinkSync(o.cwd, d + "/cwd");
  };
  const api = () => procApi(linuxBackend(dir + "/proc"), dir + "/sessions");

  it("a process: ppid, start, state, a name holding spaces and parentheses, args with spaces between, and argv apart (T271)", () => {
    fake(10, { comm: "a (b) c", ppid: 4, start: "777", argv: ["node", "/x/heavy.mjs", "suite"] });
    expect(api().info(10)).toEqual({ pid: 10, ppid: 4, start: "777", state: "S", comm: "a (b) c", args: "node /x/heavy.mjs suite", argv: ["node", "/x/heavy.mjs", "suite"] });
    expect(api().info(11)).toBeNull();
    expect(api().start(10)).toBe("777");
    expect(api().ppid(10)).toBe(4);
    expect(api().ppid(11)).toBe(0);
  });
  it("alive: running, not a zombie, and (given one) the same start time", () => {
    fake(10, { start: "500" }); fake(12, { state: "Z" });
    expect(api().alive(10)).toBe(true);
    expect(api().alive(10, "500")).toBe(true);
    expect(api().alive(10, "501")).toBe(false);
    expect(api().alive(12)).toBe(false);
    expect(api().alive(13)).toBe(false);
  });
  it("children, ppids, cwds; age from uptime and the clock ticks", () => {
    fake(10); fake(20, { ppid: 10, cwd: dir }); fake(21, { ppid: 10 }); fake(30, { ppid: 20 });
    fs.mkdirSync(`${dir}/proc/self`);
    expect(api().children(10).sort()).toEqual([20, 21]);
    expect(api().ppids()).toEqual(new Map([[10, 1], [20, 10], [21, 10], [30, 20]]));
    expect(api().cwd(20)).toBe(dir);
    expect(api().cwd(21)).toBe("");
    expect(api().cwds()).toEqual(new Map([[20, dir]]));
    const tck = Number(spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout.trim()) || 100;
    fs.writeFileSync(`${dir}/proc/uptime`, "100.50 300.00\n");
    fake(40, { start: String(40 * tck) });
    expect(api().ageS(40)).toBeCloseTo(60.5);
    expect(api().ageS(41)).toBe(0);
  });
  it("the real /proc: the same start time, ppid and name as stat itself", () => {
    const r = realStat(process.pid);
    expect(proc.os).toBe("linux");
    expect(proc.start(process.pid)).toBe(r[19]);
    expect(proc.ppid(process.pid)).toBe(Number(r[1]));
    expect(proc.info(process.pid)?.comm).toBe(fs.readFileSync(`/proc/${process.pid}/comm`, "utf8").trim());
    expect(proc.cwd(process.pid)).toBe(fs.readlinkSync(`/proc/${process.pid}/cwd`));
    expect(proc.children(process.ppid)).toContain(process.pid);
    expect(proc.ageS(process.pid)).toBeGreaterThan(0);
  });
  it("the CLI's start is /proc's, for slot.sh's pid files", () => {
    const r = spawnSync("node", ["core/proc.mjs", "start", String(process.pid)], { encoding: "utf8" });
    expect(r.stdout.trim()).toBe(realStat(process.pid)[19]);
    expect(spawnSync("node", ["core/proc.mjs", "start", "999999999"]).status).toBe(1);
  });

  it("Claudes: a live session file first, else the name claude; a stale file (a reused pid) isn't one", () => {
    fake(50, { comm: "claude", cwd: dir + "/a" });                // named claude, no file yet
    fake(51, { comm: "2.1.330", start: "900", cwd: dir + "/b" }); // its file is live: whatever its name
    fake(52, { comm: "node", start: "901", cwd: dir + "/c" });    // a file for an older process that had the pid
    fake(53, { comm: "bash", cwd: dir + "/d" });
    fs.mkdirSync(dir + "/sessions");
    fs.writeFileSync(dir + "/sessions/51.json", JSON.stringify({ pid: 51, procStart: "900" }));
    fs.writeFileSync(dir + "/sessions/52.json", JSON.stringify({ pid: 52, procStart: "100", startedAt: Date.now() }));
    expect(api().claudes().sort((a, b) => a.pid - b.pid)).toEqual([{ pid: 50, cwd: dir + "/a" }, { pid: 51, cwd: dir + "/b" }]);
    expect([50, 51, 52, 53, 54].map((p) => api().isClaude(p))).toEqual([true, true, false, false, false]);
    // Linux compares procStart alone: startedAt never stands in for it
    expect(api().sessionLive({ pid: 52, procStart: "100", startedAt: Date.now() })).toBe(false);
    expect(api().sessionLive({ pid: 51, procStart: 900 })).toBe(true);
    expect(api().sessionLive(null)).toBe(false);
  });
});

describe("macOS backend: ps and lsof (fixtures written from the documented formats)", () => {
  const FIX = path.join(__dirname, "fixtures/proc-darwin");
  // reads: test/fixtures/proc-darwin
  const read = (f: string) => fs.readFileSync(`${FIX}/${f}`, "utf8");
  /** The recorded output for a command: a whole listing, or one pid's lines (-p). */
  const run = (cmd: string, args: string[]) => {
    const p = args.includes("-p") ? args[args.indexOf("-p") + 1] : null;
    if (cmd === "ps") {
      const out = read(args.join(" ").includes("comm=") ? "ps-comm.txt" : "ps-axo.txt");
      return p ? out.split("\n").filter((l) => l.trim().split(/\s+/)[0] === p).join("\n") : out;
    }
    if (cmd === "lsof") {
      const out = read("lsof-cwd.txt");
      if (!p) return out;
      const at = out.indexOf(`p${p}\n`);
      return at < 0 ? "" : out.slice(at).split(/\n(?=p)/)[0];
    }
    throw new Error("unexpected " + cmd);
  };
  const secs = (y: number, mo: number, d: number, h: number, mi: number, s: number) => String(new Date(y, mo, d, h, mi, s).getTime() / 1000);
  const api = () => procApi(darwinBackend(run), dir + "/sessions");

  it("lstart, in local time, as seconds since the epoch; a padded day; anything else is null", () => {
    expect(lstartSeconds("Tue Nov 24 20:48:30 2026")).toBe(secs(2026, 10, 24, 20, 48, 30));
    expect(lstartSeconds("Tue Nov  4 08:01:12 2026")).toBe(secs(2026, 10, 4, 8, 1, 12));
    for (const bad of ["", "Tue Foo 24 20:48:30 2026", "20:48:30", "1795571311"]) expect(lstartSeconds(bad)).toBeNull();
  });
  it("parses every ps line: pid, ppid, state, start, args with their spaces", () => {
    const ps = parsePs(read("ps-axo.txt"));
    expect(ps).toHaveLength(14);
    expect(ps.find((p) => p.pid === 900)).toEqual({ pid: 900, ppid: 1, start: secs(2026, 10, 24, 9, 0, 0), state: "S", comm: "", args: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --type=renderer --lang=en-GB" });
    expect(ps.find((p) => p.pid === 1)?.start).toBe(secs(2026, 10, 4, 8, 1, 12));
    expect(ps.find((p) => p.pid === 950)?.state).toBe("Z");
    expect(parseComm(read("ps-comm.txt")).get(900)).toBe("Google Chrome");
    expect(parseLsof(read("lsof-cwd.txt")).get(900)).toBe("/Applications/Google Chrome.app/Contents/MacOS");
  });
  it("a process: its name is the program's last path part (the native Claude's is its version)", () => {
    expect(api().info(700)).toEqual({ pid: 700, ppid: 600, start: secs(2026, 10, 24, 20, 48, 30), state: "S", comm: "2.1.330", args: "/Users/d/.local/share/claude/versions/2.1.330 --name pm-proj --permission-mode auto" });
    expect(api().info(800)?.comm).toBe("claude");
    expect(api().info(12345)).toBeNull();
    expect(api().ppid(720)).toBe(710);
  });
  it("alive, children, ppids, cwd and cwds, age", () => {
    const start = secs(2026, 10, 24, 20, 48, 30);
    expect(api().alive(700, start)).toBe(true);
    expect(api().alive(700, "1")).toBe(false);
    expect(api().alive(950)).toBe(false);
    expect(api().children(700)).toEqual([710, 711, 730]);
    expect(api().ppids().get(721)).toBe(711);
    expect(api().cwd(800)).toBe("/Users/d/Projects/proj-team/eng1");
    expect(api().cwd(950)).toBe("");
    expect(api().cwds().size).toBe(11);
    expect(Math.abs(api().ageS(700) - (Date.now() / 1000 - Number(start)))).toBeLessThan(5);
  });
  it("Claudes: a live session file (by its startedAt when procStart can't be compared), else the name claude", () => {
    fs.mkdirSync(dir + "/sessions");
    const lstart = Number(secs(2026, 10, 24, 20, 48, 30)) * 1000;
    // the PM: native binary named 2.1.330; procStart in a form ps can't give (T267 open question 2), startedAt just after
    fs.writeFileSync(dir + "/sessions/700.json", JSON.stringify({ pid: 700, procStart: "kp_proc:abc", startedAt: lstart + 412, cwd: "/Users/d/Projects/proj" }));
    // a stale file whose pid is now trustd's: started long after the file's session did
    fs.writeFileSync(dir + "/sessions/990.json", JSON.stringify({ pid: 990, procStart: "x", startedAt: Number(secs(2026, 10, 27, 11, 0, 0)) * 1000 - STARTED_SLACK_MS - 1000 }));
    expect(api().claudes()).toEqual([{ pid: 700, cwd: "/Users/d/Projects/proj" }, { pid: 800, cwd: "/Users/d/Projects/proj-team/eng1" }]);
    expect([700, 800, 990, 730].map((p) => api().isClaude(p))).toEqual([true, true, false, false]);
    // a procStart in ps's own form compares directly
    expect(api().sessionLive({ pid: 700, procStart: secs(2026, 10, 24, 20, 48, 30) })).toBe(true);
  });
  it("a Claude's Bash-tool shells and a heavy job read the same from macOS's args", () => {
    const shells = api().children(700).filter((p) => api().info(p)!.args.includes(".claude/shell-snapshots/"));
    expect(shells).toEqual([710, 711]);
    expect(/(^|\/)heavy\.mjs( |$)/.test(api().info(960)!.args)).toBe(true);
  });
});

describe("tmpUsage off Linux (T270: syscall 443 is Linux x86_64's)", () => {
  it("null on macOS, whatever the machine", () => {
    const was = process.env.RINGMASTER_TMP_USAGE;
    delete process.env.RINGMASTER_TMP_USAGE;
    try { expect(tmpUsage("darwin")).toBeNull(); } finally { if (was !== undefined) process.env.RINGMASTER_TMP_USAGE = was; }
  });
});

describe("paths: TMP resolved through links (macOS's /tmp is /private/tmp)", () => {
  it("a linked temp root reads as its real path; a missing one as given", () => {
    fs.mkdirSync(dir + "/real");
    fs.symlinkSync(dir + "/real", dir + "/link");
    const tmp = (t: string) => spawnSync("node", ["--input-type=module", "-e", 'import { TMP, CLAUDE_TMP } from "./core/paths.mjs"; console.log(TMP + "\\n" + CLAUDE_TMP)'], { encoding: "utf8", env: { ...process.env, RINGMASTER_TMP: t } }).stdout.trim().split("\n");
    const real = fs.realpathSync(dir + "/real");
    expect(tmp(dir + "/link/")).toEqual([real, `${real}/claude-${os.userInfo().uid}`]);
    expect(tmp(dir + "/none")[0]).toBe(dir + "/none");
  });
});
