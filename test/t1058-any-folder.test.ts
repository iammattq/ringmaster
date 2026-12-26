// T1058: a project from any folder: the board looks in one the person chooses, starts Git in a folder that has none, and
// makes a new one. A page sends the paths, so each rule here has a try to get past it. The page's half is
// test/t1058-any-folder-page.test.ts. The server runs with a home of its own.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firstProject } from "../core/setup/flow.mjs";
import { browse, find, folderNameProblem, gitStart, gitStartLine, kindOf, place, problem, projectsFolder } from "../core/setup/folders.mjs";
import { addable, addProject } from "../core/setup/projects.mjs";

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

let dir: string, home: string;
/** None of the developer's: no git settings, no Ringmaster folder, no home. */
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, GIT_CONFIG_GLOBAL: dir + "/gitconfig", GIT_CONFIG_NOSYSTEM: "1", GIT_TEMPLATE_DIR: dir + "/template", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_STATE: dir + "/state/_", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const repo = (at: string) => { fs.mkdirSync(at, { recursive: true }); git(at, "init", "-q", "-b", "main"); put(at + "/README.md", "x"); git(at, "add", "."); git(at, "commit", "-qm", "first"); return at; };
const folder = (at: string, ...files: string[]) => { fs.mkdirSync(at, { recursive: true }); for (const f of files) put(`${at}/${f}`, f); return at; };
const machine = (more: object = {}) => { const m = { designer: "Sam", computer: "studio", tailscale: { cli: dir + "/none" }, projects: [] as string[], ...more }; put(dir + "/machine.json", m); return m; };
const knownWho = () => put(dir + "/gitconfig", "[user]\n\tname = Sam\n\temail = sam@example.com\n");
const P = () => home + "/Projects";
/** Everything under `at` but Git's own, to see that nothing changed. */
const tree = (at: string) => fs.readdirSync(at, { recursive: true }).map(String).sort();

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t1058-")));
  home = dir + "/home";
  for (const d of ["home/Projects", "sessions", "template", "tmp"]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  machine(); knownWho();
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("starting Git, for terminal setup and the board", () => {
  it("runs the same commands in both", () => {
    const who = { name: "Ada O'Neil", email: "ada@example.com" };
    expect(gitStartLine("/a b", who, true)).toBe("mkdir -p '/a b' && git -C '/a b' init -b main && git -C '/a b' config user.name 'Ada O'\\''Neil' && git -C '/a b' config user.email 'ada@example.com' && git -C '/a b' commit --allow-empty -m 'Start the project'");
    for (const w of [{}, who]) {
      const [a, b] = [folder(dir + "/a"), folder(dir + "/b")];
      execFileSync("bash", ["-c", gitStartLine(a, w)], { env: env(), stdio: "pipe" });
      for (const args of gitStart(b, w)) execFileSync("git", args, { env: env(), stdio: "pipe" });
      const said = (r: string) => [git(r, "log", "--format=%an %ae %s", "main"), fs.readFileSync(r + "/.git/config", "utf8"), tree(r).filter(f => !f.startsWith(".git"))];
      expect(said(a)).toEqual(said(b));
      fs.rmSync(a, { recursive: true }); fs.rmSync(b, { recursive: true });
    }
  });

  it("terminal setup starts from the same setting as the board", async () => {
    const start = async (m: object | null) => {
      let asked = "";
      if (m) put(dir + "/m.json", m); else fs.rmSync(dir + "/m.json", { force: true });
      const ui: any = { show: (p: any) => p, update() {}, line: async (v: string) => { asked = v; throw new Error("stop"); } };
      await expect(firstProject(ui, { env: { RINGMASTER_CONFIG: dir + "/m.json" }, root: "/r", home, cwd: "/", io: { exec: async () => ({ code: 1, out: "" }) } } as any)).rejects.toThrow("stop");
      return asked;
    };
    expect(await start(null)).toBe("~/Projects/");
    expect(await start({ projectsFolder: "~/Work" })).toBe("~/Work/");
    expect(await start({ projectsFolder: "/srv/work" })).toBe("/srv/work/");
    for (const odd of [3, "", "Work", "../up", ["~/x"], null]) expect(projectsFolder({ projectsFolder: odd } as any, home)).toBe(P());
  });
});

describe("the folders looked in", () => {
  const of = (m: object = {}) => ({ machine: { projects: [], ...m }, home, env: env() });

  it("follow a path to where it really leads", () => {
    folder(home + "/Work");
    expect(find("~/Projects/../Work", home)).toEqual({ at: home + "/Work", where: "~/Work" });
    expect(find("~", home)).toEqual({ at: home, where: "~" });
    expect(find("  ~/Work/ ", home)).toEqual({ at: home + "/Work", where: "~/Work" });
    fs.symlinkSync(home + "/Work", P() + "/way");
    expect(find("~/Projects/way", home)).toEqual({ at: home + "/Work", where: "~/Work" });
    for (const odd of ["Work", "./x", "../x", "~sam/x", "", " ", undefined, 3, ["~"], "~/a\0b", "/" + "a".repeat(5000)]) expect(find(odd as any, home).error, String(odd)).toBe("Give the folder’s full path, from ~/ or /");
  });

  it("say the same of a file as of nothing there", () => {
    put(home + "/secret.txt", "x");
    expect(find("~/secret.txt", home)).toEqual({ error: "There’s no folder at ~/secret.txt" });
    expect(find("~/nothing", home)).toEqual({ error: "There’s no folder at ~/nothing" });
    put(P() + "/key.pem", "x"); folder(P() + "/notes", "diary.txt");
    expect(JSON.stringify([browse("~/Projects", of()), addable([], home, {}, env())])).not.toMatch(/key\.pem|diary/);
  });

  it("are never hidden, Ringmaster's own, a repo or inside one, by any way there", () => {
    folder(home + "/.ssh/keys"); folder(dir + "/h/releases"); folder(dir + "/state/tally"); repo(home + "/Work/app"); folder(home + "/Work/app/src");
    const tries: [string, RegExp][] = [
      ["~/.ssh", /hidden/], ["~/.ssh/keys", /hidden/], ["~/Projects/../.ssh/keys", /hidden/], [dir + "/h", /Ringmaster keeps/], [dir + "/h/releases", /Ringmaster keeps/], [dir + "/state/tally", /Ringmaster keeps/],
      ["~/Work/app", /a Git repo itself/], ["~/Work/app/src", /inside another Git repo, ~\/Work\/app/], ["~/Work/app/.git", /hidden/], ["/", /top of the whole disk/],
    ];
    tries.forEach(([to], i) => { if (to !== "/") fs.symlinkSync(to.replace("~", home), `${P()}/way${i}`); });
    tries.forEach(([to, why], i) => {
      expect((browse(to, of()) as any).error, to).toMatch(why);
      if (to !== "/") expect((browse(`~/Projects/way${i}`, of()) as any).error, `a link to ${to}`).toMatch(why);
    });
    // the folders this computer's settings name, and one that holds the settings themselves
    folder(dir + "/previews/x"); folder(dir + "/usage"); folder(dir + "/conf/sub");
    expect(problem(dir + "/previews/x", "look", of({ previewsDir: dir + "/previews" }))).toMatch(/Ringmaster keeps/);
    expect(problem(dir + "/usage", "look", { ...of(), env: { ...env(), RINGMASTER_USAGE_DIR: dir + "/usage" } })).toMatch(/Ringmaster keeps/);
    const kept = { ...of(), env: { ...env(), RINGMASTER_CONFIG: dir + "/conf/config.json" } };
    expect([problem(dir + "/conf", "plain", kept), problem(dir + "/conf", "look", kept)]).toEqual(["Ringmaster keeps its own files there", ""]);
    // and none of the links is listed but the one to a repo, as a repo
    expect(browse("~/Projects", of())).toEqual({ ok: true, where: "~/Projects", up: "~", folders: [{ folder: "app", git: true, leads: "~/Work/app" }] });
    expect(addable([], home, {}, env())).toMatchObject({ repos: [{ folder: "app", project: null, leads: "~/Work/app" }], folders: [] });
  });

  it("are this user's own, and writable", () => {
    folder(home + "/shared/x"); fs.chmodSync(home + "/shared", 0o555);
    try { expect((browse("~/shared", of()) as any).error).toBe("Ringmaster can’t look in ~/shared: you can’t write in it"); } finally { fs.chmodSync(home + "/shared", 0o755); }
    expect((browse("/usr", of()) as any).error).toBe("Ringmaster can’t look in /usr: it belongs to someone else on this computer");
    folder(P() + "/theirs"); folder(P() + "/mine");
    const uid = process.getuid!(), stat = fs.statSync;
    vi.spyOn(fs, "statSync").mockImplementation(((p: any, o: any) => { const s: any = stat(p, o); if (s && String(p).endsWith("/theirs")) s.uid = uid + 1; return s; }) as any);
    expect((browse("~/Projects", of()) as any).folders).toEqual([{ folder: "mine" }]);
    expect(addable([], home, {}, env()).folders).toEqual([{ folder: "mine" }]);
    expect(problem(P() + "/theirs", "plain", of())).toMatch(/someone else/);
  });

  it("show the folders in one place, with the way up, repos apart and links by where they lead", () => {
    repo(P() + "/tally"); folder(P() + "/notes"); folder(P() + "/.cache"); put(P() + "/a.txt", "x"); folder(home + "/Work/client");
    fs.symlinkSync(home + "/Work/client", P() + "/way"); fs.symlinkSync(P() + "/notes", P() + "/again"); fs.symlinkSync(P() + "/gone", P() + "/dead"); fs.symlinkSync(P() + "/a.txt", P() + "/afile");
    expect(browse(undefined, of())).toEqual({ ok: true, where: "~/Projects", up: "~", folders: [{ folder: "client", leads: "~/Work/client" }, { folder: "notes" }, { folder: "tally", git: true }] });
    fs.symlinkSync(home + "/Work/client", P() + "/way2"); // one row for the two links
    expect((browse(undefined, of()) as any).folders).toHaveLength(3);
    expect(browse("~", of())).toMatchObject({ where: "~", up: dir, folders: [{ folder: "Projects" }, { folder: "Work" }] });
    fs.chmodSync(dir, 0o555); // as a home's own parent is: nobody's to write in
    try { expect(browse("~", of())).toMatchObject({ up: null }); } finally { fs.chmodSync(dir, 0o755); }
    // where projects are kept has gone: the browser starts at home
    expect(browse(undefined, of({ projectsFolder: "~/Gone" }))).toMatchObject({ ok: true, where: "~" });
    fs.rmSync(P(), { recursive: true });
    expect(browse(undefined, of())).toMatchObject({ ok: true, where: "~" });
    expect(place(undefined, of())).toEqual({ at: P(), where: "~/Projects", missing: true });
    expect(place(undefined, of({ projectsFolder: "~/Gone" }))).toEqual({ where: "~/Gone", error: "There’s no folder at ~/Gone" });
  });

  it("list what can be added there, with no Git run in any of it", () => {
    const m = { projects: [repo(P() + "/tally")], projectsFolder: "~/Work" };
    repo(home + "/Work/app"); git(home + "/Work/app", "config", "core.fsmonitor", `touch ${dir}/ran; false`);
    folder(home + "/Work/notes"); put(home + "/Work/ledger/.ringmaster/config.json", { name: "ledger", computer: "laptop" });
    put(home + "/Work/tree/.git", "gitdir: /x"); put(home + "/Work/bare/HEAD", "x"); folder(home + "/Work/bare/objects"); put(home + "/Work/half/.git/config", "x");
    fs.symlinkSync(P() + "/tally", home + "/Work/way");
    expect(addable([{ name: "Tally", root: P() + "/tally" }], home, m, env())).toMatchObject({
      repos: [{ folder: "app", project: null }, { folder: "tally", project: "Tally", leads: "~/Projects/tally" }],
      folders: [{ folder: "ledger", settings: true, runsOn: "laptop" }, { folder: "notes" }],
    });
    expect(fs.existsSync(dir + "/ran")).toBe(false);
    expect(["app", "notes", "tree", "bare", "half", "none"].map(f => kindOf(home + "/Work/" + f))).toEqual(["repo", "plain", "other", "other", "other", "other"]);
  });

  it("leave out a link to one in a place that can't be looked in: it's added from there", () => {
    folder(dir + "/ro/notes"); repo(dir + "/ro/app"); fs.chmodSync(dir + "/ro", 0o555);
    for (const f of ["notes", "app"]) fs.symlinkSync(`${dir}/ro/${f}`, `${P()}/${f}`);
    try { expect(addable([], home, {}, env())).toMatchObject({ repos: [], folders: [] }); } finally { fs.chmodSync(dir + "/ro", 0o755); }
  });

  it("leave out the folders of a project's workers", () => {
    const m = { projects: [repo(P() + "/tally")] };
    folder(P() + "/tally-team/eng1x");
    expect(addable([], home, m, env()).folders).toEqual([]);
    expect(problem(P() + "/tally-team", "plain", of(m))).toMatch(/workers/);
    expect(problem(P() + "/tally-team/eng1x", "plain", of(m))).toMatch(/workers/);
  });
});

describe("adding", () => {
  const add = (name: unknown, how: object = {}, served: { name: string; root: string }[] = [], log: string[] = []) => addProject(name as string, served, { home, env: env(), log: (m: string) => { log.push(m); }, ...how } as any) as Promise<any>;
  const commits = (r: string) => git(r, "log", "--format=%s", "main").split("\n");
  /** An add's yes, whatever this computer's git says of the rule check. */
  const having = (v: object) => expect.objectContaining(v);

  it("starts Git in a plain folder, commits Ringmaster's own files and none of theirs, and says how to commit those", async () => {
    const at = folder(P() + "/notes", "a.txt", "sub/b.txt", ".env");
    const r = await add("notes", { start: true });
    expect(r).toEqual(having({ ok: true, root: at, files: `cd ~/Projects/notes && git add . && git commit -m "Add my files"` }));
    expect(r.commit).toBeUndefined();
    expect(commits(at)).toEqual(["Set up Ringmaster", "Start the project"]);
    expect(git(at, "ls-tree", "-r", "--name-only", "main").split("\n")).toEqual([".ringmaster/.gitignore", ".ringmaster/config.json", ".ringmaster/decided.md", ".ringmaster/knowledge/index.md", ".ringmaster/tasks/.gitkeep"]);
    expect(git(at, "status", "--porcelain").split("\n")).toEqual(["?? .env", "?? a.txt", "?? sub/"]);
    expect(read(at + "/.ringmaster/config.json")).toMatchObject({ name: "notes", computer: "studio" });
    expect(read(dir + "/machine.json").projects).toEqual([at]);
    // a worker's worktree can be made from it
    git(at, "worktree", "add", "-q", P() + "/notes-team/eng1", "-b", "x", "main");
    expect(fs.existsSync(P() + "/notes-team/eng1/.ringmaster/config.json")).toBe(true);
  });

  it("makes a new one, in the folder looked in or ~/Projects when that isn't there yet, with nothing left to commit", async () => {
    folder(home + "/Work");
    const r = await add("pottery-shop", { make: true, in: "~/Work" });
    expect(r).toEqual(having({ ok: true, root: home + "/Work/pottery-shop" }));
    expect([r.files, r.commit]).toEqual([undefined, undefined]);
    expect(commits(r.root)).toEqual(["Set up Ringmaster", "Start the project"]);
    expect(git(r.root, "status", "--porcelain")).toBe("");
    fs.rmSync(P(), { recursive: true });
    expect((await add("first", { make: true })).root).toBe(P() + "/first");
    expect((await add("x", { make: true, in: "~/Nowhere" })).error).toBe("There’s no folder at ~/Nowhere");
    expect(fs.existsSync(home + "/Nowhere")).toBe(false);
  });

  it("adds a repo in any folder, and one by where a link leads", async () => {
    const app = repo(home + "/Work/app"), far = repo(dir + "/disk/far");
    fs.symlinkSync(far, home + "/Work/way");
    expect(await add("app", { in: "~/Work" })).toEqual(having({ ok: true, root: app }));
    expect((await add("way", { in: "~/Work" })).error).toBe("That isn’t a Git repo in ~/Work");
    expect(await add("far", { in: dir + "/disk" })).toEqual(having({ ok: true, root: far }));
    expect(commits(app)).toEqual(["first"]); // theirs: nothing is committed for them
  });

  it("asks for what Git doesn't know, and keeps it in this project's settings", async () => {
    fs.rmSync(dir + "/gitconfig");
    folder(P() + "/notes");
    for (const who of [undefined, null, {}, { name: "Ada" }, { name: "Ada", email: " " }, { name: "--global", email: "a@b" }, { name: "A\nB", email: "a@b" }, { name: ["x"], email: "a@b" }]) expect((await add("notes", { start: true, who })).error, JSON.stringify(who)).toBe("Git needs your name and your email for the first commit, each as plain text");
    expect(tree(P() + "/notes")).toEqual([]);
    expect((await add("notes", { start: true, who: { name: "Ada", email: "ada@example.com" } })).ok).toBe(true);
    expect(git(P() + "/notes", "log", "--format=%an %ae", "main").split("\n")).toEqual(["Ada ada@example.com", "Ada ada@example.com"]);
    expect(fs.existsSync(dir + "/gitconfig")).toBe(false);
  });

  it("refuses a folder that can't be one, however it is named, and changes nothing", async () => {
    folder(home + "/.config/app"); folder(dir + "/h/x"); folder(dir + "/state/x"); repo(P() + "/app"); folder(P() + "/app/src"); folder(home + "/Work/client"); put(P() + "/tree/.git", "gitdir: /x"); repo(P() + "/app/inner");
    fs.symlinkSync(home + "/Work/client", P() + "/way"); fs.symlinkSync(home + "/.config/app", P() + "/sly");
    const before = tree(dir);
    const tries: [string, object, RegExp][] = [
      ["app", { in: "~/.config", start: true }, /hidden/], ["x", { in: dir + "/h", start: true }, /Ringmaster keeps/], ["x", { in: dir + "/state", start: true }, /Ringmaster keeps/],
      ["src", { in: "~/Projects/app", start: true }, /can’t look in ~\/Projects\/app: it’s a Git repo itself/], ["inner", { in: "~/Projects/app" }, /it’s a Git repo itself/],
      ["home", { in: dir, start: true }, /holds your home folder/], [path.basename(dir), { in: path.dirname(dir), start: true }, /can’t/],
      ["way", { start: true }, /has changed since you looked/], ["sly", { start: true }, /has changed since you looked/], ["tree", { start: true }, /has changed/], ["app", { start: true }, /has changed/], ["gone", { start: true }, /has changed/],
      [".config", { in: "~", start: true }, /isn’t a Git repo/], ["..", { start: true }, /isn’t a Git repo/], [".", { start: true }, /isn’t a Git repo/], ["../Work/client", { start: true }, /isn’t a Git repo/], [home + "/Work/client", { start: true }, /isn’t a Git repo/], ["", { start: true }, /isn’t a Git repo/],
      ["client", { in: "~/Work" }, /That isn’t a Git repo in ~\/Work/], // no start asked for
      ["new", { in: "~/.config", make: true }, /hidden/], ["new", { in: "~/Projects/app", make: true }, /a Git repo itself/], ["new", { in: "/usr", make: true }, /someone else/], ["new", { in: dir + "/state", make: true }, /Ringmaster keeps/],
      ["app", { make: true }, /There’s already something called app in ~\/Projects/], ["way", { make: true }, /already something/],
    ];
    for (const [name, how, why] of tries) expect((await add(name, how)).error, `${name} ${JSON.stringify(how)}`).toMatch(why);
    expect(tree(dir)).toEqual(before);
    expect(read(dir + "/machine.json").projects).toEqual([]);
  });

  it("starts no Git around a repo, and doesn't offer to", async () => {
    repo(P() + "/app"); repo(home + "/Work/clients/shop"); folder(home + "/Work/node_modules"); folder(home + "/Notes/a/b"); put(home + "/Trees/one/.git", "gitdir: /x");
    expect(addable([], home, { projectsFolder: "~" }, env())).toMatchObject({ repos: [], folders: [{ folder: "Notes" }] });
    // they are still ones to look in
    expect((browse("~", { home, env: env() }) as any).folders.map((f: any) => f.folder)).toEqual(["Notes", "Projects", "Trees", "Work"]);
    const before = tree(home);
    expect((await add("Projects", { in: "~", start: true })).error).toBe("Projects can’t be added: there’s a Git repo in it, app. Look in this folder to add that one");
    expect((await add("Work", { in: "~", start: true })).error).toContain("a Git repo in it, clients/shop");
    expect((await add("Trees", { in: "~", start: true })).error).toContain("a Git repo in it, one");
    expect(tree(home)).toEqual(before);
  });

  it("says how to commit what is in a repo with nothing committed, as an add that stopped halfway leaves one", async () => {
    const files = (f: string) => `cd ~/Projects/${f} && git add . && git commit -m "Add my files"`;
    folder(P() + "/begun", "a.txt"); git(P() + "/begun", "init", "-q", "-b", "main");
    folder(P() + "/empty", "a.txt"); git(P() + "/empty", "init", "-q", "-b", "main"); git(P() + "/empty", "commit", "-q", "--allow-empty", "-m", "Start the project");
    for (const f of ["begun", "empty"]) {
      const r = await add(f);
      expect(r, f).toEqual(having({ ok: true, files: files(f) }));
      expect(r.commit).toBeUndefined(); // that one command commits the settings too
      git(P() + "/" + f, "add", "."); git(P() + "/" + f, "commit", "-qm", "Add my files");
      expect(git(P() + "/" + f, "status", "--porcelain")).toBe("");
    }
    repo(P() + "/app");
    expect((await add("app")).files).toBeUndefined();
  });

  it("fetches nothing a repo lacks, by a command its settings name", async () => {
    const at = repo(P() + "/partial"), marks = dir + "/marks";
    put(dir + "/fetch.sh", `#!/bin/sh\necho fetch >> ${marks}\n`); fs.chmodSync(dir + "/fetch.sh", 0o755);
    for (const [k, v] of [["remote.origin.url", `ext::${dir}/fetch.sh`], ["remote.origin.promisor", "true"], ["protocol.ext.allow", "always"]]) git(at, "config", k, v);
    const head = git(at, "rev-parse", "HEAD");
    fs.rmSync(`${at}/.git/objects/${head.slice(0, 2)}/${head.slice(2)}`);
    expect(() => git(at, "ls-tree", "HEAD")).toThrow();
    expect(fs.existsSync(marks)).toBe(true); // the trap works
    fs.rmSync(marks);
    const r = await add("partial");
    expect(fs.existsSync(marks)).toBe(false);
    expect(r.files).toBeUndefined(); // what can't be read isn't a repo with nothing committed
  });

  it("starts no Git in a folder whose Ringmaster folders have a .git of their own", async () => {
    const at: Record<string, string> = { a: ".ringmaster", b: ".ringmaster/knowledge", c: ".private", d: ".kept/data", e: ".kept" };
    for (const [name, sub] of Object.entries(at)) {
      put(`${P()}/${name}/.ringmaster/config.json`, { name, ...({ c: { dataDir: ".private" }, d: { dataDir: ".kept/data" }, e: { dataDir: ".kept/data" } } as any)[name] });
      put(`${P()}/${name}/${sub}/.git/hooks/pre-commit`, "#!/bin/sh\ntouch ran\n"); // no HEAD: not a repo yet, but it would be one with these hooks
    }
    const before = tree(P());
    for (const [name, sub] of Object.entries(at)) expect((await add(name, { start: true })).error).toBe(`${name} can’t be added: its ${sub} folder came with a .git of its own, which can hold commands that would run each time Ringmaster saves there. Take that .git out first`);
    expect(tree(P())).toEqual(before);
    fs.rmSync(P() + "/a/.ringmaster/.git", { recursive: true });
    expect((await add("a", { start: true })).ok).toBe(true);
  });

  it("takes a plain file called knowledge for what it is", async () => {
    put(P() + "/essay/knowledge", "x"); put(P() + "/thesis/.ringmaster/knowledge", "x");
    for (const f of ["essay", "thesis"]) expect(await add(f, { start: true }), f).toEqual(having({ ok: true }));
    expect(fs.readFileSync(P() + "/essay/knowledge", "utf8")).toBe("x");
  });

  it("isn't kept from a folder by one in it that's closed to this user", async () => {
    folder(P() + "/shop/pgdata"); put(P() + "/shop/a.txt", "x"); fs.chmodSync(P() + "/shop/pgdata", 0);
    try {
      expect(addable([], home, {}, env()).folders).toEqual([{ folder: "shop" }]);
      expect(await add("shop", { start: true })).toEqual(having({ ok: true, files: expect.stringContaining("git add .") }));
      repo(P() + "/deep/z/app"); folder(P() + "/deep/a/b"); fs.chmodSync(P() + "/deep/a/b", 0);
      expect((await add("deep", { start: true })).error).toContain("a Git repo in it, z/app");
    } finally { fs.chmodSync(P() + "/shop/pgdata", 0o755); if (fs.existsSync(P() + "/deep/a/b")) fs.chmodSync(P() + "/deep/a/b", 0o755); }
  });

  it("starts no Git around or in a folder whose .git is closed to this user", async () => {
    folder(P() + "/work/app/src"); const shut = [folder(P() + "/work/app/.git"), folder(P() + "/top/.git")]; folder(P() + "/top/notes");
    for (const d of shut) fs.chmodSync(d, 0);
    try {
      expect((await add("work", { start: true })).error).toContain("a Git repo in it, app");
      expect((await add("notes", { in: "~/Projects/top", start: true })).ok).toBe(false);
      expect(fs.existsSync(P() + "/work/.git") || fs.existsSync(P() + "/top/notes/.git")).toBe(false);
    } finally { for (const d of shut) fs.chmodSync(d, 0o755); }
  });

  it("says nothing of files in a repo that has none", async () => {
    folder(P() + "/blank"); git(P() + "/blank", "init", "-q", "-b", "main");
    const r = await add("blank");
    expect([r.ok, r.files]).toEqual([true, undefined]);
  });

  it("gives no command for a folder with nothing in it that Git would keep", async () => {
    folder(P() + "/bare-bones/drawings"); put(P() + "/bare-bones/.DS_Store", "x");
    const r = await add("bare-bones", { start: true });
    expect([r.ok, r.files]).toEqual([true, undefined]);
  });

  it("isn't stopped by an empty .git folder further up, which is nothing to Git", async () => {
    folder(home + "/Projects/.git"); folder(P() + "/notes");
    expect((await add("notes", { start: true })).ok).toBe(true);
  });

  it("starts no Git inside the repo a home folder is, and still adds a repo there", async () => {
    repo(home); folder(P() + "/notes"); repo(P() + "/app");
    expect(addable([], home, {}, env())).toMatchObject({ repos: [{ folder: "app", project: null }], folders: [] });
    expect((await add("notes", { start: true })).error).toBe("notes can’t be added: it’s inside another Git repo, ~");
    expect((await add("new", { make: true })).error).toBe("new can’t be made in ~/Projects: it’s inside another Git repo, ~");
    expect((await add("app")).ok).toBe(true);
  });

  it("takes a new project's name only as one plain folder's", () => {
    for (const ok of ["notes", "Field-Notes", "site-2", "café", "v1.2_b"]) expect(folderNameProblem(ok), ok).toBe("");
    for (const bad of ["", " x", "Field Notes", "a/b", "..", ".x", "-x", "a\\b", "a\nb", "x.", "x ", "a\0", "a‮b", "$(x)", "x".repeat(61), undefined, 3, ["a"]]) expect(folderNameProblem(bad), String(bad)).not.toBe("");
  });

  it("checks what a plain folder brought before anything is run in it", async () => {
    const config = (name: string, v: unknown) => put(`${P()}/${name}/.ringmaster/config.json`, typeof v === "string" ? v : { name, ...v as object });
    config("away", { computer: "laptop" }); config("up", { dataDir: "../../out" }); config("broken", "{"); config("odd", { install: ["x"] }); config("team", { teamDir: "--x" }); config("slash", { name: "../x" }); config("runs", { install: "touch ran" });
    folder(P() + "/link"); fs.symlinkSync(dir + "/tmp", P() + "/link/.ringmaster"); put(P() + "/bare/.ringmaster/knowledge/HEAD", "x"); folder(P() + "/bare/.ringmaster/knowledge/objects");
    const why: Record<string, RegExp> = { away: /already runs on laptop/, up: /aren’t plain ones/, broken: /aren’t plain ones/, odd: /“install”/, team: /“teamDir”/, slash: /no slash/, runs: /brings commands of its own/, link: /aren’t plain ones/, bare: /knowledge folder is a bare/ };
    const before = tree(P());
    for (const [name, reason] of Object.entries(why)) expect((await add(name, { start: true })).error, name).toMatch(reason);
    expect(tree(P())).toEqual(before);
    const asked = await add("runs", { start: true });
    expect(asked.commands).toEqual([{ when: "When a member starts", run: "touch ran" }]);
    const r = await add("runs", { start: true, agree: asked.agree });
    expect(r.ok).toBe(true);
    // its config was there before, so it is one of theirs to commit
    expect(git(r.root, "status", "--porcelain")).toContain(".ringmaster/config.json");
    expect(r.files).toContain("git add .");
    // told to, one of another computer's is set up here too
    expect((await add("away", { start: true, anyway: true })).ok).toBe(true);
  });

  it("refuses a new one with a served project's name before the folder is made", async () => {
    const kept = repo(home + "/Work/kept");
    expect((await add("kept", { make: true }, [{ name: "kept", root: kept }])).error).toBe("There’s already a project called kept. Pick another name");
    expect(fs.existsSync(P() + "/kept")).toBe(false);
  });

  it("says what was made and what wasn't when it stops halfway, and takes nothing back", async () => {
    const hook = (name: string, text: string) => { put(`${dir}/hooks/${name}`, `#!/bin/sh\n${text}\n`); fs.chmodSync(`${dir}/hooks/${name}`, 0o755); };
    put(dir + "/gitconfig", `[user]\n\tname = Sam\n\temail = sam@example.com\n[core]\n\thooksPath = ${dir}/hooks\n`);
    hook("pre-commit", "echo no >&2; exit 1");
    folder(P() + "/notes", "a.txt");
    const log: string[] = [], theirs = await add("notes", { start: true }, [], log), made = await add("new", { make: true });
    const rest = " It isn’t a project yet: its empty first commit failed, and the board’s log says why. Once that is put right, run this in the folder and add it again: git commit --allow-empty -m 'Start the project'";
    expect(theirs).toEqual({ ok: false, error: "A .git folder was made in notes, and its files are as they were." + rest });
    expect(made).toEqual({ ok: false, error: "The folder ~/Projects/new was made, and a .git folder in it." + rest.replace("add it again", "add it from the list") });
    // Make pressed again says where the way on is
    expect((await add("new", { make: true })).error).toBe("There’s already something called new in ~/Projects. Add it from the list, or pick another name");
    expect((await add("new", { make: true }, [{ name: "new", root: P() + "/new" }])).error).toBe("There’s already something called new in ~/Projects. It’s already set up: open it from the list, or pick another name");
    put(P() + "/file", "x");
    expect((await add("file", { make: true })).error).toBe("There’s already something called file in ~/Projects. Pick another name");
    expect(log.join()).toContain("no");
    expect(fs.readFileSync(P() + "/notes/a.txt", "utf8")).toBe("a.txt");
    expect(read(dir + "/machine.json").projects).toEqual([]);
    // the settings' own commit refused: it is a project, with the command to paste
    hook("pre-commit", "git diff --cached --quiet || exit 1");
    const r = await add("later", { make: true });
    expect(r).toEqual(having({ ok: true, commit: `cd ~/Projects/later && git add .ringmaster/config.json && git commit -m "Set up Ringmaster" .ringmaster/config.json` }));
    // Git can't start at all
    const plain = folder(P() + "/stuck"); fs.chmodSync(plain, 0o755);
    const none = await add("stuck", { start: true, env: { ...env(), PATH: dir + "/tmp" } });
    expect(none.ok).toBe(false);
    expect(tree(plain)).toEqual([]);
  });
});

describe("on the board server", () => {
  let child: ChildProcess | null = null, port = 0;
  const serve = (...args: string[]) => new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs", ...args], { cwd: dir, env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
  const stop = async () => { const c = child; child = null; if (c && c.exitCode === null) { c.removeAllListeners("exit"); await new Promise<void>(r => { c.once("exit", () => r()); c.kill(); }); } };
  afterEach(stop);
  const send = (method: string, to: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: to, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, "content-type": "application/json", ...headers } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    });
    r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  });

  it("remembers the folder it looks in, and serves a new project there with no restart", async () => {
    folder(home + "/Work/notes", "a.txt");
    await serve();
    expect((await send("GET", "/api/folders?at=~")).json).toEqual({ ok: true, where: "~", up: dir, folders: [{ folder: "Projects" }, { folder: "Work" }] });
    fs.mkdirSync(home + "/.ssh");
    expect(await send("GET", "/api/folders?at=" + encodeURIComponent("~/Work/../.ssh"))).toEqual({ status: 400, json: { ok: false, error: "Ringmaster can’t look in ~/.ssh: it’s hidden, or in a hidden folder" } });
    expect(await send("POST", "/api/folders", { at: "~/Work/" })).toEqual({ status: 200, json: { ok: true, where: "~/Work" } });
    expect(read(dir + "/machine.json")).toMatchObject({ designer: "Sam", projectsFolder: "~/Work" });
    expect((await send("GET", "/api/repos")).json).toEqual({ ok: true, computer: "studio", where: "~/Work", repos: [], folders: [{ folder: "notes" }] });
    expect((await send("POST", "/api/add-project", { folder: "shop", in: "~/Work", make: true })).json).toMatchObject({ ok: true, project: "shop" });
    expect((await send("GET", "/api/state?project=shop")).json.project.name).toBe("shop");
    // served now, so a press needs an open board's key
    for (const [to, body] of [["/api/folders", { at: "~/Projects" }], ["/api/add-project", { folder: "notes", start: true }]] as const) expect((await send("POST", to, body)).status, to).toBe(403);
    expect(read(dir + "/machine.json").projectsFolder).toBe("~/Work");
    expect(fs.existsSync(home + "/Work/notes/.git")).toBe(false);
  });

  it("refuses to look or be told where to look as it refuses an add", async () => {
    const kept = repo(P() + "/kept");
    await serve();
    for (const at of ["/", "~/.ssh", "~/Projects/kept", "Work", "", undefined, 3, "~/none"]) expect((await send("POST", "/api/folders", { at })).status, String(at)).toBe(400);
    expect((await send("POST", "/api/folders", { at: "~" }, { origin: "http://elsewhere.example" })).status).toBe(403);
    expect((await send("POST", "/api/folders", { at: "~" }, { "content-type": "text/plain" })).status).toBe(415);
    put(dir + "/machine.json", '{ "projects": ["/a",');
    expect((await send("POST", "/api/folders", { at: "~" })).status).toBe(403);
    expect((await send("GET", "/api/folders")).status).toBe(403);
    expect(fs.readFileSync(dir + "/machine.json", "utf8")).toBe('{ "projects": ["/a",');
    machine();
    await stop(); await serve("--read-only");
    expect((await send("GET", "/api/folders")).json).toEqual({ ok: false, error: "the board is read-only" });
    expect((await send("POST", "/api/folders", { at: "~" })).status).toBe(403);
    await stop(); await serve("--project", kept);
    expect((await send("GET", "/api/folders")).status).toBe(409);
    expect(read(dir + "/machine.json").projectsFolder).toBeUndefined();
  });

  it("says when Git can't be started in a folder there", async () => {
    repo(home);
    await serve();
    expect((await send("GET", "/api/repos")).json.stuck).toBe("Git can’t be started in a folder here: it’s inside another Git repo, ~");
  });

  it("says when the folder it was told to look in has gone, and what Git doesn't know", async () => {
    machine({ projectsFolder: "~/Gone" }); fs.rmSync(dir + "/gitconfig");
    await serve();
    expect((await send("GET", "/api/repos")).json).toEqual({ ok: true, computer: "studio", where: "~/Gone", problem: "There’s no folder at ~/Gone", who: ["name", "email"], repos: [], folders: [] });
  });
});
