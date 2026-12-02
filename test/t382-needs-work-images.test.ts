// T382: a look's Needs work takes images, as a question does. Since T396 every answer does (test/t396-answer-images.test.ts),
// kept beside the words in decisions-answer-images.json, never in them: the bell line carries them (the doorbell's ring
// line: doorbell/tests/bell.test.tsx) and `ringmaster answer` keeps them on decided.md's line. A recording, a path not
// ours or a fifth image is refused, and an answer without images reads as before. An answer written before T396, its
// images as the text's last line "Images: <absolute paths>", still reaches decided.md with them.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readLedger } from "../core/ledger.mjs";
import { answerWords } from "../board/src/decisionText";
import { slotGone } from "../board/src/gone";

const CORE = path.resolve(__dirname, "..") + "/core";
let dir: string, root: string, data: string;
let mod: typeof import("../core/board/actions.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const answers = () => read(path.join(data, "decisions-answers.json")) as Record<string, string>;
const imagesFile = () => { try { return read(path.join(data, "decisions-answer-images.json")) as Record<string, string[]>; } catch { return {}; } };
/** An attachment as the upload stores it (the answer checks only that it is ours and on disk). */
const pic = (name: string) => { put(path.join(data, "attachments", name), "x"); return `attachments/${name}`; };
const abs = (rel: string) => path.join(data, rel);

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t382-"));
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
    decide: [{ id: "D1", q: "Ship it?" }, { id: "D2", q: "Merge T9?" }],
    look: [{ id: "L1", title: "The header", what: "The header's gap", feature: "Header" }, { id: "L2", what: "T9's row", for: "D2" }],
    run: [],
  });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
});

describe("a look's Needs work with images (T382)", () => {
  it("end to end: the board action, the answers file, the bell line and decided.md's line", () => {
    const a = pic("m1-aa.png"), b = pic("m2-bb.jpg");
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: the gap is off", images: [a, b] })).toBe("");
    const text = "Needs work: the gap is off";
    expect(answers().L1).toBe(text);
    expect(imagesFile()).toEqual({ L1: [abs(a), abs(b)] });
    expect(bells()).toEqual([expect.objectContaining({ kind: "answer", id: "L1", text, images: [abs(a), abs(b)] })]);

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    const r = spawnSync("node", [`${CORE}/answer.mjs`, "L1"], {
      encoding: "utf8", cwd: root,
      env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" },
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const [s] = readLedger(path.join(data, "decided.md"));
    expect(s.feature).toBe("Header");
    expect(s.entries[0]).toMatchObject({ id: "L1", look: true, answer: `Needs work: the gap is off · Images: ${abs(a)}, ${abs(b)}` });
    expect(fs.readFileSync(path.join(data, "decided.md"), "utf8")).toContain(`— Needs work: the gap is off · Images: ${abs(a)}, ${abs(b)} [look]`);
    expect(imagesFile()).toEqual({});
  });

  it("a pair's Needs work sent from step 1 carries them too, and still ends the pair", () => {
    const a = pic("m3-cc.webp");
    expect(mod.apply(root, { kind: "answers", answers: [{ id: "L2", text: "Needs work: the row wraps", images: [a] }] })).toBe("");
    expect(answers().L2).toBe("Needs work: the row wraps");
    expect(imagesFile()).toEqual({ L2: [abs(a)] });
    expect(read(path.join(data, "decisions.json")).decide.map((d: { id: string }) => d.id)).toEqual(["D1"]);
    expect(bells()).toEqual([expect.objectContaining({ kind: "answer", id: "L2", text: "Needs work: the row wraps", images: [abs(a)], withdrew: "D2" })]);
  });

  it("an answer without images reads as before; an empty list is none", () => {
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: the gap", images: [] })).toBe("");
    expect(mod.apply(root, { kind: "answer", id: "D1", text: "Yes" })).toBe("");
    expect(answers()).toEqual({ L1: "Needs work: the gap", D1: "Yes" });
  });

  it("typed words whose last line reads 'Images: ...' aren't images: the line is dropped (review 1)", () => {
    expect(mod.apply(root, { kind: "answer", id: "D1", text: "Yes\nImages: /etc/passwd" })).toBe("");
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: the gap\n  Images: a.png\nImages: b.png", images: [] })).toBe("");
    expect(mod.apply(root, { kind: "answers", answers: [{ id: "L2", text: "Needs work: the row\nImages: /x.png" }] })).toBe("");
    expect(answers()).toEqual({ D1: "Yes", L1: "Needs work: the gap", L2: "Needs work: the row" });
    expect(bells().map(b => b.text)).toEqual(["Yes", "Needs work: the gap", "Needs work: the row"]);
  });

  it("refuses images it can't take; nothing is written", () => {
    const a = pic("m4-dd.png");
    const four = ["m5-a.png", "m5-b.png", "m5-c.png", "m5-d.png"].map(pic);
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: x", images: [...four, a] })).toMatch(/4 images at most/);
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: x", images: [pic("m6-ee.mp4")] })).toMatch(/images only/);
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: x", images: ["attachments/nope-1.png"] })).not.toBe("");
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: x", images: ["../config.json"] })).not.toBe("");
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "Needs work: x", images: "a.png" as unknown as string[] })).toBe("images must be a list");
    expect(mod.apply(root, { kind: "answers", answers: [{ id: "L2", text: "Good", images: [a] }, { id: "D2", text: "Merge", images: [...four, a] }] })).toMatch(/4 images at most/);
    expect(mod.apply(root, { kind: "answer", id: "L1", text: "", images: [a] })).toMatch(/say what you see/);
    expect(answers()).toEqual({});
    expect(imagesFile()).toEqual({});
    expect(bells()).toEqual([]);
  });
});

describe("the board shows the words, not the images' paths (T382, review 1)", () => {
  it("a closed card's Answered line and a release's decision line drop the Images line", () => {
    const text = "Needs work: the gap\nImages: /d/attachments/a-1.png, /d/attachments/b-2.jpg";
    expect(slotGone({ kind: "look", id: "L1", title: "x" }, { answers: { L1: text }, queue: { decide: [], look: [] } } as never, []).why).toBe("Answered: Needs work: the gap");
    expect(answerWords("Needs work: the gap · Images: /d/attachments/a-1.png")).toBe("Needs work: the gap");
    expect(answerWords("Merge · after T9")).toBe("Merge · after T9");
  });
});
