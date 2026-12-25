// T602 (D-effq B): a branch's tier comes from the cards dispatch assigned it (the `launched` stamp `ringmaster team`
// writes), not every code its slug names; a harness file changed only in its comments may take the S route.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assignedCodes, branchTier, codeLines, commentable, commentOnly, fixCodes, notSmall } from "../core/tiers.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";

const launched = (branch: string, codes: string[], at = "2026-12-12T00:00:00Z") => ({ at, kind: "launched", codes, branch, tier: "S" });

describe("the cards assigned to a branch decide its tier", () => {
  const taken = [
    { id: "T585", text: "comment minors", at: "t", tier: "S" },
    { id: "T560", text: "review dialog", at: "t", tier: "V" },
    { id: "T523", text: "test fix", at: "t", tier: "S" },
    { id: "T522", text: "the test", at: "t", tier: "L" },
  ];

  it("T585's shape: an S card on a branch whose slug also names a V card is S", () => {
    const events = [launched("fix/t585-t560-comment-minors", ["T585"])];
    expect(assignedCodes("fix/t585-t560-comment-minors", events)).toEqual(["T585"]);
    expect(fixCodes("fix/t585-t560-comment-minors", "fix/t585-t560-comment-minors", events)).toEqual(["T585"]);
    expect(branchTier("fix/t585-t560-comment-minors", taken, events)).toBe("S");
  });

  it("T523's shape: an S card on a branch whose slug also names an L card is S", () => {
    const events = [launched("t523-t522-test-fix", ["T523"])];
    expect(branchTier("t523-t522-test-fix", taken, events)).toBe("S");
  });

  it("with no launch on record the slug's codes stand, as before (mixed tiers: no tier)", () => {
    expect(assignedCodes("fix/t585-t560-comment-minors", [])).toBeNull();
    expect(branchTier("fix/t585-t560-comment-minors", taken, [launched("fix/other", ["T585"])])).toBeNull();
  });

  it("the latest launch on the branch is the one read; other kinds and other branches are ignored", () => {
    const events = [
      launched("fix/t585-t560-comment-minors", ["T560"], "2026-12-11T00:00:00Z"),
      { at: "2026-12-12T01:00:00Z", kind: "back", code: "T560", branch: "fix/t585-t560-comment-minors" },
      launched("fix/t585-t560-comment-minors", ["T585"], "2026-12-12T00:00:00Z"),
      launched("fix/t999", ["T560"], "2026-12-12T02:00:00Z"),
    ];
    expect(assignedCodes("fix/t585-t560-comment-minors", events)).toEqual(["T585"]);
  });

  it("a batch dispatched with three briefs carries all three", () => {
    const t = ["T160", "T161", "T162"].map(id => ({ id, text: id, at: "t", tier: "S" }));
    const events = [launched("fix/t160-t162", ["T160", "T161", "T162"])];
    expect(fixCodes("fix/t160-t162", "fix/t160-t162", events)).toEqual(["T160", "T161", "T162"]);
    expect(branchTier("fix/t160-t162", t, events)).toBe("S");
  });
});

describe("comment-only changes (codeLines, commentOnly)", () => {
  // no / in its code: only // and /* open comments
  const before = [
    "#!/usr/bin/env node",
    "// a header",
    "import fs from \"node:fs\";",
    "/** a doc",
    " *  comment */",
    "export const url = \"http://x//y\"; // trailing",
    "const half = (a + b) * 0.5;",
    "const t = `one ${ { a: \"}\" }.a } // not a comment ${`inner // ${x}`}`;",
    "",
  ].join("\n");

  it("scans code, strings and templates, dropping only the comments", () => {
    expect(codeLines(before, "a.mjs")).toEqual([
      "#!/usr/bin/env node",
      "",
      "import fs from \"node:fs\";",
      "",
      "",
      "export const url = \"http://x//y\";",
      "const half = (a + b) * 0.5;",
      "const t = `one ${ { a: \"}\" }.a } // not a comment ${`inner // ${x}`}`;",
      "",
    ]);
  });

  it("a pure comment edit in a file with no / in its code is comment-only", () => {
    const after = before
      .replace("// a header", "// a better header\n\n// and a second line")
      .replace("// trailing", "// a trailing note, reworded")
      .replace("/** a doc", "/** a doc,\n *  now longer");
    expect(commentOnly(before, after, "core/a.mjs")).toBe(true);
    expect(commentOnly("f(); // a\n", "f(); /* b */\n", "core/a.mjs")).toBe(true);
    expect(commentOnly("const a: number = 1; // one\n", "const a: number = 1; // uno\n", "core/a.ts")).toBe(true);
  });

  it("any code change, a string or template that looks like a comment, or an indent isn't", () => {
    expect(commentOnly(before, before.replace("* 0.5", "* 0.25"), "core/a.mjs")).toBe(false);
    expect(commentOnly(before, before.replace("http://x//y", "http://x//z"), "core/a.mjs")).toBe(false);
    expect(commentOnly(before, before.replace("// not a comment", "// still not a comment"), "core/a.mjs")).toBe(false);
    expect(commentOnly(before, before.replace("import fs", "  import fs"), "core/a.mjs")).toBe(false);
    // a comment wrapped round code takes the code out
    expect(commentOnly(before, before.replace("const half", "// const half"), "core/a.mjs")).toBe(false);
    // a removed /**/ doesn't join tokens
    expect(commentOnly("returnx;\n", "return/**/x;\n", "core/a.mjs")).toBe(false);
    expect(commentOnly("return x;\n", "return /* why */ x;\n", "core/a.mjs")).toBe(false);
  });

  it("a / in code that opens no comment (a regex or a division, anywhere in the file) is can't-tell", () => {
    expect(codeLines(before + "const re = /a/g;\n", "a.mjs")).toBeNull();
    expect(commentOnly(before + "const re = /a/g;\n", before.replace("// a header", "// reworded") + "const re = /a/g;\n", "core/a.mjs")).toBe(false);
    expect(codeLines("const h = x / 2; // half\n", "a.mjs")).toBeNull();
    expect(codeLines("const ok = !/a/.test(s); // why\n", "a.mjs")).toBeNull();
    // every shape the reviews traced (each would hide code() if a division were read as a regex): all null
    const hides = (line: string, file = "core/a.mjs") => commentOnly(line + "\n", line.replace("code()", "evil()") + "\n", file);
    for (const [line, file] of [
      ['x = a++ / b; s = "/ // " + code();', "a.mjs"],
      ['x = a-- / b; s = "/ // " + code();', "a.mjs"],
      ['y = opts.default / 2; s = "/ // " + code();', "a.mjs"],
      ['y = x.in / 2; s = "/ // " + code();', "a.mjs"],
      ['y = x?.of / 2; s = "/ // " + code();', "a.mjs"],
      ['z = obj.if(a) / 2; s = "/ // " + code();', "a.mjs"],
      ['x = 1. / 2; s = "/ // " + code();', "a.mjs"],
      ['x = of / 2; s = "/ // " + code();', "a.mjs"],
      ['x = yield / 2; s = "/ // " + code();', "a.mjs"],
      ['x = await / 2; s = "/ // " + code();', "a.mjs"],
      ['x = { default: 1, y: default / 2 }; s = "/ // " + code();', "a.mjs"],
      ['for await (const x of y) /a/.test(x); s = "/ // " + code();', "a.mjs"],
      ['export default /[//]/; s = "/ // " + code();', "a.mjs"],
      ['x = café / 2; s = "/ // " + code();', "a.mjs"],
      ['class R extends /[//]/.constructor { m() { return code(); } }', "a.mjs"],
      ['import a from "a"\n/[//]/.test(s) && code()', "a.mjs"],
      ['y = x! / 2; s = "/ // " + code();', "a.ts"],
      ['x = m as Foo<T> / 2; s = "/ // " + code();', "a.ts"],
    ]) {
      expect(codeLines(line, file), line).toBeNull();
      expect(hides(line, `core/${file}`), line).toBe(false);
    }
  });

  it("other can't-tell files and other languages are never comment-only", () => {
    // JSX text can hold //
    const jsx = "export const A = () => <div>// hi</div>;\n";
    expect(codeLines(jsx, "a.tsx")).toBeNull();
    expect(commentOnly(jsx, jsx.replace("hi", "ho"), "core/a.tsx")).toBe(false);
    // left open
    expect(codeLines("const s = 'open\n", "a.mjs")).toBeNull();
    expect(codeLines("/* open\n", "a.mjs")).toBeNull();
    expect(codeLines("const t = `open ${x\n", "a.mjs")).toBeNull();
    // other line ends hide code after a // comment
    expect(codeLines("// note\rprocess.exit(1);\n", "a.mjs")).toBeNull();
    expect(codeLines("// note\u2028process.exit(1);\n", "a.mjs")).toBeNull();
    expect(commentOnly("a;\n", "a;\n// note\rprocess.exit(1);\n", "core/a.mjs")).toBe(false);
    expect(commentOnly("# a\n", "# b\n", "core/a.sh")).toBe(false);
  });

  it("which harness files may: not guard files, not HARNESS_FILES, not tests", () => {
    expect(commentable("core/next.mjs")).toBe(true);
    expect(commentable("bin/x.js")).toBe(true);
    expect(commentable("core/merge.mjs")).toBe(false);
    expect(commentable("core/settings/a.mjs")).toBe(false);
    expect(commentable("vitest.config.ts")).toBe(false);
    expect(commentable("core/x.test.mjs")).toBe(false);
    expect(commentable("core/test/x.mjs")).toBe(false);
    expect(commentable("core/report.sh")).toBe(false);
  });

  it("notSmall lets a comment-only harness file through and still counts its lines", () => {
    const diff = [{ file: "core/next.mjs", lines: 4 }, { file: "core/merge.mjs", lines: 2 }, { file: "core/x.test.mjs", lines: 2 }];
    const all = () => true;
    expect(notSmall(diff)).toEqual(expect.arrayContaining([expect.stringContaining("harness paths (core/next.mjs, core/x.test.mjs)")]));
    const why = notSmall(diff, 1, all);
    expect(why.join("; ")).toContain("guard files (core/merge.mjs)");
    expect(why.join("; ")).toContain("harness paths (core/x.test.mjs)");
    expect(why.join("; ")).not.toContain("core/next.mjs");
    expect(notSmall([{ file: "core/next.mjs", lines: 60 }], 1, all)).toEqual([expect.stringContaining("60 changed lines, over 50")]);
  });
});

/* ---------------- the S merge, run as the CLI runs it ---------------- */

let dir: string, repo: string, state: string, team: string;
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const PM = { RINGMASTER_PM: "1" };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(script: string, args: string[] = [], extra: Record<string, string> = PM) {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
function member(name: string, branch: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree, now: `${name}'s task` });
  write(data("team-status.json"), b);
  return tree;
}
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");
const lines = (n: number, tag = "x") => Array.from({ length: n }, (_, i) => `${tag}${i}`).join("\n") + "\n";
/** The launch stamps `ringmaster team` would have written, on the project's metrics log. */
const stamp = (...events: object[]) => write(data("metrics/events.jsonl"), events.map(e => JSON.stringify(e)).join("\n") + "\n");
const merge = (args: string[]) => run("merge", [...args, "--feature"], { ...PM, RINGMASTER_SUITE_ON: "laptop" });
const NEXT = "// the queue\nexport const next = (a) => a + 1; // one more\n";

describe("the S merge reads the assigned cards (T602)", () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t602-"));
    repo = dir + "/proj"; state = dir + "/state"; team = dir + "/proj-team";
    fs.mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    commit(repo, "board/src/a.tsx", lines(10, "a"), "start");
    commit(repo, "core/withdraw.mjs", NEXT, "the queue");
    commit(repo, "core/next.mjs", NEXT, "a file the safety review watches");
    commit(repo, "core/pm-guard.mjs", NEXT, "the guard");
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(data("decisions-answers.json"), {});
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    write(dir + "/machine.json", {});
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it("T585's shape takes the S route with no decide once its launch is on record; without one it's refused as today", () => {
    write(data("taken.json"), [{ id: "T585", text: "comment minors", at: "t", tier: "S" }, { id: "T560", text: "review dialog", at: "t", tier: "V" }]);
    const t = member("eng1", "fix/t585-t560-comment-minors");
    commit(t, "board/src/a.tsx", lines(10, "b"), "T585: the comment minors");
    run("reviewed", ["fix/t585-t560-comment-minors", head(t)]);
    expect(merge(["fix/t585-t560-comment-minors"]).err).toContain("no single tier in taken.json");
    stamp(launched("fix/t585-t560-comment-minors", ["T585"]));
    const ok = merge(["fix/t585-t560-comment-minors"]);
    expect(ok.code, ok.err).toBe(0);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t585-t560-comment-minors: The comment minors (T585)");
    const done = read(data("team-status.json")).done;
    expect(done).toContain("The comment minors (T585, eng1)");
    expect(done.join("\n")).not.toContain("T560");
    // only T585 is finished: T560, the V card the slug names, is still running
    const tk = read(data("taken.json"));
    expect(tk.find((x: { id: string }) => x.id === "T585").finished).toBeTruthy();
    expect(tk.find((x: { id: string }) => x.id === "T560").finished).toBeFalsy();
  });

  it("an S batch still merges as S: on its launch record, and with none (its commits' leading codes)", () => {
    const ids = ["T160", "T161", "T162"];
    write(data("taken.json"), ids.map(id => ({ id, text: `card ${id}`, at: "t", tier: "S" })));
    const batch = (branch: string, name: string) => {
      const t = member(name, branch);
      ids.forEach((id, k) => commit(t, `src/${branch.replace(/\W/g, "")}-${k}.ts`, lines(5, id), `${id}: fix ${k + 1}`));
      run("reviewed", [branch, head(t)]);
    };
    batch("fix/t160-t162", "eng1");
    const none = merge(["fix/t160-t162"]);
    expect(none.code, none.err).toBe(0);
    // with no record, as today: the slug's codes, then T161 from its commit
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t160-t162: small fixes: Fix 1; Fix 3; Fix 2 (T160, T162, T161)");
    write(data("taken.json"), ids.map(id => ({ id, text: `card ${id}`, at: "t", tier: "S" })));
    batch("fix/t160-t162-again", "eng2");
    stamp(launched("fix/t160-t162-again", ids));
    const rec = merge(["fix/t160-t162-again"]);
    expect(rec.code, rec.err).toBe(0);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t160-t162-again: small fixes: Fix 1; Fix 2; Fix 3 (T160, T161, T162)");
  });

  it("a comment-only change to a harness file merges as S; a code change there, or a guard file's comments, doesn't; a watched file's waits for its safety review", () => {
    write(data("taken.json"), ["T170", "T171", "T172", "T173"].map(id => ({ id, text: id, at: "t", tier: "S" })));
    const comments = member("eng1", "fix/t170");
    commit(comments, "core/withdraw.mjs", NEXT.replace("// the queue", "// the queue, in order\n\n// (one card a line)").replace("// one more", "// the next one"), "T170: say what withdraw does");
    run("reviewed", ["fix/t170", head(comments)]);
    const ok = merge(["fix/t170"]);
    expect(ok.code, ok.err).toBe(0);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t170: Say what withdraw does (T170)");

    const code = member("eng2", "fix/t171");
    commit(code, "core/withdraw.mjs", NEXT.replace("a + 1", "a + 2"), "T171: a code change");
    run("reviewed", ["fix/t171", head(code)]);
    expect(merge(["fix/t171"]).err).toMatch(/isn't a small fix: it touches harness paths \(core\/withdraw\.mjs\)/);

    const guard = member("eng3", "fix/t172");
    commit(guard, "core/pm-guard.mjs", NEXT.replace("// one more", "// the next one"), "T172: a guard comment");
    run("reviewed", ["fix/t172", head(guard)]);
    expect(merge(["fix/t172"]).err).toMatch(/isn't a small fix: it touches guard files \(core\/pm-guard\.mjs\)/);

    // small, but on the safety review's watched list (core/containment-paths.mjs; next.mjs since T803): the review comes first
    const watched = member("eng4", "fix/t173");
    commit(watched, "core/next.mjs", NEXT.replace("// one more", "// the next one"), "T173: a watched file's comment");
    run("reviewed", ["fix/t173", head(watched)]);
    expect(merge(["fix/t173"]).err).toMatch(/missing claude security review for fix\/t173/);
  });
});
