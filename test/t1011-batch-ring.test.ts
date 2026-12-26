// T1011: approvals sent from the tray go as one batch. A permission prompt among them rings nobody, as one answered alone
// doesn't: its own hook (core/permission.mjs) reads the answer, not the PM (security review 2, finding 5).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

let dir: string, root: string, data: string, mod: typeof import("../core/board/actions.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const answers = () => JSON.parse(fs.readFileSync(path.join(data, "decisions-answers.json"), "utf8"));

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1011-"));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  put(path.join(data, "config.json"), { name: "proj", dataDir: ".ringmaster" });
  put(path.join(data, "decisions-answers.json"), {});
  put(path.join(data, "decisions.json"), {
    decide: [{ id: "D-T1m", title: "Merge: the first one (T1)", q: "Merge it?", options: ["Merge", "Not now"], branch: "feature/t1-first" }], look: [],
    run: [{ id: "P-eng1-1", title: "eng1 asks: rm -rf build", what: "w", commands: ["rm -rf build"], options: ["Allow", "Deny"], member: "eng1", auto: "permission" }],
  });
});

it("one permission and one merge: both are saved, and it rings for the merge alone", () => {
  expect(mod.apply(root, { kind: "answers", answers: [{ id: "P-eng1-1", text: "Allow" }, { id: "D-T1m", text: "Merge" }] })).toBe("");
  expect(answers()).toEqual({ "P-eng1-1": "Allow", "D-T1m": "Merge" });
  expect(bells()).toEqual([expect.objectContaining({ kind: "answer", id: "D-T1m", text: "Merge" })]);
});

it("a permission alone in the batch rings nobody", () => {
  expect(mod.apply(root, { kind: "answers", answers: [{ id: "P-eng1-1", text: "Allow" }] })).toBe("");
  expect(answers()).toEqual({ "P-eng1-1": "Allow" });
  expect(bells()).toEqual([]);
});
