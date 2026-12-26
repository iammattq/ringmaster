// T772: `ringmaster next queue <todo-id> --decide <D-id>` moves a parked To do card the designer approved in a decide
// into the queue, its number kept, and refuses every other case with a reason, changing nothing.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain module
import { questionDigest } from "../core/knowledge-docs.mjs";
import { CORE, data, dir, env, read, repo, state, write } from "./helpers/harness";

const at = "2026-12-20T10:00:00.000Z";
const FIVE = "Start all five: T683, T579, T632 and T633 now, T634 once T667a lands";
const node = (args: string[]) => spawnSync("node", args, { env: env(), encoding: "utf8" });
const next = (...a: string[]) => node([`${CORE}/next.mjs`, ...a]);
const queue = (id: string, decide = "D-go") => next("queue", id, "--decide", decide);
const press = (a: Record<string, unknown>) => {
  const r = node(["--input-type=module", "-e", `import { apply, setAskerStarter } from "${CORE}/board/actions.mjs"; setAskerStarter(() => {}); process.stdout.write(apply(${JSON.stringify(repo)}, ${JSON.stringify(a)}, { designer: true }) ?? "");`]);
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};
const bellFile = () => data("bell.jsonl"); // the project is registered (beforeEach), so its board rings its own bell
const ring = (...l: Record<string, unknown>[]) => fs.appendFileSync(bellFile(), l.map(x => JSON.stringify({ v: 1, at: "2026-12-21T10:00:00.000Z", ...x }) + "\n").join(""));
const bells = () => fs.readFileSync(bellFile(), "utf8").trim().split("\n").map(l => JSON.parse(l));
const said = (id: string, text: string, more: Record<string, unknown> = {}) => ring({ kind: "answer", id, text, designer: true, ...more });
const pressed = (id: string, text: string) => said(id, text, { option: text, project: repo });
const ledger = (...l: string[]) => write(data("decided.md"), `# Decided\n\n## Flow map\n${l.join("\n")}\n`);
/** Decide D-go still on the board, answered `text`: as one of its options when it has them. */
const onBoard = (d: Record<string, unknown>, text?: string) => {
  write(data("decisions.json"), { decide: [{ id: "D-go", title: "Start T5?", q: "It is ready.", ...d }], look: [], run: [] });
  if (text === undefined) return;
  write(data("decisions-answers.json"), { "D-go": text });
  if ((d.options as string[] | undefined)?.includes(text)) pressed("D-go", text); else said("D-go", text);
};
const ids = (f: string) => (read(data(f)) as { id: string }[]).map(x => x.id);
const FILES = ["todo.json", "next.json", "taken.json"];
function refused(r: ReturnType<typeof next>, why: string, before: string[]) {
  expect(r.status, r.stdout).toBe(2);
  expect(r.stderr).toContain(why);
  expect(FILES.map(f => fs.readFileSync(data(f), "utf8"))).toEqual(before);
}
const files = () => FILES.map(f => fs.readFileSync(data(f), "utf8"));
const refuses = (why: string, id = "T5", decide = "D-go") => { const was = files(), rung = fs.readFileSync(bellFile(), "utf8"); refused(queue(id, decide), why, was); expect(fs.readFileSync(bellFile(), "utf8")).toBe(rung); };

beforeEach(() => {
  write(data("todo.json"), [{ id: "T5", text: "five", at, category: "feature", images: ["attachments/a.png"] }, { id: "T6", text: "fix the rim", at }, { id: "T634", text: "last", at }, { id: "T667a", text: "blocker", at }]);
  write(data("next.json"), [{ id: "T1", text: "one", at, category: "fix" }]);
  write(data("taken.json"), []);
  write(data("board-ids.json"), { last: { T: 700, Q: 0, F: 0 }, queued: {}, done: {} });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  ledger();
  write(`${dir}/machine.json`, { projects: [repo] });
  write(bellFile(), "");
});

describe("next queue moves an approved to-do", () => {
  it("answered Yes: into Queued with its number, words, category, images and the decide; one row on the board, in Queued", () => {
    onBoard({}, "Yes");
    const r = queue("t5", "d-go");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Queued: T5 five");
    expect(ids("todo.json")).toEqual(["T6", "T634", "T667a"]);
    expect(read(data("next.json"))[1]).toMatchObject({ id: "T5", text: "five", at, category: "feature", images: ["attachments/a.png"], queueDecide: "D-go" });
    expect(read(data("next.json"))[1].categoryBy).toBeUndefined();
    expect(bells().at(-1)).toMatchObject({ kind: "next", id: "T5", text: "five" });
    const s = node(["--input-type=module", "-e", `import { readState } from "${CORE}/board/state.mjs"; const s = readState(${JSON.stringify(repo)}, { readOnly: true }); process.stdout.write(JSON.stringify([s.todo, s.next].map(l => l.filter(x => x.id === "T5").length)));`]);
    expect(s.stdout, s.stderr).toBe("[0,1]");
  });
  it("answered Start, a pressed option opening with Start, or the rec; a card with no category gets the board's guess", () => {
    for (const [d, text] of [[{}, "Start"], [{ options: ["Start T5 now", "Later"], rec: "Later" }, "Start T5 now"], [{ options: ["Build T5 first", "Later"], rec: "Build T5 first: it unblocks T9" }, "Build T5 first"]] as const) {
      write(data("todo.json"), [{ id: "T5", text: "fix the rim", at }]);
      write(data("next.json"), []);
      fs.writeFileSync(bellFile(), "");
      onBoard(d, text);
      const r = queue("T5");
      expect(r.status, `${text}: ${r.stderr}`).toBe(0);
      expect(read(data("next.json"))[0]).toMatchObject({ id: "T5", category: "fix", categoryBy: "board", queueDecide: "D-go" });
    }
  });
  it("a cleared decide naming several cards in its answer (D-fill-slots): each one it starts, never the one it waits for", () => {
    ledger(`- D-fill-slots · 2026-12-21 · Start five parked cards on the free workers? — ${FIVE} [rec: ${FIVE} · with]`);
    pressed("D-fill-slots", FIVE);
    refuses("D-fill-slots doesn't say to start T667a", "T667a", "D-fill-slots");
    refuses("D-fill-slots doesn't say to start T5", "T5", "D-fill-slots");
    const five = ["T683", "T579", "T632", "T633", "T634"];
    write(data("todo.json"), [...read(data("todo.json")), ...five.slice(0, 4).map(id => ({ id, text: id, at }))]);
    for (const id of five) { const r = queue(id, "D-fill-slots"); expect(r.status, r.stderr).toBe(0); }
    expect(ids("next.json")).toEqual(["T1", ...five]);
    // the condition on the last comes along as its hold; the others have none of their own
    const held = (read(data("next.json")) as { id: string; hold?: { reason: string } }[]).filter(x => x.hold && !(x.hold as { auto?: boolean }).auto);
    expect(held.map(x => [x.id, x.hold!.reason])).toEqual([["T634", "D-fill-slots: once T667a lands"]]);
    expect(ids("todo.json")).toEqual(["T5", "T6", "T667a"]);
  });
  it("a cleared decide whose answer is the option its rec named, which mentions another card as the reason", () => {
    ledger("- D-go · 2026-12-21 · Start T5? — Go, it unblocks T9 [rec: Go, it unblocks T9: that one is late · with]");
    pressed("D-go", "Go, it unblocks T9");
    expect(queue("T5").status).toBe(0);
  });
  it("an option with its letter, as the PM writes them (D-T481now)", () => {
    onBoard({ title: "Fix it now, past the limit?", options: ["A: Start T5 now as a third, this once", "B: Wait"] }, "A: Start T5 now as a third, this once");
    expect(queue("T5").status).toBe(0);
  });
  it("a condition naming a queued card: the hold is linked to it, and says how to lift it", () => {
    onBoard({ title: "Start T5 once T1 lands?" }, "Yes");
    const r = queue("T5");
    expect(r.stdout).toContain("Held on their condition: D-go: once T1 lands (after T1)");
    expect(read(data("next.json"))[1].hold).toMatchObject({ reason: "D-go: once T1 lands", after: ["T1"] });
  });
  it("the id names the card and the title starts it", () => {
    write(data("decisions.json"), { decide: [{ id: "D-T5start", title: "Start it on a free worker?", q: "" }], look: [], run: [] });
    write(data("decisions-answers.json"), { "D-T5start": "Yes" });
    said("D-T5start", "Yes");
    expect(queue("T5", "D-T5start").status).toBe(0);
  });
  it("the question alone names it, while the decide is on the board", () => {
    onBoard({ title: "Start the parked card?", q: "It has a brief. Start T5 now?" }, "Yes");
    expect(queue("T5").status).toBe(0);
  });
  it("take carries the decide; sent back to To do, the card drops it and that go is spent", () => {
    onBoard({ title: "Start T5 and T6?" }, "Yes");
    expect(queue("T5").status).toBe(0);
    expect(queue("T6").status).toBe(0);
    write(data("tasks/T5-x.md"), "# T5: x\n");
    const t = next("take", "T5");
    expect(t.status, t.stderr).toBe(0);
    expect(read(data("taken.json"))[0]).toMatchObject({ id: "T5", queueDecide: "D-go" });
    expect(press({ kind: "unqueue", id: "T6" })).toBe("");
    expect(read(data("todo.json")).at(-1)).toEqual({ id: "T6", text: "fix the rim", at });
    refuses("T6 came off the queue after the designer answered D-go", "T6");
  });
});

describe("next queue refuses, changing nothing", () => {
  it("a decide that is missing, unanswered, or answered with no press on the board page", () => {
    refuses("D-go isn't a decide on the board or in the ledger");
    onBoard({});
    refuses("D-go isn't answered yet");
    write(data("decisions-answers.json"), { "D-go": "Yes" });
    refuses("D-go has no answer the designer gave on the board page");
    ring({ kind: "answer", id: "D-go", text: "Yes" });
    refuses("D-go has no answer the designer gave on the board page");
    said("D-go", "Yes", { project: "/another/project" });
    refuses("D-go has no answer the designer gave on the board page");
  });
  it("a decide answered with something else, with notes, or whose newest answer isn't the one on record", () => {
    onBoard({ options: ["Start T5", "Later"], rec: "Start T5" }, "Later");
    refuses(`D-go was answered "Later"`);
    onBoard({}, "Yes, but only the first half");
    refuses("or a rec to go ahead queues it");
    onBoard({ options: ["Start T5"] });
    write(data("decisions-answers.json"), { "D-go": "Start T5: after the look" });
    said("D-go", "Start T5: after the look", { option: "Start T5", project: repo });
    refuses("has notes");
    onBoard({}, "Yes");
    said("D-go", "No");
    refuses(`isn't the designer's newest on the board ("No")`);
  });
  it("the rec when the rec is to wait", () => {
    onBoard({ options: ["Start T5", "Hold T5"], rec: "Hold T5" }, "Hold T5");
    refuses(`D-go was answered "Hold T5"`);
  });
  it("a decide that doesn't name the card, or whose answer starts another", () => {
    onBoard({ title: "Start T55?" }, "Yes");
    refuses("D-go doesn't say to start T5");
    onBoard({ title: "T5 or T6 first?", options: ["Start T6", "Start T5"] }, "Start T6");
    refuses("D-go doesn't say to start T5");
    onBoard({ title: "Start T6?", q: "T5 waits on it." }, "Yes");
    refuses("D-go doesn't say to start T5");
    onBoard({ title: "What next?", options: ["Start T6, not T5"] }, "Start T6, not T5");
    refuses("D-go doesn't say to start T5");
  });
  it("wording that leaves the card out, puts it off, or doesn't say which (T772 reviews)", () => {
    // pressed options, on a decide titled "Start T5?"
    for (const o of ["Start nothing", "Yes, but not yet", "Yes, after the holidays", "Start a brainstorm instead", "Start T6, no T5", "Start T6 instead of T5", "Start T6, T5 later", "Start T6; T5 waits", "Start T6, defer T5", "Start T6 and T5 must wait", "Start T5, but not yet"]) {
      onBoard({ options: [o, "Other"] }, o);
      expect([o, queue("T5").status]).toEqual([o, 2]);
    }
    // recs to put it off
    for (const o of ["Defer T5", "Postpone it", "Fold T5 into T6", "A: Wait until T5 is merged", "A: Hold it", "Maybe later", "Blue", "Start nothing", "Yes, after the holidays", "All but T5"]) {
      onBoard({ options: [o, "Other"], rec: o }, o);
      expect([o, queue("T5").status]).toEqual([o, 2]);
    }
    // titles a Yes doesn't start T5 with, whatever the id says
    for (const id of ["D-go", "D-T5x"]) for (const title of ["Should we abandon T5?", "Drop T5?", "Delete T5?", "Start T6 instead?", "Start T6 while T5 waits?", "Start T5 or T6?", "Start T5 now or wait?", "Don't start T5?", "T5: blue or green?", "If we start T5, will that break the build?", "What if we start T5?", "Would it help to start T5?"]) {
      write(data("decisions.json"), { decide: [{ id, title, q: "" }], look: [], run: [] });
      write(data("decisions-answers.json"), { [id]: "Yes" });
      said(id, "Yes");
      expect([id, title, queue("T5", id).status]).toEqual([id, title, 2]);
    }
    expect(ids("next.json")).toEqual(["T1"]);
    // Start picks one side of "now or wait"
    onBoard({ title: "Start T5 now or wait?", options: ["Start", "Wait"] }, "Start");
    expect(queue("T5").status).toBe(0);
  }, 60_000);
  it("a card unqueued since the answer", () => {
    onBoard({}, "Yes");
    write(data("unqueued.json"), [{ id: "T5", text: "five", unqueued: { why: "w", at: "2026-12-22T10:00:00.000Z" } }]);
    refuses("T5 came off the queue after the designer answered D-go");
  });
  it("a merge decide, a superseded one, a look's notes, an id used twice, one that changed under the designer", () => {
    onBoard({ title: "Merge: T5", branch: "feature/t5-x", kind: "fix" }, "Yes");
    refuses("D-go is a merge decide");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    fs.writeFileSync(bellFile(), "");
    said("D-go", "Yes");
    ledger("- D-go · 2026-12-21 · Start T5? — Yes (superseded by D-no)");
    refuses("D-go is superseded by D-no");
    ledger("- D-go · 2026-12-21 · Start T5? — Yes [look]");
    refuses("isn't a decide the designer answered");
    ledger("- D-go · 2026-12-20 · Start T5? — Yes", "- D-go · 2026-12-21 · Start T5? — Yes");
    refuses("D-go was asked more than once");
    ledger("- D-go · 2026-12-21 · Start T5? — Yes");
    said("D-go", "Yes", { decideChanged: true });
    refuses("D-go changed after the designer opened it");
  });
  it("a decide reworded after the answer, by the question's digest the press carries", () => {
    const d = { id: "D-go", title: "Start T5?", q: "It is ready.", options: ["Start", "Later"] };
    onBoard({ options: d.options });
    write(data("decisions-answers.json"), { "D-go": "Start" });
    said("D-go", "Start", { option: "Start", project: repo, question: questionDigest(d) });
    onBoard({ title: "Start T5 and T6?", options: d.options });
    refuses("D-go changed after the designer opened it", "T6");
    onBoard({ options: d.options });
    expect(queue("T5").status).toBe(0);
  });
  it("a card edited since the answer", () => {
    onBoard({}, "Yes");
    expect(press({ kind: "edit", id: "T5", text: "five, and the whole board" })).toBe("");
    refuses("T5's text or images changed since the designer answered D-go");
  });
  it("cards set aside after their number, or by the title when the id names the card", () => {
    onBoard({ title: "What next?", options: ["Start T5, T6 and T634 must wait"] }, "Start T5, T6 and T634 must wait");
    refuses("D-go doesn't say to start T6", "T6");
    refuses("D-go doesn't say to start T634", "T634");
    expect(queue("T5").status).toBe(0);
    write(data("decisions.json"), { decide: [{ id: "D-T6x", title: "Defer T6?", q: "" }], look: [], run: [] });
    write(data("decisions-answers.json"), { "D-T6x": "Yes" });
    said("D-T6x", "Yes");
    refuses("D-T6x doesn't say to start T6", "T6", "D-T6x");
  });
  it("on the bell unregistered projects share, an answer that names no project", () => {
    write(`${dir}/machine.json`, { projects: [] });
    onBoard({}, "Yes");
    write(`${state}/bell.jsonl`, fs.readFileSync(bellFile(), "utf8"));
    const was = files();
    refused(queue("T5"), "doesn't say which project's board", was);
  });
  it("while an answer is being written: the command waits for the answers' lock, then gives up", async () => {
    onBoard({}, "Yes");
    const c = spawn("node", ["--input-type=module", "-e", `import { withAnswerLock } from "${CORE}/answer-lock.mjs"; withAnswerLock(${JSON.stringify(data("decisions.json"))}, () => { process.stdout.write("held"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); });`], { env: env(), stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((res, rej) => { c.stdout.once("data", () => res()); c.once("exit", () => rej(new Error("the holder ended"))); });
    refuses("the designer's answers are being written");
    await new Promise<void>(res => { c.once("exit", () => res()); c.kill("SIGKILL"); });
    expect(queue("T5").status).toBe(0);
  });
  it("a card that isn't in To do: unknown, queued already, taken already", () => {
    onBoard({ title: "Start T1, T5, T8 and T99?" }, "Yes");
    refuses("T99 isn't a card in To do", "T99");
    refuses("T1 is queued already", "T1");
    write(data("taken.json"), [{ id: "T8", text: "eight", at, category: "fix", tier: "S" }]);
    refuses("T8 is taken already", "T8");
  });
  it("without a decide or a card, and --decide on another command; a bell that can't be read whole", () => {
    const was = files();
    refused(next("queue", "T5"), "usage: ringmaster next queue <todo-id> --decide <D-id>", was);
    refused(next("queue", "--decide", "D-go"), "usage: ringmaster next queue", was);
    refused(next("take", "T1", "--decide", "D-go"), "--decide goes only on next pick", was);
    onBoard({}, "Yes");
    fs.appendFileSync(bellFile(), "{torn\n");
    refuses("the designer's answers can't be read whole");
  });
});

describe("the board's Queue still works", () => {
  it("moves a to-do before the line it names, with its guess and no decide", () => {
    expect(press({ kind: "queue", id: "T6", before: "T1", decide: "D-forged" })).toBe("");
    expect(ids("next.json")).toEqual(["T6", "T1"]);
    expect(ids("todo.json")).toEqual(["T5", "T634", "T667a"]);
    expect(read(data("next.json"))[0]).toEqual({ id: "T6", text: "fix the rim", at, category: "fix", categoryBy: "board" });
    expect(bells().at(-1)).toMatchObject({ kind: "next", id: "T6" });
    expect(press({ kind: "queue", id: "T634", category: "feature" })).toBe("");
    expect(read(data("next.json")).at(-1)).toEqual({ id: "T634", text: "last", at, category: "feature", categoryBy: "board" });
    expect(press({ kind: "queue", id: "T5", before: "T404" })).toBe("no Queued line T404");
  });
});
