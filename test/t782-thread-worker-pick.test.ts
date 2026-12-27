// T782: a worker the designer picks in a thread or a decide starts the card. A Task:/Study: option ending in
// `[worker: codex …]` carries that worker onto the card as the designer's pick when they press it (studies too); and
// `ringmaster next pick <id> --agent … --decide <D-id>` sets a queued or taken card's worker from an answered decide
// naming it, so `ringmaster team` starts it with no AGENT=. A PM-only AGENT= with no designer source is still refused.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { workerOf } from "../core/board/options.mjs";
import { boardBell, cardDigest, shownRev, workerDecide } from "../core/pm-config.mjs";
import { CORE, dir, data, repo, write, read, state } from "./helpers/agy-member";
import { cenv } from "./helpers/codex-member";

describe("an option's worker tag (workerOf)", () => {
  it("reads [worker: <agent>] and [worker: <agent> <model>] at the end; gemini is agy; the words lose the tag", () => {
    expect(workerOf("map the flows [worker: codex gpt-6.3-astra]")).toEqual({ agent: "codex", model: "gpt-6.3-astra", words: "map the flows" });
    expect(workerOf("map the flows [Worker: Codex]")).toEqual({ agent: "codex", words: "map the flows" });
    expect(workerOf("x [worker: gemini]")).toEqual({ agent: "agy", words: "x" });
    // punctuation after the tag still reads
    expect(workerOf("map the flows [worker: codex].")).toEqual({ agent: "codex", words: "map the flows" });
    expect(workerOf("x [worker: codex gpt-6.3-astra]!")).toEqual({ agent: "codex", model: "gpt-6.3-astra", words: "x" });
    expect(workerOf("x [worker: claude sonnet]")).toEqual({ agent: "claude", model: "sonnet", words: "x" });
    expect(workerOf("no tag here")).toEqual({ words: "no tag here" });
    // a tag in the middle isn't one
    expect(workerOf("x [worker: codex] then more")).toEqual({ words: "x [worker: codex] then more" });
  });
  it("a tag naming no worker is an error, not silently the default", () => {
    expect(workerOf("x [worker: codx]").error).toMatch(/names no worker/);
    expect(workerOf("x [worker: codex a b]").error).toMatch(/names no worker/);
  });
});

describe("workerDecide", () => {
  const OPT = "Start T780 on Codex now [worker: codex]";
  const sections = (more: Record<string, unknown> = {}, id = "D-T780worker") => [{ feature: "Flow map", entries: [{ id, date: "2026-12-21", title: "T780 flow map: wait for Codex?", answer: OPT, ...more }] }];
  // a press of a decide option: the board stamps the designer and the option (actions.mjs saveAnswers, pressed)
  // and the project and card it was for, with the card's text as it was (its digest)
  const CARD = { id: "T780", text: "Study: map the flows" };
  const at = { project: "/p", card: "T780", cardDigest: cardDigest(CARD) };
  const bell = (text = OPT, more: Record<string, unknown> = { designer: true, option: text, ...at }, id = "D-T780worker") => [{ kind: "answer", id, text, ...more }];
  // the ledger records the newest bell answer, as `ringmaster answer` does
  const check = (o: Record<string, unknown> = {}) => {
    const bells = (o.bells as Array<{ text?: string }> | undefined) ?? bell();
    const answer = bells.length === 1 ? bells[0].text : OPT;
    return workerDecide({ sections: sections({ answer }), bells, id: "D-T780worker", agent: "codex", codes: ["T780"], card: CARD, project: "/p", ...o });
  };
  it("accepts the designer's pressed option whose [worker: …] tag names the worker, on a decide about the card", () => {
    expect(check()).toMatchObject({ entry: { id: "D-T780worker" }, option: OPT, worker: { agent: "codex" }, namesModel: false });
    expect(check({ model: "gpt-6.3-astra" }).namesModel).toBe(false);
    expect(check({ id: "d-t780worker", codes: ["T783", "T780"] }).error).toBeUndefined();
    const astra = bell("Start it on Astra [worker: codex gpt-6.3-astra]");
    expect(check({ bells: astra, model: "gpt-6.3-astra" })).toMatchObject({ worker: { agent: "codex", model: "gpt-6.3-astra" }, namesModel: true });
    // the option names the model, so it holds with no --model too
    expect(check({ bells: astra }).namesModel).toBe(true);
  });
  it("free text picks no worker: words not pressed as an option, an option with notes, an untagged option", () => {
    for (const words of ["start it on codex now", "yes, Codex", "I see codex have over %50 of its weekly usage left. start it on codex now"])
      expect(check({ bells: bell(words, { designer: true }) }).error, words).toMatch(/isn't one of its options pressed on the board .*written words pick no worker/);
    // the board sends a press with notes as "option: notes"; the notes may turn it around
    const noted = `${OPT}: actually not Codex, wait for Claude`;
    expect(check({ bells: bell(noted, { designer: true, option: OPT, ...at }) }).error).toMatch(/its option with notes/);
    expect(check({ bells: bell("Start it on Codex") }).error).toMatch(/names no worker \(no \[worker: …\] tag/);
    expect(check({ bells: bell("Start it [worker: codx]") }).error).toMatch(/names no worker: write \[worker:/);
    // the refusal names the way to ask
    expect(check({ bells: bell("go", { designer: true }) }).error).toMatch(/Put an option ending in \[worker: codex\] on a decide about the card/);
  });
  it("refuses a press for another project, for no card on the board, or for the card's old words", () => {
    expect(check({ project: "/q" }).error).toMatch(/has no answer from the designer on the board's bell/);
    // a line naming no project is newest still, and not this project's
    expect(check({ bells: bell(OPT, { designer: true, option: OPT, card: "T780", cardDigest: cardDigest(CARD) }) }).error).toMatch(/press on the board wasn't for this project \(\/p\)/);
    expect(check({ bells: bell(OPT, { designer: true, option: OPT, project: "/p" }) }).error).toMatch(/pressed when T780 wasn't on the board/);
    expect(check({ bells: bell(OPT, { designer: true, option: OPT, ...at, card: "T781" }) }).error).toMatch(/pressed when T780 wasn't on the board/);
    // the page sent no revision, or the decide's own words changed under it (round 6)
    expect(check({ bells: bell(OPT, { designer: true, option: OPT, project: "/p", card: "T780" }) }).error).toMatch(/press doesn't say which version of T780 the board showed/);
    expect(check({ bells: bell(OPT, { designer: true, option: OPT, ...at, decideChanged: true }) }).error).toMatch(/D-T780worker's question or options changed between the designer opening it and pressing/);
    // edited after the press, or unqueued, rewritten and queued again under its code
    expect(check({ card: { ...CARD, text: "Study: map the flows, then rebuild the board" } }).error).toMatch(/T780's text or images changed since the designer saw it and pressed D-T780worker's option/);
    expect(check({ card: undefined }).error).toMatch(/text or images changed/);
    // another project's newer press on a shared state bell is that project's: it neither picks nor knocks this one out
    const mine = { ...bell()[0], at: "2026-12-21T10:00:00Z" };
    expect(check({ bells: [mine, { ...mine, project: "/q", text: "Wait [worker: claude]", option: "Wait [worker: claude]", at: "2026-12-21T11:00:00Z" }] }).error).toBeUndefined();
  });
  it("refuses a press from before the card came off the queue (unqueued on the board, a dropped idea, next unqueue)", () => {
    const pressed = { ...bell()[0], at: "2026-12-21T10:00:00Z" };
    const cancel = (at?: string) => ({ kind: "cancel", id: "T780", whose: "PM", ...(at ? { at } : {}) });
    expect(check({ bells: [pressed, cancel("2026-12-21T11:00:00Z")] }).error).toMatch(/T780 came off the queue after the designer pressed D-T780worker's option/);
    // by the bell's order, not its clock: a cancel after the press refuses whatever its time, one before it doesn't
    expect(check({ bells: [pressed, cancel()] }).error).toMatch(/came off the queue/);
    expect(check({ bells: [pressed, cancel("2026-12-21T09:00:00Z")] }).error).toMatch(/came off the queue/);
    expect(check({ bells: [cancel("2026-12-21T11:00:00Z"), pressed] }).error).toBeUndefined();
    // round 4: a cancel naming another project (a shared state bell) is that one's; one naming none still counts
    expect(check({ bells: [pressed, { ...cancel(), project: "/q" }] }).error).toBeUndefined();
    expect(check({ bells: [pressed, { ...cancel(), project: "/p" }] }).error).toMatch(/came off the queue/);
    expect(check({ bells: [pressed], unqueued: [{ id: "T780", unqueued: { why: "x", at: "2026-12-21T11:00:00Z" } }] }).error).toMatch(/came off the queue/);
    expect(check({ bells: [pressed], unqueued: [{ id: "T780", unqueued: { why: "x", at: "2026-12-21T09:00:00Z" } }] }).error).toBeUndefined();
  });
  it("refuses an option for another worker or another model", () => {
    expect(check({ bells: bell("Start it on Claude [worker: claude]") }).error).toMatch(/picks Claude, not Codex/);
    expect(check({ bells: bell("Astra [worker: codex gpt-6.3-astra]"), model: "gpt-6.4" }).error).toMatch(/names the model gpt-6.3-astra, not gpt-6.4/);
  });
  it("refuses an unanswered decide, an unstamped answer, another card's decide, a look or conclusion, a superseded line", () => {
    expect(check({ id: "D-T999" }).error).toMatch(/isn't answered in the ledger/);
    // the ledger line alone, or a bell line without the board page's stamp: the PM's words, not the designer's
    expect(check({ bells: [] }).error).toMatch(/no answer from the designer on the board's bell/);
    expect(check({ bells: bell(OPT, { option: OPT, ...at }) }).error).toMatch(/didn't come from the board page/);
    expect(check({ codes: ["T236"] }).error).toMatch(/isn't about T236: a worker pick needs a decide whose id names the card/);
    // an id with no card code names no card, whatever its title (the title is the PM's words)
    const titled = (title: string) => [{ feature: "f", entries: [{ id: "D42", date: "d", title, answer: OPT }] }];
    expect(check({ sections: titled("T780 flow map: which worker?"), bells: bell(OPT, { designer: true, option: OPT, ...at }, "D42"), id: "D42" }).error).toMatch(/isn't about T780/);
    // the ledger's answer must be the designer's pressed option, bar its pictures
    expect(check({ sections: sections({ answer: "Codex is forbidden" }) }).error).toMatch(/isn't the designer's newest on the board/);
    expect(check({ sections: sections({ answer: `${OPT} · Images: /tmp/a.png` }) }).error).toBeUndefined();
    // the newest answer is the bell's last, whatever its clock says (a clock moved back can't revive an older press)
    const older = { kind: "answer", id: "D-T780worker", text: OPT, designer: true, option: OPT, ...at, at: "2026-12-21T10:00:00Z" };
    const newer = { kind: "answer", id: "D-T780worker", text: "wait for Claude", designer: true, at: "2026-12-21T09:00:00Z" };
    expect(check({ bells: [older, newer] }).error).toMatch(/written words pick no worker/);
    expect(check({ bells: [{ ...newer, at: "not a time" }, older] }).error).toBeUndefined();
    expect(check({ sections: sections({ look: true }) }).error).toMatch(/a look's notes/);
    expect(check({ sections: sections({}, "B-T780"), bells: bell(OPT, { designer: true, option: OPT, ...at }, "B-T780"), id: "B-T780" }).error).toMatch(/a brainstorm's conclusion/);
    expect(check({ sections: sections({ supersededBy: "D-T781" }) }).error).toMatch(/superseded by D-T781/);
    // asked again under the same id: the new line can't borrow the old stamp
    const twice = [{ feature: "f", entries: [{ id: "D-T780worker", date: "d", title: "t", answer: OPT, supersededBy: "D-T780worker" }, { id: "D-T780worker", date: "d", title: "t", answer: OPT }] }];
    expect(check({ sections: twice }).error).toMatch(/in the ledger more than once/);
  });
});

describe("a thread option naming its worker (the make path)", () => {
  let tmp: string, root: string, dataDir: string;
  let mod: typeof import("../core/board/actions.mjs");
  let qmod: typeof import("../core/board/questions.mjs");
  let jobs: Array<{ text: string }>;
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const get = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const answer = (id: string, text: string) => { const f = path.join(dataDir, "question-answers.json"); put(f, { ...(fs.existsSync(f) ? get(f) : {}), [id]: { at: new Date().toISOString(), text } }); };
  const questions = () => get(path.join(dataDir, "questions.json")) as Array<Record<string, unknown>>;
  const STUDY = "Study: Map the PM's flows from its transcripts [worker: codex gpt-6.3-astra]";
  const TASK = "Task: Rewrite the flow page [worker: codex]";
  const FABLE = "Task: Rewrite it on Fable [worker: claude fable]";
  const ANSWER = `Two ways.\n\nOptions:\na. ${STUDY}\nb. ${TASK}\nc. ${FABLE}\nd. Study: no worker named`;
  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t782-"));
    vi.stubEnv("RINGMASTER_CONFIG", path.join(tmp, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(tmp, "states"));
    mod = await import("../core/board/actions.mjs");
    qmod = await import("../core/board/questions.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true }); });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(tmp, "proj-"));
    dataDir = path.join(root, ".ringmaster");
    put(path.join(dataDir, "config.json"), { name: "proj" });
    jobs = [];
    mod.setAskerStarter((_p: unknown, job: { text: string }) => { jobs.push(job); });
    vi.stubEnv("RINGMASTER_ASKER", "");
    mod.apply(root, { kind: "question", text: "how do we map the flows?" });
    answer("Q1", ANSWER);
  });
  afterEach(() => mod.setAskerStarter(null));
  const settle = async (written: string) => {
    answer(String(questions().at(-1)!.id), written);
    const { projectPaths } = await import("../core/paths.mjs");
    qmod.settleIdeas(projectPaths(root));
    return get(path.join(dataDir, "next.json")).at(-1);
  };

  it("a study option with Codex · Astra 6.3, pressed by the designer, queues a research card on Codex as their pick", async () => {
    vi.stubEnv("RINGMASTER_ASKER", "off"); // a study is a card with the chat's agent off alone (T1042)
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1", option: STUDY }, { designer: true })).toBe("");
    expect(questions().at(-1)).toMatchObject({ makeStudy: "Q1", option: STUDY, taskPick: { agent: "codex", model: "gpt-6.3-astra", agentBy: "designer", modelBy: "designer" } });
    // the asker writes from the option's words, without the tag
    const { projectPaths } = await import("../core/paths.mjs");
    expect(fs.readFileSync(mod.bellFile(projectPaths(root)), "utf8")).toContain(`which the designer picked (\\"Map the PM's flows from its transcripts\\")`);
    const card = await settle("Study: Map the PM's flows from its transcripts.");
    expect(card).toMatchObject({ text: "Study: Map the PM's flows from its transcripts.", category: "research", agent: "codex", model: "gpt-6.3-astra", agentBy: "designer", modelBy: "designer" });
  });
  it("an unqueue on the board writes a cancel line naming the project (round 4), so a pick matches it by project", async () => {
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: TASK }, { designer: true })).toBe("");
    const card = await settle("Rewrite the flow page.");
    expect(mod.apply(root, { kind: "unqueue", id: card.id })).toBe("");
    const { projectPaths } = await import("../core/paths.mjs");
    const lines = fs.readFileSync(mod.bellFile(projectPaths(root)), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
    expect(lines.filter(b => b.kind === "cancel").at(-1)).toMatchObject({ kind: "cancel", id: card.id, whose: "PM", project: path.resolve(root) });
  });
  it("a task option with Codex alone carries the agent; an untagged option carries nothing", async () => {
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: TASK }, { designer: true })).toBe("");
    const card = await settle("Rewrite the flow page.");
    expect(card).toMatchObject({ agent: "codex", agentBy: "designer" });
    expect(card.model).toBeUndefined();
    vi.stubEnv("RINGMASTER_ASKER", "off");
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1", option: "Study: no worker named" }, { designer: true })).toBe("");
    const plain = await settle("Study: no worker named.");
    expect(plain.agent).toBeUndefined();
    expect(plain.agentBy).toBeUndefined();
  });
  it("a Fable pick written into a pending turn by hand is dropped when the card is made", async () => {
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: TASK }, { designer: true })).toBe("");
    const f = path.join(dataDir, "questions.json");
    put(f, questions().map(q => (q.taskPick ? { ...q, taskPick: { agent: "claude", model: "fable", agentBy: "designer", modelBy: "designer" } } : q)));
    const made = await settle("Rewrite the flow page.");
    for (const k of ["agent", "model", "agentBy", "modelBy"]) expect(made[k], k).toBeUndefined();
  });
  it("a decide answer the designer presses is stamped with its option on the bell; written words and the PM's aren't", async () => {
    const q = { decide: [{ id: "D-T780worker", options: ["Codex [worker: codex]", "Codex [worker: codex gpt-6.3-astra]", "Wait"] }] };
    expect(mod.pressed(q, "D-T780worker", "Codex [worker: codex]")).toEqual({ option: "Codex [worker: codex]" });
    // the board sends a press with notes as "option: notes"; the longest option it starts with
    expect(mod.pressed(q, "D-T780worker", "Codex [worker: codex gpt-6.3-astra]: go")).toEqual({ option: "Codex [worker: codex gpt-6.3-astra]" });
    expect(mod.pressed(q, "D-T780worker", "start it on codex")).toEqual({});
    expect(mod.pressed(q, "D-other", "Wait")).toEqual({});
    expect(mod.pressed({}, "D-T780worker", "Wait")).toEqual({});
    // through the board's answer action: the bell for an unregistered project is its state folder's; the press names
    // the project, and the card its id names with that card as the page showed it (none when the card isn't on the board)
    put(path.join(dataDir, "decisions.json"), q);
    put(path.join(dataDir, "next.json"), [{ id: "T780", text: "Study: map the flows" }]);
    const { projectPaths } = await import("../core/paths.mjs");
    const bellOf = () => { const f = mod.bellFile(projectPaths(root)); return fs.readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter((l: { kind: string }) => l.kind === "answer"); };
    const rev = shownRev({ text: "Study: map the flows" }, q.decide[0]);
    expect(mod.apply(root, { kind: "answer", id: "D-T780worker", text: "Codex [worker: codex]", rev }, { designer: true })).toBe("");
    expect(bellOf().at(-1)).toMatchObject({ id: "D-T780worker", text: "Codex [worker: codex]", designer: true, option: "Codex [worker: codex]", project: path.resolve(root), card: "T780", cardDigest: cardDigest({ text: "Study: map the flows" }) });
    put(path.join(dataDir, "next.json"), []);
    expect(mod.apply(root, { kind: "answer", id: "D-T780worker", text: "Wait", rev }, { designer: true })).toBe("");
    expect(bellOf().at(-1)).toMatchObject({ option: "Wait", project: path.resolve(root) });
    expect(bellOf().at(-1)).not.toHaveProperty("cardDigest");
    expect(mod.apply(root, { kind: "answer", id: "D-T780worker", text: "start it on codex" }, { designer: true })).toBe("");
    expect(bellOf().at(-1).option).toBeUndefined();
    expect(mod.apply(root, { kind: "answer", id: "D-T780worker", text: "Codex [worker: codex]" })).toBe("");
    expect(bellOf().at(-1)).not.toHaveProperty("option");
    expect(bellOf().at(-1)).not.toHaveProperty("designer");
  });
  it("binds a press to the card the board showed (round 6): edited between view and press, the pick is refused and says why", async () => {
    const OPT = "Codex [worker: codex]", d = { id: "D-T780worker", q: "Who builds T780?", options: [OPT, "Wait"] };
    const { projectPaths } = await import("../core/paths.mjs");
    const { readState } = await import("../core/board/state.mjs");
    const p = projectPaths(root), at = "2026-12-21T10:00:00Z";
    const cards = (text: string) => put(path.join(dataDir, "next.json"), [{ id: "T780", text, at }]);
    const last = () => JSON.parse(fs.readFileSync(mod.bellFile(p), "utf8").trim().split("\n").at(-1)!);
    const pick = () => workerDecide({ sections: [{ feature: "f", entries: [{ id: "D-T780worker", date: "d", title: "t", answer: OPT }] }], bells: [last()], id: "D-T780worker", agent: "codex", codes: ["T780"], card: get(path.join(dataDir, "next.json"))[0], project: root } as never) as { error?: string };
    const ask = (more: object = {}) => put(path.join(dataDir, "decisions.json"), { decide: [{ ...d, ...more }, { id: "D42", q: "x" }], look: [], run: [] });
    ask();
    cards("Study: map the flows");
    // the state the page shows carries each decide's revision, with a card's digest only when it names one (T885)
    const revs = readState(root).cardRevs!;
    expect(revs["D-T780worker"]).toMatch(/^[0-9a-f]{16}\.[0-9a-f]{16}\.[0-9a-f]{64}\.[0-9a-f]{16}$/);
    expect(revs.D42).toMatch(/^\.[0-9a-f]{16}\.[0-9a-f]{64}\.[0-9a-f]{16}$/);
    const press = (rev?: string) => expect(mod.apply(root, { kind: "answer", id: "D-T780worker", text: OPT, ...(rev ? { rev } : {}) }, { designer: true })).toBe("");
    press(revs["D-T780worker"]);
    expect(pick().error).toBeUndefined();
    // edited between the view and the press: the answer is saved, and picks nothing for the card as it is now
    cards("Study: map the flows, then rebuild the board");
    press(revs["D-T780worker"]);
    expect(get(path.join(dataDir, "decisions-answers.json"))["D-T780worker"]).toBe(OPT);
    expect(pick().error).toMatch(/T780's text or images changed since the designer saw it and pressed D-T780worker's option/);
    // the same in a batch of answers
    expect(mod.apply(root, { kind: "answers", answers: [{ id: "D-T780worker", text: OPT, rev: revs["D-T780worker"] }] }, { designer: true })).toBe("");
    expect(pick().error).toMatch(/changed since the designer saw it/);
    // no revision, or one that isn't one: never the stored card's
    for (const rev of [undefined, "x"]) { press(rev); expect(pick().error).toMatch(/doesn't say which version of T780 the board showed/); }
    // seen as it is now, it picks; the decide's own options changed under the page, it doesn't
    const now = readState(root).cardRevs!["D-T780worker"];
    press(now);
    expect(pick().error).toBeUndefined();
    ask({ options: [OPT, "Drop T780"] });
    press(now);
    expect(pick().error).toMatch(/question or options changed between the designer opening it and pressing/);
  });
  it("Fable stays New task's; a press without the board's key can't carry a worker", () => {
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: FABLE }, { designer: true })).toBe(mod.FABLE_ON_BOARD);
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1", option: STUDY })).toBe("Only the designer has a study made, on the board");
    vi.stubEnv("RINGMASTER_ASKER", "off");
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1", option: STUDY })).toBe(mod.OPTION_WORKER_ON_BOARD);
    expect(questions().some(q => q.makeTask || q.makeStudy)).toBe(false);
  });
});

describe("ringmaster next pick --decide, then ringmaster team (T782)", () => {
  // a decide about this test's card T236 with a tagged option, and the designer's press of it on the board
  const OPT = "Start T236 on Codex now [worker: codex]";
  const D236 = (answer = OPT) => `- D-T236worker · 2026-12-21 · T236 flow map: wait for Codex or start it on Claude? — ${answer} [rec: Wait for Codex · own]`;
  const ledger = (...lines: string[]) => write(data("decided.md"), `# Decided\n\n## Flow map\n${lines.join("\n")}\n`);
  // the project isn't registered in machine.json, so the board's bell is the state folder's (actions.mjs bellFile)
  const bellLine = (l: Record<string, unknown>) => JSON.stringify({ v: 1, at: "2026-12-21T15:48:34.780Z", kind: "answer", ...l }) + "\n";
  const bells = (...lines: Record<string, unknown>[]) => fs.writeFileSync(`${state}/bell.jsonl`, lines.map(bellLine).join(""));
  const press = (text = OPT, id = "D-T236worker", words = "y") => ({ id, text, designer: true, option: text, project: repo, card: id.match(/T\d+/)![0], cardDigest: cardDigest({ text: words }) });
  const stamped = (text = OPT) => bells(press(text));
  const decided = (text = OPT) => { ledger(D236(text)); stamped(text); };
  const next = (...a: string[]) => spawnSync("node", [CORE + "/next.mjs", ...a], { env: cenv({ RINGMASTER_PM: "1" }), encoding: "utf8" });
  const card = (more: Record<string, unknown> = {}) => write(data("taken.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z", category: "research", ...more }]);
  const tiersPick = () => spawnSync("node", [CORE + "/tiers.mjs", "pick", "feature/t236-y", "tasks/T236-y.md"], { env: cenv({}), encoding: "utf8" });
  const brief = () => write(data("tasks/T236-y.md"), "# T236: y\n\nTarget: y\nDone = y\n");
  function team(name: string, extra: Record<string, string> = {}) {
    const stat = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
    write(`${state}/slots/${name}.state.json`, { loop: process.pid, start: stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19], state: "free", since: 1 });
    write(dir + "/machine.json", { terminal: "/bin/false" });
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", pool: 2 });
    const reg = read(state + "/sessions.json");
    write(state + "/sessions.json", { ...reg, members: [{ name, unit: "u", tree: path.join(dir, "proj-team", name), slot: true, started: 1 }] });
    write(data("tasks/T236-y.md"), "# T236: y\n\nTarget: y\nDone = y\nStop if: y\nSettled: y\n");
    fs.rmSync(`${state}/slots/${name}.json`, { force: true });
    return spawnSync("bash", [CORE + "/team.sh", name, "feature/t236-y", "tasks/T236-y.md"], { env: cenv(extra), encoding: "utf8" });
  }
  const cmd = (name = "eng1"): string[] => read(`${state}/slots/${name}.json`).cmd;
  beforeEach(() => { write(dir + "/machine.json", { terminal: "/bin/false" }); fs.rmSync(data("bell.jsonl"), { force: true }); });

  it("a PM AGENT=codex with no designer source is refused as today", () => {
    card();
    const r = team("eng1", { AGENT: "codex" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('The board default is Claude. Codex was requested for T236. Ask the designer "Can you add T236 from New task on the board with Codex selected?"');
    expect(fs.existsSync(state + "/slots/eng1.json")).toBe(false);
  });

  it("a pressed [worker: codex] option sets a taken card's worker; team then starts it on Codex with no AGENT=", () => {
    decided();
    card({ effort: "max" });
    const r = next("pick", "t236", "--agent", "codex", "--model", "gpt-6.3-astra", "--decide", "D-T236worker");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`T236 (taken) starts on Codex · Astra 6.3: the designer's pick in D-T236worker ("${OPT}")`);
    // Claude's Max is dropped with the old worker; the decide is recorded on the card
    const t = read(data("taken.json"))[0];
    expect(t).toMatchObject({ id: "T236", agent: "codex", model: "gpt-6.3-astra", agentBy: "designer", pickDecide: "D-T236worker" });
    expect(t.effort).toBeUndefined();
    // the option named no model: the PM's --model isn't the designer's
    expect(t.modelBy).toBeUndefined();
    const s = team("eng1");
    expect(s.status, s.stderr).toBe(0);
    const a = cmd();
    expect(a.slice(0, 3)).toEqual(["node", `${CORE}/codex-member.mjs`, "run"]);
    expect(a.slice(a.indexOf("--model"), a.indexOf("--model") + 2)).toEqual(["--model", "gpt-6.3-astra"]);
  });

  it("an option naming the model sets it as the designer's, with no --model", () => {
    decided("Start it on Astra [worker: codex gpt-6.3-astra]");
    card();
    const r = next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker");
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("taken.json"))[0]).toMatchObject({ agent: "codex", model: "gpt-6.3-astra", modelBy: "designer" });
    expect(next("pick", "T236", "--agent", "codex", "--model", "gpt-6.4", "--decide", "D-T236worker").stderr).toMatch(/names the model gpt-6.3-astra, not gpt-6.4/);
  });

  it("only the board's bell counts: the data folder's before registration is ignored, and trusted once registered", () => {
    ledger(D236());
    fs.rmSync(`${state}/bell.jsonl`, { force: true });
    fs.writeFileSync(data("bell.jsonl"), bellLine(press()));
    card();
    const r = next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/no answer from the designer on the board's bell/);
    // registered, the board writes the data folder's bell, and the state folder's is the old one
    write(dir + "/machine.json", { terminal: "/bin/false", projects: [repo] });
    bells({ id: "D-T236worker", text: "Wait [worker: claude]", designer: true, option: "Wait [worker: claude]" });
    const ok = next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker");
    expect(ok.status, ok.stderr).toBe(0);
  });

  it("a queued card takes it too, and next take carries it, and the decide, to taken.json", () => {
    decided();
    write(data("next.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z", category: "research" }]);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").status).toBe(0);
    expect(read(data("next.json"))[0]).toMatchObject({ agent: "codex", agentBy: "designer", pickDecide: "D-T236worker" });
    brief();
    const took = next("take", "T236");
    expect(took.status, took.stderr).toBe(0);
    expect(read(data("taken.json")).at(-1)).toMatchObject({ id: "T236", agent: "codex", agentBy: "designer", pickDecide: "D-T236worker" });
  });

  it("a card whose text or images changed since the designer pressed starts on the default, and can't be picked again", () => {
    decided();
    card();
    brief();
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").status).toBe(0);
    expect(tiersPick().stdout.split("\n")[0]).toBe("codex");
    // edited in place: the decide was about the old words
    write(data("taken.json"), read(data("taken.json")).map((t: Record<string, unknown>) => ({ ...t, text: "y, and rewrite the whole board too" })));
    const after = tiersPick();
    expect(after.stdout.split("\n").slice(0, 2)).toEqual(["", ""]);
    expect(after.stderr).toMatch(/T236's worker pick from D-T236worker no longer holds, so it starts on the board default: T236's text or images changed since the designer saw it and pressed/);
    // its images changed: the same
    write(data("taken.json"), read(data("taken.json")).map((t: Record<string, unknown>) => ({ ...t, text: "y", images: ["/tmp/new.png"] })));
    expect(tiersPick().stderr).toMatch(/T236's text or images changed since the designer saw it and pressed/);
    // closed, finished or renamed since the pick: the launch drops it, as next pick refuses it
    for (const [more, why] of [[{ closed: { why: "x", at: "y" } }, "it is closed"], [{ finished: { by: "sweep" } }, "it is finished"], [{ was: "T235" }, "it was taken as T235"]] as const) {
      card({ agent: "codex", agentBy: "designer", pickDecide: "D-T236worker", ...more });
      const r = tiersPick();
      expect(r.stdout.split("\n")[0], why).toBe("");
      expect(r.stderr).toContain(`no longer holds, so it starts on the board default: ${why}`);
    }
    // unqueued by the PM and queued again unchanged: the designer is asked again
    write(data("taken.json"), []);
    write(data("next.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z" }]);
    expect(next("unqueue", "T236", "not now").status).toBe(0);
    write(data("next.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z" }]);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").stderr).toMatch(/T236 came off the queue after the designer pressed/);
    // a list that can't be read can't rule it out: the pick fails closed
    fs.writeFileSync(data("unqueued.json"), "{torn");
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").stderr).toMatch(/can't be read whole: .*unqueued.json isn't JSON/);
    write(data("unqueued.json"), []);
    // unqueued, rewritten and queued again under its code: the old press doesn't pick for it
    write(data("taken.json"), []);
    write(data("next.json"), [{ id: "T236", text: "y, and rewrite the whole board too", at: "2026-12-01T10:00:00Z" }]);
    const again = next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker");
    expect(again.status).toBe(2);
    expect(again.stderr).toMatch(/T236's text or images changed since the designer saw it and pressed/);
  });

  it("a press on an older version of the card than the one queued is refused at pick, and at launch (round 6)", () => {
    ledger(D236());
    bells(press(OPT, "D-T236worker", "y as the designer saw it"));
    card();
    brief();
    const r = next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker");
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/T236's text or images changed since the designer saw it and pressed/);
    expect(read(data("taken.json"))[0].agent).toBeUndefined();
    card({ agent: "codex", agentBy: "designer", pickDecide: "D-T236worker" });
    const at = tiersPick();
    expect(at.stdout.split("\n")[0]).toBe("");
    expect(at.stderr).toMatch(/starts on the board default: T236's text or images changed since the designer saw it and pressed/);
  });

  it("next take --as leaves a decide's pick behind: the renamed card starts on the default", () => {
    decided();
    write(data("next.json"), [{ id: "T236", text: "y", at: "2026-12-01T10:00:00Z", category: "research" }]);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").status).toBe(0);
    brief();
    const took = next("take", "T236", "--as", "T240");
    expect(took.status, took.stderr).toBe(0);
    const t = read(data("taken.json")).at(-1);
    expect(t).toMatchObject({ id: "T240", was: "T236" });
    for (const k of ["agent", "agentBy", "model", "modelBy", "effort", "pickDecide"]) expect(t[k], k).toBeUndefined();
    // and a decide about T240 can't set it: it may be a different card under T240's code
    ledger(D236().replace(/T236/g, "T240")); bells(press(OPT.replace("T236", "T240"), "D-T240worker"));
    const p = next("pick", "T240", "--agent", "codex", "--decide", "D-T240worker");
    expect(p.status).toBe(2);
    expect(p.stderr).toMatch(/T240 was taken as T236/);
  });

  it("team re-checks a decide's pick at the start: superseded or pressed again, the card goes to the default", () => {
    decided();
    card();
    brief();
    expect(next("pick", "T236", "--agent", "codex", "--model", "gpt-6.3-astra", "--decide", "D-T236worker").status).toBe(0);
    expect(tiersPick().stdout.split("\n").slice(0, 2)).toEqual(["codex", "gpt-6.3-astra"]);
    // the designer presses another option: the ledger follows, and the pick no longer holds
    const CLAUDE = "Wait for Claude [worker: claude]";
    ledger(D236(CLAUDE));
    bells({ ...press(), at: "2026-12-21T15:00:00Z" }, { ...press(CLAUDE), at: "2026-12-21T16:00:00Z" });
    const after = tiersPick();
    expect(after.stdout.split("\n").slice(0, 2)).toEqual(["", ""]);
    expect(after.stderr).toMatch(/T236's worker pick from D-T236worker no longer holds, so it starts on the board default/);
    // the option named Astra and now is pressed without a model: the worker holds, Astra goes
    const ASTRA = "Start it on Astra [worker: codex gpt-6.3-astra]";
    decided(ASTRA);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").status).toBe(0);
    expect(read(data("taken.json"))[0].modelBy).toBe("designer");
    ledger(D236(OPT)); bells({ ...press(ASTRA), at: "2026-12-21T15:00:00Z" }, { ...press(OPT), at: "2026-12-21T16:00:00Z" });
    const moved = tiersPick();
    expect(moved.stdout.split("\n").slice(0, 2)).toEqual(["codex", ""]);
    expect(moved.stderr).toMatch(/model gpt-6.3-astra isn't named in D-T236worker's option any more/);
    // an agent-only pick, then the option pressed again names a model the card doesn't carry: the pick is gone
    decided(); card();
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").status).toBe(0);
    decided(ASTRA);
    const named = tiersPick();
    expect(named.stdout.split("\n")[0]).toBe("");
    expect(named.stderr).toMatch(/D-T236worker's option now names the model gpt-6.3-astra: run next pick again/);
    // pressed for another model: the pick is gone
    decided(ASTRA);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").status).toBe(0);
    decided("Astra 6.4 [worker: codex gpt-6.4]");
    expect(tiersPick().stdout.split("\n")[0]).toBe("");
    // a bell that isn't whole (a line that isn't JSON) can't rule out a newer answer: the pick fails closed, and next pick refuses
    decided();
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").status).toBe(0);
    fs.appendFileSync(`${state}/bell.jsonl`, "{not json\n");
    const torn = tiersPick();
    expect(torn.stdout.split("\n")[0]).toBe("");
    expect(torn.stderr).toMatch(/can't be read whole: .*bell.jsonl line 2 isn't JSON/);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236worker").stderr).toMatch(/can't be read whole/);
    // superseded: the same
    ledger(D236() + " (superseded by D-T236later)"); stamped();
    expect(tiersPick().stdout.split("\n")[0]).toBe("");
    // and team starts it on Claude, not Codex
    const s = team("eng1");
    expect(s.status, s.stderr).toBe(0);
    expect(cmd()[1]).not.toContain("codex-member.mjs");
  });

  it("refuses an unanswered decide, written words, an unstamped answer, another worker's option, Fable, and a missing --decide; the card is unchanged", () => {
    card();
    ledger("- D-T236who · 2026-12-21 · T236: which worker? — Claude [worker: claude]", "- D-T780worker · 2026-12-21 · T780: which worker? — Codex [worker: codex]", "- D-T236pm · 2026-12-21 · T236: which worker? — Codex [worker: codex]", "- D-T236words · 2026-12-21 · T236: which worker? — start it on codex now");
    bells(press("Claude [worker: claude]", "D-T236who"), press("Codex [worker: codex]", "D-T780worker"), { id: "D-T236pm", text: "Codex [worker: codex]" }, { id: "D-T236words", text: "start it on codex now", designer: true });
    const before = read(data("taken.json"));
    const unanswered = next("pick", "T236", "--agent", "codex", "--decide", "D-T236none");
    expect(unanswered.status).toBe(2);
    expect(unanswered.stderr).toMatch(/D-T236none isn't answered in the ledger/);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T780worker").stderr).toMatch(/D-T780worker isn't about T236/);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236pm").stderr).toMatch(/didn't come from the board page/);
    expect(next("pick", "T236", "--agent", "codex", "--decide", "D-T236words").stderr).toMatch(/written words pick no worker/);
    const other = next("pick", "T236", "--agent", "codex", "--decide", "D-T236who");
    expect(other.status).toBe(2);
    expect(other.stderr).toMatch(/D-T236who's option picks Claude, not Codex/);
    const fable = next("pick", "T236", "--agent", "claude", "--model", "fable", "--decide", "D-T236who");
    expect(fable.status).toBe(2);
    expect(fable.stderr).toMatch(/Fable is picked on the board only/);
    expect(next("pick", "T236", "--agent", "codex").stderr).toMatch(/usage: ringmaster next pick/);
    expect(next("hold", "T236", "x", "--decide", "D-T236who").stderr).toMatch(/--decide goes only on next add \(.*next pick/);
    expect(read(data("taken.json"))).toEqual(before);
    // and team still refuses the PM's AGENT= on it
    expect(team("eng1", { AGENT: "codex" }).stderr).toContain("The board default is Claude");
  });
});

describe("T782 round 3 review: the board's bell when the machine config can't be read", () => {
  it("a missing config is no registry (the state bell); one that isn't JSON or lists no projects throws, so a pick fails closed", () => {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), "t782-bell-")), machine = path.join(t, "machine.json");
    const at = { project: "/p", data: "/p/.ringmaster", state: "/s", machine };
    expect(boardBell(at)).toBe("/s/bell.jsonl");
    fs.writeFileSync(machine, JSON.stringify({ projects: ["/p"] }));
    expect(boardBell(at)).toBe("/p/.ringmaster/bell.jsonl");
    fs.writeFileSync(machine, "{ not json");
    expect(() => boardBell(at)).toThrow(/isn't JSON/);
    fs.writeFileSync(machine, JSON.stringify({ projects: "/p" }));
    expect(() => boardBell(at)).toThrow(/isn't a list/);
    fs.rmSync(t, { recursive: true, force: true });
  });
});
