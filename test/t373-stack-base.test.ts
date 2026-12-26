// T373 (PM review v0.28.0, item 4): L-T370b's Good stopped at merge's stacked guard, as its branch's base wasn't in main
// and had no approved merge on the queue, and a run item was needed to clear it. `ringmaster ask` (a decide with branch)
// and `ringmaster looks add` (a look with branch, or with for) now refuse such a branch, naming the base and its state
// (unmerged, sent back, or no merge on the queue), by the rule merge's guard applies (core/stack.mjs). Since T936 ask keeps
// the decide back instead (test/t936-kept-back.test.ts).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}
const run = (script: string, ...args: string[]) => {
  const r = spawnSync("node", [`${CORE}/${script}`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const queue = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8"));
const setQueue = (q: object, answers: Record<string, string> = {}) => {
  write(data("decisions.json"), { decide: [], look: [], run: [], ...q });
  write(data("decisions-answers.json"), answers);
};

const BASE = "feature/t239-base", TOP = "feature/t238-top";
const head = (b: string) => git("rev-parse", "--short=10", b);
// the base's own merge items, as the queue holds them (stamped)
const baseLook = () => ({ id: "L-T239", title: "the base", what: "the base's row", branch: BASE, kind: "feature", verifiedAt: head(BASE), screenshot: "shots/base.png", target: "shots/base-before.png" });
const baseDecide = () => ({ id: "D-T239m", title: "Merge: the base (T239)", q: "Merge?", rec: "Merge", options: ["Merge", "Not yet"], kind: "feature", branch: BASE, head: head(BASE) });
// the stacked branch's items, as `looks add` and `ask` take them
const topLook = (extra: object = {}) => ({ id: "L-T238", what: "the top's row", branch: TOP, kind: "feature", noBefore: "a new row", target: "shots/note.txt", ...extra });
const topDecide = (extra: object = {}) => ({ id: "D-T238m", title: "Merge: the top row (T238)", q: "Merge the top row?", rec: "Merge", options: ["Merge", "Not yet"], kind: "feature", branch: TOP, newBecause: "new work", ...extra });
const addLook = (look: object) => run("looks.mjs", "add", JSON.stringify(look), "--capture", "shots/top.png");
const ask = (item: object) => run("ask.mjs", JSON.stringify(item));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t373-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  commit("src/a.ts", "a\n", "start");
  git("checkout", "-qb", BASE);
  commit("src/base.ts", "base\n", "T239: the base");
  git("checkout", "-qb", TOP);
  commit("src/top.ts", "top\n", "T238: the top");
  git("checkout", "-q", "main");
  git("config", `branch.${TOP}.ringmasterBase`, BASE);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  setQueue({});
  // taken after the commits, so the look gate counts the capture as fresh
  for (const f of ["top.png", "note.txt"]) write(path.join(repo, "shots", f), f);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("looks add: a branch stacked on an unmerged base (T373)", () => {
  it("passes when the base is in main", () => {
    git("merge", "-q", "--no-ff", "-m", "merge the base", BASE);
    const r = addLook(topLook());
    expect(r.code, r.err).toBe(0);
    expect(queue().look.map((l: { id: string }) => l.id)).toEqual(["L-T238"]);
  });

  it("passes when the base's merge is approved on the queue (merge takes it in first)", () => {
    setQueue({ look: [baseLook()] }, { "L-T239": "Good" });
    const r = addLook(topLook());
    expect(r.code, r.err).toBe(0);
    expect(queue().look.map((l: { id: string }) => l.id)).toEqual(["L-T239", "L-T238"]);
  });

  it("refuses when the base has no merge on the queue, naming it, the queue unchanged", () => {
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    const r = addLook(topLook());
    expect(r.code).toBe(1);
    expect(r.err).toContain(`L-T238 not added: ${TOP} is stacked on ${BASE}, which isn't in main: no merge for it on the queue. Its merge would stop there: merge ${BASE} first`);
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
  });

  it("refuses when the base's merge is on the queue unanswered: unmerged", () => {
    setQueue({ decide: [baseDecide()] });
    const r = addLook(topLook());
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${TOP} is stacked on ${BASE}, which isn't in main: unmerged, its merge D-T239m on the queue unanswered`);
  });

  it("refuses when the base's merge was answered without approving it: sent back", () => {
    setQueue({ look: [baseLook()] }, { "L-T239": "Needs work: the row is too tall" });
    const r = addLook(topLook());
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${TOP} is stacked on ${BASE}, which isn't in main: sent back, its merge L-T239 answered "Needs work: the row is too tall", which doesn't approve it`);
  });

  it("refuses when a send-back is logged for the base and nothing merges it: sent back", () => {
    write(data("metrics/events.jsonl"), JSON.stringify({ at: "2026-11-30T10:05:00.000Z", kind: "back", code: "T239", member: "eng2", branch: BASE }) + "\n");
    const r = addLook(topLook());
    expect(r.code).toBe(1);
    expect(r.err).toContain(`${TOP} is stacked on ${BASE}, which isn't in main: sent back at 2026-11-30 10:05, and no merge for it on the queue`);
  });

  it("refuses a look with for, by its decide's branch", () => {
    setQueue({ decide: [{ ...topDecide(), head: head(TOP) }] });
    const r = addLook(topLook({ branch: undefined, for: "D-T238m" }));
    expect(r.code).toBe(1);
    expect(r.err).toContain(`L-T238 not added: ${TOP} is stacked on ${BASE}, which isn't in main: no merge for it on the queue`);
  });

  it("a base that is no longer a branch: refused when it never merged (T892), passed when it did", () => {
    const base = git("rev-parse", BASE);
    git("branch", "-qD", BASE);
    const no = addLook(topLook());
    expect(no.code).toBe(1);
    expect(no.err).toContain(`L-T238 not added: ${TOP} is stacked on ${BASE} (T239), which is no longer a branch`);
    git("branch", BASE, base);
    git("merge", "-q", "--no-ff", "-m", "merge the base", BASE);
    git("branch", "-qD", BASE);
    const r = addLook(topLook());
    expect(r.code, r.err).toBe(0);
  });
});

describe("ask: a merge decide on a branch stacked on an unmerged base (T373)", () => {
  it("passes when the base is in main", () => {
    git("merge", "-q", "--no-ff", "-m", "merge the base", BASE);
    const r = ask(topDecide());
    expect(r.code, r.err).toBe(0);
    expect(queue().decide.map((d: { id: string }) => d.id)).toEqual(["D-T238m"]);
  });

  it("passes when the base's merge decide is approved on the queue", () => {
    setQueue({ decide: [baseDecide()] }, { "D-T239m": "Merge" });
    const r = ask(topDecide());
    expect(r.code, r.err).toBe(0);
    expect(queue().decide.map((d: { id: string }) => d.id)).toEqual(["D-T239m", "D-T238m"]);
  });

  it("keeps it back when the base is unmerged with no merge on the queue, the queue unchanged (T936)", () => {
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    const r = ask(topDecide());
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`D-T238m kept back, on no board: ${TOP} is stacked on ${BASE}, which isn't in main: no merge for it on the queue`);
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
  });

  it("keeps it back with --look too, leaving both off (T936)", () => {
    const r = run("ask.mjs", JSON.stringify(topDecide()), "--look", JSON.stringify({ id: "L-T238", what: "the top's row", noBefore: "a new row", target: "shots/note.txt" }), "--capture", "shots/top.png");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`D-T238m kept back, on no board: ${TOP} is stacked on ${BASE}`);
    expect(queue()).toMatchObject({ decide: [], look: [] });
  });

  it("leaves a decide without a branch alone", () => {
    const r = ask({ id: "D-x", title: "Pick the row colour", q: "Which colour?", options: ["A", "B"], newBecause: "new" });
    expect(r.code, r.err).toBe(0);
  });
});
