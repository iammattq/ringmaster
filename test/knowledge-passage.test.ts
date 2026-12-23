// T873: from a rule in a Knowledge document, a task, a question or an idea (core/board/actions.mjs `passage`). Each keeps
// the rule's words and a link that opens at it. A task is sorted by the asker (core/asker.mjs sortTask): one that changes
// the rule goes to the PM; one that changes only its words, or that it can't tell, is asked in For you, and Yes writes the
// words in at once, the old ones kept on the document's Changes line. Made-up projects; no model is called.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";
// @ts-expect-error: plain ES module
import { keepChange, landRules, passageAt, readDocs, ruleChange, ruleRefusals } from "../core/knowledge-docs.mjs";
// @ts-expect-error: plain ES module
import { apply, cardRevs, setAskerStarter, settleSort } from "../core/board/actions.mjs";
// @ts-expect-error: plain ES module
import { LOCK_STALE_MS, readSort, sortSystem, sortTask, sweepAskers } from "../core/asker.mjs";
// @ts-expect-error: plain ES module
import { questionsFor } from "../core/board/questions.mjs";
// @ts-expect-error: plain ES module
import { projectPaths, stateFor } from "../core/paths.mjs";

const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t873-"));
  // read once, as the modules load: the second project is one a public document may not name
  fs.writeFileSync(at + "/machine.json", JSON.stringify({ projects: [at + "/proj", at + "/secretgame"] }));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  delete process.env.RINGMASTER_STATE; delete process.env.RINGMASTER_ASKER;
  return at;
});

const CORE = path.resolve(__dirname, "../core");
const WAS = "A lamp lights before the lantern does.", NEW = "A lamp always lights before its lantern.";
const DOC = `# Lamps

Written 2026-12-01.

## Rules

### Light

- **lamp-first** · A lamp lights before
  the lantern does. From: D12. In: core/lamp.mjs

## Open

None

## Sources

- docs/lamps.md: current.
`;
const LINK = "/?project=proj&tab=knowledge&doc=lamps&rule=lamp-first";
const FROM = { doc: "lamps", rule: "lamp-first" };
const PASSAGE = { ...FROM, subject: "Lamps", words: WAS, link: LINK };
const YES = "Yes, write these words in", NO = "No, it changes the rule: keep the task";

let repo: string, jobs: { id: string; kind?: string; text?: string; retry?: number }[];
const data = (rel = "") => path.join(repo, ".ringmaster", rel);
const docFile = () => data("knowledge/documents/lamps.md");
const text = (f: string) => fs.readFileSync(f, "utf8");
const read = (f: string, none: unknown = []) => (fs.existsSync(f) ? JSON.parse(text(f)) : none);
function write(f: string, v: unknown) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); }
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const p = () => projectPaths(repo);
const next = () => read(data("next.json")), todo = () => read(data("todo.json"));
const decides = () => read(data("decisions.json")).decide;
const bells = () => text(data("bell.jsonl")).trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
const rule = () => readDocs(p()).documents[0].rules[0];
const act = (a: object, designer = true) => apply(repo, a, { designer });
const task = (words = "Say “always”: it reads as if it might not.") => { expect(act({ kind: "task", text: words, passage: FROM })).toBe(""); return next().at(-1); };
/** The designer's press, as an open page that shows the question sends it. */
const press = (id: string, words: string, designer = true) => {
  const rev = cardRevs(decides(), { next: next(), todo: todo(), taken: read(data("taken.json")) })[id];
  return act({ kind: "answer", id, text: words, rev }, designer);
};
const sorted = (id: string, got: object) => settleSort(p(), id, got);
const WORDING = { label: "wording only", why: "It asks for one word more.", wording: NEW };

beforeEach(() => {
  repo = dir + "/proj"; jobs = [];
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  for (const k of ["user.name", "user.email"]) git(repo, "config", k, "t@t");
  write(dir + "/machine.json", { projects: [repo] });
  write(repo + "/.gitignore", ".ringmaster/\n");
  write(data("config.json"), { name: "proj" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("todo.json"), []); write(data("next.json"), []); write(data("taken.json"), []);
  write(data("bell.jsonl"), "");
  write(data("decided.md"), "# Decided\n\n## Lamps\n- D12 · 2026-11-01 · Which lights first? — The lamp\n");
  write(docFile(), DOC);
  execFileSync("git", ["init", "-q", "-b", "main", data()]);
  for (const k of ["user.name", "user.email"]) git(data(), "config", k, "t@t");
  git(data(), "add", "-A"); git(data(), "commit", "-qm", "start");
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "start");
  setAskerStarter((_p: unknown, job: { id: string }) => { jobs.push(job); });
});
afterEach(() => { setAskerStarter(null); return removeScratch(dir); }, 45_000);

describe("made from a rule", () => {
  it("a passage is the rule's words as the document has them, and a link to it", () => {
    expect(passageAt(p(), FROM)).toEqual(PASSAGE);
  });

  it("a task keeps the words and the link", () => {
    const card = task();
    expect(card.passage).toEqual(PASSAGE);
    expect(card.text).toContain("Say “always”");
    for (const part of [WAS, LINK]) expect(card.text).toContain(part);
  });

  it("an idea keeps them, on To do, queued and picked up as a Brainstorm", () => {
    expect(act({ kind: "todo", text: "Lanterns too?", passage: FROM })).toBe("");
    const idea = todo()[0];
    expect(idea.passage).toEqual(PASSAGE);
    expect(idea.text).toContain(WAS);
    expect(act({ kind: "idea-pickup", id: idea.id })).toBe("");
    const q = questionsFor(p())[0];
    expect(q).toMatchObject({ brainstorm: true, passage: PASSAGE });
    expect(jobs.at(-1)?.text).toContain(WAS);
  });

  it("a question keeps them; the asker reads them, and its answer comes up with the link", () => {
    expect(act({ kind: "question", text: "Why the lamp?", passage: FROM })).toBe("");
    const [q] = questionsFor(p());
    expect(q.passage).toEqual(PASSAGE);
    expect(jobs.at(-1)?.text).toContain(WAS);
    write(data("question-answers.json"), { [q.id]: { at: new Date().toISOString(), text: "It is nearer." } });
    expect(questionsFor(p())[0]).toMatchObject({ answer: { text: "It is nearer." }, passage: { link: LINK } });
  });

  it("the words come from the document, never from the page", () => {
    act({ kind: "todo", text: "x", passage: { ...FROM, words: "Lamps are banned.", link: "https://example.com" } });
    expect(todo()[0].passage).toEqual(PASSAGE);
  });

  it.each([
    ["a rule that isn't there", { doc: "lamps", rule: "moths" }, "has no rule moths"],
    ["a document that isn't there", { doc: "doors", rule: "lamp-first" }, "there is no document doors"],
    ["a path for a document", { doc: "../lamps", rule: "lamp-first" }, "isn't a document's name"],
    ["no names", "lamp-first", "names its document and its rule"],
  ])("refuses %s, writing nothing", (_, passage, why) => {
    for (const kind of ["todo", "task", "question"]) expect(act({ kind, text: "x", passage })).toContain(why);
    expect([todo(), next(), read(data("questions.json"))]).toEqual([[], [], []]);
  });

  it("an edit changes the typed part only: the rule's is put back, and a line with no rule can't claim one or pass the limit", () => {
    act({ kind: "todo", text: "Lanterns too?", passage: FROM });
    const [line] = todo(), block = line.text.slice("Lanterns too?".length);
    expect(act({ kind: "edit", id: line.id, text: `Torches too?${block.replace(WAS, "Lamps are banned.")}` })).toBe("");
    expect(todo()[0].text).toBe(`Torches too?${block}`);
    act({ kind: "todo", text: "Plain" });
    const long = `Plain\n\n${block.trim().replace(WAS, "x".repeat(100_000))}`;
    expect(act({ kind: "edit", id: todo()[1].id, text: long })).toContain("This to-do");
    expect(todo()[1].text).toBe("Plain");
  });

  it("without a passage nothing is added, and nothing is sorted", () => {
    act({ kind: "task", text: "Plain" });
    expect(next()[0]).toMatchObject({ text: "Plain" });
    expect(next()[0].passage ?? next()[0].hold ?? next()[0].sort).toBeUndefined();
    expect(jobs).toEqual([]);
    expect(bells()).toMatchObject([{ kind: "next", text: "Plain" }]);
  });

  it("the brief has the words and the link, for a card still queued and for one taken (which keeps only its text)", () => {
    const card = task();
    const { passage: _, hold: _h, sort: _s, ...taken } = card;
    write(data("taken.json"), [{ ...taken, id: "T90" }]);
    for (const id of [card.id, "T90"]) {
      const env = { ...process.env, RINGMASTER_PROJECT: repo };
      const r = spawnSync("node", [CORE + "/new-task.mjs", id, "lamps", "Lamps"], { env, encoding: "utf8", cwd: repo });
      expect(r.status, r.stderr).toBe(0);
      const brief = text(r.stdout.trim());
      for (const part of [WAS, LINK]) expect(brief.split(part)).toHaveLength(2);
      expect(brief.indexOf(LINK)).toBeLessThan(brief.indexOf("Settled:"));
    }
  });
});

describe("the sorter", () => {
  it("a task from a rule waits, held, while it is sorted, and its ring says so; so does an idea queued", () => {
    const card = task();
    expect(card).toMatchObject({ sort: "sorting", hold: { reason: expect.stringContaining("sorted") } });
    expect(jobs).toMatchObject([{ kind: "sort", id: card.id }]);
    // the ring is also what keeps `next unqueue` from taking the designer's card off with no answer
    expect(bells()).toMatchObject([{ kind: "next", id: card.id, text: expect.stringContaining("Held, don't start it") }]);
    act({ kind: "todo", text: "Lanterns too?", passage: FROM });
    act({ kind: "queue", id: todo()[0].id });
    expect(next()[1]).toMatchObject({ sort: "sorting" });
    expect(jobs).toHaveLength(2);
  });

  it("with the asker off it goes to the PM at once, saying it wasn't sorted", () => {
    write(data("config.json"), { name: "proj", asker: false });
    const card = task();
    expect(card.hold).toBeUndefined();
    expect(jobs).toEqual([]);
    expect(bells()).toMatchObject([{ kind: "next", id: card.id, text: expect.stringContaining("Not sorted") }]);
  });

  it("gives the model the rule and the task, and reads its three labels", async () => {
    const card = task(), calls: { system: string; prompt: string }[] = [];
    const reply = (t: string) => sortTask(p(), { id: card.id }, { call: async (a: typeof calls[0]) => { calls.push(a); return { ok: true, text: t, cost: 0 }; } });
    expect(await reply(`Label: wording only\nWhy: One word more.\nNew words: ${NEW}`)).toEqual({ label: "wording only", why: "One word more.", wording: NEW });
    expect(calls[0].system).toBe(sortSystem());
    for (const part of [WAS, "Say “always”"]) expect(calls[0].prompt).toContain(part);
    expect(calls[0].prompt).not.toContain(LINK);
    expect(sortSystem()).toMatch(/wording only[\s\S]*changes the rule[\s\S]*unsure/);
    expect(sortSystem()).not.toContain("## ");
  });

  it.each([
    ["Label: changes the rule\nWhy: It adds a case.", { label: "changes the rule", why: "It adds a case.", wording: "" }],
    ["**Label:** Unsure\n**Why:** Either.\n**New words:** none", { label: "unsure", why: "Either.", wording: "" }],
    ["I think it's fine.", { label: "unsure", why: expect.stringContaining("couldn't be read"), wording: "" }],
    ["Label: wording only\nWhy: Shorter.", { label: "unsure", why: expect.stringContaining("no new words"), wording: "" }],
  ])("reads %j", (reply, want) => { expect(readSort(reply)).toEqual(want); });

  it("a failed call, and a lost run started again, are unsure; the lost one pays for no second call", async () => {
    const card = task(), call = vi.fn(async () => ({ ok: false, text: "", error: "timed out", cost: 0 }));
    expect(await sortTask(p(), { id: card.id }, { call })).toMatchObject({ label: "unsure", why: expect.stringContaining("timed out") });
    expect(await sortTask(p(), { id: card.id, retry: 1 }, { call })).toMatchObject({ label: "unsure" });
    expect(await sortTask(p(), { id: card.id, retry: 1, got: WORDING }, { call })).toEqual(WORDING);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("the sweep starts a dead run again once, while its card still waits", () => {
    const card = task(), at = path.join(dir, "states/proj/asker"), file = `${at}/${card.id}-1000.json`, spawn = vi.fn(() => ({}));
    const job = { project: repo, id: card.id, thread: card.id, kind: "sort", pid: 2 ** 30 };
    write(file, job);
    sweepAskers(p(), { spawn });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(read(file)).toMatchObject({ kind: "sort", retry: 1 });
    // that one lost too: again, a while later, for as long as the card waits
    write(file, { ...job, retry: 1, got: WORDING });
    sweepAskers(p(), { spawn });
    expect(spawn).toHaveBeenCalledTimes(1);
    sweepAskers(p(), { spawn, now: Date.now() + 2 * LOCK_STALE_MS });
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(read(file)).toMatchObject({ got: WORDING });
    sorted(card.id, { label: "changes the rule", why: "", wording: "" });
    write(file, job);
    sweepAskers(p(), { spawn });
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("changes the rule: labelled, released, and the PM is rung with the label", () => {
    const card = task();
    sorted(card.id, { label: "changes the rule", why: "It adds a case.", wording: "" });
    expect(next()[0]).toMatchObject({ sort: "changes the rule", passage: PASSAGE });
    expect(next()[0].hold).toBeUndefined();
    expect(bells()).toMatchObject([{ kind: "next" }, { kind: "next", id: card.id, text: expect.stringMatching(/changes the rule[\s\S]*It adds a case/) }]);
    expect(decides()).toEqual([]);
  });

  it("sent back to To do while it's sorted, the answer changes nothing", () => {
    const card = task();
    act({ kind: "unqueue", id: card.id });
    sorted(card.id, WORDING);
    expect(decides()).toEqual([]);
    expect(todo()[0]).toMatchObject({ passage: PASSAGE });
    expect(todo()[0].sort ?? todo()[0].hold).toBeUndefined();
  });

  it.each([["wording only", YES], ["unsure", NO]])("%s: one question in For you, with the old and the new words, recommending %j", (label, rec) => {
    const card = task();
    sorted(card.id, { ...WORDING, label });
    expect(decides()).toHaveLength(1);
    const [d] = decides();
    expect(d).toMatchObject({ id: `D-${card.id}wording`, rec, options: [YES, NO], passage: PASSAGE });
    for (const part of [WAS, NEW, "Say “always”"]) expect(d.q).toContain(part);
    expect(next()[0]).toMatchObject({ sort: label, hold: { reason: expect.stringContaining(d.id) } });
    expect(text(docFile())).toBe(DOC);
    expect(bells()).toHaveLength(1);
  });

  it.each([
    ["no new words", ""],
    ["words the document can't hold", "A lamp lights. In: core/x.mjs"],
    ["the words it has", WAS],
  ])("with %s it asks which it is, with nothing a Yes could write", (_, wording) => {
    const card = task();
    sorted(card.id, { ...WORDING, wording });
    const [d] = decides();
    expect(d.rule).toBeUndefined();
    expect(d.options.some((o: string) => /^(yes|merge)/i.test(o))).toBe(false);
    press(d.id, d.options[1]);
    expect(next()[0]).toMatchObject({ sort: "wording only" });
    expect(next()[0].hold).toBeUndefined();
    expect(bells().at(-1)).toMatchObject({ kind: "next", id: card.id });
    expect(text(docFile())).toBe(DOC);
  });

  it("a second question on the same card gets an id of its own", () => {
    const card = task();
    sorted(card.id, WORDING);
    press(`D-${card.id}wording`, NO);
    write(data("next.json"), [{ ...next()[0], sort: "sorting" }]);
    sorted(card.id, { ...WORDING, wording: NEW + " Every night." });
    expect(decides().map((d: { id: string }) => d.id)).toEqual([`D-${card.id}wording`, `D-${card.id}wording2`]);
  });
});

describe("the answer", () => {
  const asked = () => { const card = task(); sorted(card.id, WORDING); return { card, id: `D-${card.id}wording` }; };

  it("Yes writes the new words in at once, keeps the old ones, and takes the card off", () => {
    const { card, id } = asked(), before = git(repo, "rev-parse", "HEAD");
    expect(press(id, YES)).toBe("");
    const now = text(docFile());
    expect(rule()).toMatchObject({ text: NEW });
    expect(rule().status).toBeUndefined();
    expect(rule().from.map((d: { id: string }) => d.id)).toEqual(["D12", id]);
    expect(now).toMatch(new RegExp(`^- \\d{4}-\\d\\d-\\d\\d · ${card.id} · lamp-first: new wording \\(${id}\\)\\. It read: ${WAS.replace(".", "\\.")}$`, "m"));
    expect(next()).toEqual([]);
    expect(bells().map(b => b.kind)).toEqual(["next", "answer", "held-merge"]);
    expect(bells()[2].text).toContain("Nothing to build");
    // committed in the data folder, and the project's own commits stay as they were
    expect(git(data(), "log", "-1", "--format=%s")).toContain("lamp-first");
    expect(git(repo, "rev-parse", "HEAD")).toBe(before);
  });

  it("old words that name a private project aren't kept in a public document", () => {
    // the data folder in the project's own, public repo
    fs.rmSync(data(".git"), { recursive: true });
    write(repo + "/.gitignore", "");
    write(data("config.json"), { name: "proj", publicRepo: "o/proj" });
    write(dir + "/secretgame/.ringmaster/config.json", { name: "secretgame" });
    write(docFile(), DOC.replace("the lantern does", "the lantern of secretgame does"));
    git(repo, "add", "-A"); git(repo, "commit", "-qm", "public");
    const { id } = asked();
    press(id, YES);
    expect(rule()).toMatchObject({ text: NEW });
    expect(text(docFile())).toContain("they are left out here");
    expect(text(docFile())).not.toContain("secretgame");
  });

  it("the words written pass T886's check, and any others don't", () => {
    const { id } = asked();
    press(id, YES);
    expect(ruleRefusals(p(), { lamps: DOC }, { lamps: text(docFile()) })).toEqual([]);
    expect(ruleRefusals(p(), { lamps: DOC }, { lamps: text(docFile()).replace(NEW, NEW + " Mostly.") })).toHaveLength(1);
  });

  it("No keeps the task, labelled as one that changes the rule", () => {
    const { card, id } = asked();
    press(id, NO);
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id, sort: "changes the rule" });
    expect(next()[0].hold).toBeUndefined();
    expect(bells().map(b => b.kind)).toEqual(["next", "answer", "next"]);
  });

  it("a Yes without the designer's stamp, or for words changed since, writes nothing", () => {
    const { card, id } = asked();
    press(id, YES, false);
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id, hold: { reason: expect.stringContaining(id) } });
    expect(bells().at(-1)).toMatchObject({ kind: "held-merge", text: expect.stringContaining("without the designer's own press") });
    const f = data("rule-changes.json"), kept = read(f);
    write(f, { [id]: { ...kept[id], wording: "Lamps are banned." } });
    press(id, YES);
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id });
    expect(next()[0].hold).toBeUndefined();
    expect(bells().at(-1)).toMatchObject({ kind: "next", text: expect.stringMatching(/isn't written[\s\S]*isn't changed/) });
  });

  it("a question pointed at another card takes nothing off and writes nothing", () => {
    const { card, id } = asked();
    act({ kind: "todo", text: "Something else" });
    const other = todo()[0].id, q = read(data("decisions.json"));
    write(data("decisions.json"), { ...q, decide: q.decide.map((d: object) => ({ ...d, sorts: other })) });
    press(id, YES);
    expect(todo()).toMatchObject([{ id: other }]);
    expect(next()).toMatchObject([{ id: card.id }]);
    expect(text(docFile())).toBe(DOC);
  });

  it("“Yes, but” with words of their own writes nothing and doesn't leave the card held", () => {
    const { card, id } = asked();
    press(id, "Yes, but say “ever”");
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id, sort: "unsure" });
    expect(next()[0].hold).toBeUndefined();
    expect(bells().at(-1)).toMatchObject({ kind: "next", text: expect.stringContaining("isn't written") });
  });

  it("edited while its question is open, the card outlives a Yes and is sorted anew", () => {
    const { card, id } = asked();
    act({ kind: "unqueue", id: card.id });
    act({ kind: "edit", id: card.id, text: "Lanterns count too" });
    act({ kind: "queue", id: card.id });
    expect(next()[0]).toMatchObject({ sort: "sorting" });
    expect(jobs).toHaveLength(2);
    press(id, YES);
    expect(rule()).toMatchObject({ text: NEW });
    expect(next()).toMatchObject([{ id: card.id, sort: "sorting", text: expect.stringContaining("Lanterns count too") }]);
  });

  it("so does one whose images alone were changed", () => {
    const { card, id } = asked();
    act({ kind: "unqueue", id: card.id });
    write(data("attachments/lamp.png"), "x");
    expect(act({ kind: "edit", id: card.id, text: card.text, images: ["attachments/lamp.png"] })).toBe("");
    expect(todo()[0].images).toHaveLength(1);
    press(id, YES);
    expect(rule()).toMatchObject({ text: NEW });
    expect(todo()).toMatchObject([{ id: card.id, images: ["attachments/lamp.png"] }]);
    act({ kind: "queue", id: card.id });
    expect(next()).toMatchObject([{ id: card.id, sort: "sorting" }]);
  });

  it("an answer without the designer's press doesn't free the card through To do either", () => {
    const { card, id } = asked();
    press(id, NO, false);
    act({ kind: "unqueue", id: card.id });
    act({ kind: "queue", id: card.id });
    expect(next()[0]).toMatchObject({ id: card.id, hold: { reason: expect.stringContaining(id) } });
    press(id, NO);
    expect(next()[0]).toMatchObject({ sort: "changes the rule" });
    expect(next()[0].hold ?? next()[0].sortAsk).toBeUndefined();
  });

  it("a Yes whose kept change is gone isn't taken for one that was written", () => {
    const { card, id } = asked();
    fs.rmSync(data("rule-changes.json"));
    press(id, YES);
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id, sort: "unsure" });
    expect(bells().at(-1).text).toContain("isn't written");
  });

  it("a Yes that can't be written frees the card and says so; another card's Yes leaves it, and a merge writes it", () => {
    const { card, id } = asked(), docs = path.dirname(docFile());
    fs.chmodSync(docs, 0o555);
    try { press(id, YES); } finally { fs.chmodSync(docs, 0o755); }
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id, sort: "unsure" });
    expect(next()[0].hold).toBeUndefined();
    expect(bells().at(-1).text).toContain("isn't written");
    landRules(p(), { id: "D-T99wording", only: true });
    expect(text(docFile())).toBe(DOC);
    landRules(p());
    expect(rule()).toMatchObject({ text: NEW });
  });

  it("a Yes to a rule that changed after it was asked writes nothing, by the press or a later merge, and the PM gets the card", () => {
    const { card, id } = asked(), now = DOC.replace("A lamp lights before\n  the lantern does.", "A lamp lights last.");
    write(docFile(), now);
    press(id, YES);
    expect(text(docFile())).toBe(now);
    expect(next()[0]).toMatchObject({ id: card.id, sort: "unsure" });
    expect(next()[0].hold).toBeUndefined();
    expect(bells().at(-1).text).toContain("it has changed since");
    expect(landRules(p())).toEqual([]);
    expect(text(docFile())).toBe(now);
  });

  describe("two landings at once", () => {
    const TWO = "- **lantern-last** · A lantern lights last. From: D12.\n", NEW2 = "The lantern always lights last.";
    /** Two wording fixes the designer said Yes to, in one document, neither written yet (the folder was read-only). */
    function twoApproved() {
      write(docFile(), DOC.replace("In: core/lamp.mjs\n", `In: core/lamp.mjs\n${TWO}`));
      git(data(), "commit", "-qam", "a second rule");
      const one = asked();
      expect(act({ kind: "task", text: "Say always here too.", passage: { doc: "lamps", rule: "lantern-last" } })).toBe("");
      const other = next().at(-1), two = `D-${other.id}wording`, docs = path.dirname(docFile());
      sorted(other.id, { ...WORDING, wording: NEW2 });
      fs.chmodSync(docs, 0o555);
      try { press(one.id, YES); press(two, YES); } finally { fs.chmodSync(docs, 0o755); }
      expect(words()).toEqual([WAS, "A lantern lights last."]);
      return [one.id, two];
    }
    const words = () => readDocs(p()).documents[0].rules.map((r: { text: string }) => r.text);

    it("both land, though the second starts while the first is about to write", async () => {
      const [one, two] = twoApproved(), out = `${dir}/second.json`, started = `${dir}/second.started`;
      const land = (id: string) => `const { landRules } = await import(${JSON.stringify(`${CORE}/knowledge-docs.mjs`)}); const { projectPaths } = await import(${JSON.stringify(`${CORE}/paths.mjs`)}); const said = landRules(projectPaths(${JSON.stringify(repo)}), { id: ${JSON.stringify(id)}, only: true });`;
      const second = `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(started)}, ""); ${land(two)} fs.writeFileSync(${JSON.stringify(`${out}.tmp`)}, JSON.stringify(said)); fs.renameSync(${JSON.stringify(`${out}.tmp`)}, ${JSON.stringify(out)});`;
      // the first: as it is about to put the document in place, the second runs, whole if nothing makes it wait
      const first = `import fs from "node:fs"; import { spawn } from "node:child_process";
        const rename = fs.renameSync, nap = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        const until = (f, ms) => { for (const end = Date.now() + ms; !fs.existsSync(f) && Date.now() < end;) nap(); };
        fs.renameSync = (from, to) => {
          if (to === ${JSON.stringify(docFile())}) {
            fs.renameSync = rename;
            spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(second)}], { stdio: "ignore", detached: true }).unref();
            until(${JSON.stringify(started)}, 10000); until(${JSON.stringify(out)}, 3000);
          }
          rename(from, to);
        };
        ${land(one)}`;
      const code = await new Promise(done => spawn(process.execPath, ["--input-type=module", "-e", first], { stdio: "ignore" }).on("close", done));
      expect(code).toBe(0);
      expect(fs.existsSync(started), "the second never started").toBe(true);
      await vi.waitFor(() => expect(fs.existsSync(out)).toBe(true), { timeout: 10_000, interval: 50 });
      expect(words()).toEqual([NEW, NEW2]);
      expect(text(docFile())).toContain(`(${one})`);
      expect(text(docFile())).toContain(`(${two})`);
      expect(read(data("rule-changes.json"), {})).toEqual({});
    }, 40_000);

    it("one that can't have the lock in time says so and writes nothing, and the next merge writes it", () => {
      const [one] = twoApproved(), asks = path.join(stateFor("proj"), "rule-asked.json");
      // (as if its first try were this one: nothing marks it yet)
      write(asks, Object.fromEntries(Object.entries(read(asks, {}) as Record<string, object>).map(([k, v]) => [k, { ...v, landed: undefined, failed: undefined }])));
      const lock = data(".rules-lock"), before = text(docFile());
      fs.mkdirSync(lock, { recursive: true });
      const fd = fs.openSync(lock, "r");
      try {
        expect(spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] }).status).toBe(0);
        const wrote: string[] = [];
        expect(landRules(p(), { id: one, only: true, wrote, wait: 1 })).toEqual([expect.stringMatching(new RegExp(`^rules: warning: another landing .* the next merge writes ${one}$`))]);
        expect(wrote).toEqual([]);
        expect(text(docFile())).toBe(before);
      } finally { fs.closeSync(fd); }
      landRules(p());
      expect(words()).toEqual([NEW, "A lantern lights last."]);
    });
  });

  it("a rule change that isn't kept as wording only is never written by the press", () => {
    const { card, id } = asked(), q = read(data("decisions.json")), item = q.decide[0];
    // the same question, kept as an ordinary change whose card has to land first
    keepChange(p(), item, ruleChange(p(), item));
    press(id, YES);
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id, sort: "unsure" });
  });

  it("its id is no other item's, a look's or a run's either", () => {
    const card = task();
    write(data("decisions.json"), { decide: [], look: [{ id: `D-${card.id}wording`, title: "x" }], run: [] });
    sorted(card.id, WORDING);
    expect(decides()[0].id).toBe(`D-${card.id}wording2`);
  });

  it("a question the card doesn't wait for changes nothing on it", () => {
    const { card, id } = asked(), q = read(data("decisions.json"));
    write(data("decisions.json"), { ...q, decide: [...q.decide, { ...q.decide[0], id: "D-other", rule: undefined }] });
    press("D-other", NO);
    expect(next()[0]).toMatchObject({ sort: "wording only", sortAsk: id, hold: { reason: expect.stringContaining(id) } });
  });

  it("a line whose id isn't a card's starts no sorting run", () => {
    act({ kind: "todo", text: "Lanterns too?", passage: FROM });
    write(data("todo.json"), [{ ...todo()[0], id: "../../x", sort: "sorting" }]);
    act({ kind: "queue", id: "../../x" });
    expect(jobs).toEqual([]);
    expect(bells().at(-1)).toMatchObject({ text: expect.stringContaining("Not sorted") });
  });

  it("a sort of the card's old words changes nothing once it was edited and queued again", async () => {
    const card = task();
    act({ kind: "unqueue", id: card.id });
    act({ kind: "edit", id: card.id, text: "Lanterns count too" });
    act({ kind: "queue", id: card.id });
    const [old, now] = jobs as unknown as { id: string; task: string }[], call = vi.fn(async () => ({ ok: true, text: "Label: changes the rule\nWhy: x.", cost: 0 }));
    expect(await sortTask(p(), old, { call })).toBeNull();
    settleSort(p(), card.id, { label: "changes the rule" }, old.task);
    expect(next()[0]).toMatchObject({ sort: "sorting" });
    settleSort(p(), card.id, { label: "changes the rule" }, now.task);
    expect(next()[0]).toMatchObject({ sort: "changes the rule" });
  });

  it.each(["changes the rule", "wording only"])("a hold someone else put on it while it was sorted stays (%s)", (label) => {
    const card = task(), hold = { reason: "Waits for T1", at: "x" };
    write(data("next.json"), [{ ...next()[0], hold }]);
    sorted(card.id, { ...WORDING, label });
    expect(next()[0]).toMatchObject({ sort: label, hold });
  });

  it("“Start it next” stands: a question that comes later doesn't hold the card, and its No still labels it", () => {
    const card = task();
    act({ kind: "nudge", id: card.id });
    sorted(card.id, WORDING);
    expect(next()[0].hold).toBeUndefined();
    press(`D-${card.id}wording`, NO);
    expect(next()[0]).toMatchObject({ sort: "changes the rule" });
    expect(bells().at(-1)).toMatchObject({ kind: "next", text: expect.stringContaining("changes the rule") });
  });

  it("a category given while it was held doesn't hide the ring with its label", () => {
    const card = task();
    write(data("next.json"), [{ ...next()[0], category: "harness", categoryBy: undefined }]);
    sorted(card.id, { label: "changes the rule", why: "", wording: "" });
    expect(next()[0]).toMatchObject({ category: "harness", categoryBy: "board" });
  });

  it("started straight from To do, the PM is told it isn't sorted", () => {
    act({ kind: "todo", text: "Lanterns too?", passage: FROM });
    act({ kind: "start", id: todo()[0].id });
    expect(bells().at(-1)).toMatchObject({ kind: "start", text: expect.stringContaining("Not sorted") });
  });

  it("started from To do with its question open, the PM is told so", () => {
    const { card, id } = asked();
    act({ kind: "unqueue", id: card.id });
    act({ kind: "start", id: card.id });
    expect(bells().at(-1)).toMatchObject({ kind: "start", text: expect.stringContaining(`${id} is still open`) });
  });

  it("a document that can't be read is said to be that, not a rule taken out of it", () => {
    const card = task();
    write(docFile(), DOC.replace("# Lamps\n", ""));
    sorted(card.id, WORDING);
    expect(decides()[0].q).toContain("The new words can't go in: the document lamps can't be read");
  });

  it("a rule changed since the card was made gets no new words made from the old ones", () => {
    const card = task(), now = "A lamp lights last.";
    write(docFile(), DOC.replace("A lamp lights before\n  the lantern does.", now));
    sorted(card.id, WORDING);
    const [d] = decides();
    expect(d.rule).toBeUndefined();
    expect(d.q).toContain("has changed since");
    expect(d.q).toContain(`It reads now: ${now}`);
    expect(d.q).not.toContain(NEW);
  });

  it("a second wording fix on the same rule says why its words can't go in", () => {
    asked();
    const other = task("Shorter, please.");
    sorted(other.id, { ...WORDING, wording: "Lamps come first." });
    const d = decides().at(-1);
    expect(d).toMatchObject({ rec: "Only its words", sorts: other.id });
    expect(d.rule).toBeUndefined();
    expect(d.q).toMatch(/can't go in/);
    expect(d.q).not.toContain("can't tell");
  });

  it("sent back and queued again with its question open, the card waits for that answer again", () => {
    const { card, id } = asked();
    act({ kind: "unqueue", id: card.id });
    act({ kind: "queue", id: card.id });
    expect(next()[0]).toMatchObject({ id: card.id, hold: { reason: expect.stringContaining(id) } });
    expect(jobs).toHaveLength(1);
    act({ kind: "unqueue", id: card.id });
    press(id, NO);
    expect(todo()[0]).toMatchObject({ id: card.id, sort: "changes the rule" });
  });

  it("the designer's own words write nothing and leave the task to the PM", () => {
    const { card, id } = asked();
    press(id, "Say “ever” instead");
    expect(text(docFile())).toBe(DOC);
    expect(next()[0]).toMatchObject({ id: card.id, sort: "unsure" });
    expect(next()[0].hold).toBeUndefined();
  });

  it("unanswered, no merge writes it", () => {
    const { id } = asked();
    expect(read(data("rule-changes.json"))[id].wordingOnly).toBe(true);
    expect(landRules(p(), { codes: [] })).toEqual([]);
    expect(text(docFile())).toBe(DOC);
  });
});
