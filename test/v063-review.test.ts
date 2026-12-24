// T897: the harness gaps the v0.63.0 PM review found (D-rev063b, findings 1, 2, 3 and 9). `ringmaster team` refuses a
// card that is still queued; a Touches line takes spaces as well as commas, and new-task refuses a harness brief with no
// paths on it; the landing notice names only the cards the takes then allow; the builds warning follows the pool's size.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkTouches } from "../core/brief-checks.mjs";
import { parseTouches, refreshHolds } from "../core/tiers.mjs";
import { fakeClaude } from "./helpers/fake-claude";
import { BIN, CORE, PM, data, dir, env, git, read, repo, state, teamEnv, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: ago(100), category: "feature", ...extra });
const queue = (...items: Record<string, unknown>[]) => write(data("next.json"), items);
const taken = (...items: Record<string, unknown>[]) => write(data("taken.json"), items);
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTarget: x\n\nTouches: ${touches}\n\nDone = y\n\nStop if: z\n\nSettled: none\n`);

/** `ringmaster team` for lev, with a stand-in terminal. */
function team(branch: string, tasks: string[], extra: Record<string, string> = {}) {
  write(dir + "/term", "#!/bin/bash\nexit 0\n");
  fs.chmodSync(dir + "/term", 0o755);
  write(dir + "/machine.json", { terminal: dir + "/term" });
  return spawnSync(BIN, ["team", "lev", branch, ...tasks], { env: teamEnv({ ...PM, ...extra }), encoding: "utf8" });
}
const text = (f: string) => fs.readFileSync(f, "utf8");
const tree = () => path.join(dir, "proj-team/lev");
const start = () => { git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "x"); };

describe("team and a card still in Queued (finding 1)", () => {
  beforeEach(() => { brief("T9", "src/a.ts"); start(); });

  it("refuses a fresh start, naming the take, before any worktree; the taken card starts", { timeout: 60_000 }, () => {
    queue(card("T9"));
    const r = team("feature/t9-x", ["tasks/T9-x.md"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ringmaster next take T9");
    expect(fs.existsSync(tree())).toBe(false);
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T9"]);
    const t = spawnSync("node", [CORE + "/next.mjs", "take", "T9", "--tier", "L"], { env: env(PM), encoding: "utf8" });
    expect(t.status, t.stderr).toBe(0);
    const ok = team("feature/t9-x", ["tasks/T9-x.md"]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(fs.existsSync(tree())).toBe(true);
  });

  it("names every untaken card of a batch, and only those", () => {
    taken(card("T7", { tier: "S" }));
    queue(card("T9"), card("T8"));
    const r = team("fix/t7-t8-t9", ["T7: fix a. Done = a. Touches: a.ts", "T8: fix b. Done = b. Touches: b.ts", "T9: fix c. Done = c. Touches: c.ts"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("T8 and T9 are still in Queued");
    expect(r.stderr).toContain("ringmaster next take T8");
    expect(r.stderr).toContain("ringmaster next take T9");
    expect(r.stderr).not.toContain("next take T7");
  });

  it("sees a card named only by a brief on the branch, and a paragraph's second card", () => {
    taken(card("T7", { tier: "S" }));
    queue(card("T9"), card("T8"));
    git("checkout", "-q", "-b", "feature/other"); write(repo + "/docs/T9-x.md", text(data("tasks/T9-x.md"))); git("add", "-A", "docs"); git("commit", "-q", "-m", "brief"); git("checkout", "-q", "main");
    const b = team("feature/other", ["docs/T9-x.md"]);
    expect(b.status).toBe(1);
    expect(b.stderr).toContain("ringmaster next take T9");
    const two = team("fix/t7-small", ["T7, T8: fix both. Done = b. Touches: b.ts"]);
    expect(two.status).toBe(1);
    expect(two.stderr).toContain("T8 is still in Queued");
  });

  it("sees a queued card named only by a branch's .txt brief (round 5, 1)", () => {
    queue(card("T9"));
    git("checkout", "-q", "-b", "feature/other"); write(repo + "/docs/plan.txt", text(data("tasks/T9-x.md"))); git("add", "-A", "docs"); git("commit", "-q", "-m", "brief"); git("checkout", "-q", "main");
    const r = team("feature/other", ["docs/plan.txt"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ringmaster next take T9");
    expect(fs.existsSync(tree())).toBe(false);
  });

  it("refuses when next.json is there but can't be read as a list; no file is an empty queue (round 5, 2)", { timeout: 60_000 }, () => {
    taken(card("T9", { tier: "L" }));
    const go = () => team("feature/t9-x", ["tasks/T9-x.md"]);
    for (const [body, why] of [["[{", "isn't JSON"], ["", "isn't JSON"], ['{"T9":1}', "isn't a list"], ["null", "isn't a list"]]) {
      fs.writeFileSync(data("next.json"), body);
      const r = go();
      expect(r.status, body).toBe(1);
      expect(r.stderr).toContain(`next.json ${why}`);
      expect(r.stderr).toContain("nothing started");
    }
    fs.rmSync(data("next.json")); fs.mkdirSync(data("next.json"));
    expect(go().stderr).toContain("next.json can't be read (EISDIR)");
    expect(fs.existsSync(tree())).toBe(false);
    fs.rmdirSync(data("next.json"));
    const ok = go();
    expect(ok.status, ok.stderr).toBe(0);
  });

  it("an S card starts from a small brief that is only on its branch (round 5, 4)", { timeout: 60_000 }, () => {
    taken(card("T7", { tier: "S" }));
    const small = "# T7: small fix\n\nThe rim is grey. Done = it's white. Touches: board/src/a.tsx";
    git("checkout", "-q", "-b", "fix/t7-rim"); write(repo + "/docs/T7-rim.md", small + "\n"); git("add", "-A", "docs"); git("commit", "-q", "-m", "brief"); git("checkout", "-q", "main");
    const r = team("fix/t7-rim", ["docs/T7-rim.md"]);
    expect(r.status, r.stderr).toBe(0);
    expect(text(data("tasks/T7-small.md")).trim()).toBe(small);
    expect(fs.existsSync(tree())).toBe(true);
  });

  it("the launch stamp names the cards the pick was read from, for a brief only on the branch", () => {
    // T7 is the S card in the branch's name, T9 the L card its brief is for: a stamp with T7 would open the S merge route
    taken(card("T7", { tier: "S" }), card("T9", { tier: "L", agent: "claude", model: "opus" }));
    git("checkout", "-q", "-b", "fix/t7-small"); write(repo + "/docs/T9-only.md", "# T9: x\n"); git("add", "-A", "docs"); git("commit", "-q", "-m", "brief"); git("checkout", "-q", "main");
    const run = (f: string, ...a: string[]) => { const r = spawnSync("node", [CORE + "/" + f, ...a], { env: env(PM), cwd: repo, encoding: "utf8" }); expect(r.stderr).toBe(""); return r.stdout; };
    const pick = run("tiers.mjs", "pick", "fix/t7-small", "docs/T9-only.md");
    run("stamps.mjs", "launch", JSON.stringify({ member: "lev", branch: "fix/t7-small", tasks: ["docs/T9-only.md"] }));
    const stamp = text(data("metrics/events.jsonl")).trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "launched").at(-1);
    expect(stamp.codes).toEqual(["T9"]);
    expect(pick).toContain(stamp.codes.join(" "));
    expect(pick).not.toContain("T7");
  });

  it("the stamp takes no codes from the title of a brief only on its branch, nor loses the name's when it goes (round 6, 1)", () => {
    taken(card("T7", { tier: "S" }), card("T9", { tier: "L" }));
    const commit = (m: string) => { git("add", "-A", "docs"); git("commit", "-q", "-m", m); };
    const codes = (branch: string, task: string) => {
      const r = spawnSync("node", [CORE + "/stamps.mjs", "launch", JSON.stringify({ member: "lev", branch, tasks: [task] })], { env: env(PM), cwd: repo, encoding: "utf8" });
      expect(r.stderr).toBe("");
      return text(data("metrics/events.jsonl")).trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "launched").at(-1).codes;
    };
    git("checkout", "-q", "-b", "feature/t9-x"); write(repo + "/docs/plan.md", "# T9: x\n"); commit("brief"); git("checkout", "-q", "main");
    expect(codes("feature/t9-x", "docs/plan.md")).toEqual(["T9"]);
    git("checkout", "-q", "feature/t9-x"); write(repo + "/docs/plan.md", "# T7: x\n"); commit("another card's title"); git("checkout", "-q", "main");
    expect(codes("feature/t9-x", "docs/plan.md")).toEqual(["T9"]);
    // named for T9 on T7's branch, its title and then the file itself changed
    git("checkout", "-q", "-b", "fix/t7-small"); write(repo + "/docs/T9-only.md", "# T7: x\n"); commit("brief"); git("checkout", "-q", "main");
    expect(codes("fix/t7-small", "docs/T9-only.md")).toEqual(["T9"]);
    git("checkout", "-q", "fix/t7-small"); git("rm", "-q", "docs/T9-only.md"); git("commit", "-q", "-m", "gone"); git("checkout", "-q", "main");
    expect(codes("fix/t7-small", "docs/T9-only.md")).toEqual(["T9"]);
  });

  it("a branch name that reads as a git option writes nothing (round 6, 4)", () => {
    const out = path.join(dir, "leak");
    spawnSync("node", [CORE + "/tiers.mjs", "pick", `--output=${out}`, "x"], { env: env(PM), cwd: repo, encoding: "utf8" });
    expect(fs.readdirSync(dir).filter(f => f.startsWith("leak"))).toEqual([]);
  });

  it("leaves WAIT=1 and a resume alone", { timeout: 60_000 }, () => {
    queue(card("T9"));
    const w = team("feature/t9-x", ["tasks/T9-x.md"], { WAIT: "1" });
    expect(w.status, w.stderr).toBe(0);
    for (const how of [{ RESUME: "conv-1" }, { CONTINUE: "1" }] as Record<string, string>[]) {
      write(state + "/sessions.json", { members: [], last: { lev: { session: "conv-1", branch: "feature/t9-x", task: "tasks/T9-x.md", at: 1 } } });
      const r = team("feature/t9-x", ["tasks/T9-x.md"], how);
      expect(r.status, r.stderr).toBe(0);
    }
  });
});

describe("a Touches line with spaces (finding 2)", () => {
  it("takes paths separated by spaces, commas or both; words stay out", () => {
    expect(parseTouches("Touches: core/a.mjs core/b.mjs  test/\n")).toEqual(["core/a.mjs", "core/b.mjs", "test/"]);
    expect(parseTouches("Touches: `core/a.mjs` `core/b.mjs`, board/src/** package.json\n")).toEqual(["core/a.mjs", "core/b.mjs", "board/src/**", "package.json"]);
    expect(parseTouches("Touches: core/a.mjs (lines 20-40) core/b.mjs, the brief template, and their tests (test/a.test.ts, test/b.test.ts).\n")).toEqual(["core/a.mjs", "core/b.mjs", "test/a.test.ts", "test/b.test.ts"]);
    expect(parseTouches("Touches: the board and/or its page, e.g. the header, since v0.63.0 etc.\n")).toEqual([]);
  });

  it("reads the list below an empty Touches line, each item's paths and not its words, up to the next field", () => {
    expect(parseTouches("Touches:\n- core/a.mjs: `launchEvent` and b/c.ts\n- core/b.mjs:20-40 (the card pick), test/\n\nNot: core/z.mjs\n")).toEqual(["core/a.mjs", "core/b.mjs", "test/"]);
    expect(parseTouches("Touches:\n\nboard/src/a.tsx, board/src/b.css rules\n\nDone = core/z.mjs works\n")).toEqual(["board/src/a.tsx", "board/src/b.css"]);
    expect(parseTouches("Touches:\r\n- core/a.mjs\r\n- core/merge.mjs: x\r\n\r\nNot: y/z\r\n")).toEqual(["core/a.mjs", "core/merge.mjs"]);
    expect(checkTouches("Touches:\r\n- core/merge.mjs: x\r\n")).toEqual(["core/merge.mjs"]);
    expect(parseTouches("Touches:\nWatch: back review\nDone = core/z.mjs works\n")).toEqual([]);
  });

  it("leaves out what the line says it does not touch", () => {
    expect(parseTouches("Touches: board/src/a.tsx, nothing in core/")).toEqual(["board/src/a.tsx"]);
    expect(parseTouches("Touches: core/a.mjs but not core/b.mjs, test/")).toEqual(["core/a.mjs", "test/"]);
    expect(parseTouches("Touches: test/a.test.ts, test/helpers/. Nothing in core/, board/ or the configs.")).toEqual(["test/a.test.ts", "test/helpers/"]);
    expect(parseTouches("Touches: board/src/. Not T782's files (core/a.mjs, core/b.mjs): stop if so. Also test/")).toEqual(["board/src/", "test/"]);
    expect(parseTouches("Touches: core/not-this.mjs, core/no.mjs")).toEqual(["core/not-this.mjs", "core/no.mjs"]);
  });

  it("ends at the next field on the same line", () => {
    expect(parseTouches("Touches: none. Done = test/a.ts passes.")).toEqual([]);
    expect(parseTouches("T7: fix it. Touches: core/a.mjs. Done = core/merge.mjs refuses x")).toEqual(["core/a.mjs"]);
    expect(checkTouches("T7: fix it. Touches: core/a.mjs. Done = core/merge.mjs refuses x")).toEqual([]);
    expect(parseTouches("Touches: core/a.mjs, test/. **Stop if:** core/merge.mjs has to change")).toEqual(["core/a.mjs", "test/"]);
    expect(parseTouches("Touches: core/a.mjs test/ Done = core/merge.mjs refuses x")).toEqual(["core/a.mjs", "test/"]);
    expect(parseTouches("Touches: Done = core/merge.mjs refuses x")).toEqual([]);
    expect(parseTouches("Touches: core/a.mjs. Captures: tasks/reports/T1/")).toEqual(["core/a.mjs"]);
    expect(parseTouches("Touches: core/a.mjs **Not:** src/sim/")).toEqual(["core/a.mjs"]);
    expect(parseTouches("Touches: core/a.mjs **Not this**: src/sim/, src/ui/")).toEqual(["core/a.mjs"]);
    // the line's own labels are not fields
    expect(parseTouches("Touches: src/ui/a.css; Build: bar.ts, slots.ts. Late stage only: src/render/v2.ts")).toEqual(["src/ui/a.css", "bar.ts", "slots.ts", "src/render/v2.ts"]);
    expect(parseTouches("Touches: src/render/a.ts. **Not:** src/sim/ (no rules change)")).toEqual(["src/render/a.ts"]);
  });

  it("knows every label in the brief template", () => {
    const template = fs.readFileSync(path.join(CORE, "../playbook/brief-template.md"), "utf8");
    // a field at a line's start, a heading ("## Steps (…"), or one the comment quotes (`Judged: by ear`)
    const labels = [...new Set([...template.matchAll(/(?:^ *|[`"])([A-Z][a-z]+(?: [a-z]+)*)(?::| =)|^## ([A-Z][a-z]+) \(/gm)].map(m => m[1] ?? m[2]))].filter(l => l !== "Touches");
    for (const l of ["Target", "Captures", "Not this", "Watch", "Done", "Steps", "Report", "Stop if", "Settled", "Codex", "Judged", "Designer", "Concepts", "Image reference", "Image dropped", "Typecheck", "Dry run"]) expect(labels).toContain(l);
    for (const l of labels) expect([l, parseTouches(`Touches: core/a.mjs ${l}: src/sim/`)]).toEqual([l, ["core/a.mjs"]]);
  });

  it("the line that starts with Touches: wins over one named in a sentence, which still counts alone", () => {
    expect(parseTouches("Target: a brief whose Touches: line is empty is refused.\n\nTouches: core/new-task.mjs")).toEqual(["core/new-task.mjs"]);
    expect(parseTouches("Fix the rim. Touches: board/src/rim.css. Done = it's white.")).toEqual(["board/src/rim.css"]);
  });

  it("a Touches in a sentence counts in a small fix's paragraph only, not in a full brief (round 5, 3)", () => {
    const why = "Target: Explain why Touches: test/example.ts is rejected";
    expect(parseTouches(`${why}\n\nDone = y\n\nStop if: z\n`)).toEqual([]);
    expect(parseTouches("# T7: small fix\n\nFix it. Done = y. Touches: core/a.mjs\n")).toEqual(["core/a.mjs"]);
    expect(parseTouches("Fix it. Touches: core/a.mjs", { small: false })).toEqual([]);
    // the dry-run rule still reads the sentence: there, reading less would drop a refusal
    expect(checkTouches("Target: x, Touches: core/merge.mjs\n\nDone = y\n\nStop if: z\n")).toEqual(["core/merge.mjs"]);
  });

  it("checkTouches reads every Touches: a second one hides no check file (round 6, 2)", () => {
    const G = ["core/merge.mjs"], rest = "\n\nDone = y\n\nStop if: z\n";
    for (const t of ["Target: the guard. Touches: core/merge.mjs\n\nTouches: test/a.ts", "Touches: test/a.ts\n\nTouches: core/merge.mjs", "Touches: test/a.ts Touches: core/merge.mjs", "Touches: test/a.ts. Not src/. Then Touches: core/merge.mjs", "Touches: test/a.ts\n\nTouches:\n- core/merge.mjs"])
      expect(checkTouches(t + rest), t).toEqual(G);
    // everything else still reads the one line
    expect(parseTouches("Target: x. Touches: core/merge.mjs\n\nTouches: test/a.ts" + rest)).toEqual(["test/a.ts"]);
  });

  it("a web address is no path (round 6, 3)", () => {
    for (const t of ["see https://example.com/example.ts", "https://example.com/a/b.ts", "<https://example.com/a.ts>", "`http://x.dev/`", "www.example.com/a.ts", "//cdn.example.com/a.js"]) expect(parseTouches(`Touches: ${t}\n`), t).toEqual([]);
    expect(parseTouches("Touches: core/a.mjs https://example.com/a.ts, bin/ringmaster\n")).toEqual(["core/a.mjs", "bin/ringmaster"]);
  });

  it("reads what follows a label in a list below it", () => {
    expect(parseTouches("Touches:\n- the CLI: bin/ringmaster\n- core/a.mjs: the refusal in core/b.mjs")).toEqual(["bin/ringmaster", "core/a.mjs"]);
  });

  it("checkTouches sees a check file on such a line", () => {
    expect(checkTouches("Touches: core/next.mjs core/merge.mjs\n")).toEqual(["core/merge.mjs"]);
  });

  const newTask = (id: string, touches: string | null) => spawnSync("node", [CORE + "/new-task.mjs", id, "x", "A title", "--body", "-"], { env: env(PM), encoding: "utf8", input: `Target: x\n\n${touches === null ? "" : `Touches: ${touches}\n\n`}Watch: back review\n\nDone = y\n\nStop if: z\n` });
  const wrote = (id: string) => fs.existsSync(data(`tasks/${id}-x.md`));

  it("new-task refuses a harness brief with no path on it, writing nothing", () => {
    queue(card("T1", { tier: "H" }), card("T2", { category: "harness" }));
    taken(card("T3", { tier: "H" }));
    for (const [id, touches] of [["T1", "the merge guard"], ["T1", ""], ["T1", "<paths>"], ["T1", "see https://example.com/example.ts"], ["T1", null], ["T2", "the merge guard"], ["T3", "the merge guard"]] as const) {
      const r = newTask(id, touches);
      expect(r.status, `${id} ${touches}`).toBe(1);
      expect(r.stderr).toContain(`${id} is a harness card`);
      expect(r.stderr).toContain("Touches:");
      expect(wrote(id)).toBe(false);
    }
    const ok = newTask("T1", "core/a.mjs core/b.mjs");
    expect(ok.status, ok.stderr).toBe(0);
    expect(wrote("T1")).toBe(true);
  });

  it("new-task refuses a harness brief that only speaks of a Touches (round 5, 3)", () => {
    queue(card("T9", { category: "harness" }));
    const r = spawnSync("node", [CORE + "/new-task.mjs", "T9", "x", "x", "--body", "-"], { env: env(PM), encoding: "utf8", input: "Target: Explain why Touches: test/example.ts is rejected\n\nDone = y\n\nStop if: z\n" });
    expect(r.status).toBe(1);
    expect(fs.existsSync(data("tasks/T9-x.md"))).toBe(false);
  });

  it("warns on another tier, writing it; a body with no Touches line stays quiet", () => {
    queue(card("T1", { tier: "V" }), card("T2", { category: "harness", tier: "V" }), card("T4", { tier: "V" }));
    for (const id of ["T1", "T2"]) {
      const r = newTask(id, "the header");
      expect(r.status, r.stderr).toBe(0);
      expect(r.stderr).toContain("names no path");
      expect(wrote(id)).toBe(true);
    }
    expect(newTask("T4", null).stderr).toBe("");
  });

  it("the template, still to be filled in, is written for a harness card", () => {
    queue(card("T1", { tier: "H" }));
    const r = spawnSync("node", [CORE + "/new-task.mjs", "T1", "x", "A title"], { env: env(PM), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(wrote("T1")).toBe(true);
  });
});

describe("the landing notice names what the takes allow (finding 3)", () => {
  const H = { category: "harness", tier: "H" };
  beforeEach(() => write(data("settings.json"), { pool: 10 }));
  /** The ids suite.mjs's startable() names, as the landing runner asks it. */
  function named(): string[] {
    const r = spawnSync("node", ["--input-type=module", "-e", `import { startable } from ${JSON.stringify(CORE + "/suite.mjs")}; process.stdout.write(JSON.stringify(startable().cards.map(c => c.id)));`], { env: env(), encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout);
  }
  /** Takes each queued card in turn, as the PM would: the ids whose take was allowed. */
  const takes = (...ids: string[]) => ids.filter(id => spawnSync("node", [CORE + "/next.mjs", "take", id, "--tier", "H"], { env: env(PM), encoding: "utf8" }).status === 0);
  const building = (...ids: string[]) => { for (const id of ids) brief(id, `core/${id}.mjs`); taken(...ids.map(id => ({ id, text: id, at: ago(60), tier: "H" }))); };

  it("two overlapping H cards queued: only the first, and a separate third", () => {
    queue(card("T1", H), card("T2", H), card("T3", H));
    brief("T1", "core/x.mjs"); brief("T2", "core/x.mjs core/y.mjs"); brief("T3", "core/z.mjs");
    const names = named();
    expect(names).toEqual(["T1", "T3"]);
    expect(takes("T1", "T2", "T3")).toEqual(names);
  });

  it("the four places: three building leaves one, given to the first queued", () => {
    building("T50", "T51", "T52");
    queue(card("T1", H), card("T2", H), card("T3", { text: "a board card" }));
    brief("T1", "core/x.mjs"); brief("T2", "core/y.mjs"); brief("T3", "src/a.ts");
    expect(named()).toEqual(["T1", "T3"]);
    expect(takes("T1", "T2")).toEqual(["T1"]);
  });

  it("a harness card with no tier yet counts: by its Touches, or by its category while it has none", () => {
    building("T50", "T51", "T52", "T53");
    queue(card("T1"), card("T2", { category: "harness" }), card("T3", { category: "harness" }));
    brief("T1", "core/x.mjs"); brief("T3", "test/only.test.ts");
    expect(named()).toEqual(["T3"]);
  });

  it("an --after hold whose blocker is done counts too, after the cards with none", () => {
    taken({ id: "T40", text: "x", at: ago(120), tier: "H", finished: { at: ago(1) } });
    const after = { hold: { reason: "needs T40's code", after: ["T40"], at: ago(60) } };
    queue(card("T1", { ...H, ...after }), card("T2", H), card("T3", { ...H, ...after }), card("T4", { ...H, ...after }));
    brief("T1", "core/x.mjs"); brief("T2", "core/x.mjs"); brief("T3", "core/z.mjs"); brief("T4", "core/z.mjs");
    const names = named();
    expect(names).toEqual(["T2", "T3"]);
    expect(takes("T2", "T1", "T3", "T4")).toEqual(names);
  });

  it("a queued H card whose brief only speaks of a Touches isn't shown separate, with or without the template (round 5, 3)", () => {
    queue(card("T1", H), card("T2", H));
    brief("T1", "core/x.mjs"); write(data("tasks/T2-x.md"), "# T2: x\n\nExplain why Touches: test/example.ts is rejected.\n");
    expect(named()).toEqual(["T1"]);
  });

  it("a card the line keeps back takes no member: the free one goes to the next card", () => {
    write(data("settings.json"), { pool: 2 });
    queue(card("T1", H), card("T2", H), card("T3", { text: "a board card" }));
    brief("T1", "core/x.mjs"); brief("T2", "core/x.mjs"); brief("T3", "src/a.ts");
    expect(named()).toEqual(["T1", "T3"]);
  });

  it("refreshHolds is steady: the same queue again changes nothing, and lifts once the card ahead is gone", () => {
    brief("T1", "core/x.mjs"); brief("T2", "core/x.mjs");
    // in process it reads this repo's own data folder for briefs, so the cards carry their Touches and codes no brief has
    const list: Record<string, any>[] = [card("ZZ901", { tier: "H" }), card("ZZ902", { tier: "H" })];
    const io = { taken: [], board: { people: [] }, members: () => ({ size: 3, free: ["eng1", "eng2"], busy: [] }), log: () => {}, states: () => ({}), saveStates: () => {} };
    expect(refreshHolds(list, io)).toBe(true);
    expect(list[0].hold).toBeUndefined();
    expect(list[1].hold).toMatchObject({ auto: { after: "ZZ901", why: "H" } });
    expect(refreshHolds(list, io)).toBe(false);
    const alone = list.slice(1);
    expect(refreshHolds(alone, io)).toBe(true);
    expect(alone[0].hold).toBeUndefined();
  });
});

describe("the builds warning follows the pool (finding 9, D-review060, D-pool5)", () => {
  const running: ChildProcess[] = [];
  afterEach(() => { for (const p of running.splice(0)) p.kill(); });
  /** Claude running in that many other members' worktrees. */
  async function builds(n: number) {
    const bin = fakeClaude(dir);
    for (let i = 1; i <= n; i++) {
      const cwd = path.join(dir, `proj-team/eng${i}`);
      fs.mkdirSync(cwd, { recursive: true });
      running.push(spawn(bin, ["60"], { cwd, stdio: "ignore" }));
    }
    await new Promise(res => setTimeout(res, 300));
  }
  const open = () => { taken(card("T9", { tier: "L" })); return team("feature/t9-x", ["tasks/T9-x.md"]); };
  beforeEach(() => { brief("T9", "src/a.ts"); start(); });

  it("a fourth build in a pool of ten is quiet", { timeout: 60_000 }, async () => {
    write(data("settings.json"), { pool: 10 });
    await builds(3);
    const r = open();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).not.toContain("running already");
  });

  it("one past the pool's size warns, naming it", { timeout: 60_000 }, async () => {
    write(data("settings.json"), { pool: 2 });
    await builds(2);
    const r = open();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("2 team sessions are running already; lev makes 3, past the pool of 2");
  });
});
