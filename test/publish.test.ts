// Publish a release to the public repo (T304, D-T304): the tag's tracked tree as one commit on the public main, as the
// public author, tagged, with a GitHub release carrying the notes; refused, with nothing pushed, on a private name; a
// second run does nothing. A local bare repo stands in for GitHub and a stub `gh` for the GitHub CLI.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { ghRepo, parseAuthor, publish } from "../core/publish.mjs";
// @ts-ignore
import { findNames, namesRegex, privateNames } from "../core/private-check.mjs";
// @ts-ignore
import { newer } from "../core/publish.mjs";
// @ts-ignore
import { cutRun } from "../core/release.mjs";

const ROOT = path.resolve(__dirname, "..");
const AUTHOR = { name: "pubname", email: "1+pubname@users.noreply.github.com" };
const NOTES = "Features: the dock opens (T1)\nFixes: the tower stands (T2)";
let dir: string, src: string, bare: string, gh: string;
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=private@example.com", "-c", "user.name=private", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const pub = (...a: string[]) => at(bare, ...a);
const ghLog = () => (fs.existsSync(dir + "/gh.log") ? fs.readFileSync(dir + "/gh.log", "utf8") : "");
const run = (o: object = {}) => publish({ root: src, tag: "v0.2.0", repo: bare, author: AUTHOR, notes: NOTES, names: ["sample-secret"], work: dir + "/work", gh, title: "proj v0.2.0", ...o });
const env = () => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: src, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_GH: gh };
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t304-"));
  src = dir + "/proj";
  bare = dir + "/public.git";
  // the stub gh: auth status by $dir/auth, a release by its file in $dir/releases, every call logged
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh
d='${dir}'
echo "$*" >> "$d/gh.log"
case "$1 $2" in
  "auth status") exit "$(cat "$d/auth" 2>/dev/null || echo 0)" ;;
  "release view") [ -f "$d/releases/$3" ] ;;
  "release create") t="$3"; mkdir -p "$d/releases"; while [ $# -gt 0 ]; do [ "$1" = --notes-file ] && cp "$2" "$d/releases/$t"; shift; done; exit 0 ;;
esac
`);
  fs.chmodSync(gh, 0o755);
  // the private project: history the public copy must never carry, then the tagged tree
  fs.mkdirSync(src);
  at(src, "init", "-q", "-b", "main");
  put(src + "/history-only.txt", "a private draft, removed before the tag\n");
  put(src + "/app.js", "console.log('old')\n");
  at(src, "add", "-A"); at(src, "commit", "-q", "-m", "private history");
  fs.rmSync(src + "/history-only.txt");
  put(src + "/app.js", "console.log('v0.2.0')\n");
  put(src + "/bin/run", "#!/bin/sh\necho run\n"); fs.chmodSync(src + "/bin/run", 0o755);
  fs.symlinkSync("app.js", src + "/link.js");
  put(src + "/.gitignore", "build/\nprivate/\n");
  put(src + "/build/kept.txt", "tracked though ignored\n");
  put(src + "/logo.bin", "\u0000binary\n");
  at(src, "add", "-A"); at(src, "add", "-f", "build/kept.txt"); at(src, "commit", "-q", "-m", "the release");
  at(src, "tag", "-a", "v0.2.0", "-m", `v0.2.0\n\n${NOTES}`);
  // main moves on past the tag; untracked files never go
  put(src + "/app.js", "console.log('next')\n"); at(src, "commit", "-q", "-am", "next work");
  put(src + "/private/notes.md", "sample-secret's plan\n");
  // the public repo: one earlier snapshot on main
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  const seed = dir + "/seed";
  execFileSync("git", ["clone", "-q", bare, seed], { stdio: "ignore" });
  at(seed, "symbolic-ref", "HEAD", "refs/heads/main");
  put(seed + "/README.md", "first snapshot\n");
  at(seed, "add", "-A"); at(seed, "commit", "-q", "-m", "first snapshot"); at(seed, "push", "-q", "origin", "main");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("release publish (T304)", () => {
  it("puts the tag's tree on the public main as one commit by the public author, tagged, with its release and notes", () => {
    const seed = pub("rev-parse", "main");
    const r = run();
    expect(r.hits).toEqual([]);
    expect(r.did).toEqual(["pushed v0.2.0's snapshot to the public main and tagged it v0.2.0", "made the GitHub release v0.2.0"]);
    const head = pub("rev-parse", "main");
    expect(pub("rev-parse", "v0.2.0^{commit}")).toBe(head);
    expect(pub("cat-file", "-t", "v0.2.0")).toBe("tag");
    expect(pub("rev-list", "--parents", "-n", "1", head)).toBe(`${head} ${seed}`);
    // the commit holds exactly the tag's tracked tree: modes, the link, the force-added file; nothing untracked
    expect(pub("rev-parse", "main^{tree}")).toBe(at(src, "rev-parse", "v0.2.0^{tree}"));
    expect(pub("ls-tree", "-r", "--name-only", "main").split("\n")).toEqual([".gitignore", "app.js", "bin/run", "build/kept.txt", "link.js", "logo.bin"]);
    expect(pub("log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "main")).toBe(`pubname <${AUTHOR.email}>|pubname <${AUTHOR.email}>|proj v0.2.0`);
    expect(pub("for-each-ref", "refs/tags/v0.2.0", "--format=%(taggername) %(taggeremail)|%(contents:body)").trim()).toBe(`pubname <${AUTHOR.email}>|${NOTES}`);
    // none of the private history reached the stand-in: no private commit, no removed file's blob, one new commit
    for (const c of at(src, "rev-list", "--all").split("\n")) expect(spawnSync("git", ["-C", bare, "cat-file", "-e", c]).status).not.toBe(0);
    const draft = at(src, "rev-parse", "main~2:history-only.txt");
    expect(spawnSync("git", ["-C", bare, "cat-file", "-e", draft]).status).not.toBe(0);
    expect(pub("rev-list", "--count", "main")).toBe("2");
    // gh: signed in checked, the release made on the pushed tag with the notes
    expect(ghLog()).toContain("auth status");
    expect(ghLog()).toMatch(/release create v0\.2\.0 --repo \S+ --verify-tag --title v0\.2\.0 --notes-file /);
    expect(fs.readFileSync(dir + "/releases/v0.2.0", "utf8")).toBe(NOTES + "\n");
    // the binary files new since the public head are named, to be looked at
    expect(r.binaries).toEqual(["logo.bin"]);
    // the work folder is cleaned up
    expect(fs.existsSync(dir + "/work")).toBe(false);
  });

  it("a private name in the snapshot or the notes refuses it, naming the file and line, with nothing pushed", () => {
    put(src + "/docs/guide.md", "# Guide\n\nas Sample Secret does it\n");
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "guide");
    at(src, "tag", "-f", "-a", "v0.2.0", "-m", "v0.2.0");
    const before = pub("for-each-ref");
    const r = run();
    expect(r.hits).toEqual([{ file: "docs/guide.md", line: 3, text: "as Sample Secret does it" }]);
    expect(r.did).toEqual([]);
    expect(pub("for-each-ref")).toBe(before);
    expect(ghLog()).not.toContain("release create");
    // in the notes, or in a path
    at(src, "tag", "-d", "v0.2.0"); at(src, "rm", "-q", "docs/guide.md"); put(src + "/sample_secret.txt", "x\n");
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "renamed"); at(src, "tag", "-a", "v0.2.0", "-m", "v0.2.0");
    const r2 = run({ notes: "Features: the SampleSecret import" });
    expect(r2.hits.map((h: any) => `${h.file}:${h.line}`)).toEqual(["sample_secret.txt:0", "(the release notes):1"]);
    expect(pub("for-each-ref")).toBe(before);
  });

  it("a name in a binary file's raw bytes or a link's target refuses it; changed binaries are listed in --dry", () => {
    put(src + "/docs/shot.png", "\u0089PNG\u0000\u0000tEXtComment\u0000made for Sample-Secret\u0000");
    fs.symlinkSync("../sample_secret/notes.md", src + "/docs/notes.md");
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "shots"); at(src, "tag", "-f", "-a", "v0.2.0", "-m", "v0.2.0");
    const logged: string[] = [];
    const r = run({ dry: true, log: (l: string) => logged.push(l) });
    expect(r.hits).toEqual([
      { file: "docs/notes.md", line: 0, text: "(its link target: ../sample_secret/notes.md)" },
      { file: "docs/shot.png", line: 0, text: expect.stringMatching(/^\(binary: "Sample-Secret" at byte \d+\)$/) },
    ]);
    expect(r.binaries).toEqual(["docs/shot.png", "logo.bin"]);
    expect(logged.join("\n")).toContain("binary files new or changed since the last public snapshot (look at them): docs/shot.png, logo.bin");
  });

  it("refuses a version older than one the public repo has, on its head or anywhere, with nothing pushed", () => {
    run();
    const refs = pub("for-each-ref");
    at(src, "tag", "-a", "v0.1.9", "v0.2.0^{commit}", "-m", "v0.1.9");
    expect(() => run({ tag: "v0.1.9" })).toThrow(/the public repo already has v0\.2\.0, newer than v0\.1\.9: the public code never goes back a version/);
    // a newer tag off the head counts too (v0.10.0 > v0.9.0 by number, not by text)
    const seed = dir + "/seed";
    at(seed, "fetch", "-q", "origin"); at(seed, "tag", "v0.10.0", "origin/main~1"); at(seed, "push", "-q", "origin", "v0.10.0");
    at(src, "tag", "-a", "v0.9.0", "v0.2.0^{commit}", "-m", "v0.9.0");
    expect(() => run({ tag: "v0.9.0" })).toThrow(/already has v0\.10\.0, newer than v0\.9\.0/);
    expect(pub("for-each-ref").split("\n").filter(l => !l.endsWith("refs/tags/v0.10.0"))).toEqual(refs.split("\n"));
    expect(ghLog()).not.toMatch(/release create v0\.(1\.9|9\.0)/);
  });

  it("run twice for one version, the second does nothing; with the tag there and no release, it only makes the release", () => {
    run();
    const refs = pub("for-each-ref"), calls = ghLog().split("\n").length;
    const again = run();
    expect(again).toEqual({ did: [], hits: [], binaries: [] });
    expect(pub("for-each-ref")).toBe(refs);
    expect(ghLog().split("\n").slice(calls - 1).join("\n")).not.toContain("release create");
    // the release gone (the stub knows a release by its file), the tag still there
    fs.rmSync(dir + "/releases/v0.2.0");
    expect(run().did).toEqual(["made the GitHub release v0.2.0"]);
    expect(pub("for-each-ref")).toBe(refs);
  });

  it("gh not signed in, or no such tag: stops before anything is cloned or pushed", () => {
    const before = pub("for-each-ref");
    fs.writeFileSync(dir + "/auth", "1");
    expect(() => run()).toThrow(/gh isn't signed in to GitHub/);
    expect(() => run({ gh: dir + "/bin/no-gh" })).toThrow(/gh isn't installed/);
    fs.writeFileSync(dir + "/auth", "0");
    expect(() => run({ tag: "v9.9.9" })).toThrow(/there's no tag v9\.9\.9/);
    expect(pub("for-each-ref")).toBe(before);
    expect(fs.existsSync(dir + "/work")).toBe(false);
  });

  it("--dry checks the snapshot and pushes nothing", () => {
    const before = pub("for-each-ref");
    const r = run({ dry: true });
    expect(r).toEqual({ did: [], hits: [], binaries: ["logo.bin"] });
    expect(pub("for-each-ref")).toBe(before);
    expect(ghLog()).toBe("");
  });

  it("the CLI: notes from the tag, names from the machine config, author from the config; a hit exits 2", () => {
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicRepo: bare, publicAuthor: `pubname <${AUTHOR.email}>` }));
    put(dir + "/machine.json", JSON.stringify({ projects: [src, dir + "/sample-secret", dir + "/levain-ds"] }));
    put(dir + "/sample-secret/.ringmaster/config.json", JSON.stringify({ name: "sample-secret", pmName: "pm-codeword" }));
    put(src + "/x.md", "the codeword\n");
    at(src, "add", "-f", "x.md"); at(src, "commit", "-q", "-m", "x"); at(src, "tag", "-f", "-a", "v0.3.0", "-m", `v0.3.0\n\n${NOTES}`);
    const cli = (...a: string[]) => spawnSync("node", [ROOT + "/core/release.mjs", "publish", ...a], { cwd: src, encoding: "utf8", env: env() });
    let r = cli("v0.3.0");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("x.md:1: the codeword");
    expect(r.stderr).toContain("v0.3.0 not published: 1 mention of a private project");
    at(src, "rm", "-q", "x.md"); at(src, "commit", "-q", "-m", "gone"); at(src, "tag", "-f", "-a", "v0.3.0", "-m", `v0.3.0\n\n${NOTES}`);
    r = cli("v0.3.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("pushed v0.3.0's snapshot to the public main");
    expect(fs.readFileSync(dir + "/releases/v0.3.0", "utf8")).toBe(NOTES + "\n");
    expect(pub("log", "-1", "--format=%an|%s", "main")).toBe("pubname|proj v0.3.0");
    r = cli("v0.3.0");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("already published");
  });

  it("the CLI without publicAuthor or publicRepo says which is missing", () => {
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj" }));
    const cli = () => spawnSync("node", [ROOT + "/core/release.mjs", "publish", "v0.2.0"], { cwd: src, encoding: "utf8", env: env() });
    expect(cli().stderr).toContain('no public repository ("publicRepo"');
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicRepo: bare }));
    expect(cli().stderr).toContain("publicAuthor should read");
  });
});

describe("the Cut item's tag command (T304)", () => {
  it("ends with release publish when the project has a public repo, and not otherwise", () => {
    const v = { version: "v0.2.0", items: ["T1"], status: "ready" };
    const lines = [{ text: "the dock opens (T1)", release: null }];
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj" }));
    expect(cutRun(v, lines, src).commands[0]).not.toContain("release publish");
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicRepo: bare }));
    expect(cutRun(v, lines, src).commands[0]).toMatch(/push origin v0\.2\.0; fi && RINGMASTER_PROJECT='[^']+\/proj' ringmaster release publish v0\.2\.0$/);
  });
});

describe("the private-names check (T249, core/private-check.mjs)", () => {
  it("names each project by its name, folder and PM, leaving levain and ringmaster out", () => {
    expect(privateNames([
      { name: "codename", project: "/p/sample-game", pmName: "pm-codename" },
      { name: "levain", project: "/p/levain-ds", pmName: "pm-levain" },
      { name: "ringmaster", project: "/p/ringmaster", pmName: "pm-ringmaster" },
    ], ["Other Thing"])).toEqual(["codename", "sample-game", "other thing"]);
  });
  it("matches any case and any join", () => {
    const re = namesRegex(["sample-game"]);
    for (const s of ["sample-game", "Sample Game", "samplegame", "SAMPLE_GAME", "sample.game"]) expect(re.test(s)).toBe(true);
    expect(re.test("a sample of the game")).toBe(false);
    expect(namesRegex([])).toBe(null);
    expect(findNames(dir, [])).toEqual([]);
  });
  it("compares versions by number", () => {
    expect(newer("v0.10.0", "v0.9.3")).toBe(true);
    expect(newer("v0.2.0", "v0.2.0")).toBe(false);
    expect(newer("v1.0.0", "v0.99.99")).toBe(true);
    expect(newer("latest", "v0.1.0")).toBe(false);
  });
  it("reads GitHub URLs and the author", () => {
    for (const u of ["https://github.com/o/n", "https://github.com/o/n.git", "git@github.com:o/n.git", "ssh://git@github.com/o/n"]) expect(ghRepo(u)).toBe("o/n");
    expect(parseAuthor("pubname <1+pubname@users.noreply.github.com>")).toEqual({ name: "pubname", email: "1+pubname@users.noreply.github.com" });
    expect(() => parseAuthor("pubname")).toThrow(/Name <email>/);
  });
});
