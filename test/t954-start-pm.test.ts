// Start the PM (T954): the board's `pm-start` opens one `ringmaster pm` window when no PM runs, and says why when it can't.
// The server runs as `ringmaster board` does, in a scratch folder, with a stand-in for systemd-run: no window opens here.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { apply } from "../board/src/apply.mjs";
import { pmCaption } from "../board/src/flow/PmStop";
import { PmStrip } from "../board/src/ly1/PmLog";
import { START_OFFLINE, START_UNHEARD, restartView, startKey, startShown, startView } from "../board/src/vitals";
import { START_ON_BOARD, startWhy, startWorld } from "../core/board/actions.mjs";
import { augmentedPath } from "../core/pm-config.mjs";
import type { PmRestart, PmVitals } from "../core/types";

const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string, port: number, child: ChildProcess, sleeper: ChildProcess, page: { key: string; close: () => void };
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const record = () => { try { return JSON.parse(fs.readFileSync(dir + "/state/proj/pm-restart.json", "utf8")); } catch { return null; } };
const machine = (more: object = {}) => put(dir + "/machine.json", { designer: "Sam", projects: [repo], ...more });
/** Every window opened, as systemd-run's arguments. */
const windows = () => { try { return fs.readFileSync(dir + "/windows", "utf8").split("--end--\n").filter(Boolean).map(w => w.trim().split("\n")); } catch { return []; } };
const start = (pid: number) => fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ")[19];
const session = () => put(`${dir}/sessions/${sleeper.pid}.json`, { pid: sleeper.pid, procStart: start(sleeper.pid!), sessionId: "s1", cwd: repo, name: "pm-proj", startedAt: 1, status: "idle", statusUpdatedAt: Date.now() });
const until = async (f: () => boolean | Promise<boolean>) => { for (let i = 0; i < 100 && !(await f()); i++) await new Promise(r => setTimeout(r, 100)); expect(await f()).toBe(true); };
const press = async (k = page.key) => (await fetch(`http://localhost:${port}/api/action?project=proj`, { method: "POST", headers: { "content-type": "application/json", ...(k ? { "x-board-key": k } : {}) }, body: JSON.stringify({ kind: "pm-start" }) })).json();
/** A page's live socket on this scratch board: the key its presses carry, dead once it closes. */
const live = (project = "proj") => new Promise<{ key: string; close: () => void }>((resolve, reject) => {
  const r = http.request({ host: "127.0.0.1", port, path: `/api/live?project=${project}`, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": crypto.randomBytes(16).toString("base64"), "sec-websocket-version": "13" } });
  r.on("upgrade", (_res, socket, head) => {
    let all = Buffer.from(head).toString("latin1");
    const look = () => { const m = /"type":"key","key":"([^"]+)"/.exec(all); if (m) resolve({ key: m[1], close: () => socket.destroy() }); };
    socket.on("data", (d: Buffer) => { all += d.toString("latin1"); look(); });
    socket.on("error", () => {});
    look();
  });
  r.on("error", reject);
  r.end();
});
const pm = async () => (await (await fetch(`http://localhost:${port}/api/state`)).json()).pm;

/** The one window opened, as its arguments after the unit: this project's, on the board's own settings, every path whole
 *  (a suite's own PATH may start with ./node_modules/.bin, which the window doesn't get). */
const windowArgs = () => [`--working-directory=${repo}`, `--setenv=RINGMASTER_PROJECT=${repo}`, `--setenv=HOME=${process.env.HOME}`, `--setenv=RINGMASTER_CONFIG=${dir}/machine.json`, `--setenv=RINGMASTER_HARNESS=${dir}/h`, `--setenv=RINGMASTER_STATE_ROOT=${dir}/state`, "--setenv=RINGMASTER_NO_SYNC=1", `--setenv=CLAUDE_CONFIG_DIR=${dir}/claude`, `--setenv=CODEX_HOME=${dir}/codex`, `--setenv=RINGMASTER_USER_CODEX_HOME=${dir}/codex-own`, `--setenv=RINGMASTER_STATE=${dir}/state/proj`, `--setenv=PATH=${augmentedPath().split(path.delimiter).filter(d => path.isAbsolute(d)).join(path.delimiter)}`, "ghostty", `--working-directory=${repo}`, "-e", ROOT + "/core/pm-window.sh", dir + "/state/proj", record().at, dir + "/h/current/bin/ringmaster", "pm"];

const boardUp = async (more: Record<string, string> | (() => Record<string, string>) = {}) => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "start-pm-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj" });
  put(repo + "/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
  put(dir + "/dist/index.html", "<p>board</p>");
  put(dir + "/systemd-run", `#!/bin/sh\n[ -f ${dir}/broken ] && { echo "no display" >&2; exit 1; }\nprintf '%s\\n' "$@" --end-- >> ${dir}/windows\n`);
  fs.chmodSync(dir + "/systemd-run", 0o755);
  // the PM's tmux session is up while <dir>/tmux-up is there
  put(dir + "/tmux", `#!/bin/sh\n[ "$*" = "-L ringmaster-pm-proj has-session -t =pm-proj" ] && [ -f ${dir}/tmux-up ]\n`);
  fs.chmodSync(dir + "/tmux", 0o755);
  fs.mkdirSync(dir + "/sessions");
  machine({ terminal: "ghostty" });
  sleeper = spawn("sleep", ["60"], { stdio: "ignore" });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("RINGMASTER_")));
  child = spawn("node", [ROOT + "/core/board/server.mjs"], { stdio: ["ignore", "pipe", "inherit"], env: { ...env, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/transcripts", OPEN_WINDOW_SYSTEMD_RUN: dir + "/systemd-run", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_PM_TMUX_BIN: dir + "/tmux", RINGMASTER_NO_SYNC: "1", CLAUDE_CONFIG_DIR: dir + "/claude", CODEX_HOME: dir + "/codex", RINGMASTER_USER_CODEX_HOME: dir + "/codex-own", ...(typeof more === "function" ? more() : more) } });
  port = await new Promise<number>((resolve, reject) => {
    child.stdout!.on("data", d => { const m = /localhost:(\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); });
    child.on("exit", code => reject(new Error("board exited " + code)));
  });
  page = await live();
};
const boardDown = async () => {
  sleeper.kill("SIGKILL");
  page.close();
  await new Promise(r => { child.once("exit", r); child.kill(); });
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
};

describe("Start the PM, on the board's server", () => {
  beforeEach(() => boardUp());
  afterEach(boardDown);
  it("one press opens one PM window, shown starting, then done once the PM runs; a double press opens no second one", async () => {
    expect(await pm()).toBeNull();
    const both = await Promise.all([press(), press()]);
    expect(both.map(r => r.ok).sort()).toEqual([false, true]);
    expect(both.find(r => !r.ok).error).toBe("The PM is already starting");
    expect(both.find(r => r.ok).state.pm).toMatchObject({ state: "down", restart: { forced: true, start: true } });
    // the record's unit: the window has opened
    await until(() => !!record()?.unit);
    // (with a page open the board answers from the state it keeps for it, a moment after the file)
    await until(async () => !!(await pm()).restart.unit);
    expect(await pm()).toMatchObject({ state: "down", restart: { step: "opening", start: true } });
    expect((await press()).error).toBe("The PM is already starting");
    expect(windows()).toHaveLength(1);
    const args = windows()[0];
    expect(args[4]).toMatch(/^proj-pm-\d+$/);
    expect(args.slice(5)).toEqual(windowArgs());
    session();
    await until(() => record().step === "done");
    await until(async () => (await pm()).restart.step === "done");
    expect(await pm()).toMatchObject({ state: "idle", restart: { step: "done", start: true } });
    expect((await press()).error).toBe("The PM is already running");
    expect(windows()).toHaveLength(1);
  });
  it("refused while a PM runs, and while a restart runs: no window, and no record of a start", async () => {
    session();
    expect((await press()).error).toBe("The PM is already running");
    expect(record()).toBeNull();
    fs.rmSync(`${dir}/sessions/${sleeper.pid}.json`);
    const now = new Date().toISOString(), restart = { at: now, updated: now, step: "opening", forced: true };
    put(dir + "/state/proj/pm-restart.json", restart);
    expect((await press()).error).toBe("A restart is already running");
    expect(record()).toEqual(restart);
    expect(windows()).toEqual([]);
  });
  it("refused with no terminal in the machine config, naming the command", async () => {
    machine();
    expect((await press()).error).toBe("The machine config has no terminal, so the board can't open the PM's window: run ringmaster pm in the project's folder");
    expect(record()).toBeNull();
  });
  it("refused while an earlier window is still open with no PM in it yet; an ended one's record doesn't count", async () => {
    put(dir + "/state/proj/pm.json", { pid: sleeper.pid, start: start(sleeper.pid!) });
    expect((await press()).error).toContain("The PM's window is already open but the PM hasn't started");
    expect(windows()).toEqual([]);
    // the same pid, started at another time: another process's
    put(dir + "/state/proj/pm.json", { pid: sleeper.pid, start: "1" });
    expect((await press()).ok).toBe(true);
    await until(() => windows().length === 1);
    expect(sleeper.exitCode ?? sleeper.signalCode).toBeNull();
  });
  it("refused while a PM started by hand is still starting: its tmux session is up before it's in any record", async () => {
    put(dir + "/tmux-up", "");
    expect((await press()).error).toContain("The PM's window is already open but the PM hasn't started");
    expect(windows()).toEqual([]);
    fs.rmSync(dir + "/tmux-up");
    expect((await press()).ok).toBe(true);
    // the window's opener outlives the board: ended before it writes, it would write into the folder being deleted
    await until(() => windows().length === 1);
  });
  it("why it stopped, by what became of the window: still there, closed, or never up", () => {
    const late = "The window opened but no fresh PM started within 90 s: look at its window (proj-pm-1)", shut = "The fresh PM's window didn't open (no display): start it with ringmaster pm";
    expect(startWhy(late, true)).toBe(late);
    expect(startWhy(late, false)).toContain("The window opened, then closed before the PM started: run ringmaster pm");
    expect(startWhy(late, null)).toBe("No window came up, so the PM wasn't started: run ringmaster pm in the project's folder");
    expect(startWhy(shut, true)).toContain("The window opened but the PM hasn't started yet: look at that window");
    for (const up of [false, null]) expect(startWhy(shut, up)).toBe(shut);
  });
  it("only the board page's own press: no key, another project's or a closed page's opens nothing", async () => {
    put(dir + "/other/.ringmaster/config.json", { name: "other" });
    put(dir + "/other/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
    machine({ terminal: "ghostty", projects: [repo, dir + "/other"] });
    const other = await live("other"), gone = await live();
    gone.close();
    await new Promise(r => setTimeout(r, 200));
    for (const k of ["", "made-up", other.key, gone.key]) expect((await press(k)).error).toBe(START_ON_BOARD);
    other.close();
    expect(record()).toBeNull();
    expect(windows()).toEqual([]);
  });
  it("an earlier start's window still open refuses another, whether that start ran out of time or its board went midway; closed, it doesn't", async () => {
    const old = new Date(Date.now() - 120_000).toISOString(), window = (begun: string) => put(dir + "/state/proj/pm-start.json", { pid: sleeper.pid, start: begun });
    for (const step of ["stopped", "opening"]) {
      put(dir + "/state/proj/pm-restart.json", { at: old, updated: old, step, forced: true, start: true });
      window(start(sleeper.pid!));
      expect((await press()).error).toContain("The PM's window is already open but the PM hasn't started");
    }
    expect(windows()).toEqual([]);
    window("1");
    expect((await press()).ok).toBe(true);
    await until(() => windows().length === 1);
  });
  it("a window that comes up after its start was given up runs nothing; a link in its record's place is never written through", async () => {
    const at = new Date().toISOString(), state = dir + "/state/proj", begin = () => spawn(ROOT + "/core/pm-window.sh", [state, at, "touch", dir + "/ran"], { stdio: ["ignore", "ignore", "pipe"] });
    const said = async () => { const w = begin(); try { return String(await new Promise(r => w.stderr!.once("data", r))); } finally { w.kill(); } };
    put(state + "/pm-restart.json", { at, updated: at, step: "stopped", forced: true, start: true });
    expect(await said()).toContain("gave up on this window");
    put(state + "/pm-restart.json", { at, updated: at, step: "opening", forced: true, start: true });
    put(dir + "/mine", "keep");
    fs.symlinkSync(dir + "/mine", state + "/pm-start.json");
    await said();
    expect(fs.readFileSync(dir + "/mine", "utf8")).toBe("keep");
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    fs.rmSync(state + "/pm-start.json");
    begin();
    await until(() => fs.existsSync(dir + "/ran"));
  });
  it("nor does one that comes up once its start is done, or while a PM started by hand is coming up; an ended PM's record doesn't stop it", async () => {
    const at = new Date().toISOString(), state = dir + "/state/proj", begin = () => spawn(ROOT + "/core/pm-window.sh", [state, at, "touch", dir + "/ran"], { stdio: ["ignore", "ignore", "pipe"] });
    const said = async () => { const w = begin(); try { return String(await new Promise(r => w.stderr!.once("data", r))); } finally { w.kill(); } };
    const step = (s: string) => put(state + "/pm-restart.json", { at, updated: at, step: s, forced: true, start: true });
    step("done");
    expect(await said()).toContain("gave up on this window");
    step("opening");
    put(state + "/pm.json", { pid: sleeper.pid, start: start(sleeper.pid!) });
    expect(await said()).toContain("a PM is already open");
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    expect(fs.existsSync(state + "/pm-start.json")).toBe(false);
    put(state + "/pm.json", { pid: sleeper.pid, start: "1" });
    begin();
    await until(() => fs.existsSync(dir + "/ran"));
  });
  it("a board started with relative paths, for a project registered by one: the window gets them whole, since it opens in the project's folder, and no relative folder on its PATH", async () => {
    await boardDown();
    await boardUp(() => ({ PATH: "./bin:" + process.env.PATH, ...Object.fromEntries(Object.entries({ RINGMASTER_CONFIG: "machine.json", RINGMASTER_HARNESS: "h", RINGMASTER_STATE: "state", RINGMASTER_STATE_ROOT: "state", CLAUDE_CONFIG_DIR: "claude", CODEX_HOME: "codex", RINGMASTER_USER_CODEX_HOME: "codex-own" }).map(([k, f]) => [k, path.relative(process.cwd(), `${dir}/${f}`)])) }));
    machine({ terminal: "ghostty", projects: [path.relative(process.cwd(), repo)] });
    // a key is one project's as it was registered: a page opened since
    page.close();
    page = await live();
    expect((await press()).error).toBeUndefined();
    await until(() => windows().length === 1);
    expect(windows()[0].slice(5)).toEqual(windowArgs());
  });
  it("a window whose process can't be read runs nothing: nothing could tell it was still open", async () => {
    const at = new Date().toISOString(), state = dir + "/state/proj", own = dir + "/core";
    put(state + "/pm-restart.json", { at, updated: at, step: "opening", forced: true, start: true });
    fs.mkdirSync(own);
    fs.copyFileSync(ROOT + "/core/pm-window.sh", own + "/pm-window.sh");
    for (const f of ["pm-restart", "queue-lib"]) put(`${own}/${f}.mjs`, `export * from ${JSON.stringify(`${ROOT}/core/${f}.mjs`)};\n`);
    put(own + "/proc.mjs", "export const proc = { start: () => null };\n");
    const w = spawn("sh", [own + "/pm-window.sh", state, at, "touch", dir + "/ran"], { stdio: ["ignore", "ignore", "pipe"] });
    try { expect(String(await new Promise(r => w.stderr!.once("data", r)))).toContain("can't keep track of this window"); } finally { w.kill(); }
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    expect(fs.existsSync(state + "/pm-start.json")).toBe(false);
  });
  it("without systemd, on a board started for another project: the PM gets this one, and its window is known as its own command", async () => {
    await boardDown();
    const away = fs.mkdtempSync(path.join(os.tmpdir(), "start-pm-away-"));
    put(away + "/term", `#!/bin/sh\nshift\nexec "$@"\n`);
    fs.chmodSync(away + "/term", 0o755);
    try {
      await boardUp({ OPEN_WINDOW_SYSTEMD_RUN: "none", RINGMASTER_PROJECT: away, RINGMASTER_STATE: away + "/state" });
      machine({ terminal: away + "/term" });
      put(dir + "/h/current/bin/ringmaster", `#!/bin/sh\nenv | grep '^RINGMASTER_\\(PROJECT\\|STATE\\)=' | sort > ${dir}/got\npwd >> ${dir}/got\nexec sleep 30\n`);
      fs.chmodSync(dir + "/h/current/bin/ringmaster", 0o755);
      expect((await press()).ok).toBe(true);
      await until(() => fs.existsSync(dir + "/got") && fs.readFileSync(dir + "/got", "utf8").split("\n").length === 4);
      const { pid, start: begun } = JSON.parse(fs.readFileSync(dir + "/state/proj/pm-start.json", "utf8"));
      try {
        expect(fs.readFileSync(dir + "/got", "utf8").trim().split("\n")).toEqual([`RINGMASTER_PROJECT=${repo}`, `RINGMASTER_STATE=${dir}/state/proj`, repo]);
        expect(start(pid)).toBe(begun);
        // out of time (the start still under way writes its step each second, so this may take a second go)
        await until(async () => { put(dir + "/state/proj/pm-restart.json", { ...record(), step: "stopped" }); return !!(await press()).error?.startsWith("The PM's window is already open"); });
      } finally { process.kill(pid); }
    } finally { fs.rmSync(away, { recursive: true, force: true }); }
  });
  it("a window that doesn't open ends the start, saying why, and it can be pressed again", async () => {
    put(dir + "/broken", "");
    expect((await press()).ok).toBe(true);
    await until(() => record().step === "stopped");
    await until(async () => (await pm()).restart.step === "stopped");
    expect((await pm()).restart).toMatchObject({ start: true, step: "stopped", why: "The fresh PM's window didn't open (no display): start it with ringmaster pm" });
    fs.rmSync(dir + "/broken");
    expect((await press()).ok).toBe(true);
    await until(() => windows().length === 1);
  });
  it("a window that came up though its opener failed: look at it, with no word of running a second PM by hand", async () => {
    // the opener starts the window's command, waits for it to be recorded, then fails
    put(dir + "/systemd-run", `#!/bin/sh\nwhile [ "$1" != -e ]; do shift; done\nshift\n"$@" >/dev/null 2>&1 </dev/null &\nfor i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do [ -s ${dir}/state/proj/pm-start.json ] && break; sleep 0.1; done\necho "no answer" >&2\nexit 1\n`);
    put(dir + "/h/current/bin/ringmaster", "#!/bin/sh\nexec sleep 30\n");
    fs.chmodSync(dir + "/h/current/bin/ringmaster", 0o755);
    expect((await press()).ok).toBe(true);
    await until(() => fs.existsSync(dir + "/state/proj/pm-start.json"));
    const { pid } = JSON.parse(fs.readFileSync(dir + "/state/proj/pm-start.json", "utf8"));
    try {
      await until(() => record().step === "stopped" && record().why === "The window opened but the PM hasn't started yet: look at that window, it may be asking you something");
      expect((await press()).error).toContain("The PM's window is already open");
    } finally { process.kill(pid); }
  });
  it("has nothing to end: its world signals no process", () => {
    const w = startWorld({ state: dir, project: repo });
    w.kill();
    expect(w.alive()).toBe(false);
  });
});

// `ringmaster pm` moves into tmux before its sync, so what the board follows is the window's end of it (its tmux client).
// That is enough only because closing the window ends the session, startup and all: pinned here for both of its configs.
describe.skipIf(spawnSync("tmux", ["-V"]).status !== 0)("a PM's window closed while ringmaster pm is still starting", () => {
  it.each(["pm-tmux.conf", "pm-tmux-tui.conf"])("ends that startup too, so no PM comes up untracked (%s)", async (conf) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "start-pm-tmux-")), srv = path.basename(d).toLowerCase();
    const tmux = (...a: string[]) => spawnSync("tmux", ["-L", srv, ...a], { encoding: "utf8" });
    // the startup: a wait it polls, as the sync's, then the PM
    put(d + "/pm", `#!/bin/sh\necho $$ > ${d}/pid\nfor i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do sleep 0.1; done\ntouch ${d}/started\nexec sleep 20\n`);
    fs.chmodSync(d + "/pm", 0o755);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("TMUX")));
    const w = spawn("script", ["-qfc", `exec tmux -L ${srv} -f ${ROOT}/core/${conf} new-session -s pm -- ${d}/pm`, "/dev/null"], { stdio: ["pipe", "ignore", "ignore"], env: { ...env, TERM: "xterm-256color" } });
    try {
      // one answer read whole: a pid that isn't one (0 is this test's own group) is never signalled
      let client = 0;
      await until(() => { const r = tmux("list-clients", "-t", "=pm", "-F", "#{client_pid}"); client ||= r.status === 0 && /^[1-9]\d*\n$/.test(r.stdout) ? Number(r.stdout) : 0; return client > 1 && fs.existsSync(d + "/pid") && fs.readFileSync(d + "/pid", "utf8").endsWith("\n"); });
      const pid = Number(fs.readFileSync(d + "/pid", "utf8"));
      process.kill(client, "SIGHUP");
      await until(() => !fs.existsSync(`/proc/${pid}`));
      expect(fs.existsSync(d + "/started")).toBe(false);
      expect(tmux("has-session", "-t", "=pm").status).not.toBe(0);
    } finally {
      w.kill();
      tmux("kill-server");
      fs.rmSync(`/tmp/tmux-${process.getuid!()}/${srv}`, { force: true });
      fs.rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("Start the PM, on the page", () => {
  const NOW = Date.now(), ago = (ms: number) => new Date(NOW - ms).toISOString();
  const down = (r: Partial<PmRestart>): PmVitals => ({ state: "down", since: NOW, tokens: null, cost: null, restart: { at: ago(3000), updated: ago(500), step: "opening", forced: true, start: true, ...r } });
  const log = [{ at: ago(60_000), text: "Reviewing T5", kind: "reviewing" as const }];
  const draw = (pm: PmVitals | null, more: object = {}) => renderToStaticMarkup(createElement(PmStrip, { log, pm, onOpen: () => {}, onStart: async () => "", ...more })).replaceAll("&#x27;", "'");
  it("offers it with no PM, never while one runs or a restart is opening one", () => {
    expect(startView(null, NOW)).toEqual({ kind: "offer" });
    expect(startView({ ...down({ step: "done" }), state: "idle" }, NOW)).toBeNull();
    expect(startView(down({ start: undefined }), NOW)).toBeNull();
    expect(startView(down({ start: undefined, step: "stopped", why: "x" }), NOW)).toEqual({ kind: "offer" });
    expect(draw(null)).toContain("The PM (project manager) is a Claude agent on your computer. It uses your Claude plan while it works.");
    expect(draw(null, { pmConfig: { harness: "codex" } })).toContain("is a Codex agent");
    expect(draw({ ...down({ step: "done" }), state: "idle" })).not.toContain("data-pm-start");
  });
  it("says what the PM is for, when it has never run", () => {
    expect(draw(null, { log: [] })).toContain("The PM is your project manager, and who you talk to.");
    expect(draw(null)).not.toContain("who you talk to");
  });
  it("starting: the window opened once it has a name, or after a few seconds where nothing names it", () => {
    expect(startView(down({}), NOW)).toEqual({ kind: "starting", opened: false });
    expect(startView(down({ unit: "proj-pm-1" }), NOW)).toEqual({ kind: "starting", opened: true });
    expect(startView(down({ at: ago(8000) }), NOW)).toEqual({ kind: "starting", opened: true });
    const h = draw(down({ unit: "proj-pm-1" }));
    expect(h).toContain("Opened a window on your computer");
    expect(h).toContain('<span class="pm-word">starting</span>');
    expect(h).not.toContain("<button type=\"button\" class=\"pm-restart-icon");
    expect(h).not.toContain("Start the PM</");
    expect(pmCaption(down({}), NOW)).toMatch(/^Starting/);
  });
  it("stopped: why, the command and the button again; no command where a window is already there", () => {
    const why = "The window opened but no fresh PM started within 90 s: look at its window (proj-pm-1)";
    expect(startView(down({ step: "stopped", why }), NOW)).toEqual({ kind: "stopped", why: "The window opened but no PM started within 90 s: look at its window (proj-pm-1)" });
    expect(startView(down({ step: "stopped", why: "The restart failed: no space" }), NOW)).toEqual({ kind: "stopped", why: "The start failed: no space" });
    expect(startView(down({ updated: ago(61_000) }), NOW)).toEqual({ kind: "stopped", why: "Nothing heard from the board for a minute." });
    const h = draw(down({ step: "stopped", why }));
    expect(h).toContain("The PM didn't start");
    // its window may still be open: a PM run by hand beside it would be a second one
    expect(h).not.toContain("data-command-block");
    const closed = draw(down({ step: "stopped", why: "The window opened, then closed before the PM started: run ringmaster pm in the project's folder to see why" }));
    expect(closed).toContain("data-command-block");
    expect(closed.replace(/<[^>]+>/g, "")).toContain("ringmaster pm");
    expect(h).toContain("Start the PM</");
    expect(h).not.toContain("Restart stopped");
  });
  it("a refused press says why until the board has something newer: the start's record moved on, or a PM ran", () => {
    const old = down({ step: "stopped", why: "an older reason" }), why = "The PM is already starting", press = (pm: PmVitals | null) => ({ seen: startKey(pm), sent: 0, why });
    expect(startShown(null, press(null), NOW)).toEqual({ kind: "stopped", why });
    expect(startShown(old, press(old), NOW)).toEqual({ kind: "stopped", why });
    // two pages pressed at once, and the start that won failed: both say what went wrong
    expect(startShown(down({ step: "stopped", why: "no display" }), press(null), NOW)).toEqual({ kind: "stopped", why: "no display" });
    expect(startShown(down({}), press(null), NOW)).toEqual({ kind: "starting", opened: false });
    expect(startShown({ ...down({ step: "done" }), state: "idle" }, press(null), NOW)).toBeNull();
  });
  it("a press shows starting until the board's first step, never over a start that already failed", () => {
    const old = down({ step: "stopped", why: "an older reason" }), sent = (pm: PmVitals | null, at: number) => ({ seen: startKey(pm), sent: at, why: "" });
    for (const at of [Infinity, NOW - 1000]) {
      expect(startShown(null, sent(null, at), NOW)).toEqual({ kind: "starting", opened: false });
      expect(startShown(old, sent(old, at), NOW)).toEqual({ kind: "starting", opened: false });
      expect(startShown(down({ at: ago(100), step: "stopped", why: "no display" }), sent(old, at), NOW)).toEqual({ kind: "stopped", why: "no display" });
    }
    expect(startShown(null, sent(null, NOW - 7000), NOW)).toEqual({ kind: "offer" });
  });
  it("nothing heard back: it may have started, and no command to make a second PM with", () => {
    const h = draw(down({ step: "opening", updated: ago(61_000) }));
    expect(h).toContain("The PM may not have started");
    expect(h).not.toContain("data-command-block");
    expect(START_UNHEARD).toMatch(/^Nothing heard from the board/);
  });
  it("a window that never came up, or a press with no network, shows why; the first with the command", () => {
    expect(draw(down({ step: "stopped", why: startWhy("The window opened but no fresh PM started within 90 s: look at its window", null) }))).toContain("data-command-block");
    expect(START_OFFLINE).toMatch(/^This screen is offline, so nothing was sent/);
  });
  it("the head's \"started\" goes with a PM that has already ended", () => {
    const done = { step: "done" as const, updated: ago(5000) };
    expect(restartView({ ...down(done), state: "idle" }, NOW)).toEqual({ kind: "done", start: true });
    expect(restartView(down(done), NOW)).toBeNull();
  });
  it("in the preview's memory: starting once, refused while it starts or runs", () => {
    const s = apply({ ids: { last: {} }, queue: {}, answers: {} }, { kind: "pm-start" }).state;
    expect(s.pm).toMatchObject({ state: "down", restart: { step: "opening", start: true } });
    expect(apply(s, { kind: "pm-start" }).error).toBe("The PM is already starting");
    expect(apply({ ...s, pm: { state: "idle" } }, { kind: "pm-start" }).error).toBe("The PM is already running");
  });
});
