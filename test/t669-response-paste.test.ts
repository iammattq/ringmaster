// T669: a long paste in a chat's response. The Respond box keeps a paste over the cap as a .txt chip (as the new-chat
// box does, T654) and sends it with the response; the server keeps it on the follow-up, names it to the answerer (the
// asker's prompt, or the PM's bell) by absolute path, and a later fresh session reads it in the thread. A response may be
// the chip alone. The asker's prompt is built by core/asker.mjs answer, its call stubbed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, KIND_ASK } from "../core/asker.mjs";
import { apply as applyTo } from "../board/src/apply.mjs";

type Job = { id: string; thread: string; text: string; full?: string; images?: string[]; brainstorm?: boolean };
let dir: string, root: string, data: string;
let jobs: Job[];
let mod: typeof import("../core/board/actions.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const REPORT = Array.from({ length: 80 }, (_, i) => `Line ${i + 1}: the build log says something long here`).join("\n");

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t669-"));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  jobs = [];
  mod.setAskerStarter((_p: unknown, job: Job) => { jobs.push(job); });
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => mod.setAskerStarter(null));

const answered = (id: string, text: string) => {
  const f = path.join(data, "question-answers.json");
  put(f, { ...(fs.existsSync(f) ? read(f) : {}), [id]: { at: new Date().toISOString(), text, session: "s-1" } });
};
const questions = () => read(path.join(data, "questions.json")) as Array<Record<string, unknown>>;
/** A thread Q1, answered, and a pasted text kept as the board's upload keeps it. */
function thread() {
  mod.apply(root, { kind: "question", text: "why does the build fail?" });
  answered("Q1", "Paste the log.");
  return (mod.saveText(root, Buffer.from(REPORT)) as { image: string }).image;
}
/** The asker's first call for `job`, its claude call stubbed. */
async function promptFor(job: Job) {
  const calls: { prompt: string }[] = [];
  const p = { project: root, data, name: "proj", config: {}, questionAnswers: path.join(data, "question-answers.json") };
  await answer(p, job, { call: async (a: { prompt: string; session?: string }) => { calls.push(a); return { ok: true, text: "Read it: line 80.", session: a.session }; }, sleep: async () => {}, uuid: () => "s9", now: () => new Date().toISOString() });
  return calls[0].prompt;
}

describe("a response's pasted text reaches the answerer (T669)", () => {
  it("words and a chip: kept on the follow-up, and the asker's prompt names the file to read whole", async () => {
    const txt = thread();
    expect(mod.apply(root, { kind: "question", text: "here it is", followUp: "Q1", images: [txt] })).toBe("");
    expect(questions().at(-1)).toMatchObject({ id: "Q2", followUp: "Q1", text: "here it is", images: [txt] });
    const job = jobs.at(-1)!;
    expect(job).toMatchObject({ id: "Q2", thread: "Q1", text: "Follow-up on Q1. The designer now responds: here it is", images: [path.join(data, txt)] });
    const prompt = await promptFor(job);
    expect(prompt).toContain("The designer now responds: here it is");
    expect(prompt.endsWith(`\n\nPasted text (the designer's words, read it whole): ${path.join(data, txt)}${KIND_ASK}`)).toBe(true);
  });

  it("a chip alone, no words: sent, the prompt saying so", async () => {
    const txt = thread();
    expect(mod.apply(root, { kind: "question", text: "  ", followUp: "Q1", images: [txt] })).toBe("");
    expect(questions().at(-1)).toMatchObject({ id: "Q2", text: "", images: [txt] });
    const job = jobs.at(-1)!;
    expect(job.text).toBe("Follow-up on Q1. The designer now responds with an attachment only (named below).");
    expect(await promptFor(job)).toContain(`responds with an attachment only (named below).\n\nPasted text (the designer's words, read it whole): ${path.join(data, txt)}`);
  });

  it("a later fresh session reads the earlier response's pasted text in the thread", () => {
    const txt = thread();
    mod.apply(root, { kind: "question", text: "here it is", followUp: "Q1", images: [txt] });
    answered("Q2", "Line 80 is the failure.");
    mod.apply(root, { kind: "question", text: "and the fix?", followUp: "Q1" });
    const job = jobs.at(-1)!;
    expect(job.images).toEqual([]);
    expect(job.full).toContain(`The designer responded: here it is\n\nPasted text (the designer's words, read it whole): ${path.join(data, txt)}\nYour answer: Line 80 is the failure.`);
  });

  it("the first question's images still ride with the turn, the response's after them", () => {
    const shot = (mod.saveText(root, Buffer.from("first")) as { image: string }).image;
    mod.apply(root, { kind: "question", text: "why?", images: [shot] });
    answered("Q1", "Paste the log.");
    const txt = (mod.saveText(root, Buffer.from(REPORT)) as { image: string }).image;
    mod.apply(root, { kind: "question", text: "here", followUp: "Q1", images: [txt] });
    expect(jobs.at(-1)!.images).toEqual([path.join(data, shot), path.join(data, txt)]);
  });

  it("the PM's route (asker off): the bell line carries the file by absolute path", () => {
    put(path.join(data, "config.json"), { name: "proj", asker: false });
    const txt = thread();
    expect(mod.apply(root, { kind: "question", text: "", followUp: "Q1", images: [txt] })).toBe("");
    expect(bells().at(-1)).toMatchObject({ kind: "question", id: "Q2", followUp: "Q1", images: [path.join(data, txt)] });
    expect(bells().at(-1).text).toContain("responds with an attachment only");
  });

  it("refuses an empty response with no chip, a file that isn't ours, and a recording", () => {
    thread();
    expect(mod.apply(root, { kind: "question", text: " ", followUp: "Q1" })).toBe("an empty question");
    expect(mod.apply(root, { kind: "question", text: "", followUp: "Q1", images: [] })).toBe("an empty question");
    expect(mod.apply(root, { kind: "question", text: "x", followUp: "Q1", images: ["attachments/nope.txt"] })).toMatch(/nope\.txt/);
    expect(questions()).toHaveLength(1);
  });
});

describe("the page's own copy of a response (apply.mjs, T669)", () => {
  const state = () => ({ ids: { last: { Q: 1 } }, questions: [{ id: "Q1", at: "t", text: "why?", answer: { at: "t", text: "Paste it." } }] }) as never;
  it("shows the response with its chip at once, words or none", () => {
    const r = applyTo(state(), { kind: "question", text: "", followUp: "Q1", images: ["attachments/a.txt"] }) as { state: { questions: { thread: object[] }[] } };
    expect(r.state.questions[0].thread).toEqual([{ id: "Q2", at: expect.any(String), text: "", images: ["attachments/a.txt"], followUp: "Q1" }]);
    expect((applyTo(state(), { kind: "question", text: "", followUp: "Q1" }) as { error: string }).error).toBe("an empty question");
  });
});

describe("a response's image reaches the answerer (T680)", () => {
  it("kept on the follow-up; the asker's prompt names it under Images, by absolute path", async () => {
    mod.apply(root, { kind: "question", text: "why does the card look wrong?" });
    answered("Q1", "Send a screenshot.");
    const shot = (mod.saveImage(root, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])) as { image: string }).image;
    expect(shot).toMatch(/\.png$/);
    expect(mod.apply(root, { kind: "question", text: "", followUp: "Q1", images: [shot] })).toBe("");
    expect(questions().at(-1)).toMatchObject({ id: "Q2", followUp: "Q1", text: "", images: [shot] });
    const job = jobs.at(-1)!;
    expect(job.images).toEqual([path.join(data, shot)]);
    const prompt = await promptFor(job);
    expect(prompt).toContain(`responds with an attachment only (named below).\n\nImages: ${path.join(data, shot)}${KIND_ASK}`);
  });
});
