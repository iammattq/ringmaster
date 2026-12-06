// T508: Summarize to doc. A Brainstorm's session drafts a concept (core/board/questions.mjs addSummary, conceptsOf);
// the thread shows it with Edit and Save (QuestionThread.tsx ConceptLine, QuestionActions' Summarize to doc); Save keeps
// it in concepts.json and rings the PM (actions.mjs concept-save), whose `ringmaster concept save` writes it where the
// project keeps concepts (core/knowledge.mjs). The public path's PR and merge are in t508-concept-gate.test.ts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { conceptFile, conceptProblems, draftOf, knowledgeOf, saveConcept, slugOf, titleOf, withChanges } from "../core/knowledge.mjs";
import { conceptState, messagesOf, QuestionThread } from "../board/src/ly1/QuestionThread";
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import { apply } from "../board/src/apply.mjs";

type Job = { id: string; thread: string; text: string; brainstorm?: boolean };
let dir: string, root: string, data: string, jobs: Job[];
let mod: typeof import("../core/board/actions.mjs");
let qmod: typeof import("../core/board/questions.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const answersFile = () => path.join(data, "question-answers.json");
const answer = (id: string, text: string, at = new Date().toISOString()) => put(answersFile(), { ...(fs.existsSync(answersFile()) ? read(answersFile()) : {}), [id]: { at, text } });
const paths = () => ({ project: root, data, config: read(path.join(data, "config.json")), name: "proj", ids: path.join(data, "board-ids.json"), questions: path.join(data, "questions.json"), questionAnswers: answersFile() }) as any;
const shown = (id = "Q1") => qmod.questionsFor(paths()).find(q => q.id === id) as any;
const bells = () => { const f = path.join(dir, "states/proj/bell.jsonl"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l)) : []; };

const CONCEPT = "---\ntype: mechanic\n---\n\n# The lantern\n\n## What it is\n\nA light you carry.\n\n## Why\n\nThe dark.\n\n## Still open\n\n- Its range\n\n## Changes\n\n- 2026-12-06 · Q1 · created from the Brainstorm\n";

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t508-"));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
  qmod = await import("../core/board/questions.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  jobs = [];
  mod.setAskerStarter((_p: unknown, job: Job) => { jobs.push(job); });
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => mod.setAskerStarter(null));

/** A brainstorm Q1, answered. */
function brainstorm() {
  expect(mod.apply(root, { kind: "question", text: "a lantern the player carries?", brainstorm: true })).toBe("");
  answer("Q1", "Yes: it lights a small circle.");
  jobs = [];
}

describe("the draft's shape (core/knowledge.mjs)", () => {
  it("draftOf keeps frontmatter type only (mechanic when it's missing or wrong) and drops a preamble or fence", () => {
    expect(draftOf(CONCEPT)).toBe(CONCEPT);
    expect(draftOf("Here is the concept:\n\n" + CONCEPT.replace("type: mechanic", "type: tool\ntags: x"))).toBe(CONCEPT.replace("mechanic", "tool"));
    expect(draftOf("```markdown\n" + CONCEPT.replace("type: mechanic", "type: idea") + "```")).toBe(CONCEPT);
    expect(draftOf(CONCEPT.replace(/^---[\s\S]*?---\n\n/, ""))).toBe(CONCEPT);
  });
  it("conceptProblems names a missing type, an extra field, the title and each missing section", () => {
    expect(conceptProblems(CONCEPT)).toEqual([]);
    expect(conceptProblems(CONCEPT.replace("type: mechanic", "type: idea"))).toEqual(["type idea isn't one of mechanic, study, tool"]);
    expect(conceptProblems(CONCEPT.replace("type: mechanic", "type: study\nstatus: draft"))).toEqual(["its frontmatter has only type for now (not status)"]);
    expect(conceptProblems(CONCEPT.replace("# The lantern\n", "").replace("## Why\n", "## Reasons\n"))).toEqual(["it needs a # Title", "it needs the section ## Why"]);
    expect(conceptProblems("# T\n")).toEqual(["its frontmatter needs a type (mechanic, study, tool)", "it needs the sections ## What it is, ## Why, ## Still open, ## Changes"]);
  });
  it("its title gives the slug", () => {
    expect(titleOf(CONCEPT)).toBe("The lantern");
    expect(slugOf("The player's Lantern: range & fuel")).toBe("the-players-lantern-range-fuel");
  });
  it("a second save keeps the old Changes lines, its own read as updated", () => {
    const next = CONCEPT.replace("A light you carry.", "A light you drop.").replace("2026-12-06 · Q1", "2026-12-08 · Q9");
    expect(withChanges(CONCEPT, next)).toBe(next.replace("- 2026-12-08 · Q9 · created", "- 2026-12-06 · Q1 · created from the Brainstorm\n- 2026-12-08 · Q9 · updated"));
    expect(withChanges("", CONCEPT)).toBe(CONCEPT);
  });
});

describe("where concepts go (knowledgeOf)", () => {
  const p = (config: Record<string, unknown>) => ({ project: root, data, config }) as any;
  it("defaults to private with publicRepo, else public; the setting wins", () => {
    expect(knowledgeOf(p({}))).toEqual({ mode: "public", dir: path.join(root, "knowledge"), error: "" });
    expect(knowledgeOf(p({ publicRepo: "https://github.com/o/r" }))).toEqual({ mode: "private", dir: path.join(data, "knowledge"), error: "" });
    expect(knowledgeOf(p({ publicRepo: "x", knowledge: "public" })).mode).toBe("public");
    expect(knowledgeOf(p({ knowledge: "private" })).mode).toBe("private");
    expect(knowledgeOf(p({ knowledge: "secret" })).error).toBe('the project config\'s knowledge is "secret": "public" or "private", or leave it out');
  });
  it("refuses private when the data folder is tracked in a repo with publicRepo, naming the fix", () => {
    git(root, "init", "-q", "-b", "main");
    const c = p({ publicRepo: "x" });
    expect(knowledgeOf(c).error).toMatch(/^"knowledge": "private" would publish its concepts: .* Set "knowledge": "public", or make the data folder its own repo or git-ignore it$/);
    put(path.join(root, ".gitignore"), ".ringmaster/\n");
    expect(knowledgeOf(c).error).toBe("");
  });
});

describe("Summarize to doc on the server", () => {
  it("asks the Brainstorm's own session for the concept, in the knowledge base's shape; no bell, no Kind tag", () => {
    brainstorm();
    expect(mod.apply(root, { kind: "question", makeConcept: "Q1" })).toBe("");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: "Q2", thread: "Q1", brainstorm: true });
    expect(jobs[0].text).toMatch(/^Summarize Q1 to doc\. Summarize to doc: write this Brainstorm up as one concept/);
    expect(jobs[0].text).toContain("---\ntype: <mechanic, study or tool>\n---\n\n# <A short title>\n\n## What it is");
    expect(jobs[0].text).toMatch(/## Changes\n\n- \d{4}-\d\d-\d\d · Q1 · created from the Brainstorm$/);
    expect(shown().concepts).toEqual([{ id: "Q2", at: expect.any(String), writing: true }]);
    // the turn isn't in the thread as the designer's
    expect(shown().thread ?? []).toEqual([]);
    expect(mod.apply(root, { kind: "question", makeConcept: "Q1" })).toBe("Q1's concept is being written");
  });
  it("refused while the thread waits on its answer, and on a plain question", () => {
    mod.apply(root, { kind: "question", text: "think", brainstorm: true });
    expect(mod.apply(root, { kind: "question", makeConcept: "Q1" })).toBe("Q1's thread is waiting on its answer (Q1)");
    mod.apply(root, { kind: "question", text: "plain" });
    answer("Q2", "ok");
    expect(mod.apply(root, { kind: "question", makeConcept: "Q2" })).toMatch(/brainstorm/);
  });
  it("the reply is the draft (its preamble dropped) with a slug from its title; never a card", () => {
    brainstorm();
    mod.apply(root, { kind: "question", makeConcept: "Q1" });
    answer("Q2", "Sure, here it is.\n\n" + CONCEPT);
    expect(shown().concepts).toEqual([{ id: "Q2", at: expect.any(String), draft: { at: expect.any(String), text: CONCEPT }, slug: "the-lantern" }]);
    qmod.settleIdeas(paths());
    expect(read(path.join(data, "questions.json")).find((q: any) => q.id === "Q2").failed).toBeUndefined();
    expect(fs.existsSync(path.join(data, "todo.json")) ? read(path.join(data, "todo.json")) : []).toEqual([]);
  });
  it("a draft that never came back is lost after WRITING_MS", () => {
    brainstorm();
    qmod.addSummary(paths(), { last: { Q: 1 } } as any, "Q1", new Date(Date.now() - qmod.WRITING_MS - 1000).toISOString());
    expect(shown().concepts?.[0]).toMatchObject({ lost: true });
  });
});

describe("Save (concept-save)", () => {
  function drafted() {
    brainstorm();
    mod.apply(root, { kind: "question", makeConcept: "Q1" });
    answer("Q2", CONCEPT);
  }
  it("keeps the edited text in concepts.json and rings the PM with it", () => {
    drafted();
    const edited = CONCEPT.replace("A light you carry.", "A light you carry, low on fuel.");
    expect(mod.apply(root, { kind: "concept-save", id: "Q2", slug: "lantern", text: edited })).toBe("");
    expect(read(path.join(data, "concepts.json")).Q2).toEqual({ slug: "lantern", text: edited, question: "Q1", at: expect.any(String) });
    expect(bells()).toEqual([expect.objectContaining({ kind: "concept", id: "Q2", question: "Q1", project: "proj", slug: "lantern", where: "public", text: edited })]);
    // the thread shows the saved text, saving
    expect(shown().concepts[0]).toMatchObject({ draft: { text: edited.trim() }, save: { slug: "lantern", question: "Q1" } });
    expect(shown().concepts[0].save.text).toBeUndefined();
    expect(mod.apply(root, { kind: "concept-save", id: "Q2", slug: "lantern", text: edited })).toBe("Q2 is being saved as knowledge/lantern.md");
  });
  it("refuses a slug with a path in it, a concept out of shape, and a project where private would publish", () => {
    drafted();
    expect(mod.apply(root, { kind: "concept-save", id: "Q2", slug: "../x", text: CONCEPT })).toMatch(/^"\.\.\/x" can't be a file name/);
    expect(mod.apply(root, { kind: "concept-save", id: "Q2", slug: "x", text: CONCEPT.replace("## Why\n", "") })).toBe("The concept can't be saved yet: it needs the section ## Why");
    git(root, "init", "-q", "-b", "main");
    put(path.join(data, "config.json"), { name: "proj", publicRepo: "x" });
    expect(mod.apply(root, { kind: "concept-save", id: "Q2", slug: "x", text: CONCEPT })).toMatch(/would publish its concepts/);
    expect(bells()).toEqual([]);
  });
});

describe("concept save, private", () => {
  it("writes <data>/knowledge/<slug>.md and commits it in the data folder's own repo; a second save updates it", () => {
    put(path.join(data, "config.json"), { name: "proj", publicRepo: "https://github.com/o/r" });
    git(data, "init", "-q", "-b", "main");
    git(data, "commit", "-q", "--allow-empty", "-m", "start");
    const p = { ...paths(), config: read(path.join(data, "config.json")) };
    put(path.join(data, "concepts.json"), { Q2: { slug: "the-lantern", text: CONCEPT, question: "Q1", at: "2026-12-06T10:00:00Z" } });
    const env = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const r = saveConcept(p, "the-lantern");
    const file = path.join(data, "knowledge/the-lantern.md");
    expect(r.line).toMatch(new RegExp(`^saved: ${file}, commit [0-9a-f]+$`));
    expect(fs.readFileSync(file, "utf8")).toBe(CONCEPT);
    expect(git(data, "log", "-1", "--format=%s", "--", "knowledge/the-lantern.md")).toBe("Concept the-lantern: saved from Q1");
    expect(read(path.join(data, "concepts.json")).Q2.saved).toMatchObject({ rel: "knowledge/the-lantern.md", file });
    // saved already: said, nothing written again (r1)
    expect(saveConcept(p, "the-lantern").line).toMatch(/^saved already: knowledge\/the-lantern\.md at [0-9a-f]+ \(Q1\)$/);
    expect(() => saveConcept(p, "the-candle")).toThrow("no concept waiting to be saved as the-candle");
    // the same slug again, from a later Brainstorm: updated, one file
    put(path.join(data, "concepts.json"), { ...read(path.join(data, "concepts.json")), Q8: { slug: "the-lantern", text: CONCEPT.replace("The dark.", "The dark, and the cold.").replace("2026-12-06 · Q1", "2026-12-07 · Q5"), question: "Q5", at: "2026-12-07T10:00:00Z" } });
    expect(saveConcept(p, "the-lantern").line).toContain("(updated)");
    const text = fs.readFileSync(file, "utf8");
    expect(text).toContain("The dark, and the cold.");
    expect(text).toContain("- 2026-12-06 · Q1 · created from the Brainstorm\n- 2026-12-07 · Q5 · updated from the Brainstorm\n");
    expect(fs.readdirSync(path.join(data, "knowledge"))).toEqual(["the-lantern.md"]);
  });
  it("commits through ringmaster commit when the data folder is in the project's repo", () => {
    put(path.join(data, "config.json"), { name: "proj", knowledge: "private" });
    git(root, "init", "-q", "-b", "main");
    put(path.join(data, "concepts.json"), { Q2: { slug: "lamp", text: CONCEPT, question: "Q1", at: "2026-12-06T10:00:00Z" } });
    const calls: string[][] = [];
    const r = saveConcept(paths(), "lamp", { spawn: (_bin: string, args: string[]) => { calls.push(args); return { status: 0, stdout: "abc1234 Concept lamp\n", stderr: "" }; } });
    expect(calls).toEqual([["Concept lamp: saved from Q1", ".ringmaster/knowledge/lamp.md"]]);
    expect(r.line).toContain("commit abc1234");
  });
  it("never commits a concept the project's repo ignores: written, not committed, pushed or released (PR #141)", () => {
    put(path.join(data, "config.json"), { name: "proj", knowledge: "private" });
    git(root, "init", "-q", "-b", "main");
    put(path.join(root, ".gitignore"), ".ringmaster/knowledge/\n");
    put(path.join(data, "concepts.json"), { Q2: { slug: "lamp", text: CONCEPT, question: "Q1", at: "2026-12-06T10:00:00Z" } });
    const calls: string[][] = [];
    const r = saveConcept(paths(), "lamp", { spawn: (_bin: string, args: string[]) => { calls.push(args); return { status: 0, stdout: "abc1234 x\n", stderr: "" }; } });
    expect(calls).toEqual([]);
    expect(r.line).toBe(`saved: ${path.join(data, "knowledge/lamp.md")}`);
    expect(fs.readFileSync(path.join(data, "knowledge/lamp.md"), "utf8")).toBe(CONCEPT);
    expect(read(path.join(data, "concepts.json")).Q2.saved.commit).toBeUndefined();
  });
  it("a commit that fails (an offline push) leaves the entry with its error and unsaved, so Save is offered again (PR #141)", () => {
    put(path.join(data, "config.json"), { name: "proj", knowledge: "private" });
    git(root, "init", "-q", "-b", "main");
    put(path.join(data, "concepts.json"), { Q2: { slug: "lamp", text: CONCEPT, question: "Q1", at: "2026-12-06T10:00:00Z" } });
    const spawn = () => ({ status: 1, stdout: "", stderr: "fatal: unable to access the remote\n" });
    expect(() => saveConcept(paths(), "lamp", { spawn })).toThrow("ringmaster commit failed: fatal: unable to access the remote");
    const e = read(path.join(data, "concepts.json")).Q2;
    expect(e.saved).toBeUndefined();
    expect(e.error).toBe("ringmaster commit failed: fatal: unable to access the remote");
    expect(conceptState({ slug: "lamp", save: e } as any).state).toBe("error"); // Not saved: …, with Save (canSave)
  });
  it("the board serves a saved concept by its slug only", () => {
    put(path.join(root, "knowledge/the-lantern.md"), CONCEPT);
    expect(conceptFile(paths(), "the-lantern")).toBe(path.join(root, "knowledge/the-lantern.md"));
    expect(conceptFile(paths(), "../config")).toBe("");
    expect(conceptFile(paths(), "nope")).toBe("");
  });
  it("never serves through a symlink: a link at knowledge/<slug>.md, or a file outside the folder (r1)", () => {
    put(path.join(root, "secret.txt"), "not a concept");
    fs.mkdirSync(path.join(root, "knowledge"), { recursive: true });
    fs.symlinkSync("../secret.txt", path.join(root, "knowledge/the-link.md"));
    expect(conceptFile(paths(), "the-link")).toBe("");
    // a private save never writes through one either
    put(path.join(data, "config.json"), { name: "proj", knowledge: "private" });
    fs.mkdirSync(path.join(data, "knowledge"), { recursive: true });
    fs.symlinkSync(path.join(root, "secret.txt"), path.join(data, "knowledge/the-lantern.md"));
    put(path.join(data, "concepts.json"), { Q2: { slug: "the-lantern", text: CONCEPT, question: "Q1", at: "2026-12-06T10:00:00Z" } });
    expect(() => saveConcept(paths(), "the-lantern")).toThrow("isn't a plain file (a link or a folder)");
    expect(fs.readFileSync(path.join(root, "secret.txt"), "utf8")).toBe("not a concept");
  });
  it("never serves or saves through a linked knowledge folder (r2)", () => {
    const elsewhere = fs.mkdtempSync(path.join(dir, "elsewhere-"));
    put(path.join(elsewhere, "notes.md"), "not a concept");
    fs.symlinkSync(elsewhere, path.join(root, "knowledge"));
    expect(conceptFile(paths(), "notes")).toBe("");
    put(path.join(data, "config.json"), { name: "proj", knowledge: "private" });
    fs.symlinkSync(elsewhere, path.join(data, "knowledge"));
    expect(conceptFile(paths(), "notes")).toBe("");
    put(path.join(data, "concepts.json"), { Q2: { slug: "the-lantern", text: CONCEPT, question: "Q1", at: "2026-12-06T10:00:00Z" } });
    expect(() => saveConcept(paths(), "the-lantern")).toThrow("isn't a plain folder");
    expect(fs.readdirSync(elsewhere)).toEqual(["notes.md"]);
    expect(fs.readFileSync(path.join(elsewhere, "notes.md"), "utf8")).toBe("not a concept");
  });
});

describe("the preview's apply", () => {
  const state = () => ({ ids: { last: { Q: 2, T: 0 } }, todo: [], questions: [{ id: "Q1", at: "t", text: "lantern?", brainstorm: true, answer: { at: "t", text: "Yes." } }] }) as any;
  it("Summarize marks a concept being written; Save marks it saving with the edited text", () => {
    const s = state();
    let r = apply(s, { kind: "question", makeConcept: "Q1" }) as any;
    expect(r.error).toBeUndefined();
    expect(r.state.questions[0].concepts).toEqual([{ id: "Q3", at: expect.any(String), writing: true }]);
    expect((apply(r.state, { kind: "question", makeConcept: "Q1" }) as any).error).toBe("Q1's concept is being written");
    const back = { ...r.state, questions: [{ ...r.state.questions[0], concepts: [{ id: "Q3", at: "t", draft: { at: "t", text: CONCEPT }, slug: "the-lantern" }] }] };
    r = apply(back, { kind: "concept-save", id: "Q3", slug: "lantern", text: CONCEPT + "\n\n" }) as any;
    expect(r.state.questions[0].concepts[0]).toMatchObject({ draft: { text: CONCEPT.trim() }, save: { slug: "lantern", question: "Q1" } });
    expect((apply(back, { kind: "concept-save", id: "Q3", slug: "a/b", text: CONCEPT }) as any).error).toMatch(/can't be a file name/);
  });
});

describe("the thread", () => {
  const q = (concepts: any[], more: Record<string, unknown> = {}) => ({ id: "Q1", at: "2026-12-06T10:00:00Z", text: "lantern?", brainstorm: true, answer: { at: "2026-12-06T10:01:00Z", text: "Yes." }, concepts, ...more }) as any;
  const html = (x: any) => renderToStaticMarkup(createElement(QuestionThread, { q: x, saveConcept: async () => true }));
  it("places a concept by when it came back, and says where it stands", () => {
    const c = { id: "Q2", at: "2026-12-06T10:02:00Z", draft: { at: "2026-12-06T10:03:00Z", text: CONCEPT }, slug: "the-lantern" };
    expect(messagesOf(q([c])).map(m => m.from)).toEqual(["you", "pm", "concept"]);
    expect(conceptState({ id: "Q2", at: "t", writing: true })).toEqual({ state: "writing", label: "Writing the concept…" });
    expect(conceptState(c).state).toBe("draft");
    expect(conceptState({ ...c, save: { slug: "lantern", at: "t" } }).label).toBe("Saving to knowledge/lantern.md…");
    expect(conceptState({ ...c, save: { slug: "lantern", at: "t", saved: { at: "t", rel: "knowledge/lantern.md" } } }).label).toBe("Saved: knowledge/lantern.md");
    expect(conceptState({ ...c, save: { slug: "lantern", at: "t", error: "main is red" } }).label).toBe("Not saved: main is red");
  });
  it("a draft has Save and Edit; a saved one links to its file through the board", () => {
    const c = { id: "Q2", at: "t", draft: { at: "2026-12-06T10:03:00Z", text: CONCEPT }, slug: "the-lantern" };
    let h = html(q([c]));
    expect(h).toContain('data-concept="draft"');
    expect(h).toContain("Save as knowledge/the-lantern.md");
    expect(h).toContain("data-concept-edit-toggle");
    expect(h).toContain('data-concept-type="mechanic"');
    expect(h).toContain('aria-level="3">The lantern</p>');
    expect(h).not.toContain("<hr/>");
    expect(h).not.toContain("type: mechanic");
    h = html(q([{ ...c, save: { slug: "the-lantern", at: "t", saved: { at: "t", rel: "knowledge/the-lantern.md" } } }]));
    expect(h).toContain('data-concept="saved"');
    expect(h).not.toContain("data-concept-save");
    expect(h).toMatch(/<a href="\/api\/knowledge\?(project=[^&]*&amp;)?slug=the-lantern"[^>]*data-concept-link/);
    expect(html(q([{ id: "Q2", at: "t", writing: true }]))).toContain("Writing the concept…");
  });
  it("Summarize to doc sits on an open brainstorm's foot, off while the thread waits or a concept is written", () => {
    const foot = (x: any) => renderToStaticMarkup(createElement(QuestionActions, { q: x, onOpenIdea: () => {}, archive: () => {}, unarchive: () => {}, dismiss: () => {}, makeIdea: () => {}, makeTask: () => {}, makeStudy: () => {}, respond: async () => true, summarize: () => {} }));
    const btn = (h: string) => /<button[^>]*data-summarize="[^"]*"[^>]*>/.exec(h)?.[0] ?? "";
    expect(foot(q([]))).toContain(">Summarize to doc</span>");
    expect(btn(foot(q([])))).toContain('data-summarize="ready"');
    expect(btn(foot(q([])))).not.toContain(' disabled=""');
    expect(btn(foot(q([{ id: "Q2", at: "t", writing: true }])))).toMatch(/ disabled="".*data-summarize="writing"/);
    expect(btn(foot(q([], { thread: [{ id: "Q3", at: "t", text: "more?", followUp: "Q1" }] })))).toContain(' disabled=""');
  });
});
