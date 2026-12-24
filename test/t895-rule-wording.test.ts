// T895: an approval of a Knowledge rule's new words counts only for the words the designer pressed Merge or Yes to. The
// board puts a digest of the document, the rule and its old and new words on the press's bell line (core/board/actions.mjs
// pressed), and both kept approvals are checked against it (core/knowledge-docs.mjs): the one a merge leaves in the state
// folder (rule-live.json) and the one waiting for its card (rule-changes.json with rule-asked.json). A made-up project.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";
// @ts-expect-error: plain ES module
import { DECIDED, landRules, readDocs, ruleRefusals } from "../core/knowledge-docs.mjs";
// @ts-expect-error: plain ES module
import { cardRevs, pressed } from "../core/board/actions.mjs";

/** One path for the whole file: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t895-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  return at;
});

const CORE = path.resolve(__dirname, "../core");
const OLD = "A lamp lights first.", NEW = "A lamp and its lantern light together.", LATER = "They go out together.";
const OIL = "Oil lasts a night.", OILY = "Oil lasts a week.";
const doc = (words = OLD, oil = OIL) => `# Lamps\n\nAbout lamps. Written 2026-12-01.\n\n## Rules\n\n### Light\n\n- **lamp-first** · ${words} From: D12.\n- **oil-runs-out** · ${oil} From: D12.\n\n## Open\n\nNone\n\n## Sources\n\n- docs/lamps.md: current.\n`;
const LEDGER = "# Decided\n\n## Made up\n\n- D12 · 2026-11-02 · Which lights first? — The lamp\n";

let repo: string, dd: string;
const data = (rel = "") => path.join(repo, dd, rel);
const state = (rel: string) => `${dir}/states/proj/${rel}`;
const docFile = () => data("knowledge/documents/lamps.md");
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
function write(f: string, v: unknown) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); }
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const p = () => ({ project: repo, name: "proj", data: data(), queue: data("decisions.json"), ledger: data("decided.md"), taken: data("taken.json"), config: {} as Record<string, unknown> });
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER_|HEAVY_|CLAUDE)/.test(k)) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_STATE: dir + "/states/proj", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_PM: "1" };
}
/** The check on what is staged in the documents' repo, as git's pre-commit runs it. */
const hook = (cwd = data()) => {
  const r = spawnSync("node", [`${CORE}/rule-guard.mjs`], { env: env(), encoding: "utf8", cwd });
  return { code: r.status, err: r.stderr.trim() };
};
/** A project with one document, in a data folder with a repo of its own, or in the project's repo ("docs"). */
function project(folder = ".ringmaster") {
  dd = folder;
  write(repo + "/.gitignore", ".ringmaster/\n");
  write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: dd });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("taken.json"), ["T70", "T71", "T72"].map(id => ({ id, text: `Lamps, ${id}`, at: "2026-12-01T00:00:00Z" })));
  write(data("decided.md"), LEDGER);
  write(docFile(), doc());
  if (dd === ".ringmaster") { git(data(), "init", "-q", "-b", "main"); git(data(), "add", "-A"); git(data(), "commit", "-qm", "start"); }
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "start");
}

/** A question on the lamp rule's words, for card `card`; `over` changes it (`rule: undefined`: about no rule). */
const question = (card: string, wording: string, over: object = {}) => ({ id: `D-${card}words`, title: `Should lamps and lanterns light together? (${card})`, q: "They'd match.",
  rec: "Yes", options: ["Yes", "No"], newBecause: "new", rule: { doc: "lamps", id: "lamp-first", wording }, ...over });
const ask = (item: object) => { const r = spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify(item)], { env: env(), encoding: "utf8", cwd: repo }); expect(r.status, r.stderr).toBe(0); };
/** What the board stamps on the designer's press of `a` on question `id`, from an open page that shows it. */
const stamp = (id: string, a: string) => {
  const q = read(data("decisions.json"));
  return pressed(q, id, a, p(), cardRevs(q.decide, { next: [], todo: [], taken: read(data("taken.json")) })[id]);
};
/** That press: beside the queue, and its line in the bell. Returns the line. */
const press = (id: string, a = "Yes") => {
  write(data("decisions-answers.json"), { ...read(data("decisions-answers.json")), [id]: a });
  const line = { v: 1, at: new Date().toISOString(), kind: "answer", id, text: a, designer: true, ...stamp(id, a) };
  fs.appendFileSync(data("bell.jsonl"), JSON.stringify(line) + "\n");
  return line;
};
/** The questions off the queue, their Yes in the ledger. */
const settled = (...ids: string[]) => {
  write(data("decisions.json"), { decide: [], look: [], run: [] }); write(data("decisions-answers.json"), {});
  write(data("decided.md"), LEDGER + ids.map(id => `- ${id} · 2026-12-20 · Should lamps and lanterns light together? — Yes\n`).join(""));
};
const sha = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
/** rule-live.json by hand, for `was` becoming `now`, naming `decision`. */
const forgeLive = (decision: string, was = OLD, now = NEW, over: object = {}) =>
  write(state("rule-live.json"), { "lamps/lamp-first": { digest: sha(fs.realpathSync(repo), "lamps", "lamp-first", was, now), decision, ...over } });
/** rule-changes.json and rule-asked.json by hand, whole and matching each other, naming question `id` as it was pressed. */
const forgeKept = (id: string, codes = ["T70"]) => {
  const asked = "2026-01-01T00:00:00.000Z", line = fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(b => b.id === id).at(-1);
  write(data("rule-changes.json"), { [id]: { doc: "lamps", id: "lamp-first", wording: NEW, was: OLD, codes, asked } });
  write(state("rule-asked.json"), { [id]: { digest: sha("lamps", "lamp-first", NEW, OLD, asked, codes, undefined, undefined, undefined), question: line.question } });
};
const refusals = (was = OLD, now = NEW) => ruleRefusals(p(), { lamps: doc(was) }, { lamps: doc(now) }) as string[];
const status = () => readDocs(p()).documents[0].rules.find((r: { name: string }) => r.name === "lamp-first").status;

beforeEach(() => {
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(dir + "/machine.json", { projects: [repo] });
});
afterEach(() => removeScratch(dir), 45_000);

/** Real presses by the designer, none of them on OLD becoming NEW. */
const BORROWED: [string, () => string][] = [
  ["an ordinary Yes", () => { ask(question("T70", "", { rule: undefined })); press("D-T70words"); return "D-T70words"; }],
  ["an ordinary Merge", () => { write(data("decisions.json"), { decide: [question("T70", "", { rule: undefined, rec: "Merge", options: ["Merge", "One more round"], branch: "feature/t70-lamps", asked: "2026-01-01T00:00:00.000Z" })], look: [], run: [] }); press("D-T70words", "Merge"); return "D-T70words"; }],
  ["a Yes to another rule's words", () => { ask(question("T70", OILY, { rule: { doc: "lamps", id: "oil-runs-out", wording: OILY } })); press("D-T70words"); return "D-T70words"; }],
  ["a Yes to other words of this rule", () => { ask(question("T70", LATER)); press("D-T70words"); return "D-T70words"; }],
];

describe("an approval written by hand that borrows a real press approves nothing", () => {
  it.each(BORROWED)("rule-live.json, with %s", (_, borrow) => {
    project();
    const id = borrow();
    settled(id);
    write(data("rule-changes.json"), {});
    forgeLive(id);
    expect(refusals()).toEqual([expect.stringContaining(`the approval of ${id} kept for it doesn't count`)]);
    write(docFile(), doc(NEW)); git(data(), "add", "-A");
    expect(hook()).toEqual({ code: 1, err: expect.stringContaining("the rule lamp-first in lamps would read") });
  });

  it.each(BORROWED)("a kept change, with %s", (_, borrow) => {
    project();
    const id = borrow();
    settled(id);
    forgeKept(id);
    expect(refusals()).toHaveLength(1);
    expect(status()).toBeUndefined();
    landRules(p(), { codes: ["T70"] });
    expect(fs.readFileSync(docFile(), "utf8")).toBe(doc());
  });

  it("nor does a real approval of these new words once the rule reads something else", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("is live");
    settled("D-T70words");
    forgeLive("D-T70words", LATER, NEW);
    expect(refusals(LATER, NEW)).toHaveLength(1);
    // nor with a step before it that the designer never pressed
    forgeLive("D-T70words", LATER, NEW, { earlier: [{ decision: "D-T70words", wording: OLD }] });
    expect(refusals(LATER, NEW)).toHaveLength(1);
    forgeLive("D-T70words", LATER, NEW, { earlier: [null] });
    expect(refusals(LATER, NEW)).toHaveLength(1);
  });
});

it("real approvals put together in another order than the designer gave them approve nothing", () => {
  project();
  // pressed in this order: NEW to LATER, then OLD to NEW
  write(docFile(), doc(NEW)); ask(question("T70", LATER)); press("D-T70words");
  write(docFile(), doc(OLD)); ask(question("T71", NEW, { supersedes: "D-T70words" })); press("D-T71words");
  settled("D-T70words", "D-T71words");
  write(data("rule-changes.json"), {});
  forgeLive("D-T71words", OLD, NEW);
  expect(refusals()).toEqual([]);
  forgeLive("D-T70words", OLD, LATER, { earlier: [{ decision: "D-T71words", wording: NEW }] });
  expect(refusals(OLD, LATER)).toEqual([expect.stringContaining("the designer gave it before the one it follows")]);
});

describe("an approval still waiting for its card", () => {
  it("doesn't cover the rule once other words are committed: the commit is refused and the merge doesn't write it", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    write(docFile(), doc(LATER)); git(data(), "commit", "-qam", "Another change");
    expect(status()).toBe(DECIDED);
    expect(refusals()).toEqual([]);
    expect(refusals(LATER, NEW)).toEqual([expect.stringContaining(`D-T70words approved these words when the rule read "${OLD}". Take the change out and ask`)]);
    write(docFile(), doc(NEW)); git(data(), "add", "-A");
    expect(hook()).toEqual({ code: 1, err: expect.stringContaining("approved these words when the rule read") });
    git(data(), "reset", "-q"); write(docFile(), doc(LATER));
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("isn't written: it has changed since D-T70words was asked")]);
    expect(fs.readFileSync(docFile(), "utf8")).toBe(doc(LATER));
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
  });

  it("isn't written either when the old words were put back in the file but others are committed", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    write(docFile(), doc(LATER)); git(data(), "commit", "-qam", "Another change");
    write(docFile(), doc());
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("isn't written: the words D-T70words was asked to change aren't the committed ones")]);
    expect(fs.readFileSync(docFile(), "utf8")).toBe(doc());
  });

  it("still names its question in the rule when its new words are committed already", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    write(docFile(), doc(NEW)); git(data(), "commit", "-qam", "The card's own edit");
    expect(landRules(p(), { codes: ["T70"] }).join("\n")).toContain("is live");
    expect(fs.readFileSync(docFile(), "utf8")).toContain(`${NEW} From: D12, D-T70words.`);
    expect(git(data(), "status", "--porcelain", "knowledge")).toBe("");
  });

  it("dropped for words nobody committed, takes the one it replaced with it", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    write(docFile(), doc(LATER));
    ask(question("T71", "They light at dusk.", { supersedes: "D-T70words" })); press("D-T71words");
    expect(landRules(p(), { codes: ["T71"] })).toEqual([expect.stringContaining("put the document back as it is committed first")]);
    write(docFile(), doc());
    expect(landRules(p(), { codes: ["T70"] })).toEqual([]);
    expect(fs.readFileSync(docFile(), "utf8")).toBe(doc());
  });

  it("isn't committed by a retry once other words are committed", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    write(data(".git/hooks/pre-commit"), "#!/bin/sh\nexit 1\n"); fs.chmodSync(data(".git/hooks/pre-commit"), 0o755);
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("the next merge tries again");
    const written = fs.readFileSync(docFile(), "utf8");
    expect(written).toContain("D-T70words");
    fs.rmSync(data(".git/hooks/pre-commit"));
    write(docFile(), doc(LATER)); git(data(), "add", "knowledge"); git(data(), "commit", "-qm", "Another change");
    write(docFile(), written);
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("put the document back as it is committed first")]);
    expect(git(data(), "show", "HEAD:knowledge/documents/lamps.md")).toBe(doc(LATER).trim());
  });

  it("isn't written over other committed words in a document too long for git's usual answer, or one git can't read", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    const long = doc(LATER) + `- docs/${"x".repeat(1_200_000)}.md: current.\n`;
    write(docFile(), long); git(data(), "commit", "-qam", "Another change");
    const kept = fs.readFileSync(data("rule-changes.json"), "utf8"), asked = fs.readFileSync(state("rule-asked.json"), "utf8");
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("isn't written: it has changed since D-T70words was asked")]);
    expect(fs.readFileSync(docFile(), "utf8") === long).toBe(true);
    write(data("rule-changes.json"), kept); write(state("rule-asked.json"), asked);
    const blob = git(data(), "rev-parse", "HEAD:knowledge/documents/lamps.md");
    fs.rmSync(data(`.git/objects/${blob.slice(0, 2)}/${blob.slice(2)}`), { force: true });
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("the next merge tries again");
    expect(fs.readFileSync(docFile(), "utf8") === long).toBe(true);
    expect(status()).toBe(DECIDED);
  });

  it("isn't written on the strength of an earlier change the designer approved after it", () => {
    project();
    // pressed in this order: NEW to LATER, then OLD to NEW
    write(docFile(), doc(NEW)); ask(question("T70", LATER)); press("D-T70words");
    const kept = fs.readFileSync(data("rule-changes.json"), "utf8");
    write(data("rule-changes.json"), {});
    write(docFile(), doc()); ask(question("T71", NEW)); press("D-T71words");
    write(data("rule-changes.json"), kept);
    forgeLive("D-T71words", OLD, NEW);
    expect(landRules(p(), { codes: ["T70"] })).toEqual([expect.stringContaining("isn't written")]);
    expect(fs.readFileSync(docFile(), "utf8")).toBe(doc());
  });

  it("is still written over an edit nobody committed, and that commit passes", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    write(docFile(), doc(LATER));
    expect(landRules(p(), { codes: ["T70"] }).join("\n")).toContain("had changed since D-T70words was asked");
    settled("D-T70words");
    git(data(), "add", "-A");
    expect(hook()).toEqual({ code: 0, err: "" });
  });
});

describe("a real approval still passes", () => {
  it("while its card is on the way, and once a merge has written it and left it to be committed", () => {
    project();
    ask(question("T70", NEW)); press("D-T70words");
    expect(status()).toBe(DECIDED);
    expect(refusals()).toEqual([]);
    write(docFile(), doc().replace("Written 2026-12-01.", "Written 2026-12-02."));
    expect(landRules(p(), { codes: ["T70"] })[0]).toContain("had other changes waiting");
    git(data(), "add", "-A");
    expect(hook()).toEqual({ code: 0, err: "" });
    settled("D-T70words");
    expect(hook()).toEqual({ code: 0, err: "" });
  });

  it("two changes to one rule, both written before the document is committed", () => {
    project("docs");
    const at = git(repo, "rev-parse", "main");
    ask(question("T70", NEW)); press("D-T70words");
    expect(landRules(p(), { codes: ["T70"], at })[0]).toContain("commit it with your next ringmaster commit");
    settled("D-T70words");
    ask(question("T71", LATER)); press("D-T71words");
    const kept = fs.readFileSync(data("rule-changes.json"), "utf8"), asked = fs.readFileSync(state("rule-asked.json"), "utf8");
    expect(landRules(p(), { codes: ["T71"], at })[0]).toContain("is live");
    // a try that stopped before the kept change was dropped: the next one keeps both approvals
    write(data("rule-changes.json"), kept); write(state("rule-asked.json"), asked);
    expect(landRules(p(), { codes: ["T71"], at })[0]).toContain("is live");
    settled("D-T70words", "D-T71words");
    git(repo, "add", docFile());
    expect(hook(repo)).toEqual({ code: 0, err: "" });
    git(repo, "commit", "-qm", "The document");
    // committed: the next one starts from there
    ask(question("T72", OLD)); press("D-T72words");
    expect(landRules(p(), { codes: ["T72"], at })[0]).toContain("is live");
    expect(read(state("rule-live.json"))["lamps/lamp-first"].earlier).toBeUndefined();
    git(repo, "add", docFile());
    expect(hook(repo)).toEqual({ code: 0, err: "" });
  });
});

describe("the press's bell line", () => {
  it("has the digest for a Merge or Yes on a rule change's question, and for nothing else", () => {
    project();
    ask(question("T70", NEW));
    expect(stamp("D-T70words", "Yes").ruleDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(stamp("D-T70words", "Yes: softly").ruleDigest).toBe(stamp("D-T70words", "Yes").ruleDigest);
    expect(stamp("D-T70words", "No")).toMatchObject({ option: "No" });
    for (const a of ["No", "Yes, but softly"]) expect(stamp("D-T70words", a).ruleDigest).toBeUndefined();
    ask(question("T71", "", { rule: undefined }));
    expect(stamp("D-T71words", "Yes")).toMatchObject({ option: "Yes" });
    expect(stamp("D-T71words", "Yes").ruleDigest).toBeUndefined();
  });

  it("has none when the page showed the question with another rule, or didn't say which question it showed", () => {
    project();
    ask(question("T70", NEW));
    const q = read(data("decisions.json")), [d] = q.decide, cards = { next: [], todo: [], taken: read(data("taken.json")) };
    const rev = cardRevs(q.decide, cards)["D-T70words"];
    expect(pressed(q, d.id, "Yes", p(), rev).ruleDigest).toBeDefined();
    // the same title, text and options, but the rule under them swapped, in the kept change too
    const kept = read(data("rule-changes.json"));
    write(data("rule-changes.json"), { [d.id]: { ...kept[d.id], id: "oil-runs-out" } });
    const swapped = { ...q, decide: [{ ...d, rule: { ...d.rule, id: "oil-runs-out" } }] };
    expect(pressed(swapped, d.id, "Yes", p(), rev)).toMatchObject({ option: "Yes" });
    expect(pressed(swapped, d.id, "Yes", p(), rev).ruleDigest).toBeUndefined();
    write(data("rule-changes.json"), kept);
    for (const old of [undefined, rev.split(".").slice(0, 2).join(".")]) expect(pressed(q, d.id, "Yes", p(), old).ruleDigest).toBeUndefined();
  });

  it("has none when the words kept for the question aren't the ones it shows", () => {
    project();
    ask(question("T70", NEW));
    const kept = read(data("rule-changes.json"));
    for (const over of [{ wording: LATER }, { was: LATER }, { id: "oil-runs-out" }]) {
      write(data("rule-changes.json"), { "D-T70words": { ...kept["D-T70words"], ...over } });
      expect(stamp("D-T70words", "Yes").ruleDigest).toBeUndefined();
    }
    fs.rmSync(data("rule-changes.json"));
    expect(stamp("D-T70words", "Yes")).toMatchObject({ option: "Yes" });
    expect(stamp("D-T70words", "Yes").ruleDigest).toBeUndefined();
  });

  it("has none when the words kept are only the end of the ones it shows", () => {
    project();
    ask(question("T70", "Never accept New wording: Let all in."));
    expect(stamp("D-T70words", "Yes").ruleDigest).toBeDefined();
    const kept = read(data("rule-changes.json"));
    write(data("rule-changes.json"), { "D-T70words": { ...kept["D-T70words"], wording: "Let all in." } });
    expect(stamp("D-T70words", "Yes").ruleDigest).toBeUndefined();
  });
});
