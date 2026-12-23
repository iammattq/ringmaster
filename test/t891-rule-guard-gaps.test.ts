// T891: two of the three gaps T886 left in the check on a Knowledge rule's words. A member's branch commit passes whatever
// is wrong elsewhere (core/rule-guard.mjs commitRules), and the wording kept in the state folder (rule-live.json) counts
// only with the designer's answer behind it (core/knowledge-docs.mjs). The third, a batch the landing queue can't check, is
// in test/t532-landing-queue.test.ts. Made-up projects.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";
// @ts-expect-error: plain ES module
import { landRules, ruleRefusals } from "../core/knowledge-docs.mjs";
// @ts-expect-error: plain ES module
import { cardRevs, pressed } from "../core/board/actions.mjs";

/** One path for the whole file: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t891-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  return at;
});

const CORE = path.resolve(__dirname, "../core");
const OLD = "A lamp lights first.", NEW = "A lamp and its lantern light together.";
const doc = (words = OLD) => `# Lamps\n\nAbout lamps. Written 2026-12-01.\n\n## Rules\n\n### Light\n\n- **lamp-first** · ${words} From: D12.\n\n## Open\n\nNone\n\n## Sources\n\n- docs/lamps.md: current.\n`;
const LEDGER = "# Decided\n\n## Made up\n\n- D12 · 2026-11-02 · Which lights first? — The lamp\n";

let repo: string, dd: string;
const data = (rel = "") => path.join(repo, dd, rel);
const docFile = () => data("knowledge/documents/lamps.md");
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
function write(f: string, v: unknown) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); }
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const p = (name = "proj") => ({ project: repo, name, data: data(), queue: data("decisions.json"), ledger: data("decided.md"), taken: data("taken.json"), config: {} as Record<string, unknown> });
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER_|HEAVY_|CLAUDE)/.test(k)) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_STATE: dir + "/states/proj", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_PM: "1" };
}
/** The check on what is staged in `cwd`, as git's pre-commit runs it. */
const hook = (cwd: string) => {
  const r = spawnSync("node", [`${CORE}/rule-guard.mjs`], { env: env(), encoding: "utf8", cwd });
  return { code: r.status, err: r.stderr.trim() };
};
/** A project with one document: in its own repo ("docs"), or in a data folder with a repo of its own (".ringmaster"). */
function project(folder: string) {
  dd = folder;
  write(repo + "/.gitignore", ".ringmaster/\n");
  write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: dd });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("taken.json"), [{ id: "T70", text: "Lamps", at: "2026-12-01T00:00:00Z" }]);
  write(data("decided.md"), LEDGER);
  write(docFile(), doc());
  if (dd === ".ringmaster") { git(data(), "init", "-q", "-b", "main"); git(data(), "add", "-A"); git(data(), "commit", "-qm", "start"); }
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "start");
}
const stage = (cwd: string) => { write(docFile(), doc(NEW)); git(cwd, "add", "-A"); };

beforeEach(() => {
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(dir + "/machine.json", { projects: [repo] });
});
afterEach(() => removeScratch(dir), 45_000);

describe("a commit on a member's branch, in a project that keeps its documents in its own repo", () => {
  /** What is wrong elsewhere, and refuses a commit on main. */
  const wrong: [string, () => void][] = [
    ["the machine config can't be read", () => write(dir + "/machine.json", "{")],
    ["git can't read another project's repo", () => { write(dir + "/other/.git", "gitdir: /nowhere\n"); write(dir + "/machine.json", { projects: [dir + "/other", repo] }); }],
    ["git can't write the tree", () => write(repo + "/.git/index", "not an index")],
  ];
  it.each(wrong)("passes though %s; the same on main is refused", (_, breaks) => {
    project("docs");
    breaks();
    expect(hook(repo)).toEqual({ code: 1, err: expect.stringContaining("couldn't be checked") });
    git(repo, "symbolic-ref", "HEAD", "refs/heads/feature/x");
    expect(hook(repo)).toEqual({ code: 0, err: "" });
  });

  it("passes from a member's worktree too", () => {
    project("docs");
    git(repo, "worktree", "add", "-q", "-b", "feature/x", dir + "/team/eng1");
    write(dir + "/machine.json", "{");
    expect(hook(dir + "/team/eng1")).toEqual({ code: 0, err: "" });
  });

  it("a data folder's own repo is still checked on every branch, whatever can't be read", () => {
    project(".ringmaster");
    git(data(), "checkout", "-q", "-b", "side");
    stage(data());
    expect(hook(data()).err).toContain("the rule lamp-first in lamps would read");
    // a file that makes it look like a project's repo counts for nothing while the machine config says whose it is
    write(data(".ringmaster/config.json"), { name: "proj" });
    expect(hook(data()).err).toContain("the rule lamp-first in lamps would read");
    // nor when it can't be read: a data folder's repo is inside its project's folder, which no file in it changes
    write(dir + "/machine.json", "{");
    expect(hook(data())).toEqual({ code: 1, err: expect.stringContaining("couldn't be checked") });
    fs.rmSync(data(".ringmaster"), { recursive: true });
    expect(hook(data())).toEqual({ code: 1, err: expect.stringContaining("couldn't be checked") });
    // its git folder may be kept beside the project's own
    git(data(), "init", "-q", "--separate-git-dir", repo + "/data.git");
    expect(hook(data())).toEqual({ code: 1, err: expect.stringContaining("couldn't be checked") });
  });

  it("a project's repo that is also another project's data folder is checked for that one on every branch", () => {
    project(".ringmaster");
    write(dir + "/machine.json", { projects: [data(), repo] });
    git(data(), "checkout", "-q", "-b", "side");
    stage(data());
    expect(hook(data()).err).toContain("the rule lamp-first in lamps would read");
  });
});

describe("the wording kept in the state folder counts only with the designer's answer behind it", () => {
  const ID = "D-T70plain";
  const QUESTION = { id: ID, title: "Should lamps and lanterns light together? (T70)", q: "They'd match.", rec: "Yes", options: ["Yes", "No"], newBecause: "new", rule: { doc: "lamps", id: "lamp-first", wording: NEW } };
  const ask = () => { const r = spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify(QUESTION)], { env: env(), encoding: "utf8", cwd: repo }); expect(r.status, r.stderr).toBe(0); };
  /** The designer's press on the board: beside the queue, and its line in the bell. */
  const press = (a: string, over: object = {}) => {
    write(data("decisions-answers.json"), { [ID]: a });
    const q = read(data("decisions.json"));
    const stamp = { designer: true, ...pressed(q, ID, a, p(), cardRevs(q.decide, { next: [], todo: [], taken: read(data("taken.json")) })[ID]) };
    fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ v: 1, at: new Date().toISOString(), kind: "answer", id: ID, text: a, ...stamp, ...over }) + "\n");
  };
  /** The question off the queue, its answer in the ledger. */
  const settled = (line: string) => {
    write(data("decisions.json"), { decide: [], look: [], run: [] }); write(data("decisions-answers.json"), {});
    write(data("decided.md"), `${LEDGER}- ${ID} · 2026-12-20 · Should lamps and lanterns light together? — ${line}\n`);
  };
  /** rule-live.json as landRules writes it, by hand. */
  const forge = (decision?: string, name = "proj") => write(`${dir}/states/${name}/rule-live.json`, { "lamps/lamp-first": {
    digest: createHash("sha256").update(JSON.stringify([fs.realpathSync(repo), "lamps", "lamp-first", OLD, NEW])).digest("hex"), decision } });
  const refusals = (name?: string) => ruleRefusals(p(name), { lamps: doc() }, { lamps: doc(NEW) }) as string[];

  it("written by hand with no question, or one that isn't there, it approves nothing", () => {
    project(".ringmaster");
    for (const id of [undefined, "D-T99none"]) { forge(id); expect(refusals()).toHaveLength(1); }
    expect(refusals()[0]).toContain("D-T99none");
    // D12 is in the ledger, but the designer never pressed Yes to it on the board
    forge("D12");
    expect(refusals()[0]).toContain("it has no answer from the board");
    stage(data());
    expect(hook(data())).toEqual({ code: 1, err: expect.stringContaining("the rule lamp-first in lamps would read") });
  });

  it("nor with a question that is still open, turned down, or answered by someone else", () => {
    project(".ringmaster");
    ask(); forge(ID);
    expect(refusals()).toHaveLength(1);
    press("Yes", { designer: undefined });
    expect(refusals()).toHaveLength(1);
    settled("Yes");
    expect(refusals()[0]).toContain("no stamp from the board page");
    write(data("bell.jsonl"), "");
    ask(); press("Yes"); press("No"); settled("No");
    expect(refusals()[0]).toContain('the designer pressed "No"');
  });

  it("nor in another state folder that the project's configured name leads to", () => {
    project(".ringmaster");
    forge("D-T99none", "elsewhere");
    expect(refusals("elsewhere")).toHaveLength(1);
  });

  it("the words a merge wrote pass before and after the question leaves the queue, and once a later one replaces it", () => {
    project(".ringmaster");
    ask(); press("Yes");
    write(docFile(), doc().replace("Written 2026-12-01.", "Written 2026-12-02."));
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("had other changes waiting");
    expect(read(data("rule-changes.json"))).toEqual({});
    git(data(), "add", "-A");
    expect(hook(data())).toEqual({ code: 0, err: "" });
    settled("Yes");
    expect(hook(data())).toEqual({ code: 0, err: "" });
    settled("Yes (superseded by D21)");
    expect(hook(data())).toEqual({ code: 0, err: "" });
  });
});
