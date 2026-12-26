// T939: every project's knowledge folder is an OKF bundle (core/okf.mjs). The header is written and read in one place; a
// saved concept and a release's notes get theirs; index.md and log.md are never a concept or a document; the check names a
// file that doesn't fit and tells the PM once; the converter adds headers and changes nothing under them.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { conceptBody } from "../board/src/ly1/QuestionThread";
import { LookConcepts, wasNow } from "../board/src/concepts";
import { appendChange, lookConcepts, underHeader } from "../core/concepts.mjs";
import { fileProblems, okf, run } from "../core/knowledge-check.mjs";
import { docsBetween, parseDoc, readDocs, rulesChanged, treeRules } from "../core/knowledge-docs.mjs";
import { CONCEPT_BRANCH, CONCEPT_FILE, SLUG, bundlesOf, conceptProblems, draftOf, saveConcept, savedConcept, saveNotes, slugOf, withChanges } from "../core/knowledge.mjs";
import { MAX_HEADER, headerText, isReserved, okfProblems, readHeader, rootIndex, splitHeader, withFields } from "../core/okf.mjs";
import { projectPaths, stateFor } from "../core/paths.mjs";
import { plan, withHeader, withoutHeader } from "../scripts/okf-convert.mjs";

/** The scratch folder, one path for the whole file: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t939-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  return at;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

type Any = any;
const write = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const text = (f: string) => fs.readFileSync(f, "utf8");
const CONCEPT = "---\ntype: mechanic\n---\n\n# The lantern\n\n## What it is\n\nA light you carry.\n\n## Why\n\nThe dark.\n\n## Still open\n\n- Its range\n\n## Changes\n\n- 2026-12-06 · Q1 · created from the Brainstorm\n";
const DOC = "# Lamps: \"first\" things\n\nWritten 2026-12-01.\n\n## Rules\n\n- **lamp-first** · A lamp lights first. From: D12. In: core/lamp.mjs\n- **oil** · Oil lasts a night. From: D14.\n\n## Open\n\nNone\n\n## Sources\n\n- docs/lamps.md: current.\n";
const DRAFT = DOC.replace("Written 2026-12-01.", "Draft, not in force.");
const HEAD = headerText([["type", "rules"], ["title", "Lamps"]]);

let repo: string, n = 0;
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const p = () => projectPaths(repo) as Any;
const project = (config: Record<string, unknown> = { knowledge: "private" }) => write(path.join(repo, ".ringmaster/config.json"), { name: `proj${n}`, dataDir: ".ringmaster", ...config });
const own = (rel: string) => path.join(repo, ".ringmaster/knowledge", rel);
beforeEach(() => { repo = path.join(dir, `proj${++n}`); project(); });

describe("the header", () => {
  it("splits from what is under it, byte for byte; a file with none, and one that never closes, is all body", () => {
    expect(splitHeader("---\ntype: a\n---\n\n# T\n")).toEqual({ header: "type: a\n", body: "\n# T\n", lines: 3 });
    expect(splitHeader("---\n---\nx")).toEqual({ header: "", body: "x", lines: 2 });
    expect(splitHeader("---\r\ntype: a\r\n---\r\nx").body).toBe("x");
    for (const t of ["# T\n\n---\ntype: a\n---\n", "---\ntype: a\n", "", "--- \n\ntext"]) expect(splitHeader(t)).toEqual({ header: null, body: t, lines: 0 });
  });
  const values = (h: string) => Object.fromEntries(readHeader(h).fields.map((f: Any) => [f.key, f.value]));
  it("reads the plain forms: quoted, commented, a list, a map, a block of text, a carried-on line", () => {
    const h = "type: mechanic # ours\ntitle: \"A: \\\"b\\\" # c\"\nby: 'it''s'\ntags: [a, b]\nmore:\n  - x\n  - y: z\nlist:\n- one\nmap:\n  k: v\nlong: one\n  two\nblock: |\n  # not a comment\n  b: c\nnone:\nurl: https://x.test/a#b\nwhen: 2026-12-24T10:00:00Z\n";
    expect(readHeader(h).problems).toEqual([]);
    expect(values(h)).toMatchObject({ type: "mechanic", title: 'A: "b" # c', by: "it's", tags: null, more: null, list: null, map: null, long: "one two", block: "# not a comment\nb: c", none: null, url: "https://x.test/a#b", when: "2026-12-24T10:00:00Z" });
  });
  it.each([
    ["title: a: b\n", "line 2 (title) has a colon in it, so it needs quotes"],
    ["type: a\njust words\n", "line 3 isn't a key and its value"],
    ["title: \"open\n", "line 2 (title) has quotes that don't close"],
    ["tags: [a, b\n", "line 2 (tags) has a bracket that doesn't close"],
    ["by: @me\n", "line 2 (by) starts with @, so it needs quotes"],
    ["type: a\ntype: b\n", "line 3 has type a second time"],
    ["a:\n\tb: c\n", "line 3 is indented with a tab"],
  ])("names a line it can't read: %j", (h, why) => expect(readHeader(h).problems).toEqual([why]));
  it("whatever a title says is read back as it was written", () => {
    for (const v of ["plain", "a: b", "# hash", "\"quoted\" 'both'", "back\\slash", "- dash", "", "[x]", "null", "2026-12-24", "é · “x”", "tab\there"]) {
      const h = splitHeader(headerText([["type", "a"], ["title", v]])).header;
      expect(readHeader(h).problems, v).toEqual([]);
      expect(values(h!).title ?? "", v).toBe(v);
    }
  });
  it("reads a value that goes on over more lines as YAML does", () => {
    const h = "título: é\ntype:\n  rules\ntitle:\n  \"My\n  title\"\nby: 'it''s\n\n  me'\nfold: >\n  one\n  two\n\n  three\nkeep: |\n  a\n\n    b\n  # c\ntags: [a,\n  \"b]\", # d\n  c\n]\nx: \"a\\x41\"\nlist:\n  - k: |\n      a: b: c\n    m: >-\n      d\n  - - n\n    - 'o: p'\n";
    expect(readHeader(h).problems).toEqual([]);
    expect(values(h)).toEqual({ título: "é", type: "rules", title: "My title", by: "it's\nme", fold: "one two\nthree", keep: "a\n\n  b\n# c", tags: null, x: "aA", list: null });
  });
  it("a second save keeps a key over more lines, its empty lines and the comment above it", () => {
    const more = "tags: [a,\n  b]\n# whose it is\nowner: \"me\n  too\"\ndescription: |\n  One.\n\n  Two.\n";
    const next = savedConcept(CONCEPT.replace("type: mechanic\n", `type: mechanic\n${more}`), CONCEPT);
    expect(splitHeader(next).header).toBe(`type: mechanic\ntitle: "The lantern"\n${more}`);
    expect(savedConcept(next, next)).toBe(next);
    expect(splitHeader(savedConcept("", CONCEPT.replace("type: mechanic", "type: mechanic\ntitle:\n  Mine"))).header).toContain('title: "Mine"\n');
  });
  it("setting fields keeps every other key as written, and the older text's too, but not a line of it that can't be read", () => {
    const t = withFields("---\ntags: [a]\ntype: x\n---\nbody", [["type", "study"], ["title", "T"]], "---\ntype: y\nowner:\n  - me\ntags: [old]\nbad: a: b\n---\nold");
    expect(t).toBe("---\ntype: study\ntitle: \"T\"\ntags: [a]\nowner:\n  - me\n---\nbody");
  });
});

describe("what fits OKF", () => {
  it("a file needs a header it can read, with a type; any type and any other key fits", () => {
    expect(okfProblems("a.md", "---\ntype: anything at all\nwhatever: 1\n---\n")).toEqual([]);
    expect(okfProblems("a.md", "# A\n")).toEqual(["it has no header (type: … between two --- lines at its top)"]);
    expect(okfProblems("a/b.md", "---\ntitle: A\n---\n")).toEqual(["its header has no type"]);
    expect(okfProblems("a.md", "---\ntype:\n---\n")).toEqual(["its header has no type"]);
    expect(okfProblems("a.md", "---\ntype: a\nno\n---\n")).toEqual(["its header can't be read: line 3 isn't a key and its value"]);
  });
  it("index.md and log.md have no header, but for the version on the top index; a log's headings are dates", () => {
    expect(okfProblems("index.md", rootIndex(["releases"]))).toEqual([]);
    expect(okfProblems("index.md", "# Any\n")).toEqual([]);
    expect(okfProblems("index.md", "---\nokf_version: \"0.2\"\ntype: release\n---\n")).toEqual(["its header may hold okf_version only (not type)"]);
    for (const f of ["releases/index.md", "log.md", "a/log.md"]) expect(okfProblems(f, "---\ntype: release\n---\n"), f).toHaveLength(1);
    expect(okfProblems("log.md", "# Log\n\n## 2026-12-24\n\n## Friday\n")).toEqual(["its heading \"Friday\" isn't a date (YYYY-MM-DD)"]);
  });
  it("a document's Draft line and its status have to agree", () => {
    const f = "documents/lamps.md", says = (d: string, status?: string) => fileProblems(f, `${headerText([["type", "rules"], ["status", status ?? ""]])}\n${d}`, true);
    expect(says(DOC)).toEqual([]);
    expect(says(DOC, "stable")).toEqual([]);
    expect(says(DRAFT, "draft")).toEqual([]);
    expect(says(DRAFT)).toEqual(["it has a Draft line, but its header has no status: draft"]);
    expect(says(DOC, "draft")).toEqual(["its header says status: draft, but it has no Draft line"]);
  });
});

describe("a saved concept", () => {
  it("takes its title from its heading; a title in its header stands; other keys are kept from it and from the file it replaces", () => {
    expect(savedConcept("", CONCEPT)).toBe(CONCEPT.replace("type: mechanic", 'type: mechanic\ntitle: "The lantern"'));
    expect(savedConcept("", CONCEPT.replace("type: mechanic", "title: Mine\ntype: mechanic\ntags: [a]"))).toBe(CONCEPT.replace("type: mechanic", 'type: mechanic\ntitle: "Mine"\ntags: [a]'));
    const old = CONCEPT.replace("type: mechanic", "type: study\ntitle: \"Old name\"\nowner: me");
    const next = savedConcept(old, CONCEPT.replace("# The lantern", "# Light: a study"));
    expect(splitHeader(next).header).toBe('type: mechanic\ntitle: "Light: a study"\nowner: me\n');
    expect(okfProblems("the-lantern.md", next)).toEqual([]);
    expect(conceptProblems(next)).toEqual([]);
  });
  /** The thread's reply `t` drafted, then saved as light.md in the project's own (private, git-ignored) folder. */
  const saveDraft = (t: string) => {
    git("init", "-q", "-b", "main"); write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    write(path.join(repo, ".ringmaster/concepts.json"), { Q2: { slug: "light", text: draftOf(t), question: "Q1", at: "2026-12-24T10:00:00Z" } });
    saveConcept(p(), "light");
    return splitHeader(text(own("light.md"))).header;
  };
  it("a thread's draft with an extra key saves without it", () => {
    expect(saveDraft(CONCEPT.replace("type: mechanic", "type: mechanic\nowner: someone\ntags: [a]"))).toBe('type: mechanic\ntitle: "The lantern"\n');
  });
  it("a key already in the saved file is kept as it was, whatever the thread's draft says for it", () => {
    write(own("light.md"), CONCEPT.replace("type: mechanic", "type: mechanic\nowner: me"));
    expect(saveDraft(CONCEPT.replace("type: mechanic", "type: study\nowner: someone\ntags: [a]"))).toBe('type: study\ntitle: "The lantern"\nowner: me\n');
  });
  it("isn't saved over a file whose header is too long to read, as its keys would be lost; the thread is told why", () => {
    const old = CONCEPT.replace("type: mechanic", `type: mechanic\n${"k: v\n".repeat(4000)}owner: me`);
    write(own("light.md"), old);
    expect(() => saveDraft(CONCEPT)).toThrow("its keys can't be kept: shorten it first");
    expect(text(own("light.md"))).toBe(old);
    expect(JSON.parse(text(path.join(repo, ".ringmaster/concepts.json"))).Q2.error).toMatch(/^the header of the file that is there is over 12000 characters long/);
  });
  it("is never named index or log", () => {
    for (const s of ["index", "log"]) {
      expect(isReserved(s) && isReserved(`${s}.md`)).toBe(true);
      expect(SLUG.test(s) || CONCEPT_FILE.test(`knowledge/${s}.md`) || CONCEPT_BRANCH.test(`knowledge/${s}`)).toBe(false);
      expect(slugOf(s)).toBe(`the-${s}`);
    }
    for (const s of ["indexes", "log-book", "the-index"]) expect(SLUG.test(s) && CONCEPT_FILE.test(`knowledge/${s}.md`) && CONCEPT_BRANCH.test(`knowledge/${s}`)).toBe(true);
  });
  it("opens on the board as its type and its words, however its header is written", () => {
    expect(conceptBody(savedConcept("", CONCEPT))).toEqual({ type: "mechanic", body: CONCEPT.slice(CONCEPT.indexOf("# The")) });
    expect(conceptBody('---\ntitle: x\ntype: "study"\n---\n\n# X\n')).toEqual({ type: "study", body: "# X\n" });
    expect(conceptBody("# Releases\n\n- a\n")).toEqual({ type: "", body: "# Releases\n\n- a\n" });
  });
  it("on a look, a changed header is never shown as the concept's words", () => {
    project({ knowledge: "public" });
    write(path.join(repo, ".gitignore"), ".ringmaster/\n");
    const long = CONCEPT.replace("type: mechanic", "type: mechanic\na: 1\nb: 2\nc: 3\nd: 4\ne: 5\ntitle: \"The lantern\"");
    write(path.join(repo, "knowledge/light.md"), long);
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "start"); git("checkout", "-qb", "t9-lamp");
    write(path.join(repo, "knowledge/light.md"), long.replace('title: "The lantern"', 'title: "The lamp"').replace("The dark.", "The cold."));
    git("commit", "-qam", "T9"); git("checkout", "-q", "main");
    write(path.join(repo, ".ringmaster/tasks/T9-lamp.md"), "# T9: the lamp\n\nTarget: x\n\nConcepts: knowledge/light.md\n\nSettled: none\n");
    write(path.join(repo, ".ringmaster/tasks/reports/T9.md"), "- knowledge/light.md: updated: colder\n");
    const [light] = lookConcepts(p(), ["T9"], "t9-lamp") as Any[];
    expect(light.diff).not.toContain("title:");
    expect(wasNow(light.diff)).toEqual([{ was: "The dark.", now: "The cold." }]);
  });
  it("a header's lines are left out of a diff by their numbers, however long it is; a header-only change leaves no hunk (security review 7)", () => {
    const file = (h: string[], words: string) => `---\n${h.join("\n")}\n---\n\n# T\n\n${words}\n`, keys = (n: number) => Array.from({ length: n }, (_, i) => `k${i}: "v"`);
    const diff = (a: string, b: string) => { write(path.join(repo, "a"), a); write(path.join(repo, "b"), b); return underHeader(spawnSync("git", ["diff", "--no-index", "a", "b"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 26 }).stdout, a, b); };
    const both = diff(file(["type: a"], "One."), file(["type: a", ...keys(900)], "Two."));
    expect(both.length).toBeLessThan(400);
    expect(both).toMatch(/^@@ -1,3 \+1,3 @@$/m);
    expect(wasNow(both)).toEqual([{ was: "One.", now: "Two." }]);
    // one too long to read is shown, after the words
    expect(diff(file(["type: a"], "One."), file(["type: a", ...keys(3000)], "Two.")).slice(0, 400)).toMatch(/-One\.\n\+Two\.\n@@[\s\S]*\+k0: /);
    const only = diff(file(["type: a"], "One."), file(["type: b"], "One."));
    expect(only).toMatch(/^diff --git/);
    expect(only).not.toContain("@@");
    expect(wasNow(diff("# T\n\nOne.\n", file(["type: a"], "One.")))).toEqual([]);
    expect(wasNow(diff(file(["type: a"], "One."), "# T\n\nTwo.\n"))).toEqual([{ was: "One.", now: "Two." }]);
    // the header's end moved down past a paragraph that stays as it was: that paragraph is gone, and says so (round 2, 2)
    const words = "One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n\nSix.\n\nSeven.";
    const moved = diff(`---\ntype: a\n---\n\n${words}\n`, `---\ntype: a\n\n${words.replace("Six.", "---\n\nSix.")}\n`);
    for (const w of ["One.", "Three.", "Five."]) expect(moved).toMatch(new RegExp(`^-${w}$`, "m"));
    expect(moved).not.toMatch(/^-Six/m);
  });
  describe("a look shows every changed word of a concept", () => {
    /** The look's concept when a branch turns `was` into `now`, and the words the board shows for it. */
    const look = (was: string, now: string) => {
      project({ knowledge: "public" });
      write(path.join(repo, ".gitignore"), ".ringmaster/\n"); write(path.join(repo, "knowledge/light.md"), was);
      git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "start"); git("checkout", "-qb", "t9-lamp");
      write(path.join(repo, "knowledge/light.md"), now); git("commit", "-qam", "T9"); git("checkout", "-q", "main");
      write(path.join(repo, ".ringmaster/tasks/T9-lamp.md"), "# T9: the lamp\n\nTarget: x\n\nConcepts: knowledge/light.md\n\nSettled: none\n");
      const concepts = lookConcepts(p(), ["T9"], "t9-lamp") as Any[];
      return { concept: concepts[0], shown: renderToStaticMarkup(createElement(LookConcepts, { concepts })) };
    };
    const top = "---\ntype: mechanic\n---\n\n";
    it("between two --- lines of its own, which aren't a second header (round 3, 6)", () => {
      const { concept, shown } = look(`${top}# T\n\nThe lamp is warm.\n\nMore.\n`, `${top}---\n\n# T\n\nThe lamp is cold.\n\n---\n\nMore.\n`);
      expect(shown).toContain("The lamp is warm."); expect(shown).toContain("The lamp is cold.");
      expect(shown).not.toContain("Only its header lines changed");
      // a look from before says nothing of its header, so the board still takes it off
      expect(concept.whole).toBe(true);
      expect(wasNow("@@ -1,4 +1,4 @@\n ---\n-a: 1\n+a: 2\n ---\n-Old.\n+New.\n")).toEqual([{ was: "Old.", now: "New." }]);
    });
    it("put in a header, where there was none or in place of its keys (self-review)", () => {
      const { shown } = look(`${top}# T\n\nMore.\n`, "---\nThe lamp is cold.\n---\n\n# T\n\nMore.\n");
      expect(shown).toContain("The lamp is cold."); expect(shown).not.toContain("Only its header lines changed");
      repo = path.join(dir, `proj${++n}`);
      expect(look("# T\n\nMore.\n", "---\nThe lamp is cold.\n---\n\n# T\n\nMore.\n").shown).toContain("The lamp is cold.");
    });
    it("in a section taken out after Changes, but never the Changes lines (self-review)", () => {
      const end = "## Changes\n\n- 2026-12-01: first\n";
      const { shown } = look(`${top}# T\n\n${end}\n## Range\n\nThe lamp reaches far.\n`, `${top}# T\n\n${end}`);
      expect(shown).toContain("The lamp reaches far."); expect(shown).not.toContain("first");
    });
    it("in a project below its repo's top, and with git's colours always on (self-review)", () => {
      look(`${top}# T\n\nWarm.\n`, `${top}# T\n\nCold.\n`);
      const up = path.join(dir, `up${n}`), sub = path.join(up, "game");
      fs.mkdirSync(up); fs.renameSync(repo, sub); fs.rmSync(path.join(sub, ".git"), { recursive: true });
      repo = up; git("init", "-q", "-b", "main"); git("config", "color.ui", "always"); git("add", "-A"); git("commit", "-qm", "start"); git("checkout", "-qb", "t9-lamp");
      write(path.join(sub, "knowledge/light.md"), `${top}# T\n\nCold.\n`); git("commit", "-qam", "T9"); git("checkout", "-q", "main");
      const [light] = lookConcepts(projectPaths(sub) as Any, ["T9"], "t9-lamp") as Any[];
      expect(wasNow(light.diff, light.whole)).toEqual([{ was: "Warm.", now: "Cold." }]);
    });
    it("or says that it doesn't: a change too long for a look (self-review)", () => {
      const lines = (w: string) => Array.from({ length: 300 }, (_, i) => `${w} lamp number ${i}.\n`).join("\n");
      expect(look(`${top}# T\n\n${lines("Warm")}`, `${top}# T\n\n${lines("Cold")}`).shown).toContain("This change is too long to show in full: the rest is on the branch.");
    });
    it("that start with dashes or plus signs, which aren't a file's name", () => {
      const { shown } = look(`${top}# T\n\n-- the old way\n`, `${top}# T\n\n++ the new way\n`);
      expect(shown).toContain("-- the old way"); expect(shown).toContain("++ the new way");
    });
    it("in a file too long for git's usual answer, or one git takes for no text (round 3, 7)", () => {
      const long = `\n${"A long line of the same words.\n".repeat(50_000)}`;
      const { shown } = look(`${top}# T\n\nThe lamp is warm.\n${long}`, `${top}# T\n\nThe lamp is cold.\n${long}`);
      expect(shown).toContain("The lamp is warm."); expect(shown).toContain("The lamp is cold.");
      repo = path.join(dir, `proj${++n}`);
      expect(look(`${top}# T\n\nWarm.\n`, `${top}# T\n\nCold.\n\0\n`).shown).toContain("Cold.");
    });
    it("when a version can't be read: the whole diff, never none; and says so when git can't show the diff (round 3, 7)", () => {
      const diff = "diff --git a/a b/a\n@@ -3,1 +3,1 @@\n-Warm.\n+Cold.\n";
      for (const [was, now] of [[null, null], [null, "Cold.\n"], ["Warm.\n", null]] as Any[]) expect(underHeader(diff, was, now)).toBe(diff);
      look(`${top}# T\n\nWarm.\n`, `${top}# T\n\nCold.\n`);
      expect(lookConcepts(p(), ["T9"], "t9-gone")).toEqual([{ file: "knowledge/light.md", card: "T9", status: "not updated", intent: false, words: "git can't show what t9-gone changes in it" }]);
    });
  });
  it("a Changes line goes under the words, whatever the header says (round 2, 8)", () => {
    const top = "---\ntype: mechanic\n## Changes\n## x\n---\n";
    const doc = CONCEPT.replace("---\ntype: mechanic\n---\n", top), out = appendChange(doc, "- new");
    expect(out).toBe(`${doc}- new\n`);
    expect(appendChange(`${top}\n# T\n`, "- new")).toBe(`${top}\n# T\n\n## Changes\n\n- new\n`);
    expect(splitHeader(withChanges(CONCEPT, doc.replace("2026-12-06 · Q1 · created", "2026-12-07 · Q2 · updated"))).header).toBe("type: mechanic\n## Changes\n## x\n");
  });
  it("a top index a save wrote and couldn't commit goes with the next one", () => {
    git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "start");
    const save = (slug: string, status: number) => {
      const calls: string[][] = [];
      write(path.join(repo, ".ringmaster/concepts.json"), { [slug]: { slug, text: CONCEPT, question: "Q1", at: "2026-12-24T10:00:00Z" } });
      const go = () => saveConcept(p(), slug, { spawn: (_: string, a: string[]) => { calls.push(a.slice(1)); return { status, stdout: "abc1234 x\n", stderr: "no" }; } });
      if (status) expect(go).toThrow("ringmaster commit failed"); else go();
      return calls[0];
    };
    const both = (slug: string) => [`.ringmaster/knowledge/${slug}.md`, ".ringmaster/knowledge/index.md"];
    expect(save("one", 1)).toEqual(both("one"));
    expect(save("two", 0)).toEqual(both("two"));
    git("add", own("index.md")); git("commit", "-qm", "index");
    expect(save("three", 0)).toEqual([".ringmaster/knowledge/three.md"]);
  });
  it("a top index git has is never written again when it is only gone from disk: not by a save, a release's notes, init or the converter (round 4, 8)", () => {
    const mine = "# My own contents\n", node = (file: string, ...a: string[]) => spawnSync("node", [path.resolve(__dirname, "..", file), ...a], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo } });
    const entry = (slug: string) => write(path.join(repo, ".ringmaster/concepts.json"), { [slug]: { slug, text: CONCEPT, question: "Q1", at: "2026-12-24T10:00:00Z" } });
    const left = (how: string) => {
      const calls: string[][] = [], deps = { spawn: (_: string, a: string[]) => { calls.push(a.slice(1)); return { status: 0, stdout: "abc1234 x\n", stderr: "" }; } };
      entry("one"); saveConcept(p(), "one", deps);
      saveNotes(p(), [{ name: "v0.1.0.md", text: "# v0.1.0\n" }], { versions: ["v0.1.0"], msg: "notes" }, deps);
      expect(calls, how).toEqual([[".ringmaster/knowledge/one.md"], [".ringmaster/knowledge/releases/v0.1.0.md"]]);
      expect(node("core/init.mjs").status, how).toBe(0); expect(node("scripts/okf-convert.mjs", "--write", repo).status, how).toBe(0);
      // with its folder gone as well
      fs.rmSync(own(""), { recursive: true }); expect(node("core/init.mjs").status, how).toBe(0);
      expect(fs.existsSync(own("index.md")), how).toBe(false);
    };
    git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "start"); git("branch", "older");
    write(own("index.md"), mine); git("add", own("index.md")); fs.rmSync(own("index.md")); left("staged only");
    git("commit", "-qm", "index"); left("committed");
    git("rm", "-q", "--cached", own("index.md")); left("its removal staged");
    git("reset", "-q", "--hard"); git("checkout", "-q", "older"); left("on main, another branch checked out");
    git("update-ref", "refs/remotes/origin/main", "main"); git("branch", "-qD", "main"); left("on the remote's main only");
    git("update-ref", "-d", "refs/remotes/origin/main"); expect(node("core/init.mjs").status).toBe(0);
    expect(text(own("index.md"))).toBe(rootIndex(["concepts", "releases", "documents"]));
  });
  it("in a data folder with its own repo, a save leaves the committed top index as it was", () => {
    const data = path.join(repo, ".ringmaster"), at = (...a: string[]) => execFileSync("git", ["-C", data, ...a], { stdio: "pipe", encoding: "utf8" });
    write(own("index.md"), "# My own contents\n"); write(path.join(data, "concepts.json"), { one: { slug: "one", text: CONCEPT, question: "Q1", at: "2026-12-24T10:00:00Z" } });
    at("init", "-q", "-b", "main"); for (const [k, v] of [["user.name", "t"], ["user.email", "t@t"], ["commit.gpgsign", "false"]]) at("config", k, v);
    at("add", "knowledge/index.md"); at("commit", "-qm", "index"); fs.rmSync(own("index.md"));
    saveConcept(p(), "one");
    expect(at("show", "HEAD:knowledge/index.md")).toBe("# My own contents\n");
    expect(at("show", "HEAD:knowledge/one.md")).toContain("# The lantern");
  });
});

describe("a document with a header", () => {
  it("reads as it did without one; an error still names the file's own line", () => {
    expect(parseDoc(`${HEAD}\n${DOC}`, "lamps")).toEqual(parseDoc(DOC, "lamps"));
    expect(parseDoc(`---\ntype: rules\n# a comment, no title\n---\n\n${DOC}`, "lamps").subject).toBe('Lamps: "first" things');
    const bad = DOC.replace("- **oil** · ", "- "), line = (t: string) => Number(/line (\d+)/.exec(parseDoc(t, "x").error)?.[1]);
    expect(line(`${HEAD}\n${bad}`)).toBe(line(bad) + 5);
    expect(rulesChanged({ lamps: DOC }, { lamps: `${HEAD}\n${DOC}` })).toEqual({ words: [], broken: [] });
  });
  it("rules between two --- lines are still rules, never a header nobody reads (round 2, 3)", () => {
    const rules = DOC.slice(DOC.indexOf("## Rules"));
    for (const top of ["---\n\n# Lamps\n\n", "---\nx: |\n  y\n", "---\ntype: rules\n"]) {
      const old = `${top}${rules}\n---\n\nMore.\n`;
      expect(parseDoc(old, "lamps").error).toContain("can't be told from the text under it");
      expect(parseDoc(old, "lamps", { loose: true }).rules.map((x: Any) => x.name)).toEqual(["lamp-first", "oil"]);
      const { words, broken } = rulesChanged({ lamps: old }, { lamps: old.replace("lights first", "lights last") }) as Any;
      expect(words.length + broken.length).toBeGreaterThan(0);
    }
  });
  it("index.md and log.md in the folder aren't documents, so rules moved into one count as gone", () => {
    write(own("documents/lamps.md"), DOC);
    write(own("documents/index.md"), "# Contents\n"); write(own("documents/log.md"), "# Log\n");
    expect((readDocs(p()) as Any).documents.map((d: Any) => d.slug)).toEqual(["lamps"]);
    git("init", "-q", "-b", "main"); fs.rmSync(own("documents/index.md")); git("add", "-A"); git("commit", "-qm", "start");
    git("mv", "-k", own("documents/lamps.md"), own("documents/index.md")); git("commit", "-qm", "renamed");
    const { before, after } = docsBetween(repo, ".ringmaster/knowledge/documents", "HEAD~1", "HEAD");
    expect(after).toEqual({ index: null, lamps: null });
    expect(rulesChanged(before, after).words.map((w: Any) => [w.id, w.now])).toEqual([["lamp-first", ""], ["oil", ""]]);
    // rules an index.md held already can't be dropped or reworded there, but can move to a document (security review 1)
    const from = (to: string) => { const d = docsBetween(repo, ".ringmaster/knowledge/documents", "HEAD", to); return rulesChanged(d.before, d.after).words.map((w: Any) => w.id); };
    write(own("documents/index.md"), DOC.replace("lights first", "lights last")); git("commit", "-qam", "reworded");
    const reworded = git("rev-parse", "HEAD"); git("reset", "-q", "--hard", "HEAD~1");
    expect(from(reworded)).toEqual(["lamp-first", "oil"]);
    git("mv", own("documents/index.md"), own("documents/lamps.md")); git("commit", "-qm", "back");
    const back = git("rev-parse", "HEAD"); git("reset", "-q", "--hard", "HEAD~1");
    expect(from(back)).toEqual([]);
    expect(from("")).toEqual(["lamp-first", "oil"]);
    // nor by moving the data folder without it, in git or only on disk
    const start = git("rev-parse", "HEAD"), at = p();
    project({ dataDir: "docs", knowledge: "private" }); git("commit", "-qam", "moved");
    expect(treeRules(at, start, "HEAD").join("\n")).toMatch(/lamp-first in index[\s\S]*oil in index/);
    git("rm", "-q", "--cached", own("documents/index.md")); git("commit", "-qm", "untracked");
    expect(treeRules(at, "HEAD~2", "HEAD").join("\n")).toMatch(/lamp-first in index/);
    // read as any document is: never through a folder that is a link (round 3, 8)
    project(); git("commit", "-qam", "home"); project({ dataDir: "docs", knowledge: "private" }); git("commit", "-qam", "moved again");
    expect(treeRules(at, "HEAD~1", "HEAD").join("\n")).toMatch(/lamp-first in index/);
    fs.renameSync(own("documents"), path.join(repo, "elsewhere")); fs.symlinkSync(path.join(repo, "elsewhere"), own("documents"));
    expect(() => treeRules(at, "HEAD~1", "HEAD")).toThrow("isn't a plain folder");
  });
});

describe("the check", () => {
  const inbox = () => { const f = path.join(repo, ".ringmaster/inbox/knowledge.jsonl"); return fs.existsSync(f) ? text(f).trim().split("\n").map(l => JSON.parse(l)) : []; };
  it("counts every file of the project's bundles, and names each that doesn't fit; a link and another kind of file are left out", () => {
    project({ knowledge: "public" });
    write(path.join(repo, "knowledge/index.md"), rootIndex(["releases"])); write(path.join(repo, "knowledge/light.md"), CONCEPT);
    write(path.join(repo, "knowledge/dark.md"), "# Dark\n"); write(path.join(repo, "knowledge/a.png"), "x");
    fs.symlinkSync("/etc/hostname", path.join(repo, "knowledge/link.md"));
    write(path.join(repo, "secret"), "# Not ours\n"); fs.linkSync(path.join(repo, "secret"), path.join(repo, "knowledge/twin.md"));
    write(own("documents/lamps.md"), DOC);
    expect((bundlesOf(p()) as Any[]).map(b => b.parts)).toEqual([["concepts", "releases"], ["documents"]]);
    expect((okf(p()) as Any[]).map(b => [path.relative(repo, b.dir), b.files, b.bad.map((x: Any) => x.file)])).toEqual([["knowledge", 4, ["dark.md", "twin.md"]], [".ringmaster/knowledge", 1, ["documents/lamps.md"]]]);
  });
  it("tells the PM once, and again only when what doesn't fit changes; nothing for a folder that fits", () => {
    const day = 25 * 3600 * 1000, T0 = Date.parse("2026-12-24T10:00:00Z");
    write(own("light.md"), savedConcept("", CONCEPT));
    run(repo, { now: T0 }); expect(inbox()).toEqual([]);
    write(own("dark.md"), "# Dark\n");
    run(repo, { now: T0 + 1000 }); expect(inbox()).toEqual([]);
    run(repo, { now: T0 + day });
    expect(inbox()).toEqual([{ at: new Date(T0 + day).toISOString(), kind: "notice", text: "1 knowledge file doesn't fit OKF. Why: node ~/.local/share/ringmaster/current/core/knowledge-check.mjs --okf. .ringmaster/knowledge/dark.md" }]);
    run(repo, { now: T0 + 2 * day }); expect(inbox()).toHaveLength(1);
    write(own("night.md"), "# Night\n");
    run(repo, { now: T0 + 3 * day }); expect(inbox()).toHaveLength(2);
    expect(inbox()[1].text).toMatch(/^2 knowledge files don't fit OKF\. Why: .*--okf\. /);
    expect(fs.existsSync(path.join(stateFor(p().name), "okf-check.json"))).toBe(true);
    expect(fs.existsSync(path.join(repo, ".ringmaster/okf-check.json"))).toBe(false);
  });
  it("a file it can't check is named, and the others are checked all the same (round 3, 10)", () => {
    write(own("a.md"), `---\ntype: x\nk:\n  ${"- ".repeat(5000)}a\n---\n`); write(own("b.md"), `---\ntype: x\n${"k: v\n".repeat(4000)}---\n`);
    write(own("c.md"), "x".repeat((1 << 20) + 1)); write(own("d.md"), "# D\n");
    write(own("shut/e.md"), "# E\n"); fs.chmodSync(own("shut"), 0);
    expect((okf(p()) as Any[])[0].bad.map((x: Any) => [x.file, x.why])).toEqual([
      ["a.md", ["its header can't be read: line 3 (k) goes more than 20 levels deep"]],
      ["b.md", [`its header can't be read: line 1 starts a header over ${MAX_HEADER} characters long`]],
      ["c.md", ["it can't be checked (it is over 1048576 bytes)"]],
      ["d.md", ["it has no header (type: … between two --- lines at its top)"]],
      ["shut", ["it can't be checked (EACCES)"]],
    ]);
    fs.chmodSync(own("shut"), 0o755);
    expect(fileProblems("documents/a.md", `---\ntype: rules\nstatus: draft\n${"k: v\n".repeat(4000)}---\n${DRAFT}`, true)).toEqual([`its header can't be read: line 1 starts a header over ${MAX_HEADER} characters long`]);
  });
  it("keeps its record in the harness's state folder, never through a link there, and then says nothing (round 3, 1)", () => {
    const state = stateFor(p().name), away = path.join(dir, `away${n}`);
    write(own("dark.md"), "# Dark\n"); fs.mkdirSync(path.dirname(state), { recursive: true });
    fs.mkdirSync(away); fs.symlinkSync(away, state);
    run(repo); expect(fs.readdirSync(away)).toEqual([]); expect(inbox()).toEqual([]);
    fs.unlinkSync(state);
    run(repo); expect(inbox()).toHaveLength(1); expect(fs.existsSync(path.join(state, "okf-check.json"))).toBe(true);
  });
  it("never writes its line through a link or into a file with a second name (security review 3)", () => {
    const box = path.join(repo, ".ringmaster/inbox/knowledge.jsonl"), other = path.join(repo, "other.txt");
    write(own("dark.md"), "# Dark\n"); write(other, "mine\n"); fs.mkdirSync(path.dirname(box), { recursive: true });
    for (const link of [fs.symlinkSync, fs.linkSync]) {
      link(other, box); run(repo); fs.unlinkSync(box);
      expect(text(other)).toBe("mine\n");
    }
    run(repo); expect(inbox()).toHaveLength(1);
  });
  it("--okf prints every project's folders and each file's reason, and writes nothing", () => {
    write(own("dark.md"), "# Dark\n");
    write(path.join(dir, `machine${n}.json`), { projects: [repo, path.join(dir, "gone")] });
    const before = fs.readdirSync(path.join(repo, ".ringmaster"));
    const r = spawnSync("node", [path.resolve(__dirname, "../core/knowledge-check.mjs"), "--okf"], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo, RINGMASTER_CONFIG: path.join(dir, `machine${n}.json`) } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`| proj${n} | .ringmaster/knowledge | 1 | 0 | 1 |`);
    expect(r.stdout).toContain("| gone | missing | 0 | 0 | 0 |");
    expect(r.stdout).toContain(`proj${n}: .ringmaster/knowledge/dark.md: it has no header`);
    expect(fs.readdirSync(path.join(repo, ".ringmaster"))).toEqual(before);
  });
});

it("ringmaster init writes the top index.md, one that fits, and leaves one that is there", () => {
  const init = () => spawnSync("node", [path.resolve(__dirname, "../core/init.mjs")], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo } });
  let r = init(); expect(r.status, r.stderr).toBe(0);
  expect(text(own("index.md"))).toBe(rootIndex(["concepts", "releases", "documents"]));
  expect(okf(p())).toEqual([{ dir: path.join(repo, ".ringmaster/knowledge"), files: 1, bad: [] }]);
  write(own("index.md"), "# Mine\n");
  r = init(); expect(r.status, r.stderr).toBe(0);
  expect(text(own("index.md"))).toBe("# Mine\n");
});
it("ringmaster init writes no index outside the project, whichever way the data folder leads there (round 2, 6)", () => {
  const away = path.join(dir, `proj${n}-other`); fs.mkdirSync(path.join(away, "knowledge"), { recursive: true }); fs.symlinkSync(away, path.join(repo, "data"));
  for (const dataDir of [away, "data"]) {
    project({ dataDir });
    spawnSync("node", [path.resolve(__dirname, "../core/init.mjs")], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo } });
    expect(fs.readdirSync(path.join(away, "knowledge"))).toEqual([]);
  }
});
it("ringmaster init adds no knowledge folder to the project's own tree, only an index to one that is there", () => {
  project({ knowledge: "public" });
  const init = () => spawnSync("node", [path.resolve(__dirname, "../core/init.mjs")], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo } });
  expect(init().status).toBe(0);
  expect(fs.existsSync(path.join(repo, "knowledge"))).toBe(false);
  expect(text(own("index.md"))).toBe(rootIndex(["documents"]));
  write(path.join(repo, "knowledge/light.md"), savedConcept("", CONCEPT));
  expect(init().status).toBe(0);
  expect(text(path.join(repo, "knowledge/index.md"))).toBe(rootIndex(["concepts", "releases"]));
});

it("the top index is never written through a knowledge folder that is a link (security review 2)", () => {
  const away = path.join(repo, "away"); fs.mkdirSync(away); fs.symlinkSync(away, path.join(repo, ".ringmaster/knowledge"));
  const r = spawnSync("node", [path.resolve(__dirname, "../core/init.mjs")], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo } });
  expect(r.status, r.stderr).toBe(0);
  expect(fs.readdirSync(away)).toEqual([]);
});

describe("the converter", () => {
  it("adds a document's header above its own bytes, with status: draft for a draft; its rules read the same", () => {
    for (const [doc, status] of [[DOC, undefined], [DRAFT, "draft"]] as const) {
      const r = withHeader(doc, "lamps") as Any;
      expect(r.same && r.was === r.now).toBe(true);
      expect(r.text.endsWith(`---\n\n${doc}`)).toBe(true);
      expect(Object.fromEntries(readHeader(splitHeader(r.text).header).fields.map((f: Any) => [f.key, f.value]))).toEqual({ type: "rules", title: 'Lamps: "first" things', ...(status ? { status } : {}) });
      expect(fileProblems("documents/lamps.md", r.text, true)).toEqual([]);
    }
    expect((withHeader("# No sections\n", "x") as Any).error).toMatch(/can't be read as a document/);
    expect((withHeader(`${HEAD}\n${DOC}`, "x") as Any).error).toMatch(/has a header already/);
  });
  it("takes the header off the release index and nothing else", () => {
    const list = "# Releases\n\n- [v0.1.0](v0.1.0.md) · December 1, 2026 · 1 feature\n";
    expect(withoutHeader(`---\ntype: release\n---\n\n${list}`)).toMatchObject({ text: list, same: true });
    expect((withoutHeader("---\ntype: release\n---\n\nSomething else\n") as Any).same).toBe(false);
  });
  it("--write makes a project fit, a second run changes nothing, and a file it can't convert is named and left", () => {
    write(own("documents/lamps.md"), DRAFT); write(own("light.md"), CONCEPT); write(own("dark.md"), "# Dark\n");
    write(own("releases/index.md"), "---\ntype: release\n---\n\n# Releases\n\n- x\n"); write(own("releases/v0.1.0.md"), "---\ntype: release\n---\n\n# v0.1.0\n");
    const go = (...a: string[]) => spawnSync("node", [path.resolve(__dirname, "../scripts/okf-convert.mjs"), ...a], { encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo } });
    const dry = go(repo);
    expect(dry.status, dry.stderr).toBe(0);
    expect(fs.existsSync(own("index.md"))).toBe(false);
    expect(text(own("documents/lamps.md"))).toBe(DRAFT);
    const r = go("--write", repo);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("left as it is: .ringmaster/knowledge/dark.md: it has no header");
    expect(text(own("dark.md"))).toBe("# Dark\n");
    expect(text(own("light.md"))).toBe(CONCEPT);
    expect(text(own("releases/index.md"))).toBe("# Releases\n\n- x\n");
    expect((okf(p()) as Any[])[0].bad.map((x: Any) => x.file)).toEqual(["dark.md"]);
    expect((plan(p()) as Any).files).toEqual([]);
    expect(go("--write").status).toBe(2);
    // a hard link is named and left; a data folder outside the checkout stops the project before it is read (security review 4, 5; round 2, 7)
    fs.rmSync(own("index.md"));
    const twin = path.join(repo, "twin.md"); write(own("documents/oil.md"), DOC); fs.linkSync(own("documents/oil.md"), twin);
    const linked = go("--write", repo);
    expect([linked.status, linked.stdout]).toEqual([0, expect.stringMatching(/left as it is: .*documents\/oil\.md: it isn't a plain file of its own/)]);
    expect(text(twin)).toBe(DOC);
    expect(text(own("index.md"))).toBe(rootIndex(["concepts", "releases", "documents"]));
    const away = path.join(dir, `proj${n}-other`); write(path.join(away, "knowledge/documents/lamps.md"), DOC);
    project({ knowledge: "private", dataDir: away });
    const out = go("--write", repo);
    expect([out.status, out.stderr]).toEqual([1, expect.stringContaining("its folder is outside the checkout")]);
    expect(fs.readdirSync(path.join(away, "knowledge"))).toEqual(["documents"]);
    expect(text(path.join(away, "knowledge/documents/lamps.md"))).toBe(DOC);
  });
});
