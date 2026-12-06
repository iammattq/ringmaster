// T509: @ references on cards (core/concepts.mjs). A brief's `Concepts:` line (at most three), the concepts' text in the
// member's first prompt, the report's per-concept line, the look's concept diff, and the Changes line the merge writes.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error: plain ES module
import { conceptsOf, briefBlock, reportLine, appendChange, changeLine, lookConcepts, mergeChanges, HEADING, MAX } from "../core/concepts.mjs";

const CONCEPT = (title: string, what = "It does a thing.") => `---\ntype: mechanic\n---\n\n# ${title}\n\n## What it is\n\n${what}\n\n## Why\n\nBecause.\n\n## Still open\n\n- Nothing.\n\n## Changes\n\n- 2026-12-01 · Q9 · created from the Brainstorm\n`;

let dir: string, repo: string;
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (f: string, s: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const paths = (config: Record<string, unknown> = {}) => ({ project: repo, data: path.join(repo, ".ringmaster"), tasks: path.join(repo, ".ringmaster/tasks"), config });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t509-"));
  repo = path.join(dir, "proj");
  fs.mkdirSync(repo);
  git("init", "-q", "-b", "main");
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  write(path.join(repo, "knowledge/light.md"), CONCEPT("Light", "Light pushes the dark back."));
  write(path.join(repo, "knowledge/dark.md"), CONCEPT("Dark"));
  write(path.join(repo, "game.js"), "1\n");
  git("add", "-A"); git("commit", "-qm", "start");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the brief's Concepts: line (step 1)", () => {
  it("reads up to three knowledge files, comma- or space-separated, above Settled:", () => {
    expect(conceptsOf("# T1: x\n\nConcepts: knowledge/a.md, knowledge/b.md\n\nSettled:\n")).toEqual({ files: ["knowledge/a.md", "knowledge/b.md"], problems: [] });
    expect(conceptsOf("Concepts: `knowledge/a.md` @knowledge/b.md knowledge/a.md\n").files).toEqual(["knowledge/a.md", "knowledge/b.md"]);
    expect(conceptsOf("# T1\n\nTarget: x\n")).toEqual({ files: [], problems: [] });
    // one under Settled: is a quote, not the card's line
    expect(conceptsOf("Target: x\nSettled:\n- Concepts: knowledge/a.md\nConcepts: knowledge/b.md\n").files).toEqual([]);
  });

  it("refuses a fourth, and anything that isn't knowledge/<slug>.md", () => {
    expect(MAX).toBe(3);
    const four = conceptsOf("Concepts: knowledge/a.md, knowledge/b.md, knowledge/c.md, knowledge/d.md\n");
    expect(four.problems.join(" ")).toMatch(/names 4 concepts; a card takes at most 3/);
    expect(conceptsOf("Concepts: knowledge/a.md, docs/b.md, knowledge/../x.md\n").problems[0]).toMatch(/"docs\/b.md", "knowledge\/..\/x.md" aren't concept files/);
    expect(conceptsOf("Concepts:\n").problems[0]).toMatch(/names no file/);
  });

  it("the prompt block carries each concept's text under its heading, with the rule; a missing one is refused", () => {
    const p = paths();
    const { text, problems } = briefBlock(p, "Concepts: knowledge/light.md, knowledge/dark.md\n");
    expect(problems).toEqual([]);
    expect(text.startsWith(HEADING)).toBe(true);
    expect(text).toContain("### knowledge/light.md\n\n---\ntype: mechanic");
    expect(text).toContain("Light pushes the dark back.");
    expect(text).toContain("### knowledge/dark.md");
    expect(text).toMatch(/never touch its Changes section/);
    expect(text).toMatch(/unchanged: <why>/);
    expect(briefBlock(p, "Target: x\n")).toEqual({ text: "", problems: [] });
    const gone = briefBlock(p, "Concepts: knowledge/light.md, knowledge/none.md\n");
    expect(gone.text).toBe("");
    expect(gone.problems[0]).toMatch(/knowledge\/none.md isn't there/);
  });

  it("reads from the member's worktree, not the project's checkout", () => {
    const tree = path.join(dir, "tree");
    write(path.join(tree, "knowledge/light.md"), CONCEPT("Light", "The branch's words."));
    expect(briefBlock(paths(), "Concepts: knowledge/light.md\n", tree).text).toContain("The branch's words.");
  });

  it("a private project's concept comes from the data folder, marked not to edit", () => {
    const p = paths({ knowledge: "private" });
    write(path.join(p.data, "knowledge/ideas.md"), CONCEPT("Ideas"));
    const { text, problems } = briefBlock(p, "Concepts: knowledge/ideas.md\n");
    expect(problems).toEqual([]);
    expect(text).toContain("### knowledge/ideas.md (private: don't edit it; say in your report what should change)");
  });
});

describe("the report's line per concept (step 2)", () => {
  it("reads updated, updated (design intent), unchanged and proposed", () => {
    const r = "# T1 report\n\n## Concepts\n\n- knowledge/light.md: updated: the radius is now the lamp's\n- `knowledge/dark.md`: unchanged: only the shader moved\n- knowledge/fog.md: updated (design intent): fog now hides enemies, so stealth works\n- knowledge/ideas.md: proposed: say ideas park\n";
    expect(reportLine(r, "knowledge/light.md")).toEqual({ status: "updated", intent: false, words: "the radius is now the lamp's" });
    expect(reportLine(r, "knowledge/dark.md")).toEqual({ status: "unchanged", intent: false, words: "only the shader moved" });
    expect(reportLine(r, "knowledge/fog.md")).toEqual({ status: "updated", intent: true, words: "fog now hides enemies, so stealth works" });
    expect(reportLine(r, "knowledge/ideas.md")?.status).toBe("proposed");
    expect(reportLine(r, "knowledge/none.md")).toBeNull();
    // bold names read; a status run into another word doesn't
    expect(reportLine("- **knowledge/light.md**: updated: bold", "knowledge/light.md")?.words).toBe("bold");
    expect(reportLine("- knowledge/light.md: updatedness", "knowledge/light.md")).toBeNull();
  });
});

describe("the Changes line (step 4)", () => {
  it("goes last in the Changes section, before any section after it; one is made when there's none", () => {
    const line = changeLine("2026-12-07", "T9", "the radius\n is the lamp's");
    expect(line).toBe("- 2026-12-07 · T9 · the radius is the lamp's");
    const t = appendChange(CONCEPT("Light"), line);
    expect(t.endsWith("## Changes\n\n- 2026-12-01 · Q9 · created from the Brainstorm\n- 2026-12-07 · T9 · the radius is the lamp's\n")).toBe(true);
    const mid = appendChange("# X\n\n## Changes\n\n- a\n\n## Notes\n\nn\n", "- b");
    expect(mid).toBe("# X\n\n## Changes\n\n- a\n- b\n\n## Notes\n\nn\n");
    expect(appendChange("# X\n\n## Why\n\nw\n", "- b")).toBe("# X\n\n## Why\n\nw\n\n## Changes\n\n- b\n");
  });
});

describe("a card's concepts on its look and at its merge (steps 3 and 4)", () => {
  const card = (concepts: string, report: string) => {
    write(path.join(repo, ".ringmaster/tasks/T9-lamp.md"), `# T9: the lamp\n\nTarget: x\n\nConcepts: ${concepts}\n\nSettled: none\n`);
    write(path.join(repo, ".ringmaster/tasks/reports/T9.md"), report);
  };
  const branch = (edit: (t: string) => string = t => t.replace("Light pushes the dark back.", "Light pushes the dark back, as far as the lamp's radius.")) => {
    git("checkout", "-qb", "t9-lamp");
    const f = path.join(repo, "knowledge/light.md");
    fs.writeFileSync(f, edit(fs.readFileSync(f, "utf8")));
    write(path.join(repo, "game.js"), "2\n");
    git("commit", "-qam", "T9: the lamp"); git("checkout", "-q", "main");
  };

  it("the look carries the changed concept's diff and the report's words; an unchanged one its why", () => {
    card("knowledge/light.md, knowledge/dark.md", "- knowledge/light.md: updated (design intent): the lamp sets the radius, so light is a resource\n- knowledge/dark.md: unchanged: nothing about the dark moved\n");
    branch();
    const [light, dark] = lookConcepts(paths(), ["T9"], "t9-lamp");
    expect(light).toMatchObject({ file: "knowledge/light.md", card: "T9", status: "updated", intent: true, words: "the lamp sets the radius, so light is a resource" });
    expect(light.diff).toMatch(/^-Light pushes the dark back\.$/m);
    expect(light.diff).toMatch(/^\+Light pushes the dark back, as far as the lamp's radius\.$/m);
    expect(light.changesEdited).toBeUndefined();
    expect(dark).toEqual({ file: "knowledge/dark.md", card: "T9", status: "unchanged", words: "nothing about the dark moved" });
    // no card naming any: none
    expect(lookConcepts(paths(), ["T8"], "t9-lamp")).toEqual([]);
    // a branch for two cards: each card's concepts, the same set the merge writes for; one named twice shown once
    write(path.join(repo, ".ringmaster/tasks/T8-fog.md"), "# T8: fog\n\nConcepts: knowledge/dark.md\n");
    write(path.join(repo, ".ringmaster/tasks/T7-x.md"), "# T7: x\n\nConcepts: knowledge/light.md\n");
    expect(lookConcepts(paths(), ["T8", "T9", "T7"], "t9-lamp").map((c: { file: string; card: string }) => `${c.card} ${c.file}`)).toEqual(["T8 knowledge/dark.md", "T9 knowledge/light.md"]);
  });

  it("the look names a report that says updated when the branch doesn't, and a branch that wrote its own Changes line", () => {
    card("knowledge/dark.md, knowledge/light.md", "- knowledge/dark.md: updated: dark is darker\n");
    branch(t => t.replace("Light pushes the dark back.", "Light glows.") + "- 2026-12-07 · T9 · mine\n");
    const [dark, light] = lookConcepts(paths(), ["T9"], "t9-lamp");
    expect(dark.status).toBe("not updated");
    expect(dark.words).toMatch(/report says updated \(dark is darker\), but t9-lamp doesn't change it/);
    expect(light).toMatchObject({ status: "updated", words: "", changesEdited: true });
  });

  it("the merge appends the report's words to each changed concept's Changes and folds them into the merge commit", () => {
    card("knowledge/light.md, knowledge/dark.md", "- knowledge/light.md: updated: the lamp sets the radius\n- knowledge/dark.md: unchanged: nothing moved\n");
    branch();
    git("merge", "--no-ff", "-qm", "Merge t9-lamp", "t9-lamp");
    const before = git("rev-parse", "HEAD");
    const out = mergeChanges(paths(), ["T9"], { date: "2026-12-07" });
    expect(out).toEqual([
      "concepts: knowledge/light.md: 2026-12-07 · T9 · the lamp sets the radius",
      "concepts: knowledge/dark.md unchanged by T9 (nothing moved); no line",
    ]);
    const text = fs.readFileSync(path.join(repo, "knowledge/light.md"), "utf8");
    expect(text).toContain("radius.\n");
    expect(text.endsWith("- 2026-12-01 · Q9 · created from the Brainstorm\n- 2026-12-07 · T9 · the lamp sets the radius\n")).toBe(true);
    // one merge commit carries it: two parents, the same message, a clean tree
    expect(git("rev-parse", "HEAD")).not.toBe(before);
    expect(git("log", "-1", "--format=%P").split(" ")).toHaveLength(2);
    expect(git("log", "-1", "--format=%s")).toBe("Merge t9-lamp");
    expect(git("status", "--porcelain")).toBe("");
    expect(git("show", "HEAD:knowledge/light.md")).toContain("· T9 · the lamp sets the radius");
    // run again (a retry): the line is there already, nothing written twice
    expect(mergeChanges(paths(), ["T9"], { date: "2026-12-07" })[0]).toBe("concepts: knowledge/light.md has its line already");
    // retried another day: still written once, the merge commit untouched
    const amended = git("rev-parse", "HEAD");
    expect(mergeChanges(paths(), ["T9"], { date: "2026-12-09" })[0]).toBe("concepts: knowledge/light.md has its line already");
    expect(git("rev-parse", "HEAD")).toBe(amended);
    expect(fs.readFileSync(path.join(repo, "knowledge/light.md"), "utf8").match(/· T9 ·/g)).toHaveLength(1);
  });

  it("a landing (T517) never amends the commit the queue tested: the line goes in a commit of its own on top", () => {
    card("knowledge/light.md", "- knowledge/light.md: updated: the lamp sets the radius\n");
    branch();
    git("merge", "--no-ff", "-qm", "Merge t9-lamp", "t9-lamp");
    const tested = git("rev-parse", "HEAD");
    // another card landed in the same batch after it: main's tip is not the card's merge
    write(path.join(repo, "other.js"), "1\n"); git("add", "other.js"); git("commit", "-qm", "the next card");
    const tip = git("rev-parse", "HEAD");
    const out = mergeChanges(paths(), ["T9"], { date: "2026-12-07", at: tested.slice(0, 10) });
    expect(out).toEqual([
      "concepts: knowledge/light.md: 2026-12-07 · T9 · the lamp sets the radius",
      "concepts: the queue tested the landed merge, so the line went in a commit of its own on main",
    ]);
    expect(git("rev-parse", "HEAD^")).toBe(tip);
    expect(git("merge-base", "--is-ancestor", tested, "HEAD") === "").toBe(true);
    expect(git("log", "-1", "--format=%s")).toBe("Concept Changes: T9 (knowledge/light.md)");
    expect(git("show", "HEAD:knowledge/light.md")).toContain("· T9 · the lamp sets the radius");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("a merge a remote has already is never amended: the line gets a commit of its own", () => {
    card("knowledge/light.md", "- knowledge/light.md: updated: the lamp sets the radius\n");
    branch();
    git("merge", "--no-ff", "-qm", "Merge t9-lamp", "t9-lamp");
    const merged = git("rev-parse", "HEAD");
    execFileSync("git", ["init", "-q", "--bare", path.join(dir, "dev.git")]);
    git("remote", "add", "dev", path.join(dir, "dev.git"));
    git("push", "-q", "dev", "main");
    const out = mergeChanges(paths(), ["T9"], { date: "2026-12-07" });
    expect(out.at(-1)).toMatch(/the merge is pushed already, so the line went in a commit of its own on main: push it/);
    expect(git("rev-parse", "HEAD^")).toBe(merged);
    expect(git("log", "-1", "--format=%P").split(" ")).toHaveLength(1);
    expect(git("log", "-1", "--format=%s")).toBe("Concept Changes: T9 (knowledge/light.md)");
    expect(git("status", "--porcelain")).toBe("");
  });

  it("a changed concept with no report line, or a branch that wrote Changes itself, is named for the PM", () => {
    card("knowledge/light.md", "no concept lines\n");
    branch(t => t + "- 2026-12-07 · T9 · mine\n");
    git("merge", "--no-ff", "-qm", "Merge t9-lamp", "t9-lamp");
    const head = git("rev-parse", "HEAD");
    const out = mergeChanges(paths(), ["T9"], { date: "2026-12-07" });
    expect(out[0]).toMatch(/branch edited knowledge\/light.md's Changes section itself/);
    expect(out[1]).toMatch(/report has no "updated: <what>" line for it: add its Changes line by hand/);
    expect(git("rev-parse", "HEAD")).toBe(head);
  });

  it("a project with a public copy: words naming a private project are left for the PM, never written", () => {
    card("knowledge/light.md", "- knowledge/light.md: updated: as the secretgarden board does it\n");
    branch();
    git("merge", "--no-ff", "-qm", "Merge t9-lamp", "t9-lamp");
    const head = git("rev-parse", "HEAD");
    const out = mergeChanges(paths({ publicRepo: "x/y", knowledge: "public" }), ["T9"], { date: "2026-12-07", machine: { privateNames: ["secretgarden"] } });
    expect(out).toEqual(["concepts: T9's words for knowledge/light.md name a private project; add its Changes line by hand, in other words"]);
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(fs.readFileSync(path.join(repo, "knowledge/light.md"), "utf8")).not.toContain("secretgarden");
    // no public copy: the same words are written
    expect(mergeChanges(paths(), ["T9"], { date: "2026-12-07", machine: { privateNames: ["secretgarden"] } })[0]).toMatch(/· T9 · as the secretgarden board does it/);
  });

  it("a card naming no concept: nothing said, nothing written", () => {
    write(path.join(repo, ".ringmaster/tasks/T9-lamp.md"), "# T9: x\n\nTarget: x\n");
    branch();
    git("merge", "--no-ff", "-qm", "Merge t9-lamp", "t9-lamp");
    expect(mergeChanges(paths(), ["T9"])).toEqual([]);
  });

  it("a private concept: the look shows the proposal; the merge names it for the PM and writes nothing", () => {
    const p = paths({ knowledge: "private" });
    write(path.join(p.data, "knowledge/ideas.md"), CONCEPT("Ideas"));
    card("knowledge/ideas.md", "- knowledge/ideas.md: proposed: ideas park with a reason\n");
    branch(t => t);
    expect(lookConcepts(p, ["T9"], "t9-lamp")).toEqual([{ file: "knowledge/ideas.md", card: "T9", status: "proposed", intent: false, words: "ideas park with a reason", private: true }]);
    git("merge", "--no-ff", "-qm", "Merge t9-lamp", "t9-lamp");
    const out = mergeChanges(p, ["T9"], { date: "2026-12-07" });
    expect(out[0]).toMatch(/knowledge\/ideas.md is private .*apply T9's proposed change by hand and add its Changes line: - 2026-12-07 · T9 · ideas park with a reason/);
    expect(fs.readFileSync(path.join(p.data, "knowledge/ideas.md"), "utf8")).toBe(CONCEPT("Ideas"));
  });
});
