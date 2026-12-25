// T803: an approval of a Knowledge rule's new words counts only with the designer's signature on its press. In the trial
// it counts and the miss is logged; after the cut-over it is refused, the change stays open, and one confirming touch on
// /keys (core/board/press-open.mjs) lets it through. A made-up project; the key list is the test's own.
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";
import { keyFile, passkey } from "./helpers/passkey";

/** One path for the whole file: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t803-rules-")));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  return at;
});
const KEYS = `${dir}/etc-ringmaster/press-keys.json`;
/** checkPress reads the test's key list, as helpers/press-keys-hook.mjs does for a script. */
vi.mock("../core/press-sign.mjs", async (real) => {
  const m = await real<typeof import("../core/press-sign.mjs")>(), uid = process.getuid!();
  return { ...m, checkPress: (reader: string, p: never, want: never) => m.checkPress(reader, p, want, { keys: m.pressKeys({ file: KEYS, owner: uid }) }) };
});
const { DECIDED, answerWarning, landRules, readDocs, ruleRefusals } = await import("../core/knowledge-docs.mjs");
const { cardRevs, pressed } = await import("../core/board/actions.mjs");
const { confirmLines, openApprovals } = await import("../core/board/press-open.mjs");
const { touchLines } = await import("../core/board/press-touch.mjs");
const { pressKeys, pressPayload } = await import("../core/press-sign.mjs");

const CORE = path.resolve(__dirname, "../core"), ID = "D-T70words";
const OLD = "A lamp lights first.", NEW = "A lamp and its lantern light together.";
const doc = (words = OLD) => `# Lamps\n\nAbout lamps. Written 2026-12-01.\n\n## Rules\n\n### Light\n\n- **lamp-first** · ${words} From: D12.\n\n## Open\n\nNone\n\n## Sources\n\n- docs/lamps.md\n`;
const LEDGER = "# Decided\n\n## Made up\n\n- D12 · 2026-11-02 · Which lights first? — The lamp\n";

const key = passkey();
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

const trial = () => keyFile(dir, { keys: [key.entry], cutover: {} });
const cut = () => keyFile(dir, { keys: [key.entry], cutover: { [repo]: "2026-01-01T00:00:00Z" } });
const keysNow = () => pressKeys({ file: KEYS, owner: process.getuid!() });
const misses = () => { try { return fs.readFileSync(state("press-misses.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
const row = (ids: string[], signed?: object, kind = "answers") => add(data("answer-presses.jsonl"), { at: new Date().toISOString(), press: randomUUID(), kind, ids, status: "received", ...(signed ? { signed } : {}) });

/** The question on the rule's words asked, and the designer's Yes to it: on the queue, in the bell and in the presses. */
function approve(signed: boolean) {
  const r = run("ask.mjs", [JSON.stringify({ id: ID, title: "Should lamps and lanterns light together? (T70)", q: "They'd match.", rec: "Yes", options: ["Yes", "No"], newBecause: "new", rule: { doc: "lamps", id: "lamp-first", wording: NEW } })]);
  expect(r.status, r.stderr).toBe(0);
  const q = read(data("decisions.json"));
  const items = touchLines(repo, q, [{ id: ID, words: "Yes" }], () => null);
  expect(items).toHaveLength(1);
  write(data("decisions-answers.json"), { [ID]: "Yes" });
  row([ID], signed ? key.sign(pressPayload({ project: repo, items })) : undefined);
  add(data("bell.jsonl"), { v: 1, at: new Date().toISOString(), kind: "answer", id: ID, text: "Yes", designer: true, ...pressed(q, ID, "Yes", p(), cardRevs(q.decide, { next: [], todo: [], taken: read(data("taken.json")) })[ID]) });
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
});
afterEach(() => removeScratch(dir), 45_000);

describe("a rule's new words approved on the board", () => {
  it.each([["no key", () => {}], ["the trial", trial]] as const)("count without a signature in %s", (name, setup) => {
    setup();
    approve(false);
    expect(refusals()).toEqual([]);
    expect(status()).toBe(DECIDED);
    expect(status()).toBe(DECIDED);
    expect(misses()).toEqual(name === "no key" ? [] : [expect.objectContaining({ reader: "knowledge-docs", id: ID, refused: false })]);
    expect(land()[0]).toContain("is live");
  });

  it.each([["on the queue", () => {}], ["cleared", settled]])("count with one after the cut-over, their question %s", (_, move) => {
    cut();
    approve(true);
    move();
    expect(refusals()).toEqual([]);
    expect(misses()).toEqual([]);
    expect(land()[0]).toContain("is live");
    expect(fs.readFileSync(docFile(), "utf8")).toContain(NEW);
  });

  it.each([["on the queue", () => {}], ["cleared", settled]])("are refused without one after the cut-over, their question %s, until the designer confirms them", (_, move) => {
    trial();
    approve(false);
    move();
    cut();
    expect(refusals()).toEqual([expect.stringContaining(`the designer's touch on ${ID} doesn't check out`)]);
    expect(status()).toBeUndefined();
    expect(answerWarning(p(), ID)).toContain("confirm it with one touch on the board's page /keys");
    expect(land()[0]).toContain("isn't changed by");
    expect(fs.readFileSync(docFile(), "utf8")).toBe(doc());
    expect(misses().at(-1)).toMatchObject({ reader: "knowledge-docs", id: ID, refused: true });

    const open = openApprovals(repo, keysNow());
    expect(open.map((x: { id: string }) => x.id)).toEqual([ID]);
    const { lines, changed } = confirmLines(repo, keysNow(), [open[0].key]);
    expect(changed).toBe(false);
    row([ID], key.sign(pressPayload({ project: repo, items: lines })), "confirm");
    expect(openApprovals(repo, keysNow())).toEqual([]);
    expect(refusals()).toEqual([]);
    // its card landed while it was refused, so any merge writes it now
    expect((landRules(p(), {}) as string[])[0]).toContain("is live");
  });

  it("are refused when the stamp in the bell was written by hand beside a signature for another answer", () => {
    cut();
    approve(false);
    const items = touchLines(repo, read(data("decisions.json")), [{ id: ID, words: "Yes" }], () => null);
    row([ID], key.sign(pressPayload({ project: repo, items: [{ ...items[0], words: "No" }] })));
    expect(refusals()).toEqual([expect.stringContaining("other words were signed")]);
  });

  it("are refused when the words signed for were another rule's change", () => {
    cut();
    approve(true);
    const items = touchLines(repo, read(data("decisions.json")), [{ id: ID, words: "Yes" }], () => null);
    expect(items[0].rule).toMatch(/^[0-9a-f]{64}$/);
    settled();
    row([ID], key.sign(pressPayload({ project: repo, items: [{ ...items[0], rule: "0".repeat(64) }] })));
    expect(refusals()).toEqual([expect.stringContaining("other words for the rule were signed")]);
  });

  it("once written but not committed, are committed only with a signature after the cut-over", () => {
    trial();
    approve(false);
    write(docFile(), doc().replace("Written 2026-12-01.", "Written 2026-12-02."));
    expect(land()[0]).toContain("had other changes waiting");
    settled();
    git(data(), "add", "-A");
    expect(hook()).toEqual({ code: 0, err: "" });
    cut();
    expect(hook()).toEqual({ code: 1, err: expect.stringContaining(`the approval of ${ID} kept for it doesn't count: the designer's touch on ${ID} doesn't check out`) });
  });
});
