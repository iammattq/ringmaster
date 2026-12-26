// T1068: Add a project names the folders that can't be added, each with why, once a name is typed. The server's half: every
// reason, and what is never named. The page's half is at the end of test/t1058-any-folder-page.test.ts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browse } from "../core/setup/folders.mjs";
import { addable } from "../core/setup/projects.mjs";

const put = (f: string, text: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const folder = (at: string) => { put(at + "/notes.txt", "x"); return at; };
let dir: string, home: string;
/** None of the developer's: no git settings, no Ringmaster folder, no home. */
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|GIT|CLAUDE|XDG)_/.test(k)) e[k] = v;
  return { ...e, HOME: home, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_USAGE_DIR: dir + "/usage" };
}
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", "-c", "protocol.file.allow=always", ...a], { env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const repo = (at: string) => { fs.mkdirSync(at, { recursive: true }); git(at, "init", "-q", "-b", "main"); git(at, "commit", "-q", "--allow-empty", "-m", "first"); return at; };
const P = () => home + "/Projects";
const link = (to: string, name: string) => fs.symlinkSync(to, `${P()}/${name}`);
const list = (machine: object = {}, served: { name: string; root: string }[] = []) => addable(served, home, machine, env());
const why = (...a: Parameters<typeof list>) => Object.fromEntries((list(...a).cant ?? []).map(f => [f.folder, f.why]));

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "t1068-")));
  home = dir + "/home";
  fs.mkdirSync(P(), { recursive: true });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("a folder that can't be added says why", () => {
  it("by what its Git files are, with no word of Git's own", () => {
    const app = repo(home + "/Code/app"), other = repo(home + "/Code/other");
    git(app, "worktree", "add", "-q", P() + "/copy", "-b", "a");
    git(app, "worktree", "add", "-q", P() + "/near", "-b", "b");
    put(P() + "/near/.git", `gitdir: ${path.relative(P() + "/near", app)}/.git/worktrees/near\n`);
    git(app, "worktree", "add", "-q", P() + "/orphan", "-b", "c"); fs.rmSync(app + "/.git/worktrees/orphan", { recursive: true });
    git(P(), "clone", "-q", "--bare", app, "store");
    git(P(), "init", "-q", "--separate-git-dir", dir + "/apart", "split");
    fs.mkdirSync(P() + "/linked"); fs.symlinkSync(other + "/.git", P() + "/linked/.git");
    folder(P() + "/dead"); fs.symlinkSync(dir + "/gone", P() + "/dead/.git");
    put(P() + "/stray/.git/note", "x"); put(P() + "/words/.git", "not one"); put(P() + "/huge/.git", "gitdir: " + "a".repeat(9000));
    put(P() + "/shut/.git/HEAD", "x"); fs.chmodSync(P() + "/shut/.git", 0);
    const copy = "It’s another copy of a repo you have elsewhere", broken = "Its Git files are broken", odd = "Its Git files aren’t in the usual place";
    let said;
    try { said = why(); } finally { fs.chmodSync(P() + "/shut/.git", 0o755); }
    expect(said).toEqual({ copy, near: copy, orphan: broken, store: "It’s only a repo’s history, with none of its files to work on", split: odd, linked: odd, dead: broken, stray: broken, words: broken, huge: broken, shut: "Its Git files can’t be read" });
    expect(Object.values(said).join()).not.toMatch(/worktree|bare|HEAD|\.git|submodule|checkout/i);
  });

  it("doesn't wait on a .git that is a pipe", () => {
    fs.mkdirSync(P() + "/pipe"); execFileSync("mkfifo", [P() + "/pipe/.git"]);
    expect(why()).toEqual({ pipe: "Its Git files are broken" });
  });

  it("by who may use it", () => {
    folder(P() + "/closed"); folder(P() + "/fixed"); folder(P() + "/theirs");
    fs.chmodSync(P() + "/closed", 0); fs.chmodSync(P() + "/fixed", 0o555);
    const uid = process.getuid!(), stat = fs.statSync;
    vi.spyOn(fs, "statSync").mockImplementation(((p: any, o: any) => { const s: any = stat(p, o); if (s && String(p).endsWith("/theirs")) s.uid = uid + 1; return s; }) as any);
    try {
      expect(why()).toEqual({ closed: "It can’t be read", fixed: "You can’t write in it", theirs: "It belongs to someone else on this computer" });
    } finally { for (const f of ["closed", "fixed"]) fs.chmodSync(`${P()}/${f}`, 0o755); }
  });

  it("by what is in it", () => {
    repo(P() + "/clients/shop"); folder(P() + "/kept/previews");
    expect(why({ previewsDir: P() + "/kept/previews" })).toEqual({ clients: "There’s a Git repo in it, shop. Look in this folder to add that one", kept: "Ringmaster keeps its own files there" });
  });

  it("by the repo it is in: a home folder kept in Git", () => {
    git(home, "init", "-q"); folder(P() + "/notes");
    expect(why()).toEqual({ notes: "It’s inside another Git repo, ~" });
  });

  it("by the person's own repo in it before a worker's", () => {
    const tally = repo(home + "/Code/tally");
    put(tally + "/.ringmaster/config.json", JSON.stringify({ name: "tally", teamDir: "../../Projects/clients/a-team" }));
    git(tally, "worktree", "add", "-q", P() + "/clients/a-team/eng1", "-b", "x");
    // known by this computer's settings, or only by the board
    for (const of of [[{ projects: [tally] }], [{}, [{ name: "tally", root: tally }]]] as Parameters<typeof list>[]) expect(why(...of)).toEqual({ clients: "A project’s workers have their folders there" });
    repo(P() + "/clients/z/shop");
    for (const of of [[{ projects: [tally] }], [{}, [{ name: "tally", root: tally }]]] as Parameters<typeof list>[]) expect(why(...of)).toEqual({ clients: "There’s a Git repo in it, z/shop. Look in this folder to add that one" });
  });

  it("each of two with one name, told apart by where they lead", () => {
    folder(P() + "/notes"); folder(home + "/Work/notes"); link(home + "/Work/notes", "x");
    for (const f of [P(), home + "/Work"]) fs.chmodSync(f + "/notes", 0o555);
    try {
      expect(list().cant).toEqual(expect.arrayContaining([{ folder: "notes", why: "You can’t write in it" }, { folder: "notes", leads: "~/Work/notes", why: "You can’t write in it" }]));
    } finally { for (const f of [P(), home + "/Work"]) fs.chmodSync(f + "/notes", 0o755); }
  });

  it("by where a link leads", () => {
    folder(dir + "/ro/notes"); folder(repo(home + "/Code/app") + "/src"); fs.chmodSync(dir + "/ro", 0o555);
    link(dir + "/ro/notes", "a"); link(dir + "/ro/notes", "b"); link(home + "/Code/app/src", "c"); link(home, "d"); link("/", "e");
    try {
      expect(list().cant).toEqual([
        { folder: "/", leads: "/", why: "It’s the top of the whole disk" },
        { folder: "home", leads: "~", why: "It holds your home folder" },
        { folder: "notes", leads: `${dir}/ro/notes`, why: `It’s really in ${dir}/ro, where Ringmaster can’t look` },
        { folder: "src", leads: "~/Code/app/src", why: "It’s really in ~/Code/app, where Ringmaster can’t look" },
      ]);
    } finally { fs.chmodSync(dir + "/ro", 0o755); }
  });

  it("when it is a project already, whatever its Git files are now", () => {
    const app = repo(home + "/Code/app");
    git(app, "worktree", "add", "-q", P() + "/copy", "-b", "a"); folder(P() + "/plain"); repo(P() + "/tally");
    expect(list({}, ["copy", "plain", "tally"].map(name => ({ name, root: `${P()}/${name}` })))).toEqual({
      repos: [{ folder: "tally", project: "tally" }], folders: [], cant: [{ folder: "copy", why: "It’s already set up" }, { folder: "plain", why: "It’s already set up" }],
    });
  });
});

describe("the list", () => {
  it("has those apart from the ones that can be added, by name, and nothing about them when there are none", () => {
    repo(P() + "/app"); folder(P() + "/notes");
    expect(list()).toEqual({ repos: [{ folder: "app", project: null }], folders: [{ folder: "notes" }] });
    for (const f of ["b10", "b9"]) put(`${P()}/${f}/.git`, "x");
    expect(list()).toEqual({ repos: [{ folder: "app", project: null }], folders: [{ folder: "notes" }], cant: ["b9", "b10"].map(f => ({ folder: f, why: "Its Git files are broken" })) });
    expect((browse("~/Projects", { home, env: env() }) as any).folders).toEqual([{ folder: "app", git: true }, { folder: "notes" }]);
  });

  it("never names a file, or a folder that is hidden, Ringmaster's own or workers', by any way there", () => {
    const tally = repo(P() + "/tally"), away = repo(home + "/Code/away");
    for (const at of [tally, away]) git(at, "worktree", "add", "-q", at + "-team/eng1", "-b", "x");
    put(P() + "/key.pem", "x"); put(P() + "/.secret/.git", "x"); folder(home + "/.ssh/keys"); folder(dir + "/h/releases"); folder(dir + "/state/tally"); put(P() + "/shown/.git", "x");
    [P() + "/.secret", home + "/.ssh", home + "/.ssh/keys", dir + "/h", dir + "/h/releases", dir + "/state/tally", home + "/Code/away-team", home + "/Code/away-team/eng1", tally + "-team/eng1", P() + "/key.pem", dir + "/gone"].forEach((to, i) => link(to, "way" + i));
    folder(P() + "/previews/x");
    const m = { projects: [tally, away], previewsDir: P() + "/previews" };
    expect(Object.keys(why(m))).toEqual(["shown"]);
    // a project the board has, though this computer's settings don't list it
    expect(Object.keys(why({ ...m, projects: [away] }, [{ name: "tally", root: tally }]))).toEqual(["shown"]);
    // nor by what is in the folder above them
    fs.mkdirSync(home + "/Crew"); fs.renameSync(home + "/Code/away-team", home + "/Crew/away-team");
    put(away + "/.ringmaster/config.json", JSON.stringify({ name: "away", teamDir: "../../Crew/away-team" }));
    expect(why({ ...m, projectsFolder: "~" }).Crew).toBe("A project’s workers have their folders there");
  });

  it("runs no Git in any of them", () => {
    const app = repo(home + "/Code/app");
    git(app, "worktree", "add", "-q", P() + "/copy", "-b", "a");
    git(app, "config", "core.fsmonitor", `touch ${dir}/ran; false`);
    const bin = dir + "/bin/git"; put(bin, `#!/bin/sh\ntouch ${dir}/ran\n`); fs.chmodSync(bin, 0o755);
    vi.stubEnv("PATH", `${dir}/bin:${process.env.PATH}`);
    try { expect(Object.keys(why())).toEqual(["copy"]); } finally { vi.unstubAllEnvs(); }
    expect(fs.existsSync(dir + "/ran")).toBe(false);
  });

  it("reads a project's settings no more often for 70 folders than for one", () => {
    const tally = repo(home + "/Code/tally"), of = tally + "/.ringmaster/config.json", m = { projects: [tally] };
    put(of, JSON.stringify({ name: "tally" }));
    const read = vi.spyOn(fs, "readFileSync"), reads = () => { read.mockClear(); list(m); return read.mock.calls.filter(([f]) => f === of).length; };
    put(P() + "/w0/.git", "x");
    const one = reads();
    expect(one).toBeGreaterThan(0);
    for (let i = 1; i < 70; i++) put(`${P()}/w${i}/.git`, "x");
    expect(reads()).toBe(one);
    expect(list(m).cant).toHaveLength(70);
  });
});
