// T396: every answer in Your work (decide, look, run, both halves of a pair) takes images, as a to-do does. The board's
// answer action keeps them in decisions-answer-images.json, beside the words (never in them, so approves(), the merge
// guard and every other reader of decisions-answers.json read the words unchanged), and rings them on the bell line;
// `ringmaster answer` names them on decided.md's line and clears them with the answer. A bare Merge, Good or Done that
// carries images isn't routine: the doorbell rings the PM with it rather than merging or clearing on its own (that half
// is doorbell/tests/routine.test.tsx's: the doorbell's code loads in its own runner, not here).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readLedger } from "../core/ledger.mjs";
import { approves, lookApproves } from "../core/stack.mjs";
import { lookOnly, pairAnswers } from "../board/src/pairs";

const CORE = path.resolve(__dirname, "..") + "/core";
let dir: string, root: string, data: string;
let mod: typeof import("../core/board/actions.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const answers = () => read(path.join(data, "decisions-answers.json")) as Record<string, string>;
const imagesFile = () => { try { return read(path.join(data, "decisions-answer-images.json")) as Record<string, string[]>; } catch { return {}; } };
const queue = () => read(path.join(data, "decisions.json"));
/** An attachment as the upload stores it (the answer checks only that it is ours and on disk). */
const pic = (name: string) => { put(path.join(data, "attachments", name), "x"); return `attachments/${name}`; };
const abs = (rel: string) => path.join(data, rel);
/** `ringmaster answer <args>` on the project, as the PM runs it. */
const answerCli = (...args: string[]) => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
  return spawnSync("node", [`${CORE}/answer.mjs`, ...args], {
    encoding: "utf8", cwd: root,
    env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" },
  });
};
const ledgerLine = (id: string) => fs.readFileSync(path.join(data, "decided.md"), "utf8").split("\n").find(l => l.startsWith(`- ${id} · `));

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t396-"));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  put(path.join(data, "config.json"), { name: "proj", dataDir: ".ringmaster" });
  put(path.join(data, "decisions-answers.json"), {});
  put(path.join(data, "decisions.json"), {
    decide: [{ id: "D1", title: "Which header?", q: "Which header?", options: ["Blue", "Red"], rec: "Blue", feature: "Header" }, { id: "D2", title: "Merge T9?", q: "Merge T9?", rec: "Merge", branch: "feature/t9", head: "abc1234" }],
    look: [{ id: "L1", title: "The header", what: "The header's gap", branch: "feature/t8", verifiedAt: "def5678", feature: "Header" }, { id: "L2", what: "T9's row", for: "D2", branch: "feature/t9", verifiedAt: "abc1234" }],
    run: [{ id: "R1", title: "Log in", what: "gh auth login", commands: ["gh auth login"], routine: true }, { id: "R-perm", what: "eng1 asks", commands: ["x"], auto: "permission", options: ["Allow", "Deny"] }],
  });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
});

describe("an answer with images (T396)", () => {
  it("a decide's: the words alone in decisions-answers.json, the paths beside them, rung with the bell line; ringmaster answer names them on decided.md's line and clears them", () => {
    const a = pic("d1-aa.png"), b = pic("d1-bb.jpg");
    expect(mod.apply(root, { kind: "answer", id: "D1", text: "Blue: like this", images: [a, b] })).toBe("");
    expect(answers()).toEqual({ D1: "Blue: like this" });
    expect(imagesFile()).toEqual({ D1: [abs(a), abs(b)] });
    expect(bells()).toEqual([expect.objectContaining({ kind: "answer", id: "D1", text: "Blue: like this", images: [abs(a), abs(b)] })]);

    const r = answerCli("D1");
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(ledgerLine("D1")).toContain(` · Which header? — Blue: like this · Images: ${abs(a)}, ${abs(b)} [rec: Blue · with]`);
    const [s] = readLedger(path.join(data, "decided.md"));
    expect(s.entries[0]).toMatchObject({ id: "D1", answer: `Blue: like this · Images: ${abs(a)}, ${abs(b)}`, rec: "Blue", bucket: "with" });
    expect(imagesFile()).toEqual({});
    expect(answers()).toEqual({});
  });

  it("a look's Good with an image: the words still read Good to the merge guard; the bell line carries the image (so the doorbell rings it)", () => {
    const a = pic("l1-aa.png");
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Good", images: [a] })).toBe("");
    // the merge guard reads the words unchanged: Good still approves the merge the PM runs
    expect(answers().L1).toBe("Good");
    expect(lookApproves(answers().L1)).toBe(true);
    expect(bells()).toEqual([expect.objectContaining({ kind: "answer", id: "L1", text: "Good", images: [abs(a)] })]);

    // a Good with images isn't bare: decided.md gets the look's line, with them
    expect(answerCli("L1").status).toBe(0);
    expect(ledgerLine("L1")).toMatch(new RegExp(`· The header — Good · Images: ${abs(a).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\[look\\]$`));
  });

  it("a pair's: each half carries its own, in one write and one ring", () => {
    const a = pic("p-aa.png"), b = pic("p-bb.webp");
    expect(mod.apply(root, { kind: "answers", answers: [{ id: "L2", text: "Good", images: [a] }, { id: "D2", text: "Merge", images: [b] }] })).toBe("");
    expect(answers()).toEqual({ L2: "Good", D2: "Merge" });
    expect(approves(answers().D2, queue().decide[1])).toBe(true);
    expect(imagesFile()).toEqual({ L2: [abs(a)], D2: [abs(b)] });
    expect(bells().map(x => [x.id, x.images])).toEqual([["L2", [abs(a)]], ["D2", [abs(b)]]]);
  });

  it("a run's Done takes them; a permission prompt takes none", () => {
    const a = pic("r-aa.png");
    expect(mod.apply(root, { kind: "answer", id: "R1", text: "Done", images: [a] })).toBe("");
    expect(bells()).toEqual([expect.objectContaining({ id: "R1", images: [abs(a)] })]);
    expect(mod.apply(root, { kind: "answer", id: "R-perm", text: "Deny: not that", images: [a] })).toMatch(/permission prompt takes no images/);
    expect(answers()).toEqual({ R1: "Done" });
  });

  it("a new answer without images drops the old ones; a withdrawal too; an answer cleared elsewhere is pruned at the next write", () => {
    const a = pic("x-aa.png");
    mod.apply(root, { kind: "answer", id: "D1", text: "Blue", images: [a] });
    mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: the gap", images: [a] });
    expect(Object.keys(imagesFile())).toEqual(["D1", "L1"]);
    mod.apply(root, { kind: "answer", id: "D1", text: "Red" });
    expect(imagesFile()).toEqual({ L1: [abs(a)] });
    mod.apply(root, { kind: "answer", id: "L1", text: "" });
    expect(imagesFile()).toEqual({});
    // cleared by another path (a release, withdraw.mjs): the answers file lost it, the images file is tidied next time
    mod.apply(root, { kind: "answer", id: "L1", text: "Good", images: [a] });
    put(path.join(data, "decisions-answers.json"), {});
    mod.apply(root, { kind: "answer", id: "R1", text: "Done" });
    expect(imagesFile()).toEqual({});
  });

  it("an answer from before T396 (T382: its images as the text's last line) reaches decided.md with them", () => {
    put(path.join(data, "decisions-answers.json"), { L1: "Needs work: the gap\nImages: /d/attachments/a-1.png, /d/attachments/b-2.jpg" });
    expect(answerCli("L1").status).toBe(0);
    expect(ledgerLine("L1")).toMatch(/— Needs work: the gap · Images: \/d\/attachments\/a-1\.png, \/d\/attachments\/b-2\.jpg \[look\]$/);
  });
});

describe("the board's Send carries each answer's images (T396)", () => {
  it("pairAnswers and lookOnly add images only when there are some", () => {
    expect(pairAnswers({ look: "L2", decide: "D2" }, { verdict: "Good", notes: "", images: ["attachments/a.png"] }, { option: "Merge", notes: "", images: [] }))
      .toEqual([{ id: "L2", text: "Good", images: ["attachments/a.png"] }, { id: "D2", text: "Merge" }]);
    expect(pairAnswers({ look: "L2", decide: "D2" }, { verdict: "Good", notes: "" }, { option: null, notes: "later", images: ["attachments/b.png"] }))
      .toEqual([{ id: "L2", text: "Good" }, { id: "D2", text: "later", images: ["attachments/b.png"] }]);
    expect(lookOnly("L2", "Needs work", "the row", ["attachments/a.png"])).toEqual([{ id: "L2", text: "Needs work: the row", images: ["attachments/a.png"] }]);
    expect(lookOnly("L2", "Needs work", "the row")).toEqual([{ id: "L2", text: "Needs work: the row" }]);
  });
});
