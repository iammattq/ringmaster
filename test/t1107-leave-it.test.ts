// T1107: an option that only means "leave it" is taken off as an answer is saved, by a short fixed list and never by a guess.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseOptions, withoutIdle } from "../core/board/options.mjs";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const IDLE = ["Leave it", "Leave it as it is", "Leave it as is", "Keep it as it is", "Keep both as they are", "Do nothing", "Not now", "No change", "LEAVE IT AS IT IS.", "Leave it for now", "Leave it as it is, for now.", "**Do nothing**"];
const REAL = ["Keep 0.97.0", "Keep generating music for now", "Leave it to the PM", "Leave the lamp off", "Keep it", "Task: Leave it as it is", "Do nothing on Sundays", "Park: not now"];

describe("withoutIdle", () => {
  for (const o of IDLE) it(`takes off "${o}", letters the rest again, and the block goes when it was alone`, () => {
    expect(withoutIdle(`Two ways.\n\nOptions:\na. Build the list\nb. ${o}\nc. Build the grid`)).toBe("Two ways.\n\nOptions:\na. Build the list\nb. Build the grid");
    expect(withoutIdle(`It landed.\n\n**Options:**\na. ${o}`)).toBe("It landed.");
    expect(withoutIdle(`It landed.\n\nOptions:\na. ${o}\n\nAdded to your To do: a lamp`)).toBe("It landed.\n\nAdded to your To do: a lamp");
  });
  for (const o of REAL) it(`keeps "${o}"`, () => {
    const text = `Two ways.\n\nOptions:\na. ${o}\nb. Build the grid`;
    expect(withoutIdle(text)).toBe(text);
  });
  it("leaves an answer with no options, or no words but them, as it is", () => {
    for (const text of ["Leave it as it is.", "", "Options:\na. Do nothing"]) expect(withoutIdle(text)).toBe(text);
  });
});

describe("the asker's answer", () => {
  let dir: string, asker: Any;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1107-"));
    fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({ projects: [] }));
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    vi.stubEnv("RINGMASTER_CLAUDE", path.join(dir, "no-claude"));
    asker = await import("../core/asker.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  let p: Any;
  const say = (text: string) => asker.answer(p, { id: "Q2", thread: "Q2", text: "and now?" }, { sleep: async () => {}, elsewhere: async () => ({ text: "", sent: null }), check: async () => ({ ok: true, text: "Good as it is" }), call: async () => ({ ok: true, text, session: "s1", ms: 1 }) });
  const saved = () => JSON.parse(fs.readFileSync(p.questionAnswers, "utf8"));
  beforeEach(async () => {
    const root = fs.mkdtempSync(path.join(dir, "proj-"));
    fs.mkdirSync(path.join(root, ".ringmaster"));
    fs.writeFileSync(path.join(root, ".ringmaster/config.json"), JSON.stringify({ name: "proj" }));
    p = (await import("../core/paths.mjs")).projectPaths(root);
    fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q1", at: "2026-12-01T10:00:00.000Z", text: "A lamp?" }, { id: "Q2", at: "2026-12-02T10:00:00.000Z", text: "and now?" }]));
  });
  it("is saved without one, and an answer saved before stays as it was", async () => {
    const old = { at: "2026-12-01T10:01:00.000Z", text: "Yes.\n\nOptions:\na. Leave it as it is" };
    fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q1: old }));
    await say("Two ways.\n\nOptions:\na. Leave it as it is\nb. Task: Build the lamp\nKind: other");
    expect(saved().Q2.text).toBe("Two ways.\n\nOptions:\na. Task: Build the lamp");
    expect(parseOptions(saved().Q2.text).options).toEqual(["Task: Build the lamp"]);
    expect(saved().Q1).toEqual(old);
  });
  it("in an idea's chat, a build guide keeps every word and its place in the answer", async () => {
    fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q2", at: "2026-12-02T10:00:00.000Z", text: "A lamp", brainstorm: true }]));
    const guide = "**Goal**: a lamp.\n\nOptions:\na. Leave it as it is";
    await say(`Here it is.\n\nBuild guide: The lamp\n${guide}\nKind: other`);
    const a = saved().Q2;
    expect(a.text).toContain(guide);
    expect(a.guide.title).toBe("The lamp");
  });
});
