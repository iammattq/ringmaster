// T379: the site as a tailnet preview. SITE_BASE_PATH switches next.config.mjs's basePath on (unset, the Vercel build is
// as before); site/build.sh --check-base fails a built folder with a link, script, style or font still at the root; and
// `ringmaster merge` of a branch that touches site/ starts the preview's build on the PC and its publish in the
// background, with one line, while a merge that doesn't touch site/ says nothing new. The merges run as the CLI runs
// them against a scratch project, with a stand-in `ringmaster` (RINGMASTER_SITE_PREVIEW_RM) that logs what it was asked.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const BUILD = ROOT + "/site/build.sh";
let dir: string, repo: string, state: string, team: string, calls: string;

function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));

describe("the basePath switch (next.config.mjs)", () => {
  /** next.config.mjs as Next loads it, in a node of its own with SITE_BASE_PATH `v` (unset for undefined). */
  const load = async (v: string | undefined) => {
    const e = { ...process.env };
    if (v === undefined) delete e.SITE_BASE_PATH; else e.SITE_BASE_PATH = v;
    const r = spawnSync("node", ["--input-type=module", "-e", `import(${JSON.stringify(ROOT + "/site/next.config.mjs")}).then(m => console.log(JSON.stringify(m.default)))`], { env: e, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout);
  };

  it("unset: no basePath, so the Vercel build stays at the root", async () => {
    const c = await load(undefined);
    expect(c).not.toHaveProperty("basePath");
    expect(c.env.BASE_PATH).toBe("");
    expect(c.output).toBe("export");
  });

  it("SITE_BASE_PATH=/preview/site: the basePath, and BASE_PATH for the layout's themes link", async () => {
    const c = await load("/preview/site");
    expect(c.basePath).toBe("/preview/site");
    expect(c.env.BASE_PATH).toBe("/preview/site");
  });

  it("a malformed path is refused, not built under it", async () => {
    await expect(load("preview/site/")).rejects.toThrow(/SITE_BASE_PATH is a path like \/preview\/site/);
  });

  it("the layout's themes link carries the base path (Next prefixes only its own assets)", () => {
    const layout = fs.readFileSync(ROOT + "/site/app/layout.tsx", "utf8");
    expect(layout).toContain("href={`${process.env.BASE_PATH ?? ''}/levain/themes.css`}");
    expect(layout).not.toContain('href="/levain/themes.css"');
  });
});

describe("site/build.sh --check-base", () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t379-")); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const check = (d: string) => spawnSync(BUILD, ["--check-base", "/preview/site", d], { encoding: "utf8" });

  it("passes a build whose links, scripts, styles and fonts are all under the base (a preconnect to / is no load)", () => {
    write(dir + "/index.html", '<link rel="preconnect" href="/" crossorigin=""/><link rel="stylesheet" href="/preview/site/levain/themes.css"/><script src="/preview/site/_next/static/chunks/a.js"></script><a href="#how">x</a><a href="https://github.com/x">g</a><a href="/preview/site">home</a>');
    write(dir + "/_next/static/chunks/a.css", "@font-face{src:url(../media/inter.woff2)}b{background:url(/preview/site/_next/x.png)}");
    const r = check(dir);
    expect(r.status, r.stderr).toBe(0);
  });

  it("fails naming each ref still at the root, in HTML and CSS", () => {
    write(dir + "/index.html", '<link rel="stylesheet" href="/levain/themes.css"/><script src="/_next/static/chunks/a.js"></script><a href="/preview/sitex/">near miss</a>');
    write(dir + "/_next/static/chunks/a.css", "@font-face{src:url(/_next/static/media/inter.woff2)}");
    const r = check(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("still point at the root, not under /preview/site");
    for (const ref of ['href="/levain/themes.css"', 'src="/_next/static/chunks/a.js"', 'href="/preview/sitex/"', "url(/_next/static/media/inter.woff2)"]) expect(r.stderr).toContain(ref);
  });
});

describe("merge: the site preview after a merge that touches site/", () => {
  function env(extra: Record<string, string> = {}) {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
    return { ...e, RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PM: "1", RINGMASTER_SITE_PREVIEW_RM: dir + "/fake-ringmaster", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
  }
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
  const git = (...a: string[]) => gitIn(repo, ...a);
  function commit(cwd: string, file: string, body: string, msg: string) {
    write(path.join(cwd, file), body);
    gitIn(cwd, "add", file);
    gitIn(cwd, "commit", "-qm", msg);
  }
  /** A card on `branch` with one commit changing `file`, its merge decide answered Merge. */
  function card(code: string, branch: string, file: string) {
    const tree = path.join(team, code);
    git("worktree", "add", "-q", "-b", branch, tree, "main");
    const b = read(data("team-status.json"));
    b.people.push({ who: code.toLowerCase(), tree, now: "work" });
    write(data("team-status.json"), b);
    commit(tree, file, `${code}\n`, `${code}: the work`);
    const q = read(data("decisions.json"));
    q.decide.push({ id: `D-${code}`, title: `Merge: the ${code} work (${code})`, kind: "feature", branch, head: gitIn(tree, "rev-parse", "--short=10", "HEAD"), rec: "Merge" });
    write(data("decisions.json"), q);
    write(data("decisions-answers.json"), { ...read(data("decisions-answers.json")), [`D-${code}`]: "Merge" });
  }
  const merge = (branch: string, id: string) => {
    const r = spawnSync("node", [`${CORE}/merge.mjs`, branch, id], { env: env(), encoding: "utf8", cwd: repo });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const siteLines = (out: string) => out.split("\n").filter(l => l.startsWith("site: "));
  /** The stand-in's calls, once `n` have been logged (the job runs in the background). */
  async function callsAfter(n: number) {
    for (let i = 0; i < 100; i++) {
      const got = fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : [];
      if (got.length >= n) return got;
      await new Promise(r => setTimeout(r, 50));
    }
    return fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : [];
  }
  /** The stand-in `ringmaster`: logs its args (and HEAVY_COMMIT and cwd), and for heavy brings back a built page into
   *  its --out dir (as the PC build would) and exits `heavyCode`. */
  const fake = (heavyCode = 0) => write(dir + "/fake-ringmaster", `#!/bin/sh\nprintf '%s|%s|%s\\n' "$*" "$HEAVY_COMMIT" "$PWD" >> '${calls}'\nif [ "$1" = heavy ]; then mkdir -p "$8" && echo page > "$8/index.html"; exit ${heavyCode}; fi\nexit 0\n`);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t379-"));
    repo = `${dir}/proj-${path.basename(dir)}`;
    state = dir + "/state";
    team = dir + "/team";
    calls = dir + "/calls.log";
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    commit(repo, "site/build.sh", "#!/bin/sh\n", "start");
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(data("decisions-answers.json"), {});
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    write(dir + "/machine.json", {});
    fake();
    fs.chmodSync(dir + "/fake-ringmaster", 0o755);
  });
  afterEach(() => {
    fs.rmSync(`/tmp/ringmaster/${path.basename(repo)}`, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("touches site/: one line, then the build on the PC at the merged commit and the publish, in the background", async () => {
    card("T901", "feature/t901-site", "site/app/page.tsx");
    const m = merge("feature/t901-site", "D-T901");
    expect(m.code, m.err).toBe(0);
    const merged = git("rev-parse", "--short=10", "main");
    expect(siteLines(m.out)).toEqual([`site: the site touched, so its tailnet preview is rebuilding on the PC at ${merged} and publishing in the background (its result in ${state}/site-preview.log)`]);
    const out = `/tmp/ringmaster/${path.basename(repo)}/site-preview-${merged}`;
    const [heavy, publish] = await callsAfter(2);
    // the stand-in's heavy filled the job's dir before the publish
    expect(heavy).toBe(`heavy site preview after feature/t901-site --kind build --on pc --out ${out} sh -c SITE_BASE_PATH=/preview/site site/build.sh '${out}'|${merged}|${repo}`);
    expect(publish).toBe(`previews publish site ${out}|${merged}|${repo}`);
    // the job's own dir (the stand-in heavy filled it) is gone once it ends
    for (let i = 0; i < 100 && fs.existsSync(out); i++) await new Promise(r => setTimeout(r, 50));
    expect(fs.existsSync(out)).toBe(false);
  });

  it("a failed build publishes nothing, and the merge still stands", async () => {
    fake(1);
    card("T902", "feature/t902-site", "site/app/globals.css");
    const m = merge("feature/t902-site", "D-T902");
    expect(m.code, m.err).toBe(0);
    expect(siteLines(m.out)).toHaveLength(1);
    expect(git("log", "-1", "--format=%s", "main")).toContain("D-T902");
    // the job's end: its heavy logged and its dir removed (no publish came between)
    const out = `/tmp/ringmaster/${path.basename(repo)}/site-preview-${git("rev-parse", "--short=10", "main")}`;
    const got = await callsAfter(1);
    for (let i = 0; i < 100 && fs.existsSync(out); i++) await new Promise(r => setTimeout(r, 50));
    expect(fs.existsSync(out)).toBe(false);
    expect(fs.readFileSync(calls, "utf8").trim().split("\n")).toEqual(got);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatch(/^heavy /);
  });

  it("doesn't touch site/: no site line and nothing started", async () => {
    card("T903", "feature/t903-core", "core/x.mjs");
    const m = merge("feature/t903-core", "D-T903");
    expect(m.code, m.err).toBe(0);
    expect(siteLines(m.out)).toEqual([]);
    expect(fs.existsSync(state + "/site-preview.log")).toBe(false);
    await new Promise(r => setTimeout(r, 300));
    expect(fs.existsSync(calls)).toBe(false);
  });
});
