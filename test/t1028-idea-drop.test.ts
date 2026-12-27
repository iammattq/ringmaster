// Drop deletes an idea and its studies, after a confirm (T1028). Every project here is made up, in a temp folder.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, rekeySession, review, summarize } from "../core/asker.mjs";
import { apply } from "../core/board/actions.mjs";
import { DROP_ASKS, DROP_CHANGED, DROP_ON_BOARD, askDrop, dropList, dropsOf, dropWords, idProblem, ownPath, startDrop } from "../core/board/idea-drop.mjs";
import { blank, runDrop, sweepDrops } from "../core/board/idea-delete.mjs";
import { readState } from "../core/board/state.mjs";
import { projectPaths, stateFor } from "../core/paths.mjs";
import { appendLine, send, settle, thread, updateLines } from "../core/card-chat.mjs";
import { sendNote } from "../core/card-note.mjs";
import { droppedSaid } from "../core/board/drop-words.mjs";
import { addQuestion } from "../core/board/questions.mjs";
import { numberAll } from "../core/board/ids.mjs";
import { droppedAs, forgetScans, startPreviews } from "../core/previews.mjs";

// the machine's settings are read as the modules load, so the folder is set before the imports above
const dir = await vi.hoisted(async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1028-")));
  fs.writeFileSync(path.join(d, "machine.json"), JSON.stringify({ projects: [path.join(d, "sample")], previewsDir: path.join(d, "previews") }));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(d, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(d, "states"));
  vi.stubEnv("RINGMASTER_ASKER", "off");
  return d;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const root = path.join(dir, "sample"), data = path.join(root, "private"), previews = path.join(dir, "previews");
const write = (rel: string, v: unknown, base = data) => {
  const f = path.join(base, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2) + "\n");
};
const read = (rel: string, base = data) => JSON.parse(fs.readFileSync(path.join(base, rel), "utf8"));
const at = (n: number) => `2026-12-26T0${n}:00:00.000Z`;
const link = (name: string) => `http://localhost:4790/${name}/`;
const research = (id: string, text: string, more = {}) => ({ id, text: `Study: ${text}`, category: "research", at: at(3), ...more });

type Entry = { name: string; title: string; card?: string; page?: true; making?: true; stays?: true };
type List = {
  error?: string; id: string; study?: string; whole: boolean; key: string; tasks: string[]; studies: Entry[]; under: Entry[]; turns: string[]; sides: string[]
  notes: string[]; aside: string[]; queued: string[]; items: string[]; images: string[]; shared: string[]; cards: string[]; kept: string[]; chat: boolean
};

/** Q1: a chat with a side thread, two studies up (T10, T11), one made from T10's queued (T12), a note (T13). Q5: another idea. */
function sample() {
  for (const d of [root, previews, path.join(dir, "states")]) fs.rmSync(d, { recursive: true, force: true });
  forgetScans();
  write(".ringmaster/config.json", { name: "sample", dataDir: "private", asker: false }, root);
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  write("board-ids.json", { last: { Q: 9, T: 30 }, queued: { "Study: how kites fold": "Q7", "Study: how kites fly": "Q8", "Study: colours for the kite": "Q9" } });
  write("questions.json", [
    { id: "Q1", brainstorm: true, text: "Kites that fold flat", at: at(1), images: ["attachments/a-1.png"], task: "T13" },
    { id: "Q2", followUp: "Q1", text: "And the string?", at: at(2), images: ["attachments/both-1.png"] },
    { id: "Q3", makeTask: "Q1", text: "Make a task", at: at(2), task: "T13" },
    { id: "Q5", brainstorm: true, text: "Paper boats", at: at(2), images: ["attachments/both-1.png"] },
  ]);
  write("question-answers.json", { Q1: { text: "Use thin rods.", at: at(1) }, Q2: { text: "Cotton.", at: at(2) }, "Q1-R1": { text: "Reviewed.", at: at(2) }, Q4: { text: "Side.", at: at(2) }, Q5: { text: "Wax them.", at: at(2) } });
  write("ideas.json", { Q1: { sides: [{ id: "Q4", on: "Q1", line: "thin rods", by: "asker", at: at(2), turns: [{ id: "Q6", text: "How thin?", at: at(2) }] }] } });
  write("todo.json", [{ id: "T13", text: "Buy rods", at: at(2), question: "Q1" }, { id: "T20", text: "Sweep the yard", at: at(2) }]);
  write("next.json", [research("T12", "colours for the kite", { from: "T10" })]);
  write("taken.json", [research("T10", "how kites fold", { question: "Q1", finished: { at: at(4), by: "done" } }), research("T11", "how kites fly", { question: "Q2" })]);
  write("unqueued.json", []);
  write("decisions.json", {
    look: [{ id: "L-T11", study: true, title: "How kites fly", link: link("t11-fly"), asked: at(5) }, { id: "L-T20", title: "The yard", link: link("yard"), asked: at(5) }],
    decide: [{ id: "D-Q1string", title: "Which string?", asked: at(5) }], run: [],
  });
  write("decided.md", "- [Kites] L-T10 · 2026-12-26 · How kites fold — Good\n");
  for (const f of ["a-1.png", "both-1.png"]) write(`attachments/${f}`, "x");
  for (const n of ["t10-fold", "t11-fly"]) write(`${n}/index.html`, `<title>${n === "t10-fold" ? "How kites fold" : "How kites fly"}</title>`, previews);
  write(".studies.json", { "t10-fold": { project: "sample", card: "T10", study: true, at: at(4) }, "t11-fly": { project: "sample", card: "T11", study: true, at: at(5) } }, previews);
}
const p = () => projectPaths(root);
type Ideas = { id: string; studies?: object[]; tasks?: string[]; cards: string[] }[];
const ideas = () => (readState(root, { readOnly: true }) as unknown as { ideas: Ideas }).ideas;
const idea = (id: string) => { const i = ideas().find(x => x.id === id); if (!i) throw new Error(`${id} isn't on the board`); return i; };
const listOf = (id: string, study = "") => dropList(p(), idea(id), { study, dir: previews, ideas: ideas() } as never) as unknown as List;
/** Every file under a folder with its text, to show nothing was written. */
const snapshot = (base: string) => execFileSync("find", [base, "-type", "f", "-not", "-path", "*/.git/*", "-exec", "md5sum", "{}", "+"], { encoding: "utf8" }).split("\n").sort().join("\n");

beforeEach(sample);

describe("what a Drop reaches", () => {
  it("an idea: its chat, studies, notes, open items and its own images", () => {
    const l = listOf("Q1");
    expect(l).toMatchObject({ id: "Q1", whole: true, chat: true, tasks: [], turns: ["Q1", "Q2", "Q3"], sides: ["Q4", "Q6"], notes: ["T13"], queued: ["T12"], images: ["a-1.png"], shared: ["both-1.png"] });
    expect(l.studies.map(s => [s.name, s.card]).sort()).toEqual([["T12", "T12"], ["t10-fold", "T10"], ["t11-fly", "T11"]]);
    expect([...l.items].sort()).toEqual(["D-Q1string", "L-T11"]);
  });

  it("one study of a bigger idea: that study alone, naming the ones made from it", () => {
    const l = listOf("Q1", "t10-fold");
    expect(l).toMatchObject({ whole: false, study: "t10-fold", chat: false, turns: [], sides: [], notes: [], queued: [], items: [], cards: ["T10"], images: [] });
    expect(l.studies.map(s => s.name)).toEqual(["t10-fold"]);
    expect(l.under.map(s => s.name)).toEqual(["T12"]);
    expect(listOf("Q1", "t11-fly").items).toEqual(["L-T11"]);
  });

  it("a study that is all the idea has is the idea", () => {
    write("taken.json", [research("T11", "how kites fly")]);
    write("next.json", []);
    expect(listOf("study:t11-fly", "t11-fly")).toMatchObject({ whole: true, chat: false, items: ["L-T11"] });
    // with one more made from it, its own row is still the whole idea, and names both
    write("next.json", [research("T12", "colours", { from: "T11" })]);
    const l = listOf("study:t11-fly", "t11-fly");
    expect(l.whole).toBe(true);
    expect(l.studies.map(s => s.name).sort()).toEqual(["T12", "t11-fly"]);
    // the one made from it is a study of a bigger idea
    expect(listOf("study:t11-fly", "T12")).toMatchObject({ whole: false, queued: ["T12"], items: [] });
  });

  it("says which study is being made", () => {
    expect(listOf("Q1").studies.filter(s => s.making).map(s => s.name)).toEqual([]);
    write("team-status.json", { updated: at(3), people: [{ who: "eng1", branch: "study/t12-colours", now: "T12: colours for the kite", since: at(3) }], done: [] });
    write("next.json", []);
    write("taken.json", [...read("taken.json"), research("T12", "colours for the kite", { from: "T10" })]);
    expect(listOf("Q1").studies.filter(s => s.making).map(s => s.name)).toEqual(["T12"]);
  });

  it("one taken to be started counts as being made before its builder shows; one whose page is up doesn't", () => {
    write("next.json", []);
    write("taken.json", [...read("taken.json").map((t: { finished?: object }) => ({ ...t, finished: undefined })), research("T12", "colours for the kite", { from: "T10" })]);
    expect(listOf("Q1").studies.filter(s => s.making).map(s => s.name)).toEqual(["T12"]);
    start("Q1");
    const before = snapshot(data) + snapshot(previews);
    expect(run()).toBe("failed");
    expect(snapshot(data) + snapshot(previews)).toBe(before);
    expect(entry().failed?.why).toMatch(/nobody is on it yet/);
  });

  it("leaves a page with no record that it's this project's, and one in the project's own folder", () => {
    write(".studies.json", { "t10-fold": { project: "sample", card: "T10", study: true, at: at(4) }, "t11-fly": { project: "other", card: "T11", study: true, at: at(5) } }, previews);
    expect(listOf("Q1").studies.find(s => s.name === "t11-fly")?.stays).toBe("unknown");
    write("docs/wind-study/index.html", "<title>Wind</title>", root);
    forgetScans();
    const own = ideas().find(i => i.id.startsWith("study:sample--"));
    expect(own && (dropList(p(), own, { dir: previews, ideas: ideas() } as never) as unknown as List).studies).toEqual([expect.objectContaining({ stays: "own", page: true })]);
  });

  it("the key moves when a message, answer, note, study, task or open item does, and not otherwise", () => {
    const key = () => listOf("Q1").key, first = key(), seen = [first];
    expect(key()).toBe(first);
    const step = (change: () => void) => { change(); const k = key(); expect(seen).not.toContain(k); seen.push(k); };
    step(() => write("questions.json", [...read("questions.json"), { id: "Q7", followUp: "Q1", text: "More", at: at(6) }]));
    step(() => write("question-answers.json", { ...read("question-answers.json"), Q7: { text: "Yes.", at: at(6) } }));
    step(() => write("todo.json", [...read("todo.json"), { id: "T14", text: "Buy glue", at: at(6), question: "Q1" }]));
    step(() => write("next.json", [...read("next.json"), research("T15", "the tail", { question: "Q1" })]));
    step(() => write("next.json", [...read("next.json"), { id: "T16", text: "Build the kite", category: "feature", at: at(6), question: "Q1" }]));
    step(() => write("decisions.json", { ...read("decisions.json"), decide: [] }));
    write("questions.json", [...read("questions.json"), { id: "Q8", brainstorm: true, text: "Something else", at: at(6) }]);
    expect(key()).toBe(seen.at(-1));
  });

  it("reads only", () => {
    const before = snapshot(dir);
    listOf("Q1"); listOf("Q1", "t10-fold");
    expect(snapshot(dir)).toBe(before);
  });
});

describe("tasks", () => {
  const task = (more = {}) => ({ id: "T16", text: "Build the kite", category: "feature", at: at(3), question: "Q1", ...more });
  it("a queued, taken or landed one is work in the app", () => {
    write("next.json", [task()]);
    expect(listOf("Q1").tasks).toEqual(["T16"]);
    write("next.json", []);
    for (const more of [{}, { finished: { at: at(4), by: "merge" } }, { finished: { at: at(4), by: "done" } }]) {
      write("taken.json", [task(more)]);
      expect(listOf("Q1").tasks).toEqual(["T16"]);
    }
  });
  it("one taken back unbuilt, a note and a study aren't", () => {
    write("unqueued.json", [task({ unqueued: { at: at(4) } })]);
    expect(idea("Q1").cards).toContain("T16");
    expect(listOf("Q1").tasks).toEqual([]);
  });
  it("a build whose page the studies list has is still a build", () => {
    write("taken.json", [task({ id: "T11", finished: { at: at(4), by: "merge" } })]);
    expect(listOf("Q1").tasks).toEqual(["T11"]);
  });
  it("one from a single study refuses that study's Drop, not its neighbour's", () => {
    write("next.json", [task({ question: undefined, from: "T10" })]);
    expect(listOf("Q1", "t10-fold").tasks).toEqual(["T16"]);
    expect(listOf("Q1", "t11-fly").tasks).toEqual([]);
  });
});

describe("paths", () => {
  it("refuses a slash, .., and an id that is neither", () => {
    for (const id of ["../x", "Q1/..", "study:../x", "study:a/b", "study:", "", "Q", "T1/2", undefined]) expect(idProblem(id)).not.toBe("");
    for (const id of ["Q1", "T12", "T12b", "study:t10-fold"]) expect(idProblem(id)).toBe("");
    for (const n of ["..", ".", "a/b", "../a", "/etc", "a/../b", "", "a..b"]) expect(() => ownPath(data, "attachments", n)).toThrow();
    expect(dropList(p(), { id: "../x", cards: [] }).error).toBeTruthy();
    expect(dropList(p(), idea("Q1"), { study: "../t10-fold" }).error).toBeTruthy();
  });
  it("refuses a link, itself or its folder; gives nothing for what isn't there", () => {
    fs.mkdirSync(path.join(dir, "outside"), { recursive: true });
    write("secret.png", "x", path.join(dir, "outside"));
    fs.symlinkSync(path.join(dir, "outside", "secret.png"), path.join(data, "attachments", "link-1.png"));
    fs.symlinkSync(path.join(dir, "outside"), path.join(data, "card-chats"));
    expect(() => ownPath(data, "attachments", "link-1.png")).toThrow("link");
    expect(() => ownPath(data, "card-chats", "secret.png")).toThrow("link");
    expect(ownPath(data, "attachments", "none.png")).toBe("");
    expect(ownPath(data, "attachments", "a-1.png")).toBe(path.join(data, "attachments", "a-1.png"));
  });
});

describe("what refuses a Drop", () => {
  const press = (a: object, designer = true) => apply(root, a as never, { designer });
  const ask = (id: string, study = "") => askDrop(p(), ideas() as never, { id, study }) as unknown as { list: List; error?: string };
  const drop = (id: string, study = "", confirm: unknown = ask(id, study).list?.key) => press({ kind: "idea-drop", id, ...(study ? { study } : {}), confirm });
  const refused = (said: string | RegExp, run: () => string) => {
    press({ kind: "idea-drop", id: "Q1" }); // the first press of any kind numbers a new card
    const before = snapshot(data) + snapshot(previews);
    expect(run()).toMatch(said);
    expect(snapshot(data) + snapshot(previews)).toBe(before);
    expect(dropsOf(p())).toEqual([]);
  };

  it("no confirm, and every way to drop from before it: told to update or reload", () => {
    for (const confirm of [undefined, "", 1, null, {}]) refused(DROP_ASKS, () => press({ kind: "idea-drop", id: "Q1", confirm }));
    for (const designer of [true, false]) {
      for (const a of [{ kind: "idea-park", id: "Q1", how: "no" }, { kind: "idea-verdict", id: "Q1", verdict: "drop", look: "L-T11" }, { kind: "study-drop", name: "t11-fly" }, { kind: "idea-option", id: "Q1", on: "Q2", option: "Drop: no use" }])
        refused(DROP_ASKS, () => press(a, designer));
    }
  });

  it("not the designer's own press, even with the right confirm", () => {
    refused(DROP_ON_BOARD, () => press({ kind: "idea-drop", id: "Q1", confirm: ask("Q1").list.key }, false));
  });

  it.each([
    ["queued", () => write("next.json", [{ id: "T21", text: "Build the kite", question: "Q1", at: at(5) }])],
    ["being built", () => write("taken.json", [{ id: "T21", text: "Build the kite", question: "Q1", at: at(5) }])],
    ...["merge", "done", "sweep"].map(by => [`finished (${by})`, () => write("taken.json", [{ id: "T21", text: "Build the kite", question: "Q1", at: at(5), finished: { at: at(6), by } }])] as [string, () => void]),
  ])("an idea with a task %s", (_how, put) => {
    const { key } = ask("Q1").list;
    put();
    refused(/^Q1 has a task in the works \(T21\), so it can't be dropped: park it, or mark it Done$/, () => drop("Q1", "", key));
    expect(ask("Q1").error).toMatch(/T21/);
  });

  it("a task taken back before any work, and a note in To do, don't", () => {
    write("unqueued.json", [{ id: "T21", text: "Build the kite", question: "Q1", at: at(5) }]);
    expect(ask("Q1").error).toBeUndefined();
  });

  it("a confirm from before something was added: a task, a study, an answer, a message, a note, a question", () => {
    const { key } = ask("Q1").list;
    const add: [string, () => void][] = [
      ["next.json", () => write("next.json", [...read("next.json"), research("T22", "tails", { question: "Q1" })])],
      ["question-answers.json", () => write("question-answers.json", { ...read("question-answers.json"), Q3: { text: "Made.", at: at(6) } })],
      ["questions.json", () => write("questions.json", [...read("questions.json"), { id: "Q7", followUp: "Q1", text: "Wind?", at: at(6) }])],
      ["todo.json", () => write("todo.json", [...read("todo.json"), { id: "T23", text: "Buy glue", at: at(6), question: "Q1" }])],
      ["decisions.json", () => { const q = read("decisions.json"); write("decisions.json", { ...q, decide: [...q.decide, { id: "D-Q1glue", title: "Which glue?", asked: at(6) }] }); }],
    ];
    for (const [file, change] of add) {
      const was = fs.readFileSync(path.join(data, file), "utf8");
      change();
      refused(DROP_CHANGED, () => drop("Q1", "", key));
      write(file, was);
    }
    expect(ask("Q1").list.key).toBe(key);
  });

  it("another idea's confirm, one study's for the whole, an idea or study that isn't there, a path", () => {
    const { key } = ask("Q5").list, one = ask("Q1", "t10-fold").list.key;
    refused(DROP_CHANGED, () => drop("Q1", "", key));
    refused(DROP_CHANGED, () => drop("Q1", "", one));
    refused("no idea Q99 on this board", () => drop("Q99", "", key));
    refused("nope isn't a study on this idea any more", () => drop("Q1", "nope", key));
    for (const id of ["../Q1", "Q1/..", "study:../x", ""]) refused(/isn't an idea|needs an idea/, () => drop(id, "", key));
    for (const study of ["../x", "a/b"]) expect(drop("Q1", study, key)).not.toBe("");
  });

  it("an idea dropped before stays as it is", () => {
    write("ideas.json", { ...read("ideas.json"), Q5: { dropped: { at: at(6) } } });
    refused("Q5 is dropped already", () => drop("Q5", "", "x"));
  });

  it("the right confirm is taken once", () => {
    const { key } = ask("Q1").list;
    expect(drop("Q1", "", key)).toBe("");
    expect(dropsOf(p())).toEqual([]);
    expect(drop("Q1", "", key)).toBe("no idea Q1 on this board");
  });

  it("a knowledge page from it still being saved", () => {
    write("concepts.json", { Q2: { slug: "strings", title: "Strings", at: at(3) } });
    refused(/still being saved/, () => drop("Q1", "", "x"));
    write("concepts.json", { Q2: { slug: "strings", title: "Strings", at: at(3), saved: at(4) } });
    expect(ask("Q1").error).toBeUndefined();
  });
});

describe("the confirm's words", () => {
  const words = (id: string, study = "") => dropWords(listOf(id, study));
  it("name each study with its number, the notes and the open asks", () => {
    const w = words("Q1"), said = w.lines.join(" ");
    expect(w.title).toBe("Drop this idea?");
    for (const x of ["its chat", "“How kites fold” (T10)", "“How kites fly” (T11)", "(T12)", "their pages", "T13", "L-T11", "D-Q1string", "stay on record", "can’t be undone"]) expect(said).toContain(x);
  });
  it("one study alone: that one, and what stays", () => {
    const w = words("Q1", "t10-fold"), said = w.lines.join(" ");
    expect(w.title).toBe("Discard this study?");
    expect(said).toContain("This deletes the study “How kites fold” (T10) and its page.");
    expect(said).toMatch(/\(T12\), made from it, stays on the idea/);
    expect(said).not.toContain("chat");
  });
  it("an idea that is only a chat", () => expect(words("Q5").lines).toEqual(["This deletes its chat.", "Decisions you answered stay on record, and so do the team’s notes on the work: briefs, reports and what members wrote. This can’t be undone."]));
});

/** More of the same idea, in every other file that could hold a word of it. */
function everywhere() {
  const lines = (rel: string, ...xs: object[]) => write(rel, xs.map(x => JSON.stringify(x) + "\n").join(""));
  write("concepts.json", { Q2: { slug: "strings", title: "Strings", saved: at(4) } });
  write("asker-sessions.json", { Q1: { session: "s1", at: at(1) }, Q4: { session: "s4", at: at(1) }, T10: { session: "s10", at: at(1) }, Q5: { session: "s5", at: at(1) } });
  write("idea-summaries.json", { Q1: { summary: "Kites", at: at(2) }, Q5: { summary: "Boats", at: at(2) } });
  lines("asker-asks.jsonl", { at: at(1), kind: "ask", id: "Q2", text: "Which string?" }, { at: at(1), kind: "ask", id: "Q5", text: "Which wax?" });
  lines("asker-tasks.jsonl", { at: at(1), text: "Buy string", thread: "Q1" }, { at: at(1), text: "Buy wax", thread: "Q5" });
  lines("card-chats/T10.jsonl", { at: at(4), from: "you", text: "Does it fold?" });
  lines("card-chats/T20.jsonl", { at: at(4), from: "you", text: "Sweep it" });
  lines("bell.jsonl", { v: 1, at: at(1), kind: "question", id: "Q2", text: "And the string?" }, { v: 1, at: at(1), kind: "answer", id: "L-T10", text: "Good" }, { v: 1, at: at(2), kind: "idea", id: "Q1", text: "Parked Q1 (Kites that fold flat)" }, { v: 1, at: at(2), kind: "study", name: "t11-fly", text: "Publié: t11-fly", url: link("t11-fly") }, { v: 1, at: at(2), kind: "question", id: "Q5", text: "Paper boats" });
  lines("metrics/events.jsonl", { at: at(1), kind: "question", id: "Q1" }, { at: at(1), kind: "question", id: "Q10" });
  write("pm-log.json", [{ at: at(1), text: "Answered Q1 and Q5", kind: "answered" }]);
  write("studies-archived.json", { "t10-fold": at(5), other: at(5) });
  write("studies-outcomes.json", { "t10-fold": { rounds: 1 } });
  write("t10-fold/round-1/index.html", "<title>First</title>", previews);
  write(".t10-fold.old-123/index.html", "<title>Left</title>", previews);
  write("t20-yard/index.html", "<title>Yard</title>", previews);
  write("tasks/T10-kites.md", "# T10: how kites fold, for Q1\n");
  write("tasks/reports/T10.md", "The page is t10-fold.\n");
}
/** The files of the data folder that still say `word`. */
const naming = (word: string) => {
  const out: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (new RegExp(`(?<![A-Za-z0-9])${word}(?![0-9])`).test(fs.readFileSync(f, "utf8"))) out.push(path.relative(data, f)); } };
  walk(data);
  return out.sort();
};
const start = (id: string, study = "") => { const { list, error } = askDrop(p(), ideas() as never, { id, study }) as unknown as { list: never; error?: string }; expect(error).toBeUndefined(); expect(startDrop(p(), list, at(7))).toBe(""); };
const entry = () => (dropsOf(p()) as unknown as { step: string; failed?: { why: string } }[])[0];
const run = (deps: object = {}) => runDrop(p(), entry() as never, deps as never);
/** What is left, but for the record's own number for the Drop. */
const left = () => execFileSync("find", [data, previews, "-type", "f"], { encoding: "utf8" }).split("\n").filter(Boolean).sort().map(f => [path.relative(dir, f), fs.readFileSync(f, "utf8").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "uid").replace(/("at":")[^"]*(","uid":"uid","?[^}]*)?/g, "$1$2")]);

describe("the delete", () => {
  beforeEach(everywhere);
  const KEPT = ["decided.md", "dropped.jsonl", "tasks/T10-kites.md"];

  it("leaves the ledger, the brief, the report and one line of record", () => {
    start("Q1");
    expect(run()).toBe("done");
    expect(dropsOf(p())).toEqual([]);
    expect(naming("Q1")).toEqual(["dropped.jsonl", "tasks/T10-kites.md"]);
    expect(naming("t10-fold")).toEqual(["dropped.jsonl", "tasks/reports/T10.md"]);
    expect(naming("t11-fly")).toEqual(["dropped.jsonl"]);
    for (const w of ["Kites that fold flat", "thin rods", "How thin", "Buy rods", "Buy string"]) expect(naming(w)).toEqual([]);
    const lines = fs.readFileSync(path.join(data, "dropped.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({ at: at(7), id: "Q1", by: "designer" });
    expect(lines[0]).not.toMatch(/fold flat|How kites/i);
    expect(KEPT.every(f => fs.existsSync(path.join(data, f)))).toBe(true);
    expect(fs.readdirSync(previews).sort()).toEqual([".studies.json", "t20-yard"]);
    expect(read(".studies.json", previews)).toEqual({});
    expect(ideas().map(i => i.id)).toEqual(["Q5", "T20"]);
  });

  it("leaves everything else as it was: another idea, a shared picture, other cards, other lines", () => {
    start("Q1"); run();
    expect(read("questions.json").map((q: { id: string }) => q.id)).toEqual(["Q5"]);
    expect(Object.keys(read("question-answers.json"))).toEqual(["Q5"]);
    expect(fs.readdirSync(path.join(data, "attachments"))).toEqual(["both-1.png"]);
    expect(read("todo.json").map((t: { id: string }) => t.id)).toEqual(["T20"]);
    expect(read("decisions.json")).toMatchObject({ look: [{ id: "L-T20" }], decide: [] });
    expect(fs.readdirSync(path.join(data, "card-chats"))).toEqual(["T20.jsonl"]);
    expect(Object.keys(read("asker-sessions.json"))).toEqual(["Q5"]);
    expect(Object.keys(read("idea-summaries.json"))).toEqual(["Q5"]);
    expect(fs.readFileSync(path.join(data, "asker-tasks.jsonl"), "utf8")).toBe(JSON.stringify({ at: at(1), text: "Buy wax", thread: "Q5" }) + "\n");
    expect(read("studies-archived.json")).toEqual({ other: at(5) });
    expect(read("pm-log.json")[0].text).toBe("Answered -- and Q5");
    expect(fs.readFileSync(path.join(data, "metrics/events.jsonl"), "utf8")).toContain('"Q10"');
  });

  it("an attachment two ideas share goes with the last of them", () => {
    start("Q1"); run();
    start("Q5"); run();
    expect(fs.readdirSync(path.join(data, "attachments"))).toEqual([]);
  });

  it("rings the PM once, with codes and no title, and keeps every other line's place in the bell", () => {
    const f = path.join(data, "bell.jsonl"), before = fs.statSync(f).size;
    start("Q1"); run();
    const text = fs.readFileSync(f, "utf8"), rung = Buffer.from(text).subarray(before).toString("utf8");
    const said = rung.trim().split("\n").map(l => JSON.parse(l)).filter(l => l.kind === "idea");
    expect(said).toHaveLength(1);
    expect(said[0].text).toMatch(/dropped an idea for good\. Out of Queued: T12\..*T11, T10, T12.*L-T11, 1 more of its own/);
    expect(said[0].text).not.toMatch(/Q1|kite/i);
    const old = Buffer.from(text).subarray(0, before).toString("utf8").trimEnd().split("\n").map(l => JSON.parse(l));
    expect(old.map(l => l.id ?? "")).toEqual(["", "L-T10", "", "", "Q5"]);
  });

  it("stopped after any step and run again, it ends the same", () => {
    start("Q1"); run();
    const whole = left();
    for (const step of ["stop", "record", "answers", "board", "words", "folder", "pages"]) {
      sample(); everywhere();
      start("Q1");
      expect(() => run({ after: (s: string) => { if (s === step) throw new Error("killed"); } })).toThrow("killed");
      expect(dropsOf(p())).toHaveLength(1);
      expect(run()).toBe("done");
      expect(left(), step).toEqual(whole);
    }
  });

  it("each step run a second time, its end not kept, ends the same", () => {
    start("Q1"); run();
    const whole = left();
    for (const step of ["record", "answers", "board", "words", "folder", "pages"]) {
      sample(); everywhere();
      start("Q1");
      const f = path.join(stateFor("sample"), "drops.json");
      let kept = "";
      expect(() => run({ after: (s: string) => { if (s === step) throw new Error("killed"); kept = fs.readFileSync(f, "utf8"); } })).toThrow("killed");
      fs.writeFileSync(f, kept); // as it was before that step
      expect(entry().step).toBe(step);
      expect(run()).toBe("done");
      expect(left(), step).toEqual(whole);
    }
  });

  it("one study: that study alone; the one made from it goes on the idea", () => {
    write("ideas.json", { Q1: { ...read("ideas.json").Q1, kept: [{ on: "Q1", line: "thin rods" }], verdict: { how: "refine", at: at(5), study: "t10-fold", cards: ["T10"], words: "Fold it twice", before: {} } } });
    start("Q1", "t10-fold");
    expect(run()).toBe("done");
    expect(fs.readdirSync(previews).sort()).toEqual([".studies.json", "t11-fly", "t20-yard"]);
    expect(naming("t10-fold")).toEqual(["dropped.jsonl", "tasks/reports/T10.md"]);
    expect(naming("Fold it twice")).toEqual([]);
    expect(read("ideas.json").Q1).toMatchObject({ kept: [{ line: "thin rods" }], sides: [{ id: "Q4" }] });
    expect(read("questions.json")).toHaveLength(4);
    expect(read("next.json")).toEqual([expect.objectContaining({ id: "T12", question: "Q1" })]);
    expect(read("next.json")[0].from).toBeUndefined();
    expect(idea("Q1").studies?.map(s => (s as { card: string }).card).sort()).toEqual(["T11", "T12"]);
    expect(droppedAs(data, "Q1")).toBeNull();
    expect(droppedAs(data, "study:t10-fold")).toMatchObject({ alone: true });
  });

  it("a study in the project's own folder keeps its file and leaves the lists", () => {
    write("docs/wind-study/index.html", "<title>Wind</title>", root);
    forgetScans();
    const id = ideas().find(i => i.id.startsWith("study:sample--"))!.id;
    start(id); expect(run()).toBe("done");
    forgetScans();
    expect(fs.existsSync(path.join(root, "docs/wind-study/index.html"))).toBe(true);
    expect(ideas().some(i => i.id === id)).toBe(false);
  });

  it("a link where one of its files should be: refused before anything goes", () => {
    write("kept.html", "x", path.join(dir, "outside"));
    fs.rmSync(path.join(data, "card-chats/T10.jsonl"));
    fs.symlinkSync(path.join(dir, "outside/kept.html"), path.join(data, "card-chats/T10.jsonl"));
    start("Q1");
    const before = snapshot(data) + snapshot(previews);
    expect(run()).toBe("failed");
    expect(entry().failed?.why).toMatch(/link/);
    expect(snapshot(data) + snapshot(previews)).toBe(before);
  });

  it("an answer being written is cancelled, by its own process only", () => {
    const asker = path.join(stateFor("sample"), "asker"), job = (name: string, j: object) => { fs.mkdirSync(asker, { recursive: true }); fs.writeFileSync(path.join(asker, name), JSON.stringify({ project: p().project, ...j })); };
    job("Q2-100.json", { id: "Q2", thread: "Q1", pid: 4001, start: "77" });
    job("Q4-101.json", { id: "Q4", thread: "Q4", side: "Q1", pid: 4002, start: "88" }); // that number is another process now
    job("Q5-102.json", { id: "Q5", thread: "Q5", pid: 4003, start: "99" });
    const killed: number[] = [];
    start("Q1"); run({ kill: (pid: number) => killed.push(pid), start: (pid: number) => (pid === 4001 ? "77" : pid === 4003 ? "99" : "other") });
    expect(killed).toEqual([4001]);
    expect(fs.readdirSync(asker).filter(f => f.endsWith(".json"))).toEqual(["Q5-102.json"]);
  });
});

describe("a study being made", () => {
  const making = () => {
    write("team-status.json", { updated: at(3), people: [{ who: "eng1", branch: "study/t12-colours", now: "T12: colours for the kite", since: at(3) }], done: [] });
    write("next.json", []);
    write("taken.json", [...read("taken.json"), research("T12", "colours for the kite", { from: "T10" })]);
  };
  const on = (state: string, more = {}) => () => ({ member: "eng1", branch: "study/t12-colours", state, onCard: true, reviewing: false, price: null, held: 0, ...more });
  const T = Date.parse(at(7));
  let before = "";
  beforeEach(() => { making(); start("Q1"); before = snapshot(data) + snapshot(previews); });
  const untouched = () => expect(snapshot(data) + snapshot(previews)).toBe(before);

  it("is told to stop once, and nothing goes until it has", () => {
    const said: string[][] = [], reply = (args: string[]) => { said.push(args); return { ok: true, out: "" }; };
    expect(run({ now: T, memberState: on("working"), reply })).toBe("waiting"); untouched();
    expect(run({ now: T + 60_000, memberState: on("working"), reply })).toBe("waiting"); untouched();
    expect(said).toHaveLength(1);
    expect(said[0].slice(0, 2)).toEqual(["--stop", "eng1"]);
    expect(said[0].join(" ")).not.toMatch(/Q1|kite/i);
    expect(run({ now: T + 70_000, memberState: on("idle"), reply })).toBe("done");
    expect(ideas().map(i => i.id)).toEqual(["Q5", "T20"]);
  });
  it("idle just after the stop hasn't read it yet", () => {
    const reply = () => ({ ok: true, out: "" });
    expect(run({ now: T, memberState: on("idle"), reply })).toBe("waiting");
    expect(run({ now: T + 1000, memberState: on("idle"), reply })).toBe("waiting"); untouched();
    expect(run({ now: T + 6000, memberState: on("idle"), reply })).toBe("done");
  });
  it.each([
    ["the stop doesn't reach it", { memberState: on("working"), reply: () => ({ ok: false, out: "no session" }) }, /couldn't be stopped.*no session/],
    ["nobody is on it yet", { memberState: () => ({ member: null, state: "none", onCard: false }) }, /nobody is on it yet/],
    ["its builder is on something else", { memberState: on("working", { onCard: false }) }, /can't tell what eng1 is on/],
  ])("%s: nothing is deleted, and it says why", (_how, deps, why) => {
    expect(run({ now: T, ...deps })).toBe("failed"); untouched();
    expect(entry().failed?.why).toMatch(why);
    expect(askDrop(p(), ideas() as never, { id: "Q1" }).error).toBeUndefined(); // and it can be asked again
  });
  it("never stops within ten minutes: nothing is deleted", () => {
    const deps = { memberState: on("working"), reply: () => ({ ok: true, out: "" }) };
    run({ now: T, ...deps });
    expect(run({ now: T + 11 * 60_000, ...deps })).toBe("failed"); untouched();
  });
  it("a task or message added while it stops: nothing is deleted", () => {
    const reply = () => ({ ok: true, out: "" });
    run({ now: T, memberState: on("working"), reply });
    write("next.json", [{ id: "T21", text: "Build the kite", question: "Q1", at: at(7) }]);
    before = snapshot(data) + snapshot(previews);
    expect(run({ now: T + 60_000, memberState: on("idle"), reply })).toBe("failed"); untouched();
    expect(entry().failed?.why).toMatch(/T21/);
  });
  it("the board goes on with it: a stop that ended, and a step that failed, tried again a while later", () => {
    const reply = () => ({ ok: true, out: "" }), quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(sweepDrops(p(), { now: T, memberState: on("working"), reply } as never)).toEqual({ waiting: true }); untouched();
    const after = (s: string) => { if (s === "board") throw new Error("a file in use"); };
    expect(sweepDrops(p(), { now: T + 60_000, memberState: on("idle"), reply, after } as never)).toEqual({ waiting: true });
    expect(entry()).toMatchObject({ step: "words" });
    expect(sweepDrops(p(), { now: T + 61_000 } as never)).toEqual({ waiting: true });
    expect(dropsOf(p())).toHaveLength(1);
    expect(sweepDrops(p(), { now: T + 100_000 } as never)).toEqual({ waiting: false });
    expect(dropsOf(p())).toEqual([]);
    expect(ideas().map(i => i.id)).toEqual(["Q5", "T20"]);
    quiet.mockRestore();
  });
  it("takes nothing more while it stops", () => {
    run({ now: T, memberState: on("working"), reply: () => ({ ok: true, out: "" }) });
    for (const a of [{ kind: "question", followUp: "Q1", text: "And?" }, { kind: "question", followUp: "Q2", text: "And?" }, { kind: "idea-park", id: "Q1", how: "later" }, { kind: "question", makeTask: "Q1" },
      { kind: "study-go", name: "t11-fly" }, { kind: "card-chat", id: "T11", text: "And wind?" }, { kind: "card-note", id: "T10", text: "And rain?" }, { kind: "study-needs-work", name: "t11-fly", text: "Redo it" }, { kind: "answer", id: "L-T11", text: "Good" }, { kind: "answers", answers: [{ id: "L-T20", text: "Good" }, { id: "D-Q1string", text: "Cotton" }] }])
      expect(apply(root, a as never, { designer: true })).toBe("Q1 is being dropped: nothing more goes on it");
    untouched();
  });
});

describe("one study's Drop and what else is on the idea", () => {
  const task = { id: "T40", text: "Cut the sails", at: at(3), question: "Q1" };
  it.each([
    ["a Park given on it still holds, and keeps the task it took out of Queued", { parked: { at: at(5) }, cards: [task], verdict: { how: "park", study: "t11-fly", at: at(5), cards: ["T40"], moved: [task], before: {} } }, { parked: { at: at(5) }, cards: [task] }],
    ["a Proceed on it over a Park doesn't bring that Park back", { verdict: { how: "proceed", study: "t11-fly", at: at(5), cards: [], returned: ["T40"], before: { parked: { at: at(3) }, cards: [task] } } }, undefined],
    ["another study's Proceed under it stays", { verdict: { how: "refine", study: "t11-fly", at: at(5), cards: [], before: { verdict: { how: "proceed", study: "t10-fold", at: at(4), cards: [], before: {} } } } }, { verdict: { how: "proceed", study: "t10-fold", at: at(4), cards: [], before: {} } }],
  ])("%s", (_what, mark, left) => {
    write("taken.json", read("taken.json").map((t: { id: string }) => (t.id === "T11" ? { ...t, finished: { at: at(5), by: "done" } } : t)));
    write("ideas.json", { Q1: mark });
    start("Q1", "t11-fly"); expect(run()).toBe("done");
    expect(read("ideas.json").Q1).toEqual(left);
  });
  it("the PM's line of a study sent back goes whole, with its title and the words; another's stays", () => {
    const sent = (name: string) => ({ kind: "study", name, title: `About ${name}`, text: "Make the tail longer", url: link(name), round: 2 });
    write("bell.jsonl", ""); fs.writeFileSync(path.join(data, "bell.jsonl"), [sent("t10-fold"), sent("t20-yard")].map(b => JSON.stringify(b) + "\n").join(""));
    start("Q1", "t10-fold"); expect(run()).toBe("done");
    const lines = fs.readFileSync(path.join(data, "bell.jsonl"), "utf8").trim().split("\n").map(b => JSON.parse(b));
    expect(lines.slice(0, 2)).toEqual([{}, sent("t20-yard")]);
    expect(naming("About t10-fold")).toEqual([]);
  });
  it("its page's name goes from the lines kept, no key or kind and no other page with it", () => {
    const line = (o: object) => JSON.stringify(o) + "\n", f = path.join(data, "bell.jsonl"), at_ = (names: string[], o: object) => { fs.writeFileSync(f, line(o)); blank(f, { ids: ["Q1"], names }); return JSON.parse(fs.readFileSync(f, "utf8")); };
    expect(at_(["t1-kite"], { kind: "study", name: "t1-kite", text: "t1-kite, t1-kite-v2, my-t1-kite and /preview/t1-kite/. Q1-S, Q12" })).toEqual({ kind: "study", name: "-------", text: "-------, t1-kite-v2, my-t1-kite and /preview/-------/. ---S, Q12" });
    expect(at_(["idea"], { kind: "idea", name: "idea", text: "an idea at /preview/idea/ (study:idea)" })).toEqual({ kind: "idea", name: "----", text: "an idea at /preview/----/ (study:----)" });
    expect(at_(["text"], { text: "http://localhost:4790/text/ and http://localhost:4790/a/text/", url: "https://x.example/text/" })).toEqual({ text: "http://localhost:4790/----/ and http://localhost:4790/a/text/", url: "https://x.example/text/" });
    expect(at_(["docs", "t1-kite"], { text: "https://x.example/docs/a https://x.example/t1-kite/ http://localhost:4790/t1-kite/ http://pc.example:4777/?idea=study%3At1-kite and Q1 https://x.example/Q1" })).toEqual({ text: "https://x.example/docs/a https://x.example/t1-kite/ http://localhost:4790/-------/ http://pc.example:4777/?idea=study%3A------- and -- https://x.example/--" });
    expect(at_(["study-go"], { kind: "study-go", "study-go": 1, name: "study-go" })).toEqual({ kind: "study-go", "study-go": 1, name: "--------" });
  });
});

describe("a study its chat's own records say it made", () => {
  /** T10 and T11 tied to Q1 by its questions alone; with no note, no side thread and nothing in Queued. */
  const made = (first: object, turn: object = {}) => {
    write("questions.json", [{ id: "Q1", brainstorm: true, text: "Kites", at: at(1), ...first }, { id: "Q2", makeStudy: "Q1", text: "Make a study", at: at(5), study: "T11", ...turn }, { id: "Q5", brainstorm: true, text: "Boats", at: at(2) }]);
    write("ideas.json", {}); write("todo.json", []); write("next.json", []);
    write("taken.json", read("taken.json").map((t: object) => ({ ...t, question: undefined, finished: { at: at(5), by: "done" } })));
    write("decisions.json", { look: [], decide: [], run: [] });
  };
  it.each([
    ["study", { study: "T11", studies: ["T10"] }],
    ["studies", { studies: ["T10", "T11"] }],
  ])("%s: dropped one after the other, and the second is the idea", (_field, first) => {
    made(first);
    expect(idea("Q1").studies?.map(s => (s as { name: string }).name).sort()).toEqual(["t10-fold", "t11-fly"]);
    start("Q1", "t11-fly"); expect(run()).toBe("done");
    expect(naming("T11").filter(f => !["dropped.jsonl", "bell.jsonl"].includes(f))).toEqual([]);
    expect(read("questions.json")[0].studies).toEqual(["T10"]);
    expect(idea("Q1").cards).toEqual(["T10"]);
    expect(idea("Q1").studies).toHaveLength(1);
    // the last of them: the confirm says the idea goes with it, and it does
    const l = listOf("Q1", "t10-fold");
    expect(l).toMatchObject({ whole: true, chat: true, turns: ["Q1", "Q2"] });
    expect(dropWords(l as never).lines.join(" ")).toContain("This study is all the idea has, so the idea goes with it.");
    start("Q1", "t10-fold"); expect(run()).toBe("done");
    expect(ideas().map(i => i.id)).toEqual(["Q5"]);
    expect(read("questions.json").map((q: { id: string }) => q.id)).toEqual(["Q5"]);
  });
  it("one that was being made leaves no task in the works, and nothing still being written", () => {
    made({ study: "T11", studies: ["T10"] });
    write("taken.json", read("taken.json").map((t: { id: string }) => (t.id === "T11" ? { ...t, finished: undefined } : t)));
    fs.rmSync(path.join(previews, "t11-fly"), { recursive: true }); write(".studies.json", { "t10-fold": { project: "sample", card: "T10", study: true, at: at(4) } }, previews);
    write("team-status.json", { updated: at(3), people: [{ who: "eng1", branch: "study/t11-fly", now: "T11: how kites fly", since: at(3) }], done: [] });
    expect(listOf("Q1", "T11").studies).toEqual([expect.objectContaining({ card: "T11", making: true })]);
    start("Q1", "T11");
    expect(run({ memberState: () => ({ member: "eng1", state: "exited", onCard: true }) })).toBe("done");
    expect(idea("Q1").cards).toEqual(["T10"]);
    expect(idea("Q1").tasks ?? []).toEqual([]);
    expect(idea("Q1").studies?.map(s => (s as { name: string }).name)).toEqual(["t10-fold"]);
    expect(read("questions.json")[1]).toMatchObject({ id: "Q2", dismissed: at(7) });
    expect((readState(root, { readOnly: true }) as unknown as { questions: { id: string; writingStudy?: string }[] }).questions.find(q => q.id === "Q1")!.writingStudy).toBeUndefined();
    expect(listOf("Q1", "t10-fold").whole).toBe(true);
  });
  it("a question only that Make had archived isn't Done by it any more", () => {
    made({ brainstorm: undefined, study: "T11", studies: ["T10"], archived: at(5) });
    start("Q1", "t11-fly"); expect(run()).toBe("done");
    expect(read("questions.json")[0].archived).toBeUndefined();
    expect(read("questions.json")[0].read).toBe(at(7)); // acted on once, so its answer isn't back in For you (T1048)
    expect((idea("Q1") as unknown as { state: string }).state).not.toBe("done");
  });
  it("a Brainstorm the designer archived stays archived", () => {
    made({ study: "T11", studies: ["T10"] });
    const l = listOf("Q1", "t11-fly");
    made({ study: "T11", studies: ["T10"], archived: at(5) });
    expect(startDrop(p(), l as never, at(7))).toBe(""); expect(run()).toBe("done");
    expect(read("questions.json")[0]).toMatchObject({ studies: ["T10"], archived: at(5) });
    expect(read("questions.json")[0].study).toBeUndefined();
  });
});

describe("the words the board numbers a Queued line by", () => {
  const text = (id: string) => (["todo.json", "next.json", "taken.json"].flatMap(f => read(f)) as { id: string; text: string }[]).find(t => t.id === id)!.text;
  const numbered = () => read("board-ids.json").queued;
  it("go with the cards, and their pictures with them; another's stay, and no number is given again", () => {
    write("taken.json", read("taken.json").map((t: { id: string; text: string }) => (t.id === "T10" ? { ...t, text: `${t.text} attachments/fold-1.png` } : t))); write("attachments/fold-1.png", "x");
    const [t10, t11, t12, t20] = ["T10", "T11", "T12", "T20"].map(text);
    write("board-ids.json", { last: { Q: 24, T: 30, F: 0 }, queued: { [t10]: "Q21", [t11]: "Q22", [t12]: "Q23", [t20]: "Q24" }, done: { "How kites fold is on the board": "F1" } });
    expect(listOf("Q1").images).toContain("fold-1.png");
    start("Q1", "t10-fold"); expect(run()).toBe("done");
    expect(Object.values(numbered())).toEqual(["Q22", "Q23", "Q24"]);
    expect(fs.existsSync(path.join(data, "attachments/fold-1.png"))).toBe(false);
    start("Q1"); expect(run({ memberState: () => null })).toBe("done");
    expect(numbered()).toEqual({ [t20]: "Q24" });
    expect(read("board-ids.json")).toMatchObject({ last: { Q: 24, T: 30 }, done: { "How kites fold is on the board": "F1" } });
  });
  it("stay while another card or a person's next line has the same ones", () => {
    const t10 = text("T10");
    write("todo.json", [...read("todo.json"), { id: "T21", text: t10, at: at(2) }]);
    write("board-ids.json", { last: { Q: 21, T: 30, F: 0 }, queued: { [t10]: "Q21" }, done: {} });
    start("Q1"); expect(run({ memberState: () => null })).toBe("done");
    expect(numbered()).toEqual({ [t10]: "Q21" });
  });
});

describe("tasks its Park took out of Queued", () => {
  const task = { id: "T40", text: "Cut the sails ![](attachments/sail-1.png)", at: at(3), question: "Q1" };
  /** Parked with T40 queued, then gone on with by `press`. */
  const back = (press: object) => {
    write("next.json", [task]); write("attachments/sail-1.png", "x");
    write("card-chats/T40.jsonl", JSON.stringify({ at: at(3), from: "you", text: "How big? attachments/talk-1.png" }) + "\n"); write("attachments/talk-1.png", "x");
    expect(apply(root, { kind: "idea-park", id: "Q1", how: "later" } as never, { designer: true })).toBe("");
    expect(read("next.json")).toEqual([]);
    expect(apply(root, press as never, { designer: true })).toBe("");
  };
  /** Picked up: the task is offered back, not queued. */
  const offered = () => {
    back({ kind: "idea-pickup", id: "Q1" });
    expect(read("next.json")).toEqual([]);
    expect(read("ideas.json").Q1.cards.map((c: { id: string }) => c.id)).toEqual(["T40"]);
  };
  it("go with it as the confirm says: card, card chat, pictures, and a link that says so", () => {
    offered();
    const l = listOf("Q1");
    expect(l).toMatchObject({ aside: ["T40"], tasks: [] });
    expect(l.images).toEqual(expect.arrayContaining(["sail-1.png", "talk-1.png"]));
    expect(dropWords(l as never).lines.join(" ")).toContain("A task its Park took out of Queued goes too (T40).");
    start("Q1"); expect(run()).toBe("done");
    for (const f of ["card-chats/T40.jsonl", "attachments/sail-1.png", "attachments/talk-1.png"]) expect(fs.existsSync(path.join(data, f)), f).toBe(false);
    expect(droppedAs(data, "T40")).toMatchObject({ id: "Q1" });
    expect(naming("Cut the sails")).toEqual([]);
    expect(fs.readFileSync(path.join(data, "bell.jsonl"), "utf8")).toContain("Put aside when it was parked, now deleted: T40.");
  });
  it("one back in Queued by writing in the idea is work in the app, and refuses it", () => {
    back({ kind: "question", followUp: "Q1", text: "And the tail?" });
    expect(read("next.json").map((c: { id: string }) => c.id)).toEqual(["T40"]);
    expect((askDrop(p(), ideas() as never, { id: "Q1" }) as { error?: string }).error).toContain("T40");
  });
  it("takes no message while the Drop waits for a study to stop", () => {
    offered(); start("Q1");
    for (const kind of ["card-chat", "card-note"]) expect(apply(root, { kind, id: "T40", text: "And wind?" } as never, { designer: true }), kind).toBe("Q1 is being dropped: nothing more goes on it");
  });
});

describe("an open ask only its title ties to the idea", () => {
  it("stays, and the confirm says so", () => {
    const q = read("decisions.json");
    write("decisions.json", { ...q, decide: [...q.decide, { id: "D-paint", title: "T11: which paint?", asked: at(6) }] });
    const l = listOf("Q1") as unknown as List & { asks: { id: string }[] };
    expect(l.items).not.toContain("D-paint");
    expect(l.asks).toEqual([{ id: "D-paint", title: "T11: which paint?" }]);
    expect(dropWords(l as never).lines.join(" ")).toContain("“T11: which paint?” (D-paint) names it and stays in For you.");
    start("Q1"); expect(run()).toBe("done");
    expect(read("decisions.json").decide.map((d: { id: string }) => d.id)).toEqual(["D-paint"]);
    expect(listOf("Q5") as unknown as { asks: object[] }).toMatchObject({ asks: [] });
  });
  it("a look at another site whose address spells a study's name isn't its", () => {
    const q = read("decisions.json");
    write("decisions.json", { ...q, look: [...q.look, { id: "L-shop", title: "The shop", link: "https://x.example/t11-fly/", asked: at(6) }] });
    expect(listOf("Q1").items).not.toContain("L-shop");
  });
});

describe("one card two studies came from", () => {
  /** T14's two pages, each an idea of its own, with a card chat and a look at each. */
  const two = () => {
    write("taken.json", [...read("taken.json"), research("T14", "how boats float", { finished: { at: at(4), by: "done" } })]);
    write(".studies.json", { ...JSON.parse(fs.readFileSync(path.join(previews, ".studies.json"), "utf8")), "t14-hull": { project: "sample", card: "T14", study: true, at: at(4) }, "t14-sail": { project: "sample", card: "T14", study: true, at: at(5) } }, previews);
    for (const n of ["t14-hull", "t14-sail"]) write(`${n}/index.html`, `<title>${n}</title>`, previews);
    write("card-chats/T14.jsonl", JSON.stringify({ at: at(4), text: "See attachments/a-9.png" }) + "\n"); write("attachments/a-9.png", "x");
    const q = read("decisions.json");
    write("decisions.json", { ...q, look: [...q.look, ...["t14-hull", "t14-sail"].map(n => ({ id: `L-T14${n.slice(3)}`, study: true, title: n, link: link(n), asked: at(5) }))] });
  };
  it("the card, its chat and the other's look stay until the last one goes", () => {
    two();
    expect(listOf("study:t14-hull")).toMatchObject({ cards: [], kept: ["T14"], items: ["L-T14-hull"], images: [] });
    expect(dropWords(listOf("study:t14-hull") as never).lines.join(" ")).toMatch(/T14 and its card chat stay: another study came from it too/);
    start("study:t14-hull"); expect(run()).toBe("done");
    expect(fs.existsSync(path.join(previews, "t14-hull"))).toBe(false);
    expect(fs.existsSync(path.join(previews, "t14-sail/index.html"))).toBe(true);
    expect(read("taken.json").some((t: { id: string }) => t.id === "T14")).toBe(true);
    for (const f of ["card-chats/T14.jsonl", "attachments/a-9.png"]) expect(fs.existsSync(path.join(data, f))).toBe(true);
    expect(read("decisions.json").look.map((l: { id: string }) => l.id)).toEqual(["L-T11", "L-T20", "L-T14-sail"]);
    expect(ideas().map(i => i.id)).toContain("study:t14-sail");
    // the last of them takes the card with it
    expect(listOf("study:t14-sail")).toMatchObject({ cards: ["T14"], kept: [], items: ["L-T14-sail"], images: ["a-9.png"] });
    start("study:t14-sail"); expect(run()).toBe("done");
    expect(read("taken.json").some((t: { id: string }) => t.id === "T14")).toBe(false);
    for (const f of ["card-chats/T14.jsonl", "attachments/a-9.png"]) expect(fs.existsSync(path.join(data, f))).toBe(false);
  });
});

describe("what comes after a Drop", () => {
  beforeEach(everywhere);
  type Call = () => Promise<object>;
  /** `id` is dropped while the model is writing; what comes back is `text`. */
  const during = (id: string, text: string, study = ""): Call => async () => { start(id, study); expect(run()).toBe("done"); return { ok: true, text, session: "late", cost: 0.01 }; };
  const deps = (call: Call) => ({ call, sleep: async () => {}, now: () => at(8) }) as never;

  it.each([
    ["an answer in the chat", { id: "Q2", thread: "Q1", text: "And the string?", followUp: "Q1" }],
    ["an answer in a side thread", { id: "Q6", thread: "Q4", side: "Q1", text: "How thin?" }],
    ["a brainstorm's first answer", { id: "Q1", thread: "Q1", text: "Kites", brainstorm: true }],
    ["the host's reply on its study card", { id: "T10", thread: "T10", card: "T10", text: "Does it fold?" }],
  ])("%s that ends after it writes nothing back", async (_what, job) => {
    await answer(p(), { project: p().project, ...job } as never, deps(during("Q1", "Kites fold.\nMake a task: Fold the kite\nAsk the PM: which kite?\n- [ ] Fold")));
    expect(naming("Q1").filter(f => !/^(decided\.md|dropped\.jsonl|tasks\/)/.test(f))).toEqual([]);
    for (const word of ["Q2", "Q4", "Q6"]) expect(naming(word)).toEqual(["dropped.jsonl"]);
    expect(naming("late")).toEqual([]);
    expect(fs.existsSync(path.join(data, "card-chats/T10.jsonl"))).toBe(false);
    expect(naming("Fold the kite")).toEqual([]);
  });

  it("nor does a review, a summary, a card's chat line or a side thread moved to a chat of its own", async () => {
    await review(p(), { id: "Q2-R1", thread: "Q1", text: "Review it", cap: 1 } as never, deps(during("Q1", "Reviewed late")));
    await summarize(p(), { id: "Q1-S", thread: "Q1", kind: "summary", last: at(2) } as never, deps(async () => ({ ok: true, text: "{}", cost: 0 })));
    appendLine(p(), "T10", { at: at(8), from: "host", text: "Late" } as never);
    write("asker-sessions.json", { ...read("asker-sessions.json"), Q5: { session: "s5", at: at(1) } });
    expect(rekeySession(p(), "Q5", "Q1")).toBe(false);
    for (const word of ["Q1", "Q2"]) expect(naming(word).filter(f => !/^(decided\.md|dropped\.jsonl|tasks\/)/.test(f))).toEqual([]);
    expect(naming("Late")).toEqual([]);
  });

  it("a study dropped alone: its card's reply is thrown away, the idea's own answer isn't", async () => {
    await answer(p(), { project: p().project, id: "T10", thread: "T10", card: "T10", text: "Does it fold?" } as never, deps(during("Q1", "Late", "t10-fold")));
    expect(fs.existsSync(path.join(data, "card-chats/T10.jsonl"))).toBe(false);
    write("question-answers.json", { Q1: { text: "Use thin rods.", at: at(1) } });
    await answer(p(), { project: p().project, id: "Q2", thread: "Q1", text: "And the string?", followUp: "Q1" } as never, deps(async () => ({ ok: true, text: "Cotton.", session: "s9", cost: 0 })));
    expect(read("question-answers.json").Q2.text).toBe("Cotton.");
  });

  it("another tab's message on a dropped study's card is refused, and a turn that ends writes nothing", () => {
    write("card-chats/T10.jsonl", JSON.stringify({ at: at(4), from: "you", text: "Does it fold?" }) + "\n");
    start("Q1", "t10-fold"); expect(run()).toBe("done");
    expect(send(p(), "T10", { at: at(8), from: "you", text: "Hello?" } as never)).toEqual({ error: "T10 was dropped, so it takes no messages" });
    expect(settle(p(), "T10", {}, at(8))).toBe(false);
    updateLines(p(), "T10", ((l: object) => l) as never);
    expect(sendNote(p(), "T10", "Fold it", { state: { member: null, state: "none" } } as never)).not.toBe("");
    expect(fs.existsSync(path.join(data, "card-chats/T10.jsonl"))).toBe(false);
    // even with a line there already, as a write that raced the Drop would leave
    write("card-chats/T10.jsonl", JSON.stringify({ at: at(4), from: "you", text: "Late" }) + "\n");
    expect(settle(p(), "T10", {}, at(8))).toBe(false);
    expect(thread(p(), "T10")).toHaveLength(1);
    // another card's goes on
    expect(send(p(), "T20", { at: at(8), from: "you", text: "Sweep where?" } as never)).toHaveProperty("before");
  });

  it("its page isn't published again, by its card or its name; another's is", () => {
    write("page/index.html", "<title>Again</title>", dir);
    start("Q1"); run();
    const publish = (...args: string[]) => spawnSync("node", [path.resolve(__dirname, "../core/previews.mjs"), "publish", args[0], path.join(dir, "page"), ...args.slice(1)], { cwd: root, encoding: "utf8", env: { ...process.env, RINGMASTER_PROJECT: root } });
    write("tasks/T20-yard.md", "# T20: the yard\n");
    const again = [publish("t10-fold-two", "--card", "T10", "--study"), publish("t10-fold")];
    for (const r of again) { expect(r.stderr).toMatch(/the designer dropped .*: nothing more is published (for|at) it/); expect(r.status).toBe(1); }
    expect(fs.readdirSync(previews).filter(f => f.includes("t10"))).toEqual([]);
    expect(publish("t20-again", "--card", "T20").status).toBe(0);
  });

  it("its page's address says it was dropped, or that the study alone was; one that never was says not found", async () => {
    start("Q1", "t11-fly"); run();
    start("Q1"); run();
    const srv = await startPreviews({ dir: previews, port: 0 });
    try {
      const get = async (name: string) => { const r = await fetch(`http://127.0.0.1:${srv.port}/${name}/`); return [r.status, await r.text()]; };
      expect(await get("t10-fold")).toEqual([404, droppedSaid(false)]);
      expect(await get("t11-fly")).toEqual([404, "This study was dropped"]);
      expect(await get("t99-none")).toEqual([404, "not found"]);
    } finally { await srv.close(); }
  });

  it("the board says which ids were dropped, and which Drop is going on or failed", () => {
    const state = () => readState(root, { readOnly: true }) as unknown as { dropped: string[]; drops: Record<string, { study?: string; why?: string }> };
    expect(state()).toMatchObject({ dropped: [], drops: {} });
    start("Q1", "t10-fold");
    expect(state().drops).toEqual({ Q1: { study: "t10-fold", at: at(7) } });
    run();
    expect(state().drops).toEqual({});
    expect([...state().dropped].sort()).toEqual(["T10", "study:t10-fold"]); // not the idea it was on
    expect(state()).toMatchObject({ droppedAlone: expect.arrayContaining(["T10", "study:t10-fold"]), previews: expect.arrayContaining(["http://localhost:4790/"]) });
    start("Q1"); run();
    expect(state().dropped).toEqual(expect.arrayContaining(["Q1", "Q2", "Q4", "Q6", "T11", "T12", "T13", "study:t11-fly"]));
  });

  it("Keep, after one that failed, takes its notice off; nobody else can", () => {
    fs.rmSync(path.join(data, "card-chats/T10.jsonl"));
    fs.symlinkSync(path.join(dir, "none"), path.join(data, "card-chats/T10.jsonl"));
    start("Q1"); expect(run()).toBe("failed");
    expect(apply(root, { kind: "idea-drop", id: "Q1", keep: true } as never)).toBe(DROP_ON_BOARD);
    expect(dropsOf(p())).toHaveLength(1);
    expect(apply(root, { kind: "idea-drop", id: "Q1", keep: true } as never, { designer: true })).toBe("");
    expect(dropsOf(p())).toEqual([]);
    expect(idea("Q1")).toBeTruthy();
  });

  it("its numbers are never given again, even by a counter put back to an older copy", () => {
    write("questions.json", [...read("questions.json"), { id: "Q8", followUp: "Q1", text: "Last", at: at(6) }]);
    write("todo.json", [{ id: "T29", text: "Glue", at: at(2), question: "Q1" }]);
    start("Q1"); run();
    write("board-ids.json", { last: { Q: 1, T: 1 } });
    expect(addQuestion(p(), numberAll(p()).ids, "New").id).toBe("Q9");
    write("todo.json", [{ text: "New note", at: at(8) }]);
    expect(numberAll(p()).todo[0].id).toBe("T30");
  });
});
