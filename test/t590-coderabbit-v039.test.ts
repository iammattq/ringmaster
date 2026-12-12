// T590: CodeRabbit's v0.39.0 release review, the core/ fixes and the board's behaviour ones:
// - next unqueue --answer takes its card off a fresh read of the queue, never writing back the one read before it
//   waited for the asker's lock (a card the board added meanwhile stays);
// - saveNotes makes a notes branch from current main each time (no add/add on the index behind another merged one);
// - the landing queue's stuck and unrun rings stay retryable when the bell append fails;
// - a Make that comes back after its idea was parked stays on the idea, out of Queued, with no `next` ring;
// - heavy on the PC tells a signal apart from `exit 143`, and a big last stderr write still counts as ran;
// - a Fable PM's Task starts at Claude · Default; a Brainstorm is an idea at once in memory; a card's Watch closes
//   when the project changes.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { heavyE2E } from "./helpers/heavy-e2e";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t590-"));
const suiteRepo = dir + "/suite", suiteState = dir + "/suite-state";
process.env.RINGMASTER_STATE_ROOT = dir + "/states";
process.env.RINGMASTER_CONFIG = dir + "/machine.json"; // no machine's projects: the landing bell is the state's
process.env.RINGMASTER_PROJECT = suiteRepo;
process.env.RINGMASTER_STATE = suiteState;
for (const k of ["GIT_AUTHOR_NAME", "GIT_COMMITTER_NAME"]) process.env[k] = "t";
for (const k of ["GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"]) process.env[k] = "t@t";
fs.mkdirSync(suiteRepo + "/.ringmaster", { recursive: true });
fs.writeFileSync(suiteRepo + "/.ringmaster/config.json", JSON.stringify({ name: "suite", dataDir: ".ringmaster" }));
const S = await import("../core/suite.mjs");
const { settleIdeas } = await import("../core/board/questions.mjs");
const { saveNotes } = await import("../core/knowledge.mjs");
const { projectPaths } = await import("../core/paths.mjs");
const { pcSignal, pcEnded } = await import("../core/heavy.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const CORE = path.resolve(__dirname, "..", "core");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
let n = 0;
const project = (config: Record<string, unknown> = {}) => {
  const root = path.join(dir, `p${++n}`), data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: path.basename(root), dataDir: ".ringmaster", ...config });
  return { root, data };
};

describe("next unqueue --answer after the asker's lock (T590, next.mjs:230)", () => {
  it("a card the board queued while the answer waited stays in Queued", async () => {
    const { root, data } = project();
    put(path.join(data, "next.json"), [{ id: "T567", text: "Are we done?", at: "2026-12-07T03:49:18Z" }, { id: "T568", text: "the PM's own", at: "2026-12-07T03:50:00Z" }]);
    put(path.join(data, "bell.jsonl"), JSON.stringify({ v: 1, at: "2026-12-07T03:49:18Z", kind: "next", text: "Are we done?", id: "T567" }) + "\n");
    fs.mkdirSync(path.join(data, ".asker.lock")); // the asker holds it
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) env[k] = v;
    Object.assign(env, { RINGMASTER_PROJECT: root, RINGMASTER_STATE: dir + `/st${n}`, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" });
    const c = spawn("node", [`${CORE}/next.mjs`, "unqueue", "T567", "answered", "--answer", "Not yet."], { env, cwd: root });
    let err = "";
    c.stderr.on("data", (b) => { err += b; });
    const ended = new Promise<number | null>((res) => c.on("exit", res));
    await new Promise((res) => setTimeout(res, 1500)); // it has read the queue and waits on the lock
    put(path.join(data, "next.json"), [...read(path.join(data, "next.json")), { id: "T569", text: "queued meanwhile", at: "2026-12-07T03:51:00Z" }]);
    fs.rmdirSync(path.join(data, ".asker.lock"));
    expect(await ended, err).toBe(0);
    expect(read(path.join(data, "next.json")).map((x: { id: string }) => x.id)).toEqual(["T568", "T569"]);
    expect(read(path.join(data, "unqueued.json")).map((x: { id: string }) => x.id)).toEqual(["T567"]);
  }, 20_000);
});

describe("release notes from current main (T590, knowledge.mjs:492)", () => {
  it("a notes branch left behind by another version's merge is made again on main; the same text again stands unmoved", () => {
    const { root, data } = project({ knowledge: "public" });
    const git = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
    execFileSync("git", ["init", "-q", "-b", "main", root]);
    put(path.join(root, ".gitignore"), ".ringmaster/\n");
    git("add", ".gitignore"); git("commit", "-qm", "start");
    const pending = () => ({ status: 1, out: "merge: checks still to pass\n" });
    const deps = { tool: pending, waitMs: 0, now: () => "2026-12-12T00:00:00Z" };
    const p = projectPaths(root);
    const index = (v: string) => ({ name: "index.md", text: `# Releases\n\n- ${v}\n` });
    saveNotes(p, [{ name: "v0.2.0.md", text: "# v0.2.0\n" }, index("v0.2.0")], { versions: ["v0.2.0"], msg: "notes v0.2.0" }, deps);
    const first = git("rev-parse", "release-notes/v0.2.0");
    expect(git("rev-parse", "release-notes/v0.2.0^")).toBe(git("rev-parse", "main"));
    // another version's notes merge first: main has its own index now
    put(path.join(root, "knowledge/releases/index.md"), "# Releases\n\n- v0.1.9\n");
    put(path.join(root, "knowledge/releases/v0.1.9.md"), "# v0.1.9\n");
    git("add", "knowledge"); git("commit", "-qm", "notes v0.1.9");
    const r = saveNotes(p, [{ name: "v0.2.0.md", text: "# v0.2.0\n" }, index("v0.2.0, v0.1.9")], { versions: ["v0.2.0"], msg: "notes v0.2.0" }, deps);
    const head = git("rev-parse", "release-notes/v0.2.0");
    expect(head).not.toBe(first);
    expect(git("rev-parse", "release-notes/v0.2.0^")).toBe(git("rev-parse", "main"));
    expect(git("show", "release-notes/v0.2.0:knowledge/releases/v0.1.9.md")).toBe("# v0.1.9");
    expect(r.commit).toBe(head.slice(0, 10));
    // the same text again: the branch stands where it is
    saveNotes(p, [{ name: "v0.2.0.md", text: "# v0.2.0\n" }, index("v0.2.0, v0.1.9")], { versions: ["v0.2.0"], msg: "notes v0.2.0" }, deps);
    expect(git("rev-parse", "release-notes/v0.2.0")).toBe(head);
    expect(read(path.join(data, "release-notes.json"))["release-notes/v0.2.0"].commit).toBe(head);
  });
});

describe("landing rings stay retryable (T590, suite.mjs:266)", () => {
  const held = () => read(suiteState + "/held-merges.json");
  const bell = suiteState + "/bell.jsonl";
  const card = (b: string, extra: object) => ({ branch: b, id: null, args: [b], codes: [b.toUpperCase()], at: "2026-12-12T00:00:00Z", ...extra });

  it("a stuck ring whose bell append fails is unmarked, every card tried; once the bell works, both ring", () => {
    const since = new Date(Date.now() - 90 * 60_000).toISOString();
    put(suiteState + "/held-merges.json", [card("t1", { waiting: { on: "checks", since } }), card("t2", { waiting: { on: "pc", since } })]);
    fs.mkdirSync(bell, { recursive: true }); // the append fails
    expect(() => S.ringStuck(Date.now(), 60)).toThrow();
    expect(held().map((h: { waiting: { rung?: boolean } }) => h.waiting.rung)).toEqual([false, false]);
    fs.rmSync(bell, { recursive: true });
    expect(S.ringStuck(Date.now(), 60).map((h: { branch: string }) => h.branch)).toEqual(["t1", "t2"]);
    expect(held().map((h: { waiting: { rung?: boolean } }) => h.waiting.rung)).toEqual([true, true]);
    expect(fs.readFileSync(bell, "utf8").trim().split("\n")).toHaveLength(2);
    expect(S.ringStuck(Date.now(), 60)).toEqual([]);
  });

  it("an unrun ring whose bell append fails rings at the next unrun at that head", () => {
    fs.rmSync(bell, { force: true, recursive: true });
    const c = card("t3", {});
    const batch = [{ ...c, sha: "abc1234567" }];
    put(suiteState + "/held-merges.json", [c]);
    S.noteUnrun(batch, "the PC dropped it");
    fs.mkdirSync(bell, { recursive: true });
    expect(() => S.noteUnrun(batch, "the PC dropped it")).toThrow();
    expect(held()[0].unrun).toMatchObject({ n: 2, rung: false });
    fs.rmSync(bell, { recursive: true });
    S.noteUnrun(batch, "the PC dropped it");
    expect(held()[0].unrun).toMatchObject({ n: 3, rung: true });
    expect(fs.readFileSync(bell, "utf8")).toContain("didn't run to its end twice in a row");
  });
});

describe("a Make after its idea was parked (T590, actions.mjs:1017)", () => {
  it("the card stays on the parked idea, out of Queued, and nothing rings `next`", () => {
    const { root, data } = project();
    put(path.join(data, "questions.json"), [{ id: "Q1", at: "t", text: "a rim", brainstorm: true }, { id: "Q2", at: "t", text: "make it a task", makeTask: "Q1" }]);
    put(path.join(data, "question-answers.json"), { Q2: { at: "t", text: "Build the rim.", session: "s-1" } });
    put(path.join(data, "next.json"), [{ id: "T5", at: "t", text: "another card" }]);
    put(path.join(data, "ideas.json"), { Q1: { parked: { at: "t", reason: "later" } } });
    const rung: unknown[] = [];
    const made = settleIdeas(projectPaths(root), "2026-12-12T00:00:00Z", (...b: unknown[]) => { rung.push(...b); });
    expect(made).toHaveLength(1);
    expect(read(path.join(data, "next.json")).map((x: { id: string }) => x.id)).toEqual(["T5"]);
    const mark = read(path.join(data, "ideas.json")).Q1;
    expect(mark.parked).toEqual({ at: "t", reason: "later" });
    expect(mark.cards).toEqual([expect.objectContaining({ id: made[0], text: "Build the rim.", question: "Q1" })]);
    expect(JSON.stringify(rung)).not.toContain('"next"');
  });
  it("an active idea's Make is queued as before", () => {
    const { root, data } = project();
    put(path.join(data, "questions.json"), [{ id: "Q1", at: "t", text: "a rim", brainstorm: true }, { id: "Q2", at: "t", text: "make it a task", makeTask: "Q1" }]);
    put(path.join(data, "question-answers.json"), { Q2: { at: "t", text: "Build the rim.", session: "s-1" } });
    const made = settleIdeas(projectPaths(root), "2026-12-12T00:00:00Z");
    expect(read(path.join(data, "next.json")).map((x: { id: string }) => x.id)).toEqual(made);
  });
});

describe("heavy on the PC: a signal isn't an exit (T590, heavy.mjs:896, :1075)", () => {
  const h = heavyE2E();
  const result = (args: string[]) => {
    const { dir: d } = h.paths(), f = d + "/result.json";
    const r = h.heavy(args, { HEAVY_RESULT: f });
    return { ...r, res: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null };
  };
  const script = (name: string, body: string) => fs.writeFileSync(h.paths().laptop + "/" + name, body);

  it("a command ended by SIGTERM didn't run to its end; one that says `exit 143` did", () => {
    script("term.sh", "kill -TERM $$\n");
    script("x143.sh", "exit 143\n");
    const killed = result(["t", "--on", "pc", "bash", "term.sh"]);
    expect(killed.res).toMatchObject({ ran: false });
    expect(String(killed.res.why)).toContain("SIGTERM");
    const exited = result(["t", "--on", "pc", "bash", "x143.sh"]);
    expect(exited.code).toBe(143);
    expect(exited.res).toMatchObject({ ran: true, code: 143, machine: "pc" });
  });

  it("a big stderr write right before the exit still ran (the end line read after the exit; under the helper's 1 MB buffer)", () => {
    script("loud.sh", "head -c 600000 /dev/zero | tr '\\0' x >&2; exit 2\n");
    const r = result(["t", "--on", "pc", "bash", "loud.sh"]);
    expect(r.code).toBe(2);
    expect(r.res).toMatchObject({ ran: true, code: 2, machine: "pc" });
  });

  it("pcSignal reads the end line's signal, the last line winning; pcEnded still reads its rc", () => {
    const t = "ringmaster heavy: the job ended aaa rc=143 sig=TERM\n";
    expect(pcSignal(t, "aaa")).toBe("TERM");
    expect(pcEnded(t, "aaa")).toBe(143);
    expect(pcSignal(t + "ringmaster heavy: the job ended aaa rc=143\n", "aaa")).toBe(null);
    expect(pcSignal(t, "bbb")).toBe(null);
    expect(pcSignal("x" + t, "aaa")).toBe(null);
  });
});
