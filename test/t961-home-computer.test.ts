// T961: a project remembers the computer it runs on. The name is chosen once (never the host name), kept in the machine's
// settings and saved in each new project's; another computer then says where the project already runs. The board's page is
// in test/t959-add-project-page.test.ts, with the rest of adding one.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chosen, commitCommand, nameProblem, networkNames, runsOn, suggestion, usedNames } from "../core/setup/computer.mjs";
import { firstProject, handOff, pages, undoInstall } from "../core/setup/flow.mjs";
import { render } from "../core/setup/ui.mjs";
import { addProject, repos } from "../core/setup/projects.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

let dir: string, home: string;
function env(over: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", ...over };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const at = (name: string) => `${home}/Projects/${name}`;
const repo = (name: string) => { fs.mkdirSync(at(name), { recursive: true }); git(at(name), "init", "-q", "-b", "main"); put(at(name) + "/README.md", name); git(at(name), "add", "."); git(at(name), "commit", "-qm", "first"); return at(name); };
/** This computer's settings: no Tailscale to ask, so the PC's own network isn't read. */
const machine = (over: object = {}) => put(dir + "/machine.json", { designer: "Sam", tailscale: { cli: dir + "/none" }, projects: [], ...over });
const settings = () => read(dir + "/machine.json");
const config = (root: string) => read(root + "/.ringmaster/config.json");
/** A repo that came with settings naming the computer it runs on (none: from before T961). */
const cloned = (name: string, computer?: unknown) => { put(repo(name) + "/.ringmaster/config.json", { name, ...(computer !== undefined && { computer }) }); return at(name); };
const init = (cwd: string, ...a: string[]) => { const r = spawnSync("node", [ROOT + "/core/init.mjs", ...a], { cwd, env: env(), encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t961-")));
  home = dir + "/home";
  for (const d of ["home/Projects", "sessions", "template", "tmp"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  machine();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a computer's name", () => {
  it("is words, never an address", () => {
    for (const ok of ["laptop", "Sam’s laptop", "studio-2", "Büro", "mac (old)"]) expect(nameProblem(ok, {}, []), ok).toBe("");
    for (const bad of ["100.101.102.103", "https://studio", "laptop.example.ts.net", "a/b", "sam@studio", "fd7a:115c::1", "-x", "a\nb", "$(x)"]) expect(nameProblem(bad, {}, []), bad).toContain("not an address");
    expect(nameProblem("", {}, [])).toBe("Give this computer a name");
    expect(nameProblem("x".repeat(41), {}, [])).toContain("40 characters");
  });

  it("isn't a name the push check keeps out of the repo: the host's, one on the network, a private project's", () => {
    for (const bad of ["omen", "Omen", "the omen box"]) expect(nameProblem(bad, {}, ["omen", "studio-pc"]), bad).toContain("is a name on your network");
    expect(nameProblem("women", {}, ["omen"])).toBe("");
    // however it is typed
    for (const bad of ["Sam's MacBook Pro", "Sam’s MacBook Pro", "Sams MacBook Pro", "SamsMacBookPro", "sams_macbook_pro", "old Sams-MacBook Pro (2)"]) expect(nameProblem(bad, {}, ["sams-macbook-pro"]), bad).toContain("is a name on your network");
    expect(nameProblem("Büro", {}, ["buro"])).toContain("is a name on your network");
    // one whole word of it, alone; not a piece of a word
    for (const bad of ["omen", "Omen", "laptop", "o-men"]) expect(nameProblem(bad, {}, ["omen-laptop"]), bad).toContain("is part of a name on your network");
    for (const bad of ["macbook", "Sam’s", "pro"]) expect(nameProblem(bad, {}, ["sams-macbook-pro"]), bad).toContain("is part of a name on your network");
    for (const ok of ["Sam's mac", "book", "women"]) expect(nameProblem(ok, {}, ["sams-macbook-pro", "omen-laptop"]), ok).toBe("");
    expect(nameProblem("ledger box", { privateNames: ["ledger"] }, [])).toContain("keeps out of the repo");
  });

  it("the network's names are the host's, the machine settings' and Tailscale's", async () => {
    put(dir + "/ts", `#!/bin/sh\necho '${JSON.stringify({ Self: { DNSName: "laptop.example.ts.net.", HostName: "Omen" }, Peer: { a: { DNSName: "phone-9.", HostName: "Phone" } } })}'\n`);
    fs.chmodSync(dir + "/ts", 0o755);
    const names = await networkNames({ pc: "sam@studio", remoteHost: "laptop.example.ts.net", tailscale: { cli: dir + "/ts" } }, "Box.local");
    expect(names).toEqual(expect.arrayContaining(["box", "studio", "laptop", "omen", "phone-9", "phone"]));
    expect(await networkNames({ tailscale: { cli: dir + "/none" } }, "box")).toEqual(["box"]);
  });

  it("the one offered is neutral, and never a name on the network", () => {
    expect(suggestion({}, [], { platform: "darwin" })).toBe("mac");
    expect(suggestion({}, [], { platform: "linux", battery: () => true })).toBe("laptop");
    expect(suggestion({}, [], { platform: "linux", battery: () => false })).toBe("desktop");
    expect(suggestion({}, ["laptop"], { platform: "linux", battery: () => true })).toBe("main computer");
    // another computer's, as the repos here say, isn't offered again
    cloned("a", "Laptop"); cloned("old"); put(dir + "/elsewhere/.ringmaster/config.json", { computer: "laptop 2" });
    const used = usedNames({ projects: [dir + "/elsewhere", 7] }, home + "/Projects");
    expect(used.sort()).toEqual(["Laptop", "laptop 2"]);
    expect(suggestion({}, [], { platform: "linux", battery: () => true, used })).toBe("laptop 3");
    expect(usedNames({}, dir + "/none")).toEqual([]);
  });
});

describe("where a project runs", () => {
  it("is another computer only when its settings name one that isn't this", () => {
    const root = cloned("tally", "laptop");
    expect(runsOn(root, { computer: "studio" })).toBe("laptop");
    expect(runsOn(root, {})).toBe("laptop");
    expect(runsOn(root, { computer: "Laptop" })).toBeNull();
    expect(runsOn(root, { computer: "studio", projects: [root] })).toBeNull(); // here already
    expect(runsOn(cloned("old"), { computer: "studio" })).toBeNull();
    expect(runsOn(repo("new"), { computer: "studio" })).toBeNull();
  });

  it("isn't read from a name that isn't one, or a config that isn't a plain file", () => {
    for (const [i, bad] of ["https://evil.example", 7, null, "", ["x"]].entries()) expect(runsOn(cloned("r" + i, bad), {})).toBeNull();
    const linked = repo("linked");
    put(dir + "/away.json", { computer: "laptop" }); fs.mkdirSync(linked + "/.ringmaster"); fs.symlinkSync(dir + "/away.json", linked + "/.ringmaster/config.json");
    expect(runsOn(linked, {})).toBeNull();
  });
});

describe("ringmaster init", () => {
  it("saves the name in a new project's settings and the computer's, and says how to commit it, committing nothing", () => {
    const root = repo("tally"), r = init(root, "--computer", "laptop");
    expect(r.code).toBe(0);
    expect(config(root)).toEqual({ name: "tally", dataDir: ".ringmaster", computer: "laptop" });
    expect(settings()).toMatchObject({ computer: "laptop", designer: "Sam", projects: [root] });
    expect(r.out).toContain("anyone with the repo can read that name");
    expect(r.out).toContain("Commit .ringmaster/config.json, then push, so your other computers know:\n    " + commitCommand(root, home));
    expect(git(root, "log", "--format=%s").trim()).toBe("first");
    // the next project takes the name with nothing asked
    const two = repo("two"); init(two);
    expect(config(two).computer).toBe("laptop");
  });

  it("the command it gives commits the settings and only them", () => {
    const root = repo("a tally"); init(root, "--computer", "laptop");
    put(root + "/mine.txt", "x"); git(root, "add", "mine.txt");
    execFileSync("bash", ["-c", commitCommand(root, home)], { env: env({ GIT_AUTHOR_NAME: "Sam", GIT_AUTHOR_EMAIL: "sam@example.com", GIT_COMMITTER_NAME: "Sam", GIT_COMMITTER_EMAIL: "sam@example.com" }) });
    expect(git(root, "show", "--format=", "--name-only").trim()).toBe(".ringmaster/config.json");
  });

  it("with no name chosen saves none, and says how to give one; an old project gains it only when asked", () => {
    const root = repo("tally"), r = init(root);
    expect(config(root)).toEqual({ name: "tally", dataDir: ".ringmaster" });
    expect(r.out).toContain("ringmaster init --computer <name>");
    machine({ computer: "studio", projects: [root] });
    expect(init(root).out).toContain("set up already");
    expect(config(root)).not.toHaveProperty("computer");
    expect(init(root, "--computer", "studio").out).toContain("Commit .ringmaster/config.json");
    expect(config(root)).toEqual({ name: "tally", dataDir: ".ringmaster", computer: "studio" });
  });

  it("refuses a name that would be private, or none, changing nothing", () => {
    const root = repo("tally");
    machine({ remoteHost: "omen" });
    for (const a of [["--computer", "omen"], ["--computer", "laptop.example.ts.net"], ["--computer"]]) {
      const r = init(root, ...a);
      expect(r.code, a.join(" ")).toBe(2);
      expect(r.err).toContain("Nothing was changed");
    }
    expect(fs.existsSync(root + "/.ringmaster")).toBe(false);
    expect(settings()).not.toHaveProperty("computer");
  });

  it("checks the name in the computer's settings again before a new project takes it: refused, it is left out, and said", () => {
    machine({ computer: "omen", remoteHost: "omen-box" });
    const root = repo("tally"), r = init(root);
    expect(r.code).toBe(0);
    expect(config(root)).toEqual({ name: "tally", dataDir: ".ringmaster" });
    expect(settings()).toMatchObject({ computer: "omen", projects: [root] });
    expect(r.out).toContain("this computer's name wasn't saved in the project: “omen” is part of a name on your network");
    expect(r.out).not.toContain("Commit .ringmaster/config.json");
    // another name is taken, and the project gains it
    expect(init(root, "--computer", "studio").code).toBe(0);
    expect(config(root).computer).toBe("studio");
    expect(settings().computer).toBe("studio");
  });

  it("stops for a project that runs on another computer, and goes on with --anyway, leaving its name", () => {
    const root = cloned("tally", "laptop");
    machine({ computer: "studio" });
    const r = init(root);
    expect(r.code).toBe(2);
    expect(r.err).toContain("already runs on laptop");
    expect(r.err).toContain("ringmaster phone");
    expect(fs.readdirSync(root + "/.ringmaster")).toEqual(["config.json"]);
    expect(settings().projects).toEqual([]);
    expect(init(root, "--anyway").code).toBe(0);
    expect(config(root)).toEqual({ name: "tally", computer: "laptop" });
    expect(settings().projects).toEqual([root]);
    expect(init(root).code).toBe(0); // set up here now: no second question
  });

  it("takes the name of the computer the project runs on as this one: its settings were lost", () => {
    const root = cloned("tally", "laptop"), no = init(root);
    expect(no.code).toBe(2);
    expect(no.err).toContain("If this is laptop: ringmaster init --computer 'laptop'");
    expect(init(root, "--computer", "studio").code).toBe(2);
    expect(settings()).not.toHaveProperty("computer");
    expect(init(root, "--computer", "laptop").code).toBe(0);
    expect(settings().computer).toBe("laptop");
  });

  it("never writes the name through a link, or over settings it can't read", () => {
    const root = repo("linked");
    put(dir + "/away.json", { name: "x" }); fs.mkdirSync(root + "/.ringmaster"); fs.symlinkSync(dir + "/away.json", root + "/.ringmaster/config.json");
    const r = init(root, "--computer", "studio");
    expect(r.code).toBe(2);
    expect(r.err).toContain("isn't a plain file");
    expect(read(dir + "/away.json")).toEqual({ name: "x" });
    expect(settings()).not.toHaveProperty("computer");
  });

  it("takes a second clone on the same computer as here", () => {
    const one = repo("one"); init(one, "--computer", "laptop");
    git(one, "add", ".ringmaster/config.json"); git(one, "commit", "-qm", "settings");
    execFileSync("git", ["clone", "-q", one, at("two")], { env: env() });
    expect(config(at("two")).computer).toBe("laptop");
    expect(runsOn(at("two"), settings())).toBeNull();
    expect(init(at("two")).code).toBe(0);
    // the same clone, on a computer with another name
    execFileSync("git", ["clone", "-q", one, at("three")], { env: env() });
    machine({ computer: "studio" });
    expect(init(at("three")).code).toBe(2);
  });
});

describe("terminal setup", () => {
  /** firstProject on a stand-in screen: `typed` answers its fields in turn, then takes what's offered; `keys` its questions. */
  async function run(typed: string[], keys: string[], network: string[] = []) {
    const seen: string[] = [], offered: string[] = [], ran: string[] = [];
    let page: any = {};
    const words = () => [...(page.lines ?? []), ...(page.body ?? [])].map((l: any) => l.text ?? l.field ?? "").join("\n");
    const ui: any = {
      get page() { return page; }, show: (p: any) => (page = p), update() {},
      line: async (value: string, { change }: any) => { offered.push(value); const v = typed.shift() ?? value; if (offered.length > 1) seen.push(words()); if (v === "ESC") { seen.push(words()); return { key: "esc", value }; } change(v); seen.push(words()); return { key: "enter", value: v }; },
      key: async (ks: string[]) => { seen.push(words()); const k = keys.shift() ?? ks[0]!; if (k === "stop") throw new Error("stop"); return k; },
    };
    const spawnFn = (c: string, a: string[], o: object) => { ran.push(a[1]!); return spawn(c, a, o); };
    const r = await firstProject(ui, { env: env(), root: ROOT, home, cwd: "/", io: { spawn: spawnFn, network: async () => network } } as any).catch(e => { if (e.message !== "stop") throw e; return null; });
    return { r: r as any, seen, offered, ran };
  }

  it("asks for a name once, says who can read it, and shows how to commit it", async () => {
    repo("tally"); repo("two");
    const { r, seen, offered } = await run(["~/Projects/tally"], ["enter"]);
    expect(offered[1]).toMatch(/^(mac|laptop|desktop)$/);
    expect(seen[1]).toContain("anyone with the repo can read it");
    expect(config(at("tally")).computer).toBe(offered[1]);
    expect(seen.at(-1)).toContain("Commit this, then push, so your other computers know:\n" + commitCommand(at("tally"), home));
    expect(r.changes.at(-1).commit).toBe(commitCommand(at("tally"), home));
    const again = await run(["~/Projects/two"], ["enter"]);
    expect(again.offered).toHaveLength(1); // the folder only
    expect(config(at("two")).computer).toBe(offered[1]);
  });

  it("says why a name is refused, and asks again", async () => {
    repo("tally");
    const { seen, offered } = await run(["~/Projects/tally", "omen", "studio"], ["enter"], ["omen"]);
    expect(offered.slice(2)).toEqual(["omen"]);
    expect(seen.join("\n")).not.toContain("pushAllow");
    expect(config(at("tally")).computer).toBe("studio");
  });

  it("asks again when the name this computer has can't be saved any more, saying why", async () => {
    repo("tally"); machine({ computer: "omen" });
    const { seen, offered, ran } = await run(["~/Projects/tally", "studio"], ["enter"], ["omen-laptop"]);
    expect(offered).toHaveLength(2);
    expect(seen.join("\n")).toContain("“omen” is part of a name on your network");
    expect(ran.join()).toContain("--computer 'studio'");
    expect(config(at("tally")).computer).toBe("studio");
    expect(settings().computer).toBe("studio");
  });

  it("esc at the name goes back to the folder, nothing set up", async () => {
    repo("tally");
    const { offered } = await run(["~/Projects/tally", "ESC", "~/Projects/tally", "studio"], ["enter"]);
    expect(offered).toHaveLength(4);
    expect(config(at("tally")).computer).toBe("studio");
  });

  it("says a project already runs on another computer, and sets it up only after a yes", async () => {
    cloned("tally", "laptop"); machine({ computer: "studio" });
    const no = await run(["~/Projects/tally", "~/Projects/tally"], ["n", "stop"]);
    expect(no.seen[1]).toContain("Already runs on laptop");
    expect(no.seen[1]).toContain("ringmaster phone");
    expect(no.seen[1]).toContain("a second board and a second PM");
    expect(no.ran).toEqual([]);
    const yes = await run(["~/Projects/tally"], ["y", "enter"]);
    expect(yes.ran[0]).toMatch(/ init --anyway$/);
    expect(yes.r.ok).toBe(true);
    expect(yes.r.changes.at(-1)).not.toHaveProperty("commit");
    expect(config(at("tally")).computer).toBe("laptop");
  });

  it("asks and says nothing for this computer's own project, or an old one with no name", async () => {
    cloned("mine", "studio"); cloned("old"); machine({ computer: "studio" });
    for (const name of ["mine", "old"]) {
      const { seen, offered, ran } = await run([`~/Projects/${name}`], ["enter"]);
      expect(offered, name).toHaveLength(1);
      expect(seen.join("\n"), name).not.toMatch(/runs on|Name this computer/);
      expect(ran[0], name).toMatch(/ init$/);
    }
    // nor on a computer with no name
    cloned("older"); machine();
    expect((await run(["~/Projects/older"], ["enter"])).offered).toHaveLength(1);
    // nor for a folder with settings that isn't a git repo yet
    put(at("plain") + "/.ringmaster/config.json", { name: "plain" }); put(home + "/.gitconfig", "");
    const plain = await run(["~/Projects/plain", "Sam", "sam@example.com"], ["y", "enter"]);
    expect(plain.seen.join("\n")).not.toContain("Name this computer");
    expect(plain.ran.at(-1)).toMatch(/ init$/);
  });

  it("the closing lines keep the command", async () => {
    let page: any;
    const ui: any = { show: (p: any) => (page = p), update() {}, key: async () => "enter" };
    const { said } = await handOff(ui, { changes: [{ what: "Set up ~/Projects/tally", commit: "git commit x" }], dir: at("tally"), env: { RINGMASTER_NO_TIMER: "1" }, home, io: { read: () => "{}" } } as any);
    expect(said.join("\n")).toContain("so your other computers know:\n        git commit x");
    expect(page.lines.map((l: any) => l.text).join("\n")).not.toContain("git commit x"); // shown a page ago, and printed after
  });

  it("the last screen still holds what's next at 80 x 24, after a first install and a new project", async () => {
    const size = { cols: 80, rows: 24 }, ui: any = pages({ frame: () => {}, keys: () => {} } as any, { colour: "truecolor", reduced: true } as any, { now: () => 0, size: () => size } as any);
    let shown = "";
    ui.key = async () => { const cells = render(ui.page, 1e6, 80, 24, { reduced: true } as any); shown = Array.from({ length: 24 }, (_, y) => cells.slice(y * 80, y * 80 + 80).map((c: any) => c.ch).join("").trimEnd()).join("\n"); return "enter"; };
    const left = "in ~/.config/ringmaster/config.json";
    await handOff(ui, { changes: [{ what: "Installed Ringmaster", undo: undoInstall(), left: `this machine's settings ${left}` }, { what: "Set up ~/Projects/tally", undo: "rm -r ~/Projects/tally/.ringmaster", left: `its line in projects, ${left}`, commit: commitCommand(at("tally"), home) }], dir: at("tally"), env: { RINGMASTER_NO_TIMER: "1" }, home, io: { read: () => "{}" } } as any);
    expect(shown).toContain("Start the board with");
    expect(shown).toMatch(/cd ~\/Projects\/tally && ringmaster pm/);
    expect(shown).toMatch(/enter close/);
  });
});

describe("the board's add", () => {
  const add = (folder: string, over: object = {}) => addProject(folder, [], { home, env: env(), log() {}, ...over } as any);

  it("the list says which run on another computer, and which have settings", () => {
    cloned("away", "laptop"); cloned("mine", "studio"); cloned("old"); repo("new"); const here = cloned("served", "laptop");
    expect(repos([{ name: "served", root: here }], home, { computer: "studio" })).toEqual([
      { folder: "away", project: null, settings: true, runsOn: "laptop" }, { folder: "mine", project: null, settings: true },
      { folder: "new", project: null }, { folder: "old", project: null, settings: true }, { folder: "served", project: "served" }]);
  });

  it("names this computer with the first new project, checking the name again here", async () => {
    repo("tally"); machine({ remoteHost: "omen" });
    for (const bad of ["omen", "", "https://x", 7, {}]) expect((await add("tally", { computer: bad })).ok, String(bad)).toBe(false);
    expect(fs.existsSync(at("tally") + "/.ringmaster")).toBe(false);
    expect(await add("tally", { computer: " laptop " })).toMatchObject({ ok: true, commit: commitCommand(at("tally"), home) });
    expect(config(at("tally")).computer).toBe("laptop");
    expect(settings().computer).toBe("laptop");
    // named now: a stale page's name changes nothing
    repo("two");
    expect(await add("two", { computer: "other" })).toMatchObject({ ok: true });
    expect(config(at("two")).computer).toBe("laptop");
  });

  it("refuses one that runs elsewhere until told to go ahead", async () => {
    cloned("tally", "laptop"); machine({ computer: "studio" });
    for (const anyway of [undefined, false, "yes", 1]) expect(await add("tally", { anyway })).toEqual({ ok: false, error: "tally already runs on laptop, with its own board and PM" });
    expect(settings().projects).toEqual([]);
    const r: any = await add("tally", { anyway: true });
    expect(r.ok).toBe(true);
    expect(r).not.toHaveProperty("commit");
    expect(config(at("tally"))).toEqual({ name: "tally", computer: "laptop" });
  });

  it("the server offers a name while there is none, uses the chosen one, and passes both answers on", async () => {
    repo("new"); cloned("away", "laptop");
    let port = 0;
    const child: ChildProcess = spawn("node", [ROOT + "/core/board/server.mjs"], { cwd: dir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    const send = (method: string, to: string, body?: unknown) => new Promise<any>((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port, path: to, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json" } }, res => { let t = ""; res.on("data", d => t += d); res.on("end", () => resolve(JSON.parse(t))); });
      r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
    });
    try {
      await new Promise<void>((resolve, reject) => { let out = ""; for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } }); child.on("exit", c => reject(new Error(`exited ${c}: ${out}`))); });
      expect(await send("GET", "/api/repos")).toMatchObject({ ok: true, computer: os.hostname().split(".")[0], ask: expect.stringMatching(/^[a-z0-9 ]+$/), repos: [{ folder: "away", runsOn: "laptop" }, { folder: "new" }] });
      expect((await send("POST", "/api/add-project", { folder: "away" })).error).toContain("already runs on laptop");
      expect((await send("POST", "/api/add-project", { folder: "away", anyway: "true" })).ok).toBe(false);
      expect(await send("POST", "/api/add-project", { folder: "new", computer: "studio" })).toMatchObject({ ok: true, project: "new", commit: commitCommand(at("new"), home) });
      const after = await send("GET", "/api/repos");
      expect(after.computer).toBe("studio");
      expect(after).not.toHaveProperty("ask");
      expect((await send("GET", "/api/hello")).computer).toBe("studio");
    } finally { child.removeAllListeners("exit"); if (child.exitCode === null) await new Promise<void>(r => { child.once("exit", () => r()); child.kill(); }); }
  });
});

it("chosen is null for a machine setting that isn't a name", () => {
  for (const bad of [undefined, null, 7, "", "a.b", { computer: "x" }]) expect(chosen({ computer: bad } as any)).toBeNull();
});
