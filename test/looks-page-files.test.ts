// T366: a look's screenshot older than its branch's head still passes, without --relook, while no commit after it
// touches a file the page loads: board/ (less its capture scripts) and every file outside board/ that board/'s code or
// the board server imports, followed import by import at the head (pageFiles). Only ringmaster's own tree (one with
// core/board/server.mjs) has a known page; in any other project an older screenshot is refused as before.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, env, data, write, read, git, state } from "./helpers/harness";
import { pageFiles } from "../core/looks.mjs";

const looks = (...a: string[]) => execFileSync("node", [CORE + "/looks.mjs", ...a], { env: env(), encoding: "utf8", stdio: "pipe" });
const tryAdd = (look: object, ...a: string[]) => { try { return { ok: true, out: looks("add", JSON.stringify(look), ...a) }; } catch (e) { return { ok: false, out: String((e as { stderr: string }).stderr) }; } };
const t0 = Math.floor(Date.now() / 1000) - 3600;
/** A commit dated `at` seconds after t0, writing each file given. */
const commit = (at: number, msg: string, files: Record<string, string> = {}) => {
  for (const [f, v] of Object.entries(files)) write(path.join(repo, f), v);
  git("add", "-A");
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", msg], { stdio: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: `@${t0 + at}`, GIT_COMMITTER_DATE: `@${t0 + at}` } });
  return git("rev-parse", "--short=7", "HEAD").trim();
};
/** A screenshot taken `at` seconds after t0. */
const shoot = (f: string, at: number) => { write(path.join(repo, f), `pixels ${at}`); fs.utimesSync(path.join(repo, f), t0 + at, t0 + at); };
const look = { id: "L-T1", what: "w", branch: "feat/x", kind: "feature", screenshot: "shots/a.png", target: "ref/target.png" };

/** A small ringmaster-shaped tree: the server imports state, which imports a shared module; the page's code imports a
 *  core module and a type file; other core files, tests and the playbook are imported by nothing the page loads. */
const RINGMASTER = {
  "core/board/server.mjs": 'import { state } from "./state.mjs";\nimport http from "node:http";\n',
  "core/board/state.mjs": 'import {\n  shared,\n} from "../shared.mjs";\nexport const state = () => import("./lazy.mjs");\n',
  "core/board/lazy.mjs": "export const lazy = 1;\n",
  "core/shared.mjs": "export const shared = 1;\n",
  "core/release.mjs": "export const release = 1;\n",
  "core/types.d.ts": "export type T = 1;\n",
  "core/tool-guard.mjs": "// a hook, loaded by no page\n",
  "board/src/main.tsx": "import { release } from '../../core/release.mjs';\nimport type { T } from '../../core/types';\n",
  "board/e2e/t1-capture.mjs": "// the capture script\n",
  "test/a.test.ts": "// a test\n",
  "playbook/PM.md": "# PM\n",
  "ref/target.png": "the reference",
  ".gitignore": "shots/\n",
  ".ringmaster/config.json": '{"name":"ringmaster"}',
  "package.json": '{"version":"1.0.0"}',
};
/** Merges `from` into the current branch at `at` seconds after t0; `fix` files are written into the merge commit itself
 *  (a conflict fix), so its combined diff touches them. */
const merge = (at: number, from: string, fix: Record<string, string> = {}) => {
  const e = { ...process.env, GIT_AUTHOR_DATE: `@${t0 + at}`, GIT_COMMITTER_DATE: `@${t0 + at}` };
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "--no-commit", from], { stdio: "pipe", env: e });
  for (const [f, v] of Object.entries(fix)) write(path.join(repo, f), v);
  git("add", "-A");
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", `Merge ${from}`], { stdio: "pipe", env: e });
  return git("rev-parse", "--short=7", "HEAD").trim();
};

describe("pageFiles: the files the board page loads (T366)", () => {
  beforeEach(() => { git("init", "-q", "-b", "main"); commit(0, "base", RINGMASTER); });

  it("is board/'s code, the server and what they import, import by import; not capture scripts, types, tests or other core", () => {
    const page = pageFiles(repo, "HEAD")!;
    expect([...page].sort()).toEqual([".ringmaster/config.json", "board/src/main.tsx", "core/board/lazy.mjs", "core/board/server.mjs", "core/board/state.mjs", "core/release.mjs", "core/shared.mjs", "package.json"]);
  });

  it("follows export … from, a bare import, a ?query and a TypeScript ./x.js that names x.ts", () => {
    commit(10, "more", {
      "core/board/server.mjs": 'export { a } from "../a.mjs";\nimport "../b.mjs";\n',
      "board/src/main.tsx": "import css from './look.css?raw';\nimport { c } from './c.js';\n",
      "board/src/c.ts": "import { d } from '../../core/d';\n",
      "board/src/look.css": ".a{}\n",
      "core/a.mjs": "", "core/b.mjs": "", "core/d.mjs": "",
    });
    const page = pageFiles(repo, "HEAD")!;
    for (const f of ["core/a.mjs", "core/b.mjs", "board/src/c.ts", "core/d.mjs"]) expect(page.has(f), f).toBe(true);
  });

  it("is null in a tree without the board server: another project's page isn't known", () => {
    git("rm", "-q", "core/board/server.mjs");
    commit(10, "server gone");
    expect(pageFiles(repo, "HEAD")).toBeNull();
  });
});

describe("look gate: a screenshot older than the head (T366)", () => {
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    commit(0, "base", RINGMASTER);
    git("checkout", "-q", "-b", "feat/x");
    commit(10, "T1 step 1: the page", { "board/src/main.tsx": "import { release } from '../../core/release.mjs';\n// v2\n" });
    shoot("shots/a.png", 20);
  });

  it("passes without --relook when the commits since touch only tests, the playbook, types, capture scripts and core the page doesn't load", () => {
    commit(30, "T1 review: tests", { "test/a.test.ts": "// more" });
    commit(31, "T1 review: the guard and the playbook", { "core/tool-guard.mjs": "// v2", "playbook/PM.md": "# PM v2" });
    commit(32, "T1: types and the capture script", { "core/types.d.ts": "export type T = 2;", "board/e2e/t1-capture.mjs": "// v2" });
    // The page doesn't load tool-guard, but posting the look still needs its security review.
    const { branch } = look;
    const head = git("rev-parse", "HEAD").trim(), base = git("rev-parse", "main").trim();
    const hash = (s: string) => createHash("sha256").update(s).digest("hex");
    const digest = hash("Reviewed");
    write(data("taken.json"), [{ id: "T1", agent: "codex" }]);
    write(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", branch, codes: ["T1"], agent: "codex" }));
    write(data("tasks/reports/T1-security.md"), "Reviewed");
    write(data("security-reviews.jsonl"), JSON.stringify({ id: "T1", branch, head, base, author: "codex", provider: "claude", digest }));
    write(state + "/security-verdicts/" + hash(branch + ":" + head) + ".json", { digest, verdict: "clear" });
    const r = tryAdd(look);
    expect(r).toMatchObject({ ok: true });
    expect(read(data("decisions.json")).look[0].relook).toBeUndefined();
    expect(JSON.parse(looks("check"))).toEqual({ ok: ["L-T1"], bad: {} });
  });

  it.each([
    ["board/src/main.tsx", "board/ code"],
    ["core/release.mjs", "a core file the page's code imports"],
    ["core/shared.mjs", "a file the server imports, two imports down"],
    ["core/board/lazy.mjs", "a file the server's state loads with import()"],
    [".ringmaster/config.json", "the config the server reads at run time"],
    ["package.json", "the root package.json, whose version the page shows"],
  ])("is refused when a commit since touches %s (%s), naming the newest such commit", (file) => {
    const first = commit(30, "T1 review: the change", { [file]: "// changed" });
    const newest = commit(31, "T1 review: again", { [file]: "// changed again", "test/a.test.ts": "// t" });
    commit(32, "T1 review: tests", { "test/a.test.ts": "// t2" });
    const r = tryAdd(look);
    expect(r.ok).toBe(false);
    expect(r.out).toContain(`screenshot is older than ${newest} (T1 review: again), which touches ${file}, a file the page loads`);
    expect(r.out).not.toContain(first);
    expect(read(data("decisions.json")).look ?? []).toEqual([]);
  });

  it("a merge that brings in main's page change made before the capture is refused, naming main's commit", () => {
    git("checkout", "-q", "main");
    const onMain = commit(15, "T9: the server's data", { "core/shared.mjs": "// v2" });
    git("checkout", "-q", "feat/x");
    merge(30, "main");
    const r = tryAdd(look);
    expect(r.ok).toBe(false);
    expect(r.out).toContain(`screenshot is older than ${onMain} (T9: the server's data), which touches core/shared.mjs`);
  });

  it("a merge of main that touches nothing the page loads passes", () => {
    git("checkout", "-q", "main");
    commit(15, "T9: tests", { "test/a.test.ts": "// main" });
    git("checkout", "-q", "feat/x");
    merge(30, "main");
    expect(tryAdd(look)).toMatchObject({ ok: true });
  });

  it("a conflict fix inside a merge commit is refused, naming the merge", () => {
    git("checkout", "-q", "main");
    commit(15, "T9: tests", { "test/a.test.ts": "// main" });
    git("checkout", "-q", "feat/x");
    const m = merge(30, "main", { "board/src/main.tsx": "// fixed in the merge" });
    const r = tryAdd(look);
    expect(r.ok).toBe(false);
    expect(r.out).toContain(`screenshot is older than ${m} (Merge main), which touches board/src/main.tsx`);
  });

  it("a restacked branch (its commits rewritten after the capture) is refused for its own page change", () => {
    git("checkout", "-q", "main");
    commit(15, "T9: tests", { "test/a.test.ts": "// main" });
    git("checkout", "-q", "feat/x");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "main"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: `@${t0 + 30}` } });
    const r = tryAdd(look);
    expect(r.ok).toBe(false);
    expect(r.out).toContain("(T1 step 1: the page), which touches board/src/main.tsx");
  });

  it("a --relook counts the page's files too: a commit touching only core the server loads refuses it", () => {
    commit(30, "T1 review: tests", { "test/a.test.ts": "// t" });
    expect(tryAdd(look).ok).toBe(true);
    const fix = commit(40, "T1 review: the server's data", { "core/shared.mjs": "// v2" });
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    const r = tryAdd({ ...look, id: "L-T1b" }, "--relook", "L-T1");
    expect(r.ok).toBe(false);
    expect(r.out).toContain(`re-look of L-T1: ${fix} (T1 review: the server's data) touches core/shared.mjs, after the screenshot`);
  });

  it("in another project's tree (no board server), an older screenshot is refused as before, whatever the commits touch", () => {
    git("rm", "-q", "core/board/server.mjs");
    commit(30, "drop the server");
    const r = tryAdd(look);
    expect(r.ok).toBe(false);
    expect(r.out).toContain("screenshot is older than feat/x's head commit");
  });
});

describe("look gate: a look stays current across a merge of main whose conflict fix shows in no picture (T519)", () => {
  /** Merges main into feat/x at `at` seconds after t0 with a conflict, resolved by writing `fix` (and `extra`, changes
   *  made in the merge beyond the conflict) into the merge commit. */
  const mergeMain = (at: number, fix: Record<string, string>) => {
    const e = { ...process.env, GIT_AUTHOR_DATE: `@${t0 + at}`, GIT_COMMITTER_DATE: `@${t0 + at}` };
    try { execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "--no-commit", "main"], { stdio: "pipe", env: e }); } catch { /* the conflict */ }
    for (const [f, v] of Object.entries(fix)) write(path.join(repo, f), v);
    git("add", "-A");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "Merge main"], { stdio: "pipe", env: e });
  };
  /** main's change at 25 (after the capture): one to the page (core/shared.mjs, looked at on its own card) and one to `clash`. */
  const mainMoves = (clash: string) => {
    git("checkout", "-q", "main");
    commit(25, "T9: lands first", { "core/shared.mjs": "// main's page change", [clash]: "// main's\n" });
    git("checkout", "-q", "feat/x");
  };
  const check = () => JSON.parse(looks("check"));
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    commit(0, "base", RINGMASTER);
    git("checkout", "-q", "-b", "feat/x");
    commit(10, "T1 step 1: the page", { "board/src/main.tsx": "import { release } from '../../core/release.mjs';\n// v2\n", "test/a.test.ts": "// T1's test\n" });
    shoot("shots/a.png", 20);
    expect(tryAdd(look)).toMatchObject({ ok: true });
  });

  it("a fix only in a conflicted file the page doesn't load: the look stands, main's own page change not counted", () => {
    mainMoves("test/a.test.ts");
    mergeMain(30, { "test/a.test.ts": "// T1's test and main's\n" });
    expect(check()).toEqual({ ok: ["L-T1"], bad: {} });
  });

  it("a fix in a file the pictures show: stale, naming it", () => {
    mainMoves("board/src/main.tsx");
    mergeMain(30, { "board/src/main.tsx": "// both\n" });
    const { bad } = check();
    expect(bad["L-T1"]).toMatch(/^stale: feat\/x is at [0-9a-f]{8}, the look was checked at [0-9a-f]+: it merged main in, and the conflict fix touches board\/src\/main\.tsx, which the pictures show: take new pictures$/);
  });

  it("a change inside the merge to a file that didn't conflict: stale, as any moved head", () => {
    mainMoves("test/a.test.ts");
    mergeMain(30, { "test/a.test.ts": "// both\n", "core/tool-guard.mjs": "// slipped in\n" });
    expect(check().bad["L-T1"]).toMatch(/^stale: feat\/x is at [0-9a-f]{8}, the look was checked at [0-9a-f]+$/);
  });

  it("a rebase onto main (its commits rewritten): stale", () => {
    git("checkout", "-q", "main");
    commit(25, "T9: tests", { "playbook/PM.md": "# PM v2" });
    git("checkout", "-q", "feat/x");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "main"], { stdio: "pipe" });
    expect(check().bad["L-T1"]).toMatch(/^stale: /);
  });

  it("in another project's tree (no board server), any fixed file counts as pictured; a clean merge of main stands", () => {
    git("checkout", "-q", "main");
    git("rm", "-q", "core/board/server.mjs");
    commit(25, "server gone", { "playbook/PM.md": "# PM v2" });
    git("checkout", "-q", "feat/x");
    mergeMain(30, {});
    expect(check()).toEqual({ ok: ["L-T1"], bad: {} });
    git("checkout", "-q", "main");
    commit(35, "T9: the test", { "test/a.test.ts": "// main's\n" });
    git("checkout", "-q", "feat/x");
    mergeMain(40, { "test/a.test.ts": "// both\n" });
    expect(check().bad["L-T1"]).toContain("the conflict fix touches test/a.test.ts, which the pictures show");
  });
});
