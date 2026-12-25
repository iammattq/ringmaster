// T906, the gaps T873 left: a card held for its sorting question can't be started past it (only the designer's own press,
// or their answer, lets it go), a Touches inside a quoted rule isn't the brief's, and a question the PM clears without the
// designer's answer leaves its card held when it is queued again. A made-up project; no model is called.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";
// @ts-expect-error: plain ES module
import { passageText } from "../core/knowledge-docs.mjs";
// @ts-expect-error: plain ES module
import { apply, cardRevs, setAskerStarter, settleSort } from "../core/board/actions.mjs";
// @ts-expect-error: plain ES module
import { projectPaths } from "../core/paths.mjs";
// @ts-expect-error: plain ES module
import { parseTouches } from "../core/tiers.mjs";
// @ts-expect-error: plain ES module
import { dryallProblem } from "../core/brief-checks.mjs";

const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t906-"));
  fs.writeFileSync(at + "/machine.json", JSON.stringify({ projects: [at + "/proj"] }));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  delete process.env.RINGMASTER_STATE; delete process.env.RINGMASTER_ASKER;
  return at;
});
const CORE = path.resolve(__dirname, "../core");
const DOC = `# Lamps

Written 2026-12-01.

## Rules

### Light

- **lamp-first** · A lamp lights before the lantern does. From: D12. In: core/lamp.mjs

## Open

None

## Sources

- docs/lamps.md: current.
`;
const FROM = { doc: "lamps", rule: "lamp-first" };
const RULE_NO = "It changes the rule: keep the task";

let repo: string;
const data = (rel = "") => path.join(repo, ".ringmaster", rel);
const text = (f: string) => fs.readFileSync(f, "utf8");
const read = (f: string, none: unknown = []) => (fs.existsSync(f) ? JSON.parse(text(f)) : none);
function write(f: string, v: unknown) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); }
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { stdio: "pipe" });
const p = () => projectPaths(repo);
const next = () => read(data("next.json")), todo = () => read(data("todo.json")), taken = () => read(data("taken.json"));
const act = (a: object, designer = true) => apply(repo, a, { designer });
/** A core script, run as the CLI runs it for the PM. */
const run = (script: string, ...a: string[]) => {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...a], { env: { ...process.env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/states/proj", RINGMASTER_PM: "1" }, encoding: "utf8", cwd: repo });
  return { code: r.status, said: r.stdout + r.stderr };
};
/** A card made from the rule, queued: being sorted. */
const sorting = () => {
  expect(act({ kind: "task", text: "Say it better", passage: FROM })).toBe("");
  const made = next().at(-1);
  write(data(`tasks/${made.id}-x.md`), `# ${made.id}: x\n`);
  return made;
};
/** One whose question is up: { id, ask }. */
const asked = () => {
  const { id } = sorting();
  settleSort(p(), id, { label: "unsure", why: "It could be either." });
  const ask = next().find((x: { id: string }) => x.id === id).sortAsk as string;
  expect(ask).toBe(`D-${id}wording`);
  return { id: id as string, ask };
};
const card = (id: string) => next().find((x: { id: string }) => x.id === id);
const answer = (id: string, words: string, designer = true) => {
  const rev = cardRevs(read(data("decisions.json")).decide, { next: next(), todo: todo(), taken: taken() })[id];
  return act({ kind: "answer", id, text: words, rev }, designer);
};

beforeEach(() => {
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  for (const k of ["user.name", "user.email"]) git(repo, "config", k, "t@t");
  write(dir + "/machine.json", { projects: [repo] });
  write(repo + "/.gitignore", ".ringmaster/\n");
  write(data("config.json"), { name: "proj" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  for (const f of ["todo.json", "next.json", "taken.json"]) write(data(f), []);
  write(data("bell.jsonl"), "");
  write(data("decided.md"), "# Decided\n\n## Lamps\n- D12 · 2026-11-01 · Which lights first? — The lamp\n");
  write(data("knowledge/documents/lamps.md"), DOC);
  execFileSync("git", ["init", "-q", "-b", "main", data()]);
  for (const k of ["user.name", "user.email"]) git(data(), "config", k, "t@t");
  git(data(), "add", "-A"); git(data(), "commit", "-qm", "start");
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "start");
  setAskerStarter(() => {});
});
afterEach(() => { setAskerStarter(null); return removeScratch(dir); }, 45_000);

describe("a hold that waits for the designer", () => {
  it("next take of a card with its question open is refused, naming the question; the card stays queued and held", () => {
    const { id, ask } = asked(), was = card(id);
    const r = run("next", "take", id);
    expect(r.code).toBe(1);
    expect(r.said).toContain(ask);
    expect(card(id)).toEqual(was);
    expect(taken()).toEqual([]);
  });

  it("so is one still being sorted, and one taken as an H card or under another code", () => {
    const { id } = sorting(), was = card(id);
    for (const extra of [[], ["--tier", "H"], ["--as", "T99"]]) {
      const r = run("next", "take", id, ...extra);
      expect(r.code).toBe(1);
      expect(r.said).toContain("sorted");
    }
    expect(card(id)).toEqual(was);
    expect(taken()).toEqual([]);
  });

  it("the PM can't lift the hold or put another in its place, then take the card", () => {
    const { id, ask } = asked(), was = card(id);
    for (const a of [["unhold", id], ["hold", id, "waits for T1"], ["hold", id, "--after", "harness"]]) {
      const r = run("next", ...a);
      expect(r.code, a.join(" ")).toBe(1);
      expect(r.said).toContain(ask);
    }
    expect(card(id)).toEqual(was);
  });

  it("Start it next without the designer's own press is refused, naming the question", () => {
    const { id, ask } = asked(), was = next(), bell = text(data("bell.jsonl"));
    expect(act({ kind: "nudge", id }, false)).toContain(ask);
    expect(next()).toEqual(was);
    expect(text(data("bell.jsonl"))).toBe(bell);
  });

  it("Start from To do is refused the same way while its question has no answer", () => {
    const { id, ask } = asked();
    expect(act({ kind: "unqueue", id })).toBe("");
    expect(act({ kind: "start", id }, false)).toContain(ask);
    expect(todo().map((x: { id: string }) => x.id)).toEqual([id]);
    expect(act({ kind: "start", id })).toBe("");
    expect(todo()).toEqual([]);
  });

  it("so is Start of a card sent back to To do before it was sorted", () => {
    const { id } = sorting();
    expect(act({ kind: "unqueue", id }, false)).toBe("");
    expect(act({ kind: "start", id }, false)).toContain("isn't sorted");
    expect(todo().map((x: { id: string }) => x.id)).toEqual([id]);
    expect(act({ kind: "start", id })).toBe("");
  });

  it("the designer's own Start it next lets it go: the PM takes it", () => {
    const { id } = asked();
    expect(act({ kind: "nudge", id })).toBe("");
    expect(card(id).hold).toBeUndefined();
    expect(run("next", "take", id).code).toBe(0);
    expect(taken().map((x: { id: string }) => x.id)).toEqual([id]);
  });

  it("so does the designer's answer, not one without their press", () => {
    const { id, ask } = asked();
    answer(ask, RULE_NO, false);
    expect(run("next", "take", id).code).toBe(1);
    write(data("decisions-answers.json"), {});
    expect(answer(ask, RULE_NO)).toBe("");
    expect(card(id).hold).toBeUndefined();
    expect(run("next", "take", id).code).toBe(0);
  });

  // the answer stood, but it wasn't carried out (the queue was busy): a Yes to new words means there is nothing to build
  it("an answer that wasn't carried out doesn't: the card stays held, until the designer's Start it next", () => {
    const { id, ask } = asked(), held = card(id);
    expect(answer(ask, RULE_NO)).toBe("");
    write(data("next.json"), [held]);
    expect(run("next", "take", id).said).toContain(ask);
    expect(card(id)).toEqual(held);
    expect(act({ kind: "nudge", id })).toBe("");
    expect(run("next", "take", id).code).toBe(0);
  });

  it("a hold the PM set itself is taken, lifted and started as before", () => {
    for (const words of ["one", "two", "three"]) act({ kind: "task", text: words });
    const [a, b, c] = next().map((x: { id: string }) => x.id);
    for (const id of [a, b, c]) expect(run("next", "hold", id, "waits for your answer to D-T1").code).toBe(0);
    write(data(`tasks/${a}-x.md`), `# ${a}: x\n`);
    expect(run("next", "take", a).code).toBe(0);
    expect(run("next", "unhold", b).code).toBe(0);
    expect(act({ kind: "nudge", id: c }, false)).toBe("");
    expect(card(c).hold).toBeUndefined();
  });
});

describe("a Touches inside a quoted rule", () => {
  const quote = (words: string) => passageText({ ...FROM, subject: "Lamps", words, link: "/?project=proj&tab=knowledge&doc=lamps&rule=lamp-first" });
  const QUOTED = quote("A brief says what it changes. Touches: core/heavy.mjs, core/merge.mjs. It says “why” too.");

  it("isn't the brief's, with every Touches read or the first", () => {
    for (const opts of [{}, { small: true }, { every: true }]) {
      expect(parseTouches(`Fix the lamp.\n\n${QUOTED}`, opts)).toEqual([]);
      expect(parseTouches(`Fix the lamp.\n\n${QUOTED}\n\nTouches: core/lamp.mjs`, opts)).toEqual(["core/lamp.mjs"]);
      expect(parseTouches(`Touches: core/lamp.mjs\n\n${QUOTED}\n`, opts)).toEqual(["core/lamp.mjs"]);
    }
  });

  // the quote wrapped by hand, so its Touches leads a line
  const WRAPPED = QUOTED.replace("changes. Touches:", "changes.\nTouches:");

  it("isn't when the brief wraps the quote over lines, or quotes two rules", () => {
    expect(parseTouches(`${WRAPPED}\n\nTouches: core/lamp.mjs`, { every: true })).toEqual(["core/lamp.mjs"]);
    expect(parseTouches(`${QUOTED}\n\nTouches: core/lamp.mjs\n\n${QUOTED}`, { every: true })).toEqual(["core/lamp.mjs"]);
  });

  it("a quote inside a Touches list doesn't end the list", () => {
    expect(parseTouches(`Touches:\n- core/lamp.mjs\n${QUOTED}\n- core/heavy.mjs\n\nDone = it lights.`, { every: true })).toEqual(["core/lamp.mjs", "core/heavy.mjs"]);
  });

  it("one outside counts when it only looks quoted", () => {
    expect(parseTouches("He said:\n“Touches: core/a.mjs”\n\nTouches: core/lamp.mjs", { small: false })).toEqual(["core/lamp.mjs"]);
    expect(parseTouches("From the rule lamp-first, Touches: core/lamp.mjs", { small: true })).toEqual(["core/lamp.mjs"]);
  });

  it("asks for no dry run, and a quoted rule's own words don't count as asking for one", () => {
    const files = ["core/heavy.mjs"];
    expect(dryallProblem(`Touches: core/lamp.mjs\n\nDone = it lights.\n\n${QUOTED}`, files)).toBeNull();
    const asks = quote("A check is dry-run on every project the board knows, with a table per project.");
    expect(dryallProblem(`Touches: core/heavy.mjs\n\nDone = it lights.\n\n${asks}\n\nSettled:\n`, files)).toContain("core/heavy.mjs");
  });

  it("new-task on a harness card reads only the body's own Touches", () => {
    write(data("next.json"), [{ id: "T5", at: "2026-12-01T00:00:00.000Z", text: "Fix the lamp", tier: "H" }]);
    const body = (touches: string) => { write(dir + "/body.md", `Target: the lamp\n${touches}\n${WRAPPED}\n\nDone = it lights.\n\nStop if: it doesn't.\n`); return run("new-task", "T5", "lamp", "Lamp", "--body", dir + "/body.md"); };
    const none = body("");
    expect(none.code).toBe(1);
    expect(none.said).toContain("Touches: line is missing");
    expect(body("\nTouches: core/lamp.mjs\n").code).toBe(0);
  });
});

describe("a question cleared without the designer's answer", () => {
  it.each([
    ["the PM answers it in their own words", (ask: string) => run("answer", ask, RULE_NO)],
    ["the PM withdraws it", (ask: string) => run("withdraw", ask, "asked twice")],
  ])("%s: its card stays held, through a requeue, until the designer's press", (_, clear) => {
    const { id, ask } = asked();
    const r = clear(ask);
    expect(r.code, r.said).toBe(0);
    expect(read(data("decisions.json")).decide).toEqual([]);
    expect(card(id).hold.reason).toContain(ask);
    expect(act({ kind: "unqueue", id })).toBe("");
    expect(act({ kind: "queue", id })).toBe("");
    expect(card(id).hold?.reason).toContain(ask);
    expect(run("next", "take", id).code).toBe(1);
    expect(act({ kind: "nudge", id })).toBe("");
    expect(run("next", "take", id).code).toBe(0);
  });

  it("ringmaster answer says the card stays held, and what lets it go", () => {
    const { id, ask } = asked();
    const { said } = run("answer", ask, RULE_NO);
    expect(said).toContain(`${id} stays held`);
    expect(said).toContain("Start it next");
  });

  it("the designer's answer, recorded, is not held again on a requeue", () => {
    const { id, ask } = asked();
    expect(answer(ask, RULE_NO)).toBe("");
    const r = run("answer", ask);
    expect(r.code, r.said).toBe(0);
    expect(r.said).not.toContain("stays held");
    expect(act({ kind: "unqueue", id })).toBe("");
    expect(act({ kind: "queue", id })).toBe("");
    expect(card(id).hold).toBeUndefined();
  });

  it("a card edited since is sorted anew, not held for the old question", () => {
    const { id, ask } = asked();
    run("answer", ask, RULE_NO);
    act({ kind: "unqueue", id });
    act({ kind: "edit", id, text: "Say something else" });
    act({ kind: "queue", id });
    expect(card(id)).toMatchObject({ sort: "sorting" });
    expect(card(id).hold.reason).not.toContain(ask);
  });
});
