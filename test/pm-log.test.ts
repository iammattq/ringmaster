// T137: the PM's log, the strip at the top of In progress. The helper (core/pm-log.mjs): newest first, at most 30 (D-T808log), a line
// set again replaces its older copy, a status line's kind read from its words. And each command that already runs adds
// its line with its own kind (status: the PM's now; merge: merged; reply --back: back; next take: started; ask:
// waiting; release tagged: released), run as the CLI runs them against a scratch project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { addPmLine, kindOf, PM_LOG_MAX, readPmLog } from "../core/pm-log.mjs";
// @ts-ignore
import { mergedWords } from "../core/merge.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const log = () => read(data("pm-log.json")) as { at: string; text: string; kind: string }[];
function run(script: string, args: string[] = []) {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t137-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit("package.json", '{ "version": "0.6.0" }\n', "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the helper", () => {
  const at = (n: number) => `2026-11-24T12:0${n}:00.000Z`;
  it("adds newest first and keeps at most 30 (D-T808log: the PM's panel shows them all)", () => {
    let l: unknown[] = [];
    for (let i = 1; i <= 32; i++) l = addPmLine(l, `line ${i}`, "other", `2026-11-24T12:${String(i).padStart(2, "0")}:00.000Z`);
    expect(PM_LOG_MAX).toBe(30);
    expect(l).toHaveLength(30);
    expect((l[0] as any).text).toBe("line 32");
    expect((l[29] as any).text).toBe("line 3");
  });
  it("reads at most 30", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-log-"));
    const lines = Array.from({ length: 34 }, (_, i) => ({ at: at(1), text: `l${i}`, kind: "other" }));
    fs.writeFileSync(dir + "/log.json", JSON.stringify(lines));
    expect(readPmLog(dir + "/log.json").map(l => l.text)).toEqual(lines.slice(0, 30).map(l => l.text));
  });
  it("a line set again replaces its older copy (whitespace and case aside), on top with its new time", () => {
    let l = addPmLine([], "Reviewing T5", "reviewing", at(1));
    l = addPmLine(l, "Merged T4", "merged", at(2));
    l = addPmLine(l, "reviewing  t5", undefined, at(3));
    expect(l).toEqual([{ at: at(3), text: "reviewing t5", kind: "reviewing" }, { at: at(2), text: "Merged T4", kind: "merged" }]);
  });
  it("an empty line changes nothing; a long one is cut short", () => {
    expect(addPmLine([], "  ", "other")).toEqual([]);
    const [l] = addPmLine([], "x".repeat(300), "other");
    expect(l.text.length).toBe(120);
    expect(l.text.endsWith("…")).toBe(true);
  });
  it("reads a garbled or missing file as empty, and drops malformed lines", () => {
    expect(readPmLog(dir + "/none.json")).toEqual([]);
    write(dir + "/bad.json", "{oops");
    expect(readPmLog(dir + "/bad.json")).toEqual([]);
    write(dir + "/mixed.json", [{ at: at(1), text: "ok", kind: "nonsense" }, { text: "no time" }, null, { at: at(2), text: "" }]);
    expect(readPmLog(dir + "/mixed.json")).toEqual([{ at: at(1), text: "ok", kind: "other" }]);
  });
  it("reads a status line's kind from its words, the earliest match winning", () => {
    const cases: [string, string][] = [
      ["Reviewing T136's captures", "reviewing"],
      ["Sent T131 back to eng2: the rim", "back"],
      ["Merged T129; reviewing T124", "merged"],
      ["Waiting on the designer's merge decide for T124", "waiting"],
      ["Waiting on Sam for the look", "waiting"],
      ["Briefed T137; it opens when a member frees up", "started"],
      ["Started T140 on eng3", "started"],
      ["Tagged v0.7.0", "released"],
      ["Answered eng4's question about the rim", "answered"],
      ["Tidying the handoff", "other"],
      ["Waiting for eng3's fix", "other"],
    ];
    for (const [t, k] of cases) expect(kindOf(t, "Sam"), t).toBe(k);
  });
  it("a merge's words put its codes up front", () => {
    expect(mergedWords("New idea buttons (T136, D-T136m, eng3)")).toBe("Merged T136: New idea buttons");
    expect(mergedWords("Tidier rims")).toBe("Merged Tidier rims");
  });
});

describe("each command adds its line, with its kind", () => {
  it("status: the PM's now (its kind read from the words); a member's now adds nothing; again replaces", () => {
    expect(run("status", ['{"eng1":"T5: a page"}']).code).toBe(0);
    expect(fs.existsSync(data("pm-log.json"))).toBe(false);
    expect(run("status", ['{"PM":"Reviewing T5"}', "2026-11-24T12:00:00.000Z"]).code).toBe(0);
    expect(run("status", ['{"PM":"Briefed T6"}', "2026-11-24T12:01:00.000Z"]).code).toBe(0);
    expect(run("status", ['{"PM":"Reviewing T5"}', "2026-11-24T12:02:00.000Z"]).code).toBe(0);
    expect(log()).toEqual([
      { at: "2026-11-24T12:02:00.000Z", text: "Reviewing T5", kind: "reviewing" },
      { at: "2026-11-24T12:01:00.000Z", text: "Briefed T6", kind: "started" },
    ]);
    // clearing the PM's now adds nothing
    expect(run("status", ['{"PM":null}']).code).toBe(0);
    expect(log()).toHaveLength(2);
  });

  it("reply --back: back; a plain reply adds nothing", () => {
    // eng1's Claude runs (T428: one that has exited is resumed): a live session in its worktree
    const start = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19];
    write(dir + "/sessions/9000000.json", { pid: process.pid, cwd: repo + "-team/eng1", procStart: start });
    expect(run("reply", ["eng1", "yes, go on"]).code).toBe(0);
    expect(fs.existsSync(data("pm-log.json"))).toBe(false);
    const r = run("reply", ["--back", "--why", "review", "--class", "requirement", "eng1", "the rim is grey in light\nand more"]);
    expect(r.code, r.err).toBe(0);
    expect(log()).toMatchObject([{ text: "Sent eng1's work back: the rim is grey in light", kind: "back" }]);
  });

  it("next take: started", () => {
    write(data("next.json"), [{ category: "feature", id: "T9", text: "the search page\nwith filters", at: "2026-11-24T10:00:00.000Z" }]);
    write(data("tasks/T9-x.md"), "# T9: x\n");
    const r = run("next", ["take", "T9"]);
    expect(r.code, r.err).toBe(0);
    expect(log()).toMatchObject([{ text: "Started T9: the search page", kind: "started" }]);
  });

  it("ask: waiting", () => {
    const r = run("ask", ['{"id":"D7","title":"Merge: the rim (T5)","q":"Merge it?","newBecause":"new","noBranch":"a fixture: the log line only"}']);
    expect(r.code, r.err).toBe(0);
    expect(log()).toMatchObject([{ text: "Asked the designer D7: Merge: the rim (T5)", kind: "waiting" }]);
  });

  it("release tagged: released", () => {
    write(data("team-status.json"), { people: [{ who: "PM" }], done: ["Search (T1)"] });
    expect(run("release", ["plan", "next", "T1"]).code).toBe(0);
    expect(run("release", ["ready", "v0.1.0"]).code).toBe(0);
    git("tag", "v0.1.0");
    const r = run("release", ["tagged", "v0.1.0"]);
    expect(r.code, r.err).toBe(0);
    expect(log()).toMatchObject([{ text: "Released v0.1.0", kind: "released" }]);
  });

  it("merge: merged", () => {
    git("checkout", "-qb", "feat/rim");
    commit("rim.txt", "rim\n", "T5: the rim");
    const head = git("rev-parse", "--short=10", "HEAD");
    git("checkout", "-q", "main");
    write(data("decisions.json"), { decide: [{ id: "D9", title: "Merge: the white rim (T5)", q: "Merge?", rec: "Merge", kind: "feature", branch: "feat/rim", head }], look: [], run: [] });
    write(data("decisions-answers.json"), { D9: "Merge" });
    const r = run("merge", ["feat/rim", "D9"]);
    expect(r.code, r.err + r.out).toBe(0);
    expect(log()).toMatchObject([{ kind: "merged" }]);
    expect(log()[0].text).toMatch(/^Merged T5: /);
  });
});
