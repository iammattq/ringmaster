// T1086: a Knowledge rule's new words are approved by the designer's one press on their question, with no signature looked
// for: a key is saved here, in a file that still has this project's old cut-over in it. A press for other words, one with no
// stamp from the page, and words nobody pressed still approve nothing. A made-up project.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";
import { keyFile, passkey } from "./helpers/passkey";

/** One path for the whole file: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t1086-rules-")));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  return at;
});
const KEYS = `${dir}/etc-ringmaster/press-keys.json`;
const { DECIDED, answerWarning, landRules, readDocs, ruleRefusals } = await import("../core/knowledge-docs.mjs");
const { cardRevs, pressed } = await import("../core/board/actions.mjs");

const CORE = path.resolve(__dirname, "../core"), ID = "D-T70words";
const OLD = "A lamp lights first.", NEW = "A lamp and its lantern light together.";
const doc = (words = OLD) => `# Lamps\n\nAbout lamps. Written 2026-12-01.\n\n## Rules\n\n### Light\n\n- **lamp-first** · ${words} From: D12.\n\n## Open\n\nNone\n\n## Sources\n\n- docs/lamps.md\n`;
const LEDGER = "# Decided\n\n## Made up\n\n- D12 · 2026-11-02 · Which lights first? — The lamp\n";

let repo: string;
const data = (rel = "") => path.join(repo, ".ringmaster", rel), state = (rel: string) => `${dir}/states/proj/${rel}`;
const docFile = () => data("knowledge/documents/lamps.md");
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const write = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const add = (f: string, v: object) => fs.appendFileSync(f, JSON.stringify(v) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const p = () => ({ project: repo, name: "proj", data: data(), queue: data("decisions.json"), ledger: data("decided.md"), taken: data("taken.json"), config: {} });
const env = () => {
  const e = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !/^(RINGMASTER_|HEAVY_|CLAUDE)/.test(k))) as Record<string, string>;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_STATE: dir + "/states/proj", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_PM: "1",
    NODE_OPTIONS: `--import ${path.resolve(__dirname, "helpers/press-keys-hook.mjs")}`, TEST_PRESS_KEYS: KEYS };
};
const run = (script: string, args: string[], cwd = repo) => spawnSync("node", [`${CORE}/${script}`, ...args], { env: env(), encoding: "utf8", cwd });
/** The check on what is staged in the documents' repo, as git's pre-commit runs it. */
const hook = () => { const r = run("rule-guard.mjs", [], data()); return { code: r.status, err: r.stderr.trim() }; };

/** The question on the rule's words asked, and the designer's answer to it: on the queue and in the bell, `stamp` changing
 *  what the page's press says there. */
function press(words = "Yes", stamp: object = {}) {
  const r = run("ask.mjs", [JSON.stringify({ id: ID, title: "Should lamps and lanterns light together? (T70)", q: "They'd match.", rec: "Yes", options: ["Yes", "No"], newBecause: "new", rule: { doc: "lamps", id: "lamp-first", wording: NEW } })]);
  expect(r.status, r.stderr).toBe(0);
  const q = read(data("decisions.json"));
  write(data("decisions-answers.json"), { [ID]: words });
  add(data("bell.jsonl"), { v: 1, at: new Date().toISOString(), kind: "answer", id: ID, text: words, designer: true, ...pressed(q, ID, words, p(), cardRevs(q.decide, { next: [], todo: [], taken: read(data("taken.json")) })[ID]), ...stamp });
}
/** The question off the queue, its Yes in the ledger, the change still waiting for its card. */
const settled = () => {
  write(data("decisions.json"), { decide: [], look: [], run: [] }); write(data("decisions-answers.json"), {});
  write(data("decided.md"), `${LEDGER}- ${ID} · 2026-12-20 · Should lamps and lanterns light together? — Yes\n`);
};
const refusals = () => ruleRefusals(p(), { lamps: doc() }, { lamps: doc(NEW) }) as string[];
const status = () => readDocs(p()).documents[0].rules[0].status;
const land = () => landRules(p(), { codes: ["T70"] }) as string[];

beforeEach(() => {
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  write(dir + "/machine.json", { projects: [repo] });
  write(repo + "/.gitignore", ".ringmaster/\n");
  write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("taken.json"), [{ id: "T70", text: "Lamps", at: "2026-12-01T00:00:00Z" }]);
  write(data("decided.md"), LEDGER);
  write(docFile(), doc());
  git(data(), "init", "-q", "-b", "main"); git(data(), "add", "-A"); git(data(), "commit", "-qm", "start");
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "start");
  keyFile(dir, { keys: [passkey().entry], cutover: { [repo]: "2026-01-01T00:00:00Z" } });
});
afterEach(() => { const missed = fs.existsSync(state("press-misses.jsonl")); removeScratch(dir); expect(missed).toBe(false); }, 45_000);

describe("a rule's new words approved on the board", () => {
  it.each([["on the queue", () => {}], ["cleared", settled]])("count on one press, their question %s", (_, move) => {
    press();
    move();
    expect(refusals()).toEqual([]);
    expect(status()).toBe(DECIDED);
    expect(land()[0]).toContain("is live");
    expect(fs.readFileSync(docFile(), "utf8")).toContain(NEW);
  });

  it.each([
    ["a press for other words", "Yes", { ruleDigest: "0".repeat(64) }, "was to other words, or to another rule"],
    ["a line with no stamp from the page", "Yes", { designer: undefined }, "no stamp from the board page"],
    ["a No", "No", {}, 'pressed "No"'],
  ])("aren't by %s", (_, words, stamp, why) => {
    press(words, stamp);
    expect(refusals()).toEqual([expect.stringContaining(why)]);
    expect(land().join()).not.toContain("is live");
    expect(fs.readFileSync(docFile(), "utf8")).toBe(doc());
  });

  it("aren't by a Yes written in the answers and the ledger that nobody pressed", () => {
    press("Yes"); fs.writeFileSync(data("bell.jsonl"), "");
    expect(refusals()).toEqual([expect.stringContaining("it has no answer from the board")]);
    settled();
    expect(refusals()).toEqual([expect.stringContaining("no answered question changes it")]);
    expect(answerWarning(p(), ID)).toContain("ask again, with a new id");
  });

  it("once written but not committed, are committed on the same press", () => {
    press();
    write(docFile(), doc().replace("Written 2026-12-01.", "Written 2026-12-02."));
    expect(land()[0]).toContain("had other changes waiting");
    settled();
    git(data(), "add", "-A");
    expect(hook()).toEqual({ code: 0, err: "" });
  });
});
