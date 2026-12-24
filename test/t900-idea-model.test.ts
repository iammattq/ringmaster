// T900: an idea's chat is answered by the model picked for it. The board's action keeps the pick on the idea; the asker
// answers its next reply, and each after it, with that model on the session the chat already has. The picker, New chat
// and the hidden For you are in t900-idea-chat.test.ts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apply as pageApply } from "../board/src/apply.mjs";
import { IDEA_MODEL_ON_BOARD, apply, setAskerStarter } from "../core/board/actions.mjs";
import { answer, claudeArgs, MODEL, threadSession } from "../core/asker.mjs";
import { projectPaths } from "../core/paths.mjs";

let dir: string, root: string, p: ReturnType<typeof projectPaths>;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const jobs: Any[] = [], calls: Any[] = [];
let session = 0;
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const question = (id: string) => read(p.questions).find((q: Any) => q.id === id);
const idea = (more: object = {}) => apply(root, { kind: "question", text: "Should each wire hum?", brainstorm: true, ...more } as Any, { designer: true });
const say = (text = "And at night?", followUp = "Q1") => apply(root, { kind: "question", text, followUp } as Any, { designer: true });
const pick = (model: unknown, id = "Q1") => apply(root, { kind: "idea-model", id, model } as Any, { designer: true });
/** the newest job answered, its call kept: a new session's id is made here, a resumed one keeps its own */
const run = (job = jobs.at(-1)) => answer(p, job, { sleep: async () => {}, call: async (a: Any) => {
  calls.push(a);
  return { ok: true, text: "It could.\nKind: answer", session: a.resume ?? `s${++session}`, cost: calls.length };
} } as Any);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t900-"));
  root = path.join(dir, "idea-project");
  fs.mkdirSync(path.join(root, ".ringmaster"), { recursive: true });
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
  vi.stubEnv("RINGMASTER_ASKER", "");
  vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
  // a Feature pick is refused where no `claude` is installed, as on GitHub's runners: any executable stands in
  vi.stubEnv("CLAUDE_BIN", process.execPath);
  p = projectPaths(root);
  jobs.length = calls.length = session = 0;
  setAskerStarter((_p: unknown, job: Any) => jobs.push(job));
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

it("answers on Opus until a model is picked", async () => {
  expect(idea()).toBe("");
  await run();
  expect(say()).toBe("");
  await run();
  expect(MODEL.brainstorm).toBe("opus");
  expect(calls.map(c => c.model)).toEqual(["opus", "opus"]);
  expect(question("Q1").chatModel).toBeUndefined();
});

it("keeps the pick on the idea, and uses it from the next reply on, on the chat's own session", async () => {
  idea();
  await run();
  expect(pick("sonnet")).toBe("");
  expect(question("Q1").chatModel).toBe("sonnet");
  expect(calls).toHaveLength(1); // a pick asks nothing
  say();
  await run();
  expect(calls[1]).toMatchObject({ model: "sonnet", resume: "s1" });
  const args = claudeArgs(calls[1]);
  expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2)).toEqual(["--model", "sonnet"]);
  expect(args).toContain("--resume");
  // the session's record follows, its running cost and its start kept
  expect(threadSession(p, "Q1")).toMatchObject({ session: "s1", model: "sonnet", total: 2 });
  say("One more");
  await run();
  expect(calls[2]).toMatchObject({ model: "sonnet", resume: "s1" });
  expect(pick("fable")).toBe("");
  say("And now?");
  await run();
  expect(calls[3]).toMatchObject({ model: "fable", resume: "s1" });
});

it("says Sonnet for an Ask that grew into an idea, whose session stays on it, and moves it when another is picked", async () => {
  apply(root, { kind: "question", text: "Which rim?" } as Any, { designer: true });
  await run();
  say("And on the phone?");
  await run();
  expect(question("Q1").chatModel).toBeUndefined();
  say("What about thinner?");
  await run();
  expect(question("Q1")).toMatchObject({ brainstorm: true, chatModel: "sonnet" });
  expect(question("Q3").model).toBe("sonnet");
  expect(calls.map(c => c.model)).toEqual(["sonnet", "sonnet", "sonnet"]);
  expect(pick("opus")).toBe("");
  say("And now?");
  await run();
  expect(calls[3]).toMatchObject({ model: "opus", resume: "s1" });
});

it("is picked on the sample board too, which has no server", () => {
  const state = { at: "2026-12-01T10:00:00Z", questions: [{ id: "Q1", at: "2026-12-01T10:00:00Z", text: "Hum?", brainstorm: true }], ideas: [{ id: "Q1", state: "active" }] } as Any;
  expect((pageApply(state, { kind: "idea-model", id: "Q1", model: "fable" } as Any) as Any).state.questions[0].chatModel).toBe("fable");
  expect((pageApply(state, { kind: "idea-model", id: "Q1", model: "haiku" } as Any) as Any).error).toBe("an idea's model is opus, sonnet or fable");
  expect((pageApply(state, { kind: "idea-model", id: "Q7", model: "opus" } as Any) as Any).error).toMatch(/no idea Q7/);
});

it("takes a pick from the board's own page only: it chooses who is paid for the replies, Fable among them", async () => {
  idea();
  await run();
  for (const model of ["fable", "sonnet", "opus"]) expect(apply(root, { kind: "idea-model", id: "Q1", model } as Any)).toBe(IDEA_MODEL_ON_BOARD);
  expect(question("Q1").chatModel).toBeUndefined();
});

it("leaves the reply being written on the model it was asked of", async () => {
  idea();
  await run();
  say();
  const asked = jobs.at(-1);
  pick("fable");
  await run(asked);
  expect(calls[1].model).toBe("opus");
  say("Next");
  await run();
  expect(calls[2].model).toBe("fable");
});

it("says on each message which model it was asked of, so a later pick renames none before it", async () => {
  idea();
  await run();
  pick("sonnet");
  say();
  await run();
  pick("fable");
  const turns = read(p.questions).filter((q: Any) => q.followUp === "Q1");
  expect(question("Q1").model).toBeUndefined();
  expect(turns.map((t: Any) => t.model)).toEqual(["sonnet"]);
});

it("keeps one idea's pick off the others", async () => {
  idea(); await run();
  idea(); await run();
  expect(pick("sonnet", "Q1")).toBe("");
  say("And here?", "Q2");
  await run();
  expect(calls[2].model).toBe("opus");
});

it("takes the model's place in a Feature's pick, its effort kept", async () => {
  expect(idea({ featurePick: { agent: "claude", model: "opus", effort: "high" } })).toBe("");
  await run();
  expect(pick("sonnet")).toBe("");
  say();
  await run();
  expect(calls[1]).toMatchObject({ model: "sonnet", effort: "high", resume: "s1" });
});

it.each([["haiku"], ["opus; rm -rf"], [""], [undefined], [{ model: "opus" }], ["constructor"]])("refuses %j as a model, and keeps nothing", async (model) => {
  idea();
  await run();
  expect(pick(model)).toMatch(/opus, sonnet or fable/i);
  expect(question("Q1").chatModel).toBeUndefined();
});

it("refuses an idea that isn't here, a message in one, and one Codex answers", async () => {
  expect(pick("sonnet", "Q9")).toMatch(/no idea Q9/);
  idea();
  await run();
  say();
  await run();
  expect(pick("sonnet", jobs.at(-1).id)).toMatch(/no idea/);
  const qs = read(p.questions);
  fs.writeFileSync(p.questions, JSON.stringify(qs.map((q: Any) => (q.id === "Q1" ? { ...q, featurePick: { agent: "codex", model: "gpt-6.3-astra" } } : q))));
  expect(pick("sonnet")).toMatch(/Codex/);
  expect(question("Q1").chatModel).toBeUndefined();
});
