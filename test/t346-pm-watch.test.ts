// T346: Watch on the PM's card. `ringmaster pm` runs the PM's Claude in a tmux session of its own (its own server and
// config, core/pm-tmux.conf), this same command again inside it, attached in the terminal it ran from; the inner one
// records the session in <state>/pm.json; the board lists the PM as hidden (core/board/screen.mjs hiddenOf) while that
// very process runs, and the PM's strip gets Watch. The launch is tested with a tmux stand-in (its arguments) and with
// the real tmux (in a real terminal, util-linux script), claude a stand-in throughout.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PmVitals } from "../core/types";
import { PmStrip } from "../board/src/ly1/PmLog";
import { PM_WATCH as PM_WATCH_PAGE } from "../board/src/ly1/WatchPanel";
import { pmTmuxOf, recordPm } from "../core/pm-restart.mjs";
import { hiddenOf, PM_WATCH } from "../core/board/screen.mjs";
import { proc } from "../core/proc.mjs";

const ROOT = path.resolve(__dirname, "..");
const BIN = ROOT + "/bin/ringmaster";
const hasTmux = spawnSync("tmux", ["-V"]).status === 0;
let dir: string;
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); if (mode) fs.chmodSync(f, mode); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
/** The environment without the harness's own variables or tmux's, as a fresh terminal has it. */
const clean = () => { const e: Record<string, string> = {}; for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("TMUX")) e[k] = v; return e; };
/** The shell's quoting, for script -c's command line. */
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t346-")));
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe("the PM's tmux session from ringmaster pm's environment (pmTmuxOf)", () => {
  it("is RINGMASTER_PM_TMUX's server and session, inside tmux only", () => {
    expect(pmTmuxOf({ RINGMASTER_PM_TMUX: "ringmaster-pm-proj pm-proj", TMUX: "/tmp/x,1,0" })).toEqual({ server: "ringmaster-pm-proj", session: "pm-proj" });
    expect(pmTmuxOf({ RINGMASTER_PM_TMUX: "ringmaster-pm-proj pm-proj" })).toBeNull();
    expect(pmTmuxOf({ TMUX: "/tmp/x,1,0" })).toBeNull();
    expect(pmTmuxOf({ RINGMASTER_PM_TMUX: "", TMUX: "/tmp/x,1,0" })).toBeNull();
    expect(pmTmuxOf({ RINGMASTER_PM_TMUX: "a b c", TMUX: "/tmp/x,1,0" })).toBeNull();
  });
  it("goes in pm.json beside the pid, start and PATH; none, no key", () => {
    recordPm(dir, process.pid, "/a/bin", proc, { server: "s", session: "t" });
    expect(read(dir + "/pm.json")).toMatchObject({ pid: process.pid, start: proc.start(process.pid), path: "/a/bin", tmux: { server: "s", session: "t" } });
    recordPm(dir, process.pid, "/a/bin");
    expect(read(dir + "/pm.json")).not.toHaveProperty("tmux");
  });
});

describe("the board finds the PM's session (hiddenOf)", () => {
  const was = process.env.RINGMASTER_STATE_ROOT;
  beforeEach(() => { process.env.RINGMASTER_STATE_ROOT = dir + "/state"; });
  afterEach(() => { if (was === undefined) delete process.env.RINGMASTER_STATE_ROOT; else process.env.RINGMASTER_STATE_ROOT = was; });
  const pmJson = (o: Record<string, unknown>) => put(dir + "/state/proj/pm.json", { pid: process.pid, start: proc.start(process.pid), path: "/x", at: "x", ...o });

  it("lists the PM beside the hidden members while the process pm.json names runs", () => {
    put(dir + "/state/proj/sessions.json", { members: [{ name: "eng1", tmux: { server: "ringmaster-proj", session: "proj-eng1" } }] });
    pmJson({ tmux: { server: "ringmaster-pm-proj", session: "pm-proj" } });
    expect(PM_WATCH).toBe("PM");
    expect(PM_WATCH_PAGE).toBe(PM_WATCH);
    expect({ ...hiddenOf("proj") }).toEqual({ eng1: { server: "ringmaster-proj", session: "proj-eng1" }, PM: { server: "ringmaster-pm-proj", session: "pm-proj" } });
  });
  it("not without a tmux record, nor once the process is gone or its pid reused (another start), nor with no start", () => {
    pmJson({});
    expect(Object.keys(hiddenOf("proj"))).toEqual([]);
    pmJson({ tmux: { server: "s", session: "t" }, start: "1" });
    expect(Object.keys(hiddenOf("proj"))).toEqual([]);
    pmJson({ tmux: { server: "s", session: "t" }, start: null });
    expect(Object.keys(hiddenOf("proj"))).toEqual([]);
    pmJson({ tmux: { server: "s", session: "t" } });
    expect(Object.keys(hiddenOf("proj", { ...proc, alive: () => false }))).toEqual([]);
    pmJson({ tmux: { server: 1, session: "t" } });
    expect(Object.keys(hiddenOf("proj"))).toEqual([]);
  });
});

describe("the PM's strip: Watch", () => {
  const pm = (): PmVitals => ({ state: "idle", since: Date.now() - 60_000, tokens: 100_000, cost: 2.5 });
  const draw = (p: PmVitals | null, onWatch?: () => void) => renderToStaticMarkup(createElement(PmStrip, { log: [], pm: p, onOpen: () => {}, onWatch }));
  it("shows the members' Watch button after the vitals when the PM runs in tmux, before Restart's place", () => {
    const h = draw(pm(), () => {});
    expect(h).toMatch(/data-pm-vitals[\s\S]*data-watch-button[^>]*aria-label="Watch the PM&#x27;s screen"[\s\S]*class="pm-head-end"/);
    expect(draw(null, () => {})).toContain("data-watch-button");
  });
  it("none otherwise", () => {
    expect(draw(pm())).not.toContain("data-watch-button");
    expect(draw(null)).not.toContain("data-watch-button");
  });
  it("the board passes it from the state's hidden, opening WatchPanel on the PM (the members' onWatch path)", () => {
    const src = fs.readFileSync(ROOT + "/board/src/ly1/Board.tsx", "utf8");
    expect(src).toMatch(/<PmStrip [^/]*?onWatch=\{state\.hidden\?\.includes\(PM_WATCH\) \? \(\) => setWatching\(PM_WATCH\) : undefined\}/);
  });
});

describe("ringmaster pm starts the PM in tmux", () => {
  /** A project, a harness whose current is this repo, and a claude stand-in that notes its environment and pm.json. */
  function project(pmName = "pm-proj") {
    const proj = dir + "/proj", h = dir + "/h", bin = dir + "/bin";
    put(proj + "/.ringmaster/config.json", { name: "proj", pmName });
    fs.mkdirSync(h); fs.symlinkSync(ROOT, h + "/current");
    put(bin + "/claude", `#!/usr/bin/env bash
node -e 'const fs=require("fs");let r=null;try{r=JSON.parse(fs.readFileSync(process.argv[1],"utf8"))}catch{}
fs.writeFileSync(process.argv[2],JSON.stringify({pid:+process.argv[3],argv:process.argv.slice(4),tmux:process.env.TMUX||"",mark:process.env.RINGMASTER_PM_TMUX??null,pm:process.env.RINGMASTER_PM,rec:r}))' "${dir}/state/pm.json" "${dir}/claude.json" $$ "$@"
`, 0o755);
    const env = { ...clean(), PATH: `${bin}:${process.env.PATH}`, RINGMASTER_PROJECT: proj, RINGMASTER_HARNESS: h, RINGMASTER_STATE: dir + "/state", RINGMASTER_NO_SYNC: "1", RINGMASTER_CONFIG: dir + "/machine.json" };
    return { proj, bin, env };
  }
  /** `ringmaster pm <args>` in a real terminal (script), from the project. */
  const inTerminal = (env: Record<string, string>, cwd: string, args: string[] = []) =>
    spawnSync("script", ["-qec", [BIN, "pm", ...args].map(q).join(" "), "/dev/null"], { cwd, env, encoding: "utf8", timeout: 30_000 });
  /** A tmux stand-in: has-session says `has` (0: it runs, 1: it doesn't); anything else notes its arguments and the
   *  environment's mark and TMUX, then ends. */
  const fakeTmux = (bin: string, has: 0 | 1) => put(bin + "/faketmux", `#!/usr/bin/env bash
for a in "$@"; do [ "$a" = has-session ] && exit ${has}; done
{ printf 'mark=%s\\n' "\${RINGMASTER_PM_TMUX:-}"; printf 'tmux=%s\\n' "\${TMUX-unset}"; for a in "$@"; do printf '%s\\n' "$a"; done; } > ${dir}/tmux-args
`, 0o755);

  it("on a terminal, with tmux: re-runs itself in a new session of the PM's own server, with its config, attached", () => {
    const { proj, bin, env } = project();
    fakeTmux(bin, 1);
    const r = inTerminal({ ...env, RINGMASTER_PM_TMUX_BIN: bin + "/faketmux", TMUX: "/tmp/outer,1,0" }, proj, ["--continue"]);
    expect(r.status, r.stdout).toBe(0);
    const lines = fs.readFileSync(dir + "/tmux-args", "utf8").trim().split("\n");
    expect(lines).toEqual([
      "mark=ringmaster-pm-proj pm-proj", "tmux=unset",
      "-L", "ringmaster-pm-proj", "-f", ROOT + "/core/pm-tmux.conf", "new-session", "-s", "pm-proj", "-c", proj,
      "-e", "RINGMASTER_PM_TMUX=ringmaster-pm-proj pm-proj", "--", BIN, "pm", "--continue",
    ]);
    // the tmux client took the place of this one: claude didn't start here
    expect(fs.existsSync(dir + "/claude.json")).toBe(false);
  });

  it("T415: picks core/pm-tmux-tui.conf for agy and codex (flag, env, or settings.json) and keeps pm-tmux.conf for claude", () => {
    const { proj, bin, env } = project();
    fakeTmux(bin, 1);
    const confOf = (extraEnv: Record<string, string>, args: string[] = []) => {
      const r = inTerminal({ ...env, RINGMASTER_PM_TMUX_BIN: bin + "/faketmux", ...extraEnv }, proj, args);
      expect(r.status, r.stdout).toBe(0);
      const lines = fs.readFileSync(dir + "/tmux-args", "utf8").trim().split("\n");
      return lines[lines.indexOf("-f") + 1];
    };
    expect(confOf({})).toBe(ROOT + "/core/pm-tmux.conf");
    expect(confOf({}, ["--harness", "agy"])).toBe(ROOT + "/core/pm-tmux-tui.conf");
    expect(confOf({}, ["--harness=agy"])).toBe(ROOT + "/core/pm-tmux-tui.conf");
    expect(confOf({}, ["--harness", "codex"])).toBe(ROOT + "/core/pm-tmux-tui.conf");
    expect(confOf({ RINGMASTER_PM_HARNESS: "agy" })).toBe(ROOT + "/core/pm-tmux-tui.conf");
    // --harness flag always overrides RINGMASTER_PM_HARNESS in both directions
    expect(confOf({ RINGMASTER_PM_HARNESS: "claude" }, ["--harness", "agy"])).toBe(ROOT + "/core/pm-tmux-tui.conf");
    expect(confOf({ RINGMASTER_PM_HARNESS: "agy" }, ["--harness", "claude"])).toBe(ROOT + "/core/pm-tmux.conf");
    put(proj + "/.ringmaster/settings.json", { pm: { harness: "agy" } });
    expect(confOf({})).toBe(ROOT + "/core/pm-tmux-tui.conf");
    expect(confOf({ RINGMASTER_PM_HARNESS: "claude" })).toBe(ROOT + "/core/pm-tmux.conf");
  });

  it("a pmName tmux can't take is made safe for its server and session", () => {
    const { proj, bin, env } = project("pm.my:proj");
    fakeTmux(bin, 1);
    expect(inTerminal({ ...env, RINGMASTER_PM_TMUX_BIN: bin + "/faketmux" }, proj).status).toBe(0);
    const lines = fs.readFileSync(dir + "/tmux-args", "utf8").trim().split("\n");
    expect(lines.slice(2, 4)).toEqual(["-L", "ringmaster-pm_my_proj"]);
    expect(lines[lines.indexOf("-s") + 1]).toBe("pm_my_proj");
  });

  it("inside it: records the session in pm.json, and Claude never sees the mark; the rest as before", () => {
    const { proj, env } = project();
    const r = spawnSync(BIN, ["pm"], { cwd: proj, env: { ...env, RINGMASTER_PM_TMUX: "ringmaster-pm-proj pm-proj", TMUX: "/tmp/s,1,0" }, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const c = read(dir + "/claude.json");
    expect(c.rec).toMatchObject({ pid: c.pid, tmux: { server: "ringmaster-pm-proj", session: "pm-proj" } });
    expect(c.mark).toBeNull();
    expect(c.pm).toBe("1");
    expect(c.argv.slice(0, 4)).toEqual(["--name", "pm-proj", "--permission-mode", "auto"]);
  });

  it("without tmux, or off a terminal, or with its session already running: Claude starts here, as before, no tmux record", () => {
    const { proj, bin, env } = project();
    // no tmux
    let r = inTerminal({ ...env, RINGMASTER_PM_TMUX_BIN: "none" }, proj);
    expect(r.status, r.stdout).toBe(0);
    expect(read(dir + "/claude.json").rec).not.toHaveProperty("tmux");
    // off a terminal (a pipe): tmux is never asked
    fakeTmux(bin, 1); fs.rmSync(dir + "/claude.json");
    r = spawnSync(BIN, ["pm"], { cwd: proj, env: { ...env, RINGMASTER_PM_TMUX_BIN: bin + "/faketmux" }, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(fs.existsSync(dir + "/tmux-args")).toBe(false);
    expect(read(dir + "/claude.json").rec).not.toHaveProperty("tmux");
    // a second ringmaster pm while the first runs in tmux
    fakeTmux(bin, 0); fs.rmSync(dir + "/claude.json");
    r = inTerminal({ ...env, RINGMASTER_PM_TMUX_BIN: bin + "/faketmux" }, proj);
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout).toContain("pm-proj already runs in tmux (tmux -L ringmaster-pm-proj attach -t pm-proj shows it): this one starts in this window, with no Watch");
    expect(fs.existsSync(dir + "/tmux-args")).toBe(false);
    expect(read(dir + "/claude.json").rec).not.toHaveProperty("tmux");
  });

  it.skipIf(!hasTmux)("with the real tmux: Claude runs in the session, recorded; its exit ends the session and the command", () => {
    const name = "pm-t346" + path.basename(dir).slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x");
    const { proj, bin, env } = project(name);
    // the stand-in also notes the session's options as Claude sees them
    put(bin + "/claude", fs.readFileSync(bin + "/claude", "utf8") + `tmux show -gv prefix > ${dir}/prefix; tmux display -p '#{session_name}' > ${dir}/session\n`, 0o755);
    const srv = "ringmaster-" + name;
    try {
      const r = inTerminal({ ...env, TERM: "xterm-256color" }, proj);
      expect(r.status, r.stdout).toBe(0);
      const c = read(dir + "/claude.json");
      expect(c.tmux).not.toBe("");
      expect(c.mark).toBeNull();
      expect(c.rec.tmux).toEqual({ server: srv, session: name });
      expect(fs.readFileSync(dir + "/session", "utf8").trim()).toBe(name);
      expect(fs.readFileSync(dir + "/prefix", "utf8").trim()).toBe("None");
      expect(spawnSync("tmux", ["-L", srv, "has-session", "-t", "=" + name]).status).not.toBe(0);
    } finally {
      spawnSync("tmux", ["-L", srv, "kill-server"]);
      fs.rmSync(`/tmp/tmux-${process.getuid!()}/${srv}`, { force: true });
    }
  });
});

describe.skipIf(!hasTmux)("the board: the PM in the state's hidden, its screen through GET /api/screen", () => {
  let child: ChildProcess | null = null, port = 0, server = "", sleeper: ChildProcess | null = null;
  const tmux = (...a: string[]) => spawnSync("tmux", ["-L", server, ...a], { encoding: "utf8" });
  const get = (url: string) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: url, headers: { host: `localhost:${port}` } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json: j }); });
    }).on("error", reject);
  });
  beforeEach(async () => {
    server = "ringmaster-pm-t" + path.basename(dir).slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x");
    const repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    put(repo + "/.ringmaster/team-status.json", { updated: "x", people: [{ who: "PM", now: "Reviewing T9" }], done: [] });
    put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
    put(dir + "/state/proj/sessions.json", { members: [] });
    // the PM's Claude: a live process of the test's, recorded as ringmaster pm records it
    sleeper = spawn("sleep", ["60"], { stdio: "ignore" });
    put(dir + "/state/proj/pm.json", { pid: sleeper.pid, start: proc.start(sleeper.pid!), path: "/x", tmux: { server, session: "pm-proj" }, at: "x" });
    await new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs"], {
        env: { ...clean(), RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_SHARE_MS: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
    });
  });
  afterEach(() => {
    child?.kill(); child = null; sleeper?.kill(); sleeper = null;
    tmux("kill-server");
    fs.rmSync(`/tmp/tmux-${process.getuid!()}/${server}`, { force: true });
  });

  it("lists PM while its process runs, shows its screen, and drops it once the process is gone", async () => {
    expect(tmux("new-session", "-d", "-s", "pm-proj", "-x", "90", "-y", "20", "--", "sh", "-c", "printf 'the PM here\\n'; sleep 60").status).toBe(0);
    expect((await get("/api/state?project=proj")).json.hidden).toEqual(["PM"]);
    let r = await get("/api/screen?project=proj&member=PM");
    for (let i = 0; i < 40 && !String(r.json?.text).includes("the PM here"); i++) { await new Promise(x => setTimeout(x, 50)); r = await get("/api/screen?project=proj&member=PM"); }
    expect(r.json).toMatchObject({ ok: true, cols: 90 });
    expect(r.json.text).toContain("the PM here");
    sleeper!.kill();
    await new Promise(x => sleeper!.once("exit", x));
    for (let i = 0; i < 40; i++) { if (!(await get("/api/state?project=proj")).json.hidden?.length) break; await new Promise(x => setTimeout(x, 50)); }
    expect((await get("/api/state?project=proj")).json.hidden).toEqual([]);
    expect((await get("/api/screen?project=proj&member=PM")).json).toEqual({ ok: false, error: "PM isn't running hidden" });
  });
});
