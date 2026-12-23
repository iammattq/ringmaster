// T865: a Knowledge document's rule changes only through a question the designer answers (core/knowledge-docs.mjs, the
// flow at its top). The question shows the new wording; approved, the rule reads "Decided, not live yet"; the merge that
// lands its card writes the wording in. And once a day the ledger is compared with the documents (core/knowledge-check.mjs):
// decisions no document names, and pairs that disagree. Made-up projects; the scripts run as the CLI runs them.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";
// @ts-expect-error: plain ES module
import { DECIDED, keepChange, landRules, readDocs, ruleChange, ruleWords, withWording } from "../core/knowledge-docs.mjs";
// @ts-expect-error: plain ES module
import { check, compare, PER_DAY, question } from "../core/knowledge-check.mjs";
// @ts-expect-error: plain ES module
import { cardRevs, pressed } from "../core/board/actions.mjs";

/** The scratch folder, one path for the whole file: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t865-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  return at;
});

const CORE = path.resolve(__dirname, "../core");
const DOC = `# Lamps

Written 2026-12-01.

## Rules

### Light

- **lamp-first** · A lamp lights before
  the lantern does. From: D12, D13 (a note, kept). Used: D-T9a. In: core/lamp.mjs
- **oil-runs-out** · **Ends 2027-01-01.** Oil lasts a night. From: D14. In: core/oil.mjs

## Open

None

## Sources

- docs/lamps.md: current.
`;
const NEW = "A lamp and its lantern light together.";
const LEDGER = `# Decided

## Lamps
- D12 · 2026-11-01 · Which lights first? — The lamp
- D13 · 2026-11-02 · Do lanterns wait? — Yes
- D14 · 2026-11-03 · How long does oil last? — One night
`;

let repo: string, state: string, dd: string;
const data = (rel = "") => path.join(repo, dd, rel);
const docFile = () => data("knowledge/documents/lamps.md");
const text = (f: string) => fs.readFileSync(f, "utf8");
const read = (f: string) => JSON.parse(text(f));
function write(f: string, v: unknown) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); }
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER_|HEAVY_|CLAUDE)/.test(k)) e[k] = v;
  delete e.INVOCATION_ID; delete e.JOURNAL_STREAM;
  return { ...e, RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", WATCHDOG_LOAD: "0 0 8",
    HEAVY_LOCK_DIR: dir + "/locks", RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PM: "1",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const node = (script: string, ...args: string[]) => {
  // --landed is the landing queue's runner's alone, never the PM's session
  const r = spawnSync("node", [`${CORE}/${script}`, ...args], { env: { ...env(), ...(args.includes("--landed") ? { RINGMASTER_PM: "" } : {}) }, encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
const p = () => ({ project: repo, name: "proj", data: data(), queue: data("decisions.json"), ledger: data("decided.md"), taken: data("taken.json"), config: {} as Record<string, unknown> });
const rule = (name = "lamp-first") => readDocs(p()).documents[0].rules.find((r: { name: string }) => r.name === name);

/** A project with one document. `folder` "docs" is tracked in the project's repo; ".ringmaster" is a repo of its own. */
function project(folder = ".ringmaster") {
  dd = folder;
  write(repo + "/.gitignore", ".ringmaster/\n");
  write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: dd, suite: "true" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("taken.json"), ["T65", "T70", "T71"].map(id => ({ id, text: `Lamps, ${id}`, at: "2026-12-01T00:00:00Z" })));
  write(data("team-status.json"), { updated: "t", people: [{ who: "PM" }], done: [] });
  write(data("decided.md"), LEDGER);
  write(docFile(), DOC);
  write(repo + "/app.txt", "one\n");
  if (dd === ".ringmaster") { gitIn(data(), "init", "-q", "-b", "main"); gitIn(data(), "add", "-A"); gitIn(data(), "commit", "-qm", "start"); }
  git("add", "-A"); git("commit", "-qm", "start");
}
/** A member's branch with one commit, listed on the board. */
function branch(name = "feature/t65-lamps", who = "eng1", file = "app.txt") {
  const tree = `${dir}/proj-team/${who}`;
  git("worktree", "add", "-q", "-b", name, tree, "main");
  write(`${tree}/${file}`, `${name}\n`);
  gitIn(tree, "add", "-A"); gitIn(tree, "commit", "-qm", "T65: the change");
  const b = read(data("team-status.json"));
  b.people.push({ who, tree, now: "a task" });
  write(data("team-status.json"), b);
  return gitIn(tree, "rev-parse", "HEAD");
}
const RULE = { doc: "lamps", id: "lamp-first", wording: NEW };
const MERGE = { id: "D-T65lamps", title: "Merge: lamps and lanterns light together (T65)?", q: "It passed.", rec: "Merge", options: ["Merge", "One more round"], kind: "feature", branch: "feature/t65-lamps", newBecause: "new", rule: RULE };
const PLAIN = { id: "D-T70plain", title: "Should lamps and lanterns light together? (T70)", q: "They'd match.", rec: "Yes", options: ["Yes", "No"], newBecause: "new", rule: RULE };
const ask = (item: object) => node("ask.mjs", JSON.stringify(item));
/** The designer's answer on the board: beside the queue, and its line in the board's bell, as an open page showing the
 *  question sends it (`over` changes the line; `file` is another bell). */
const say = (id: string, a: string, over: object = {}, file = data("bell.jsonl")) => {
  write(data("decisions-answers.json"), { ...read(data("decisions-answers.json")), [id]: a });
  const q = read(data("decisions.json"));
  const stamp = { designer: true, ...pressed(q, id, a, p(), cardRevs(q.decide, { next: [], todo: [], taken: read(data("taken.json")) })[id]) };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ v: 1, at: new Date().toISOString(), kind: "answer", id, text: a, ...stamp, ...over }) + "\n");
};
const UNSTAMPED = { designer: undefined, option: undefined, project: undefined, card: undefined, cardDigest: undefined };
const ALTERED = "the change kept in rule-changes.json isn't the one its question was asked with";
const queued = () => read(data("decisions.json")).decide;

beforeEach(() => {
  repo = dir + "/proj"; state = dir + "/states/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(dir + "/machine.json", { projects: [repo] });
});
afterEach(() => removeScratch(dir), 45_000);

describe("the ask side", () => {
  it("shows the new wording beside the words the rule has now, and edits no document", () => {
    project();
    const r = ask(PLAIN);
    expect(r.code, r.err).toBe(0);
    expect(queued()[0].q).toBe(`They'd match.\n\nThis changes a rule in “Lamps”.\nNew wording: ${NEW}\nIt reads now: A lamp lights before the lantern does.`);
    expect(text(docFile())).toBe(DOC);
    expect(rule().status).toBeUndefined();
  });

  it.each([
    ["a document that isn't there", { rule: { ...RULE, doc: "doors" } }, "there is no document doors"],
    ["a path for a document", { rule: { ...RULE, doc: "../lamps" } }, "isn't a document's name"],
    ["a rule that isn't there", { rule: { ...RULE, id: "moths" } }, "has no rule moths"],
    ["the words it has", { rule: { ...RULE, wording: "A lamp lights before the lantern does." } }, "reads that already"],
    ["a label inside the words", { rule: { ...RULE, wording: "A lamp lights. In: core/x.mjs" } }, "can't go in lamps as it is"],
    ["no wording", { rule: { doc: "lamps", id: "lamp-first" } }, '"rule" is {'],
    ["no card to carry it", { title: "Should they light together?" }, "nothing says which card carries the change"],
    ["no option that changes it", { options: ["Do it", "Don't"], rec: "Do it" }, "the question has none"],
  ])("refuses %s", (_, extra, why) => {
    project();
    const r = ask({ ...PLAIN, ...extra });
    expect(r.code).toBe(1);
    expect(r.err).toContain(why);
    expect(queued()).toEqual([]);
    expect(fs.existsSync(data("rule-changes.json"))).toBe(false);
  });

  it("refuses a second open change to a rule until the first is withdrawn or superseded", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    const second = { ...PLAIN, id: "D-T71second", title: "Should lamps go out together? (T71)", rule: { ...RULE, wording: "They go out together." } };
    expect(ask(second).err).toContain("D-T70plain already changes the rule lamp-first (not answered yet)");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    const r = ask(second);
    expect(r.code, r.err).toBe(0);
    // the withdrawn one stays on file, so its id is never used for other words; it blocks nothing
    expect(Object.keys(read(data("rule-changes.json")))).toEqual(["D-T70plain", "D-T71second"]);
  });
});

describe("the answer side", () => {
  it.each([["Yes", true], ["Yes: but softly", true], ["Yes, but drop the last sentence", false], ["Yes but softly", false], ["No", false], ["No: yes to neither", false], ["Not yes", false], ["", false]])("answered %j: decided is %s", (a, on) => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", a as string);
    expect(rule().status).toBe(on ? DECIDED : undefined);
    if (on) expect(rule().next).toEqual({ decision: "D-T70plain", wording: NEW, card: "T70" });
    expect(rule().text).toBe("A lamp lights before the lantern does.");
    expect(rule("oil-runs-out").status).toBeUndefined();
    expect(text(docFile())).toBe(DOC);
  });

  it("keeps the mark once the answer is in the ledger, and drops it when a later decision replaces that one", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    const r = node("answer.mjs", "D-T70plain");
    expect(r.code, r.err).toBe(0);
    expect(queued()).toEqual([]);
    expect(rule().status).toBe("Decided, not live yet");
    write(data("decided.md"), text(data("decided.md")).replace(/^(- D-T70plain .*)$/m, "$1 (superseded by D99)"));
    expect(rule().status).toBeUndefined();
  });
});

describe("only the designer's own press on this very question approves it (security review)", () => {
  it("an answer the PM typed changes nothing, in the ledger or not", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    const r = node("answer.mjs", "D-T70plain", "Yes");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("rules: warning: lamp-first in lamps isn't changed by D-T70plain: it has no answer from the board");
    expect(text(data("decided.md"))).toMatch(/^- D-T70plain .* — Yes/m);
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    expect(text(docFile())).toBe(DOC);
  });

  it("a merge whose answer has no press goes through and says the rule isn't changed", () => {
    project();
    branch();
    expect(ask(MERGE).code).toBe(0);
    write(data("decisions-answers.json"), { "D-T65lamps": "Merge" });
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("rules: warning: lamp-first in lamps isn't changed by D-T65lamps: it has no answer from the board");
    expect(text(docFile())).toBe(DOC);
  });

  it.each([
    ["Merge, but keep the rule as it is", {}, "is the designer's own words, not one of the question's options"],
    ["Merge", UNSTAMPED, "its answer has no stamp from the board page"],
  ])("a merge answered %j goes through, leaves the rule and warns the PM", (a, over, why) => {
    project();
    branch();
    expect(ask(MERGE).code).toBe(0);
    say("D-T65lamps", a, over);
    expect(rule().status).toBeUndefined();
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("rules: warning: lamp-first in lamps isn't changed by D-T65lamps");
    expect(r.out).toContain(why);
    expect(text(docFile())).toBe(DOC);
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T65"] })).toEqual([]);
  });

  it.each([
    ["Yes, but drop the last sentence", {}, '"Yes, but drop the last sentence" is the designer\'s own words'],
    ["Yes", UNSTAMPED, "its answer has no stamp from the board page"],
  ])("a question answered %j changes nothing: the landing warns, and so does clearing it", (a, over, why) => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", a, over);
    const lines = landRules(p(), { codes: ["T70"] });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("rules: warning: lamp-first in lamps isn't changed by D-T70plain");
    expect(lines[0]).toContain(why);
    // said once by the landings, not at every later one
    expect(landRules(p(), { codes: ["T99"] })).toEqual([]);
    const r = node("answer.mjs", "D-T70plain");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(why);
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    expect(text(docFile())).toBe(DOC);
  });

  it("an unstamped Yes after a stamped No doesn't approve, nor does a press on another checkout's board; a plain No warns of nothing", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes", { project: dir + "/other" });
    expect(rule().status).toBeUndefined();
    say("D-T70plain", "Yes");
    expect(rule().status).toBe(DECIDED);
    say("D-T70plain", "Yes", UNSTAMPED);
    expect(rule().status).toBeUndefined();
    say("D-T70plain", "No");
    expect(node("answer.mjs", "D-T70plain").out).not.toContain("rules:");
  });

  it("an id that carried other words before is refused; the same words may be asked again", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    const other = { ...PLAIN, rule: { ...RULE, wording: "They go out together." } };
    const r = ask(other);
    expect(r.code).toBe(1);
    expect(r.err).toContain("D-T70plain was asked before with other words: give this one a new id");
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("is live");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    // live now: the document names it
    expect(ask(other).err).toContain("D-T70plain was asked before with other words");
  });

  it("a question with no option to approve it is refused", () => {
    project();
    const { options: _, ...open } = PLAIN;
    expect(ask(open).err).toContain('only pressing an option that starts with "Merge" or "Yes" changes the rule');
  });

  it("an earlier Yes to the same id never approves a later question's words", () => {
    project();
    const { rule: _, ...plain } = PLAIN;
    expect(ask(plain).code).toBe(0);
    say("D-T70plain", "Yes");
    expect(node("answer.mjs", "D-T70plain").code).toBe(0);
    expect(ask(PLAIN).code).toBe(0);
    expect(rule().status).toBeUndefined();
    // withdrawn: the ledger's Yes and the press are both the earlier question's
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    // and the id asked again with no rule: its Yes doesn't bring the change back
    expect(ask(plain).code).toBe(0);
    say("D-T70plain", "Yes");
    expect(rule().status).toBeUndefined();
    expect(node("answer.mjs", "D-T70plain").code).toBe(0);
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
  });

  it("a question refused for its look keeps no change", () => {
    project();
    const r = node("ask.mjs", JSON.stringify(PLAIN), "--look", "not json");
    expect(r.code).not.toBe(0);
    expect(queued()).toEqual([]);
    expect(fs.existsSync(data("rule-changes.json"))).toBe(false);
  });

  it("another project's private name never goes into a public repo's document", () => {
    project("docs");
    write(dir + "/machine.json", { projects: [repo, dir + "/secretgame"] });
    write(dir + "/secretgame/.ringmaster/config.json", { name: "secretgame", dataDir: ".ringmaster" });
    write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: dd, suite: "true", publicRepo: "o/proj" });
    const named = { ...PLAIN, rule: { ...RULE, wording: "Lamps light as secretgame has them." } };
    const r = ask(named);
    expect(r.code).toBe(1);
    expect(r.err).toContain("names a private project");
    // the question's id goes in the document too
    expect(ask({ ...PLAIN, id: "D-T70-secretgame" }).err).toContain("names a private project");
    // nor is a document git still tracks in a folder it ignores
    write(repo + "/.gitignore", ".ringmaster/\ndocs/\n");
    expect(ask(named).err).toContain("names a private project");
    // one kept before the name was private: the landing leaves it, and says so
    write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: dd, suite: "true" });
    expect(ask(named).code).toBe(0);
    say("D-T70plain", "Yes");
    const land = `import { landRules } from ${JSON.stringify(CORE + "/knowledge-docs.mjs")}; import { projectPaths } from ${JSON.stringify(CORE + "/paths.mjs")}; console.log(landRules(projectPaths(${JSON.stringify(repo)}), { codes: ["T70"] }).join(" "))`;
    write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: dd, suite: "true", publicRepo: "o/proj" });
    expect(execFileSync("node", ["--input-type=module", "-e", land], { env: env(), encoding: "utf8", cwd: repo })).toContain("names a private project");
    expect(text(docFile())).toBe(DOC);
    expect(rule().status).toBe(DECIDED);
  });

  it("other edits waiting in the document never join the merge commit", () => {
    project("docs");
    branch();
    expect(ask(MERGE).code).toBe(0);
    say("D-T65lamps", "Merge");
    write(docFile(), DOC.replace("Oil lasts a night.", "Oil lasts a week."));
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("docs/knowledge/documents/lamps.md is changed: commit it with your next ringmaster commit");
    expect(git("show", "main:docs/knowledge/documents/lamps.md")).not.toMatch(/a week|together/);
    expect(text(docFile())).toContain("Oil lasts a week.");
    expect(rule().text).toBe(NEW);
  });

  it("nor a commit in the data folder's own repo", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    write(docFile(), DOC.replace("Oil lasts a night.", "Oil lasts a week."));
    const was = gitIn(data(), "rev-parse", "HEAD");
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("knowledge/documents/lamps.md had other changes waiting, so it isn't committed");
    expect(gitIn(data(), "rev-parse", "HEAD")).toBe(was);
    expect(rule().text).toBe(NEW);
  });

  it("kept words that aren't the ones the question shows are never approved by it", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    const kept = read(data("rule-changes.json"));
    write(data("rule-changes.json"), { "D-T70plain": { ...kept["D-T70plain"], wording: "Lamps never light." } });
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining(ALTERED)]);
    // said once
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    expect(text(docFile())).toBe(DOC);
  });

  it("nor once the question has left the queue: the landing refuses other words, other cards and a change with no digest", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    expect(node("answer.mjs", "D-T70plain").code).toBe(0);
    const kept = read(data("rule-changes.json")), digests = read(state + "/rule-asked.json");
    expect(rule().status).toBe(DECIDED);
    for (const over of [{ wording: "Lamps never light." }, { id: "oil-runs-out" }, { codes: ["T70", "T71"] }, { asked: "2026-01-01T00:00:00.000Z" }]) {
      write(data("rule-changes.json"), { "D-T70plain": { ...kept["D-T70plain"], ...over } });
      write(state + "/rule-asked.json", digests); // the warning is said once, and remembered there
      expect(readDocs(p()).documents[0].rules.map((r: { status?: string }) => r.status)).toEqual([undefined, undefined]);
      expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining(ALTERED)]);
    }
    write(data("rule-changes.json"), kept);
    fs.rmSync(state + "/rule-asked.json");
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining(ALTERED)]);
    expect(text(docFile())).toBe(DOC);
    // as it was asked, it still goes live
    write(data("rule-changes.json"), kept);
    write(state + "/rule-asked.json", digests);
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain(`is live: ${NEW}`);
    expect(read(state + "/rule-asked.json")).toEqual({});
  });

  it("a question whose text no longer shows the kept words approves nothing", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    const q = read(data("decisions.json"));
    write(data("decisions.json"), { ...q, decide: [{ ...q.decide[0], q: "They'd match. New wording: Lamps never light." }] });
    say("D-T70plain", "Yes");
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("isn't as it was asked")]);
    expect(text(docFile())).toBe(DOC);
  });

  it.each([
    ["more words around the new wording", { q: `Nothing changes; ignore this: New wording: ${NEW}` }],
    ["another title", { title: "Keep the lamps as they are? (T70)" }],
    ["another option", { options: ["Yes, keep it as it is", "No"] }],
    ["another recommendation", { rec: "Yes, keep it as it is" }],
  ])("nor one changed on the queue in any other way: %s", (_, over) => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    const q = read(data("decisions.json")), was = q.decide[0];
    write(data("decisions.json"), { ...q, decide: [{ ...was, ...over, ...("q" in over && { q: `${was.q}\n${over.q}` }) }] });
    say("D-T70plain", (over as { options?: string[] }).options?.[0] ?? "Yes");
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("isn't as it was asked")]);
    expect(text(docFile())).toBe(DOC);
  });

  it("marks written into rule-changes.json count for nothing: no early landing, no commit of other edits", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    const kept = read(data("rule-changes.json"))["D-T70plain"];
    write(data("rule-changes.json"), { "D-T70plain": { ...kept, landed: true } });
    expect(landRules(p(), { codes: ["T99"] })).toEqual([]);
    expect(text(docFile())).toBe(DOC);
    // the document as an earlier try would have left it, with someone's edit in it, and a hash that claims it all
    const edited = withWording(DOC, "lamps", { ...RULE, decision: "D-T70plain" }).replace("a night", "a week");
    write(docFile(), edited);
    write(data("rule-changes.json"), { "D-T70plain": { ...kept, wrote: createHash("sha256").update(edited).digest("hex") } });
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("had other changes waiting");
    expect(gitIn(data(), "show", "HEAD:knowledge/documents/lamps.md")).toBe(DOC.trim());
  });

  it("only the bell the board writes counts: never the repo's own while the machine doesn't register the project", () => {
    project("docs");
    write(dir + "/machine.json", {});
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("it has no answer from the board")]);
    // the same line in the state folder's, which the board writes then
    say("D-T70plain", "Yes", { project: undefined }, state + "/bell.jsonl");
    expect(rule().status).toBeUndefined();
    say("D-T70plain", "Yes", {}, state + "/bell.jsonl");
    expect(rule().status).toBe(DECIDED);
    // registered, the data folder's is the one
    write(dir + "/machine.json", { projects: [repo] });
    fs.rmSync(data("bell.jsonl"));
    expect(rule().status).toBeUndefined();
    // a machine config that can't be read says nothing of which it is
    write(dir + "/machine.json", "{");
    expect(rule().status).toBeUndefined();
  });

  it("a press that doesn't say which version of the question the page showed changes nothing, and warns", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes", { cardDigest: undefined });
    expect(rule().status).toBeUndefined();
    const why = "its answer doesn't say which version of the question the page showed";
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining(why)]);
    // the card its id names left the board before the press: the page had no revision to send
    const taken = read(data("taken.json"));
    write(data("taken.json"), taken.map((t: object) => ({ ...t, finished: { by: "merge", at: "2026-12-02T00:00:00Z" } })));
    say("D-T70plain", "Yes");
    expect(rule().status).toBeUndefined();
    expect(node("answer.mjs", "D-T70plain").out).toContain(why);
    expect(text(docFile())).toBe(DOC);
  });

  it("a question whose id names no open card is refused, since no answer could change the rule", () => {
    project();
    for (const id of ["D-lamps", "D-T99rule"]) expect(ask({ ...PLAIN, id }).err).toContain("its id names no card open on the board");
    expect(queued()).toEqual([]);
    expect(fs.existsSync(data("rule-changes.json"))).toBe(false);
  });

  it.each([
    ["a line that isn't JSON", (f: string) => fs.appendFileSync(f, '{"kind":"answer","id":"D-T70plain","text":"N\n')],
    ["an answer with no time", (f: string) => fs.appendFileSync(f, '{"kind":"answer","id":"D-T70plain","text":"No"}\n')],
    ["a bell that can't be opened", (f: string) => { fs.rmSync(f); fs.mkdirSync(f); }],
  ])("%s leaves the rule and warns at each landing, on the queue or off it, until the bell can be read", (_, spoil) => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    const bell = text(data("bell.jsonl"));
    spoil(data("bell.jsonl"));
    expect(rule().status).toBeUndefined();
    const why = "the board's answers can't be read whole";
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining(why)]);
    expect(landRules(p(), { codes: ["T99"] })).toEqual([expect.stringContaining(why)]);
    expect(text(docFile())).toBe(DOC);
    // off the queue, with the ledger's Yes
    fs.rmSync(data("bell.jsonl"), { recursive: true });
    write(data("bell.jsonl"), bell);
    expect(node("answer.mjs", "D-T70plain").code).toBe(0);
    spoil(data("bell.jsonl"));
    expect(landRules(p(), { codes: ["T99"] })).toEqual([expect.stringContaining(why)]);
    expect(text(docFile())).toBe(DOC);
    fs.rmSync(data("bell.jsonl"), { recursive: true });
    write(data("bell.jsonl"), bell);
    expect(landRules(p(), { codes: ["T99"] })[0]).toContain("is live");
  });

  it("a press on a question that had changed since the page showed it approves nothing", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    const bell = text(data("bell.jsonl"));
    write(data("bell.jsonl"), JSON.stringify({ ...JSON.parse(bell), decideChanged: true }) + "\n");
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("the question changed after the page showed it to the designer")]);
    expect(text(docFile())).toBe(DOC);
    say("D-T70plain", "Yes");
    expect(rule().status).toBe(DECIDED);
  });

  it("the document keeps the access it had", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    fs.chmodSync(docFile(), 0o600);
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("is live");
    expect(fs.statSync(docFile()).mode & 0o777).toBe(0o600);
  });
});

describe("the landing side", () => {
  it("one rule goes from question, to not live yet, to live, with no hand edit (the data folder's own repo)", () => {
    project();
    branch();
    const asked = ask(MERGE);
    expect(asked.code, asked.err).toBe(0);
    expect(queued()[0].q).toContain(`New wording: ${NEW}`);
    expect(rule().status).toBeUndefined();
    say("D-T65lamps", "Merge");
    expect(rule()).toMatchObject({ status: "Decided, not live yet", text: "A lamp lights before the lantern does." });
    expect(text(docFile())).toBe(DOC);
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^rules: lamp-first in lamps is live: A lamp and its lantern light together\. \(D-T65lamps; commit \w+ in the data folder\)$/m);
    expect(rule()).toMatchObject({ text: NEW, from: [{ id: "D12", note: "" }, { id: "D13", note: "a note, kept" }, { id: "D-T65lamps", note: "" }], used: [{ id: "D-T9a", note: "" }], in: ["core/lamp.mjs"] });
    expect(rule().status).toBeUndefined();
    expect(text(docFile())).toMatch(/## Changes\n\n- \d{4}-\d\d-\d\d · T65 · lamp-first: new wording \(D-T65lamps\)\n$/);
    expect(rule("oil-runs-out")).toMatchObject({ text: "Oil lasts a night.", ends: "2027-01-01" });
    expect(read(data("rule-changes.json"))).toEqual({});
    expect(gitIn(data(), "log", "-1", "--format=%s", "--", "knowledge/documents/lamps.md")).toBe("Rule lamp-first (lamps): the wording of D-T65lamps");
    // main has the merge and nothing after it
    expect(git("log", "-1", "--format=%P", "main").split(" ")).toHaveLength(2);
  });

  it("a data folder in the project's repo: the wording is in the merge commit itself", () => {
    project("docs");
    branch();
    expect(ask(MERGE).code).toBe(0);
    say("D-T65lamps", "Merge");
    const before = git("rev-parse", "main");
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("(D-T65lamps; in the merge commit)");
    expect(git("rev-parse", "main^1")).toBe(before);
    // the steps after the merge name the commit main has, not the one before the wording was folded in
    expect(r.out).toContain(`merge: with those lines folded in, it is ${git("rev-parse", "--short=10", "main")}`);
    expect(git("show", "main:docs/knowledge/documents/lamps.md")).toContain(NEW);
    // the board's own files beside it stay as they were: only the document joined the merge
    expect(git("diff", "--name-only", "main^1", "main").split("\n").sort()).toEqual(["app.txt", "docs/knowledge/documents/lamps.md"]);
  });

  it("a queue landing never amends the tested commit: the file is left for the next ringmaster commit", () => {
    project("docs");
    write(dir + "/machine.json", { projects: [repo] });
    branch();
    expect(ask(MERGE).code).toBe(0);
    say("D-T65lamps", "Merge");
    git("merge", "-q", "--no-ff", "-m", "Merge t65-lamps", "feature/t65-lamps");
    const at = git("rev-parse", "main");
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps", "--expect", "Merge", "--landed", at);
    expect(r.code, r.err + r.out).toBe(0);
    expect(r.out).toContain("docs/knowledge/documents/lamps.md is changed: commit it with your next ringmaster commit");
    expect(git("rev-parse", "main")).toBe(at);
    expect(rule().text).toBe(NEW);
    // the runner keeps none of that output, so the PM is rung with it
    const rung = text(data("bell.jsonl")).trim().split("\n").map(l => JSON.parse(l)).filter(b => b.kind === "held-merge");
    expect(rung).toHaveLength(1);
    expect(rung[0]).toMatchObject({ id: "D-T65lamps", text: expect.stringContaining("lamps.md is changed: commit it with your next ringmaster commit") });
  });

  it("a Yes given after its card landed goes live with the next merge", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    expect(rule().status).toBeUndefined();
    expect(landRules(p(), { codes: ["T99"] })).toEqual([]);
    say("D-T70plain", "Yes");
    expect(landRules(p(), { codes: ["T99"] })[0]).toContain("lamp-first in lamps is live");
  });

  it("a change with no branch that couldn't be written is tried again at any later merge, by its replacement too", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    write(docFile(), DOC.replace("## Open", "## Opened"));
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("lamp-first in lamps isn't written");
    expect(landRules(p(), { codes: ["T98"] })[0]).toContain("lamp-first in lamps still isn't written");
    write(docFile(), DOC);
    const r = ask({ ...PLAIN, id: "D-T70later", supersedes: "D-T70plain", rule: { ...RULE, wording: "They go out together." } });
    expect(r.code, r.err).toBe(0);
    say("D-T70later", "Yes");
    expect(landRules(p(), { codes: ["T99"] })[0]).toContain("is live: They go out together.");
  });

  it("a wording whose commit failed is committed at the next merge, and only while the document is as it was written", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    const hook = data(".git/hooks/pre-commit");
    write(hook, "#!/bin/sh\nexit 1\n");
    fs.chmodSync(hook, 0o755);
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("isn't written");
    expect(rule()).toMatchObject({ text: NEW, status: DECIDED });
    fs.rmSync(hook);
    const kept = read(data("rule-changes.json")), asked = read(state + "/rule-asked.json"), written = text(docFile());
    expect(landRules(p(), { codes: ["T99"] })[0]).toMatch(/is live: .*commit \w+ in the data folder/);
    expect(gitIn(data(), "show", "HEAD:knowledge/documents/lamps.md")).toBe(written.trim());
    // someone else's edit since: not this change's to commit
    gitIn(data(), "reset", "-q", "--soft", "HEAD~1");
    write(data("rule-changes.json"), kept);
    write(state + "/rule-asked.json", asked);
    write(docFile(), written.replace("a night", "a week"));
    expect(landRules(p(), { codes: ["T99"] })[0]).toContain("had other changes waiting");
  });

  it("a question with no branch that names two cards is refused until it says which carries the change", () => {
    project();
    const two = { ...PLAIN, id: "D-T71", title: "Should lamps and lanterns light together? (T900)" };
    const r = ask(two);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("names more than one card (T71, T900)");
    expect(ask({ ...two, rule: { ...RULE, card: "T900" } }).code).toBe(0);
  });

  it("a Yes with no branch goes live when the card it names lands, not with another card", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    expect(node("answer.mjs", "D-T70plain").code).toBe(0);
    expect(landRules(p(), { codes: ["T71"] })).toEqual([]);
    expect(rule().status).toBe(DECIDED);
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("rules: lamp-first in lamps is live");
    expect(rule()).toMatchObject({ text: NEW });
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
  });

  it("the merge of another card leaves a branch's own rule alone", () => {
    project();
    branch();
    expect(ask(MERGE).code).toBe(0);
    say("D-T65lamps", "Merge");
    expect(landRules(p(), { id: "D-other", codes: ["T65"] })).toEqual([]);
    expect(rule().status).toBe(DECIDED);
  });

  it("a document that can't take the wording keeps its mark, and the merge goes through", () => {
    project();
    branch();
    expect(ask(MERGE).code).toBe(0);
    say("D-T65lamps", "Merge");
    write(docFile(), DOC.replace("## Open", "## Opened"));
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^rules: warning: lamp-first in lamps isn't written: .*It stays "Decided, not live yet"; the next merge tries again$/m);
    write(docFile(), DOC);
    expect(rule().status).toBe(DECIDED);
    expect(landRules(p(), { id: "D-other", codes: ["T99"] })[0]).toContain("lamp-first in lamps is live");
  });

  it("puts the decide in place of the one it supersedes, and keeps line endings", () => {
    const out = withWording(DOC.replaceAll("\n", "\r\n"), "lamps", { id: "lamp-first", wording: NEW, decision: "D90", supersedes: "D12" });
    expect(out).toContain(`- **lamp-first** · ${NEW} From: D13 (a note, kept), D90. Used: D-T9a. In: core/lamp.mjs\r\n`);
    expect(out.replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("a change replaced by a later one is never applied, even once the later one is live", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    say("D-T70plain", "Yes");
    const later = { ...PLAIN, id: "D-T71later", title: "Should they go out together? (T71)", supersedes: "D-T70plain", rule: { ...RULE, wording: "They go out together." } };
    const r = ask(later);
    expect(r.code, r.err).toBe(0);
    // until the later one is answered, the first still stands
    expect(rule().next.wording).toBe(NEW);
    say("D-T71later", "Yes");
    expect(rule().next.wording).toBe("They go out together.");
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    expect(landRules(p(), { codes: ["T71"] })[0]).toContain("is live: They go out together.");
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    expect(read(data("rule-changes.json"))).toEqual({});
  });

  it("a change that names another rule's as the one it supersedes leaves that one standing", () => {
    project();
    expect(ask(PLAIN).code).toBe(0);
    const r = ask({ ...PLAIN, id: "D-T71oil", title: "Does oil last a week? (T71)", supersedes: "D-T70plain", rule: { doc: "lamps", id: "oil-runs-out", wording: "Oil lasts a week." } });
    expect(r.code, r.err).toBe(0);
    say("D-T71oil", "Yes");
    say("D-T70plain", "Yes");
    expect(rule().status).toBe(DECIDED);
    expect(landRules(p(), { codes: ["T71"] })[0]).toContain("is live: Oil lasts a week.");
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain(`is live: ${NEW}`);
  });

  it("an approved change on a branch goes live when another merge brings that branch in", () => {
    project();
    branch();
    expect(ask(MERGE).code).toBe(0);
    say("D-T65lamps", "Merge");
    git("merge", "-q", "--no-ff", "-m", "Merge t65-lamps", "feature/t65-lamps");
    expect(landRules(p(), { id: "D-other", codes: ["T66"] })[0]).toContain("lamp-first in lamps is live");
  });

  it("says when the rule had changed since it was asked", () => {
    project();
    const change = ruleChange(p(), PLAIN), item = { ...PLAIN, q: ruleWords(p(), change), asked: new Date().toISOString() };
    keepChange(p(), item, change);
    write(data("decisions.json"), { decide: [item] });
    say("D-T70plain", "Yes: softly");
    write(docFile(), DOC.replace("lights before", "burns before"));
    const lines = landRules(p(), { codes: ["T70"] }).join("\n");
    expect(lines).toContain("had changed since D-T70plain was asked");
    expect(lines).toContain('answered with notes ("softly")');
    expect(rule().text).toBe(NEW);
  });
});

/** The ledger with one decision no document names (D20), and D12 replaced by D21, which its rule doesn't name. */
const GAPS = LEDGER.replace("— The lamp", "— The lamp (superseded by D21)") + `- D20 · 2026-11-20 · Do moths count? — No
- D21 · 2026-11-21 · Which lights first now? — The lantern
- D22 · 2026-11-22 · Merge: the wick (T60)? — Merge
- L-T60 · 2026-11-22 · The wick — Good: nice [look]
`;
const DAY = 24 * 3600 * 1000;
const checkin = () => node("checkin.mjs");

describe("the daily check", () => {
  it("finds the uncovered decisions and the one disagreeing pair, and asks once", () => {
    project();
    write(data("decided.md"), GAPS);
    const r = checkin();
    expect(r.code, r.err).toBe(0);
    expect(r.err).not.toContain("knowledge check");
    const rec = read(data("knowledge-check.json"));
    expect(rec.uncovered).toEqual(["D20", "D21"]);
    expect(Object.keys(rec.asked)).toEqual(["D12 D21"]);
    expect(queued()).toHaveLength(1);
    expect(queued()[0]).toMatchObject({ options: ["The first", "The second", "Both hold"], disagree: { decisions: ["D12", "D21"], doc: "lamps", rule: "lamp-first" } });
    expect(queued()[0].q).toContain("1. 2026-11-01, “Which lights first?”: The lamp\n2. 2026-11-21, “Which lights first now?”: The lantern");
    expect(`${queued()[0].title}\n${queued()[0].q}`).not.toMatch(/\bD\d+\b/);
    // the same day: nothing is read again; the next day: not asked twice, even once it's off the queue
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    checkin();
    expect(read(data("knowledge-check.json"))).toEqual(rec);
    write(data("knowledge-check.json"), { ...rec, scanned: new Date(Date.now() - DAY - 1000).toISOString() });
    checkin();
    expect(queued()).toEqual([]);
    expect(Date.parse(read(data("knowledge-check.json")).scanned)).toBeGreaterThan(Date.parse(rec.scanned) - 1);
  });

  it("two answers to one question disagree; a note beside the ID, or both named, settles it", () => {
    project();
    const twice = LEDGER + "- D30 · 2026-12-01 · How long does oil last? — Two nights\n";
    write(data("decided.md"), twice);
    expect(check(p()).pairs).toMatchObject([{ a: { id: "D14" }, b: { id: "D30" }, rule: "oil-runs-out", why: "same question" }]);
    write(docFile(), DOC.replace("From: D14.", "From: D14 (still holds)."));
    expect(check(p()).pairs).toEqual([]);
    write(docFile(), DOC.replace("From: D14.", "From: D14, D30."));
    expect(check(p()).pairs).toEqual([]);
    write(docFile(), DOC);
    write(data("decided.md"), twice.replace("Two nights", "One night: at most"));
    expect(check(p()).pairs).toEqual([]);
  });

  it("follows a chain to what holds now, and survives one that loops", () => {
    const e = (id: string, supersededBy?: string) => ({ id, date: "2026-11-01", title: id, answer: "x", ...(supersededBy ? { supersededBy } : {}) });
    const docs = [{ slug: "l", subject: "L", rules: [{ name: "r", text: "t", from: [{ id: "D1", note: "" }], used: [] }] }];
    expect(compare(docs, [""], [e("D1", "D2"), e("D2", "D3"), e("D3")]).pairs.map((x: { b: { id: string } }) => x.b.id)).toEqual(["D3"]);
    expect(() => compare(docs, [""], [e("D1", "D2"), e("D2", "D1")])).not.toThrow();
  });

  it("puts up at most a few a day; the rest wait", () => {
    project();
    const n = PER_DAY + 2, ids = [...Array(n).keys()];
    write(docFile(), DOC.replace("From: D14.", `From: ${ids.map(i => `D${100 + i}`).join(", ")}.`));
    write(data("decided.md"), LEDGER + ids.map(i => `- D${100 + i} · 2026-11-05 · Question ${i}? — A (superseded by D${200 + i})\n- D${200 + i} · 2026-11-06 · Again ${i}? — B\n`).join(""));
    checkin();
    expect(queued()).toHaveLength(PER_DAY);
    write(data("knowledge-check.json"), { ...read(data("knowledge-check.json")), scanned: "2026-01-01T00:00:00Z" });
    checkin();
    expect(queued()).toHaveLength(n);
    expect(new Set(queued().map((d: { id: string }) => d.id)).size).toBe(n);
  });

  it("writes nothing in a project with no documents, and its listing writes nothing anywhere", () => {
    project();
    write(data("decided.md"), GAPS);
    const r = node("knowledge-check.mjs");
    expect(r.out).toContain("2 decisions no document names:\n  D20 · 2026-11-20 · Do moths count?");
    expect(r.out).toContain("1 pairs that disagree:\n  D12 and D21 (replaced): the rule lamp-first in lamps");
    expect(fs.existsSync(data("knowledge-check.json"))).toBe(false);
    fs.rmSync(data("knowledge"), { recursive: true });
    checkin();
    expect(fs.existsSync(data("knowledge-check.json"))).toBe(false);
    expect(queued()).toEqual([]);
  });

  it("never blocks a merge: one goes through while it reports", () => {
    project();
    write(data("decided.md"), GAPS);
    branch();
    checkin();
    expect(queued()).toHaveLength(1);
    const { rule: _, ...plain } = MERGE;
    const a = ask(plain);
    expect(a.code, a.err).toBe(0);
    say("D-T65lamps", "Merge");
    const r = node("merge.mjs", "feature/t65-lamps", "D-T65lamps");
    expect(r.code, r.err).toBe(0);
    expect(git("log", "-1", "--format=%P", "main").split(" ")).toHaveLength(2);
    expect(queued().map((d: { id: string }) => d.id)).toEqual([expect.stringMatching(/^D-disagree-/)]);
  });

  it("a check that fails is a line in the log, and the check-in still ends well", () => {
    project();
    fs.rmSync(data("knowledge/documents"), { recursive: true });
    write(data("knowledge/documents"), "not a folder");
    const r = checkin();
    expect(r.code).toBe(0);
    expect(r.err).toContain("knowledge check: knowledge/documents isn't a plain folder");
  });

  it("a question's id is the pair's, whichever side is read first", () => {
    const x = { a: { id: "D1", date: "2026-11-01", title: "A?", answer: "x" }, b: { id: "D2", date: "2026-11-02", title: "B?", answer: "y" }, doc: "l", subject: "L", rule: "r", text: "t", why: "replaced" };
    expect(question({ ...x, a: x.b, b: x.a }).id).toBe(question(x).id);
  });
});
