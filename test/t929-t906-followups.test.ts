// T929, T906's follow-ups: the turn-end check doesn't tell the PM to start a card that waits for the designer; their Start
// it next settles a card whose question is still open, and what `ringmaster answer` says of it is true; a condition the
// designer approved a card on outlives the wait for their answer; and a small brief's Done isn't a quoted rule's. A made-up
// project; no model is called.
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
import { smallBriefs } from "../core/tiers.mjs";

const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t929-"));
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
const YES = "Yes, write these words in", RULE_NO = "It changes the rule: keep the task";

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
/** The PM's turn-end check with eng1 idle; what it says, or "". */
const guard = () => {
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1", tree: "/x/eng1" }], done: [] });
  const r = spawnSync("node", [`${CORE}/pm-guard.mjs`], { input: "{}", encoding: "utf8", cwd: repo, env: { ...process.env, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/states/proj", RINGMASTER_PM: "1", RINGMASTER_HOOK: "1", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false" } });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout ? JSON.parse(r.stdout).reason as string : "";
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

describe("the turn-end check", () => {
  it("doesn't list a card being sorted, or one that waits for the designer's answer, as held for nothing", () => {
    const { id } = sorting();
    expect(guard()).not.toContain(id);
    settleSort(p(), id, { label: "unsure", why: "It could be either." });
    expect(card(id).hold.reason).toContain(`D-${id}wording`);
    expect(guard()).not.toContain(id);
  });

  it("still lists one the PM held with no card named", () => {
    act({ kind: "task", text: "one" });
    const { id } = next()[0];
    expect(run("next", "hold", id, "step 3 of 5").code).toBe(0);
    expect(guard()).toContain(`${id} ("step 3 of 5": no --after)`);
  });
});

describe("the designer's Start it next while the question is open", () => {
  it("settles it: a PM clear doesn't say the card stays held, and a requeue doesn't hold it again", () => {
    const { id, ask } = asked();
    expect(act({ kind: "nudge", id })).toBe("");
    const r = run("answer", ask, RULE_NO);
    expect(r.code, r.said).toBe(0);
    expect(r.said).not.toContain("stays held");
    expect(act({ kind: "unqueue", id })).toBe("");
    expect(act({ kind: "queue", id })).toBe("");
    expect(card(id).hold).toBeUndefined();
    expect(run("next", "take", id).code).toBe(0);
  });

  it("so does one pressed while the card was still being sorted, its question asked after", () => {
    const { id } = sorting();
    expect(act({ kind: "nudge", id })).toBe("");
    settleSort(p(), id, { label: "unsure", why: "It could be either." });
    expect(run("answer", `D-${id}wording`, RULE_NO).said).not.toContain("stays held");
    act({ kind: "unqueue", id });
    act({ kind: "queue", id });
    expect(card(id).hold).toBeUndefined();
  });

  it("not without their own press: the card is still held, and a requeue holds it", () => {
    const { id, ask } = asked();
    expect(act({ kind: "nudge", id }, false)).toContain(ask);
    expect(run("answer", ask, RULE_NO).said).toContain(`${id} stays held: the designer didn't answer ${ask} themselves`);
    act({ kind: "unqueue", id });
    act({ kind: "queue", id });
    expect(card(id).hold.reason).toContain(ask);
  });

  it.each([["a No labels the card", RULE_NO], ["a Yes to new words takes it off", YES]])("their later answer is still carried out: %s", (_, words) => {
    const { id } = sorting();
    settleSort(p(), id, { label: "wording only", why: "Same rule.", wording: "The lamp lights first, then the lantern." });
    act({ kind: "nudge", id });
    expect(answer(`D-${id}wording`, words)).toBe("");
    if (words === YES) return expect(next()).toEqual([]);
    expect(card(id)).toMatchObject({ sort: "changes the rule" });
    for (const k of ["hold", "sortAsk", "sortBeside"]) expect(card(id)[k]).toBeUndefined();
  });
});

describe("what ringmaster answer says of a card that still waits", () => {
  it("an answer that couldn't be carried out: held, and it doesn't say the designer didn't answer", () => {
    const { id, ask } = asked(), held = card(id);
    expect(answer(ask, RULE_NO)).toBe("");
    write(data("next.json"), [held]); // (the queue was busy, so the card was left as it was)
    const { said } = run("answer", ask);
    expect(said).toContain(`${id} stays held`);
    expect(said).toContain("wasn't carried out");
    expect(said).not.toContain("didn't answer");
  });

  it("a card back in To do: it still waits, and Start is what lets it go", () => {
    const { id, ask } = asked();
    act({ kind: "unqueue", id });
    const { said } = run("answer", ask, RULE_NO);
    expect(said).toContain(`${id} still waits in To do`);
    expect(said).toContain("Their own Start on the board");
  });
});

describe("a condition the designer approved a card on", () => {
  /** Card `id`, sent back to To do, queued on their Yes to "Start it once T900 lands?". */
  const approve = (id: string) => {
    write(data("taken.json"), [{ id: "T900", text: "the blocker", at: new Date().toISOString(), category: "feature" }]);
    expect(act({ kind: "unqueue", id })).toBe("");
    const q = read(data("decisions.json"));
    write(data("decisions.json"), { ...q, decide: [...q.decide, { id: "D-go", title: `Start ${id} once T900 lands?`, q: "It is ready." }] });
    expect(answer("D-go", "Yes")).toBe("");
    const r = run("next", "queue", id, "--decide", "D-go");
    expect(r.code, r.said).toBe(0);
    return r.said;
  };
  const CONDITION = { reason: "D-go: once T900 lands", after: ["T900"] };

  it("holds it after their answer too, until that card lands", () => {
    const { id, ask } = asked(), said = approve(id);
    expect(said).toContain("once T900 lands");
    expect(said).toContain(ask);
    expect(card(id).hold.reason).toContain(ask);
    expect(run("next", "unhold", id).said).toContain(ask);
    expect(answer(ask, RULE_NO)).toBe("");
    expect(card(id)).toMatchObject({ sort: "changes the rule", hold: CONDITION });
    expect(read(data("next.json"))[0].sortAsk).toBeUndefined();
    // T900 lands: the PM lifts it as any hold
    expect(run("next", "unhold", id).code).toBe(0);
    expect(run("next", "take", id).code).toBe(0);
  });

  it("doesn't suggest a command that is refused", () => {
    const { id } = asked();
    const line = approve(id).split("\n").find(l => l.includes("next unhold"));
    expect(line ?? "").not.toMatch(/when that is met: ringmaster next unhold/);
  });

  it("holds one still being sorted through the sort, then through its question", () => {
    for (const label of ["changes the rule", "unsure"]) {
      write(data("next.json"), []);
      write(data("decisions.json"), { decide: [], look: [], run: [] });
      write(data("decisions-answers.json"), {});
      const { id } = sorting();
      approve(id);
      expect(card(id)).toMatchObject({ sort: "sorting" });
      settleSort(p(), id, { label, why: "So." });
      if (label === "unsure") {
        expect(card(id).hold.reason).toContain(`D-${id}wording`);
        expect(answer(`D-${id}wording`, RULE_NO)).toBe("");
      }
      expect(card(id).hold).toMatchObject(CONDITION);
      write(data("next.json"), []);
    }
  });

  it("the designer's Start it next lifts both", () => {
    const { id } = asked();
    approve(id);
    expect(act({ kind: "nudge", id })).toBe("");
    expect(card(id).hold).toBeUndefined();
    expect(run("next", "take", id).code).toBe(0);
  });
});

describe("a small brief's Done", () => {
  const RULE = passageText({ ...FROM, subject: "Lamps", words: "A brief says when it is over. Done = it lights.", link: "/?project=proj&tab=knowledge&doc=lamps&rule=lamp-first" });

  it("isn't a quoted rule's", () => {
    const brief = (more = "") => { write(dir + "/T5-small.md", `# T5: fix the lamp\n\nFix the lamp. Touches: core/lamp.mjs${more}\n\n${RULE}\n`); return () => smallBriefs("fix/t5-lamp", [dir + "/T5-small.md"]); };
    expect(brief()).toThrow("T5's small brief is missing Done =");
    expect(brief("\n\nDone = the lamp lights.")()).toEqual([dir + "/T5-small.md"]);
  });
});
