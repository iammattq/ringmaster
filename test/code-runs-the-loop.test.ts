// The steps the PM used to be told to take, taken by code: a finished card's review and what follows it
// (core/card-review.mjs), the designer's overnight switch (core/overnight.mjs), answers only a merge could clear
// (core/answer.mjs), and cards that change the same files side by side (core/tiers.mjs).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { BIN, CORE, PM, claudeRuns, config, data, dir, env, git, guard, read, repo, state, write } from "./helpers/harness";
// @ts-ignore
import { askWords } from "../core/overnight.mjs";
// @ts-ignore
import { readAnswer } from "../core/card-review.mjs";

const node = (script: string, args: string[], extra: Record<string, string> = {}) => {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const commit = (file: string, body: string, msg: string) => { write(`${repo}/${file}`, body); git("add", file); git("commit", "-qm", msg); return git("rev-parse", "HEAD").trim(); };
const B = "feature/t1-counter";
const board = () => read(data("decisions.json"));
const bells = () => [data("bell.jsonl"), `${state}/bell.jsonl`].filter(f => fs.existsSync(f)).flatMap(f => fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)));
const card = (id: string, tier: string, more = {}) => ({ id, text: `${id}: count the apples`, at: new Date().toISOString(), tier, ...more });
/** Branch B off main with one commit of card T1; returns its head. */
function branch(file = "src/count.ts") {
  git("checkout", "-q", "-b", B, "main");
  const head = commit(file, "export const n = 1;\n", "T1: count the apples");
  git("checkout", "-q", "main");
  return head;
}
const hold = (after: string) => ({ reason: `needs ${after}'s code`, at: new Date().toISOString(), after: [after] });

beforeEach(() => {
  git("init", "-q", "-b", "main");
  write(`${repo}/.gitignore`, ".ringmaster/\n");
  git("add", ".gitignore");
  commit("src/a.ts", "export const a = 1;\n", "start");
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("next.json"), []);
  write(data("taken.json"), [card("T1", "L")]);
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1" }], done: [] });
  write(`${dir}/machine.json`, { projects: [repo] });
});

describe("answers clear", () => {
  const given = (item: object, text: string) => { write(data("decisions.json"), { decide: [item], look: [], run: [] }); write(data("decisions-answers.json"), { [(item as { id: string }).id]: text }); };
  it("an approval on a question that names a kind and no branch clears: no merge could ever do it", () => {
    given({ id: "D-T1ask", title: "Count pears too? (T1)", q: "?", kind: "feature", options: ["Yes", "No"], rec: "Yes" }, "Yes");
    expect(guard({}, PM)).toContain("act on D-T1ask, then ringmaster answer D-T1ask");
    expect(node("answer", ["D-T1ask"], PM)).toMatchObject({ code: 0 });
    expect(board().decide).toEqual([]);
  });
  it("one whose branch isn't in main waits for the merge, and the stop check says so; in main with its card finished, it clears", () => {
    const head = branch();
    given({ id: "D-T1m", title: "Merge: count (T1)", q: "?", kind: "feature", branch: B, head: head.slice(0, 10), options: ["Merge", "Not yet"], rec: "Merge" }, "Merge");
    expect(guard({}, PM)).toContain(`ringmaster merge ${B} D-T1m`);
    expect(node("answer", ["D-T1m"], PM).err).toContain("the merge clears this approval when it lands");
    git("merge", "-q", "--no-ff", "-m", "by hand", B);
    git("branch", "-q", "-D", B); // told by the head it was asked at
    expect(node("answer", ["D-T1m"], PM).err).toContain("the merge clears this approval"); // a landing cut short has steps left
    write(data("taken.json"), [card("T1", "L", { finished: { by: "merge", at: new Date().toISOString() } })]);
    expect(node("answer", ["D-T1m"], PM)).toMatchObject({ code: 0 });
  });
});

describe("cards on the same files", () => {
  const brief = (id: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTouches: src/a.ts\n\nDone = y\n`);
  it("aren't held for it, and a hold the old rule wrote is lifted", () => {
    for (const id of ["T1", "T2", "T3"]) brief(id);
    write(data("next.json"), [card("T2", "L"), { ...card("T3", "L"), hold: { reason: "src/a.ts is T1's", at: new Date().toISOString(), after: ["T1"], auto: { why: "touches", file: "src/a.ts" } } }]);
    expect(node("next", [], PM).code).toBe(0);
    expect(read(data("next.json")).map((x: { hold?: { auto?: { why: string } } }) => x.hold?.auto?.why ?? null)).not.toContain("touches");
  });
  it("suite log counts the conflicts per 100 landings, and says when that is too many", () => {
    const at = new Date().toISOString(), old = new Date(Date.now() - 20 * 86_400_000).toISOString();
    write(`${state}/landing-rounds.jsonl`, JSON.stringify({ kind: "round", at, outcome: "landed", cards: Array.from({ length: 10 }, (_, i) => ({ code: `T${i}`, branch: `b${i}` })), runs: [] }) + "\n");
    const told = (...e: object[]) => write(data("metrics/events.jsonl"), e.map(x => JSON.stringify({ at, ...x })).join("\n") + "\n");
    const main = { kind: "back", why: "conflict", notice: "rebase" }, base = { kind: "base-conflict", code: "T5" };
    told(main, main, base, { kind: "back", why: "bug" }, { ...main, at: old });
    expect(node("suite", ["log"]).out).toMatch(/^Conflicts told per 100 landings: 30 \(main moved 2, a card's base moved 1; 10 landed\)$/m);
    told(main, main, base, base);
    expect(node("suite", ["log"]).out).toMatch(/^Conflicts told per 100 landings: 40 .*: above 30: cards on the same files clash too often/m);
  });
});

describe("the overnight switch", () => {
  const item = { id: "D-T1m", feature: "Counting", title: "Merge: count the apples? (T1)", q: "The counter counts apples.", options: ["Merge", "Not yet: say why"], rec: "Merge", branch: B, kind: "feature" };
  let head = "";
  const on = (extra = {}) => { config({ landing: true, overnight: { ask: ["src/save/"] }, ...extra }); };
  const lit = (until = Date.now() + 3600_000) => write(`${state}/overnight.json`, { on: true, since: new Date().toISOString(), until: new Date(until).toISOString() });
  const merge = (...more: string[]) => node("merge", [B, "D-T1m", "--overnight", ...more]);
  const held = () => (fs.existsSync(`${state}/held-merges.json`) ? read(`${state}/held-merges.json`) : []);
  beforeEach(() => {
    on(); lit();
    head = branch();
    write(data("decisions.json"), { decide: [{ ...item, head: head.slice(0, 10) }], look: [], run: [] });
    write(data("next.json"), [{ ...card("T2", "L"), hold: hold("T1") }]);
    write(`${state}/reviewed.json`, { [B]: { head, at: new Date().toISOString() } });
    write(`${state}/landing.json`, { state: "idle", paused: { why: "a test", by: "t", at: new Date().toISOString() } }); // no runner starts
  });

  it("is the designer's to turn on, needs the project's own list and a landing queue, and ends by itself; anyone turns it off", () => {
    fs.rmSync(`${state}/overnight.json`);
    expect(node("overnight", ["on"], PM).err).toContain("the designer's alone");
    expect(node("overnight", ["on"], { RINGMASTER_SLOT: "eng1" }).err).toContain("the designer's alone");
    config({ landing: true });
    expect(node("overnight", ["on"]).err).toContain("which files always wait for you");
    on({ landing: false });
    expect(node("overnight", ["on"]).err).toContain("no landing queue");
    on();
    expect(node("overnight", ["on", "--until", "25:00"]).code).toBe(2);
    expect(node("overnight", ["on"]).code).toBe(0);
    const until = new Date(read(`${state}/overnight.json`).until);
    expect([until.getHours(), until.getMinutes(), until.getTime() - Date.now() < 86_400_000]).toEqual([8, 0, true]);
    expect(node("overnight", ["off"], PM).out).toBe("Overnight merges are off.");
    expect(merge().err).toContain("the overnight switch is off");
    lit(Date.now() - 1000);
    expect(merge().err).toContain("the overnight switch is off");
  });

  it("queues a reviewed card that others wait on, with no answer written for the designer", () => {
    const r = merge();
    expect(r).toMatchObject({ code: 0 });
    expect(held()).toMatchObject([{ branch: B, id: "D-T1m", args: [B, "D-T1m", "--overnight"], sha: head }]);
    expect(read(data("decisions-answers.json"))).toEqual({});
    expect(board().decide.map((d: { id: string }) => d.id)).toEqual(["D-T1m"]);
  });

  it("asks again as the queue lands it: off, or an answer that isn't a Merge, takes it out; nothing waiting on it any more doesn't", () => {
    merge();
    write(data("next.json"), []);
    expect(merge("--check").code).toBe(0);
    write(data("decisions-answers.json"), { "D-T1m": "Not yet: say why: later" });
    expect(merge("--check").err).toContain("doesn't approve the merge");
    write(data("decisions-answers.json"), {});
    node("overnight", ["off"]);
    expect(merge("--check").err).toContain("the overnight switch is off");
  });

  it("landed: the record names the switch, and one question in the morning lists it with its commit", () => {
    merge();
    git("merge", "-q", "--no-ff", "-m", "Merge t1", B);
    const at = git("rev-parse", "HEAD").trim();
    const r = merge("--landed", at);
    expect(r).toMatchObject({ code: 0 });
    expect(fs.readFileSync(data("decided.md"), "utf8")).toMatch(/D-T1m.*Merge \(by the overnight switch, turned on /);
    const [q, ...more] = board().decide;
    expect(more).toEqual([]);
    expect(q).toMatchObject({ title: "Merged while you were away: T1", rec: "Keep them all" });
    expect(q.q).toContain(`git revert -m 1 ${at.slice(0, 10)}`);
    expect(q).not.toHaveProperty("branch");
  });

  it.each([
    ["nothing waits on it", () => write(data("next.json"), [])],
    ["the reviewer hasn't passed it at its head", () => write(`${state}/reviewed.json`, { [B]: { head: git("rev-parse", "main").trim() } })],
    ["it changes what you see", () => write(data("taken.json"), [card("T1", "V")])],
    ["it changes the harness", () => write(data("taken.json"), [card("T1", "H")])],
    ["breaking change", () => write(data("decisions.json"), { decide: [{ ...item, kind: "breaking", head: head.slice(0, 10) }] })],
    ["L-T1 is on the board", () => write(data("decisions.json"), { decide: [{ ...item, head: head.slice(0, 10) }], look: [{ id: "L-T1", branch: B, what: "x" }] })],
    ["mentions \"gaps\"", () => write(data("decisions.json"), { decide: [{ ...item, q: "Two gaps are left.", head: head.slice(0, 10) }] })],
    ["a safety question, is open", () => write(data("decisions.json"), { decide: [{ ...item, head: head.slice(0, 10) }, { id: "D-T1security1", title: "x", q: "y" }] })],
    ["which isn't in main", () => { git("branch", "feature/t9-base", B); git("commit", "-q", "--allow-empty", "-m", "z"); git("config", `branch.${B}.ringmasterBase`, "feature/t9-base"); }],
  ])("leaves the card to the designer: %s", (why, change) => {
    change();
    expect(merge().err).toContain(why);
    expect(held()).toEqual([]);
  });

  it("leaves what the project lists, and what steers the checks, to the designer", () => {
    const more = (file: string) => { git("checkout", "-q", B); const h = commit(file, "x\n", "T1: more"); git("checkout", "-q", "main"); write(`${state}/reviewed.json`, { [B]: { head: h } }); };
    more("package.json");
    expect(merge().err).toContain("steers the checks");
    more("src/save/slot.ts");
    expect(merge().err).toContain("src/save/slot.ts, which the project always asks you about");
  });

  it("a listed file moved away, or named in another alphabet, still waits", () => {
    commit("src/save/old.ts", "export const old = 1;\n".repeat(30), "a save file");
    git("checkout", "-q", B); git("merge", "-q", "-m", "main", "main");
    fs.mkdirSync(`${repo}/src/state`, { recursive: true });
    git("mv", "src/save/old.ts", "src/state/old.ts"); git("commit", "-qm", "T1: moved");
    const h = git("rev-parse", "HEAD").trim(); git("checkout", "-q", "main");
    write(`${state}/reviewed.json`, { [B]: { head: h } });
    expect(merge().err).toContain("src/save/old.ts, which the project always asks you about");
    git("checkout", "-q", "-B", B, "main");
    const h2 = commit("src/save/été.ts", "export const e = 1;\n", "T1: another"); git("checkout", "-q", "main");
    write(`${state}/reviewed.json`, { [B]: { head: h2 } });
    expect(merge().err).toContain("src/save/été.ts, which the project always asks you about");
  });

  it("the words: a plain Merge is covered, a choice or a doubt isn't", () => {
    const q = (x: object) => askWords({ ...item, ...x });
    expect(q({})).toBe("");
    expect(q({ q: "Reviewed, no known gaps." })).toBe("");
    expect(q({ options: ["Merge", "Merge with the gaps"] })).toContain("more than one way");
    expect(q({ rec: "One more round", options: ["Merge", "One more round"] })).toContain("doesn't recommend");
    expect(q({ q: "Old saved games open as before." })).toContain("saved game");
    expect(q({ q: "Not checked: a phone." })).toContain("Not checked");
  });
});

describe("a done starts its review", () => {
  /** A Claude that answers `text`, and notes its arguments. */
  const claude = (text: string, code = 0) => {
    write(`${dir}/answer.json`, JSON.stringify({ result: text, total_cost_usd: 0.1, modelUsage: { "claude-x": {} } }));
    write(`${dir}/claude`, `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > ${dir}/args\n${code ? `echo "usage limit reached" >&2; exit ${code}` : `cat ${dir}/answer.json`}\n`);
    fs.chmodSync(`${dir}/claude`, 0o755);
    return { CLAUDE_BIN: `${dir}/claude` };
  };
  const words = "Checked: report, diff\n\nKind: feature\nTitle: The counter counts apples\nChanges: Apples are counted as you add them.\nOpen: none";
  const PASS = `Verdict: pass\nDefects: none\n${words}`, BACK = `Verdict: send back\nDefects:\n- src/count.ts:1: it counts from one → start at zero\n${words}`;
  const review = (extra: Record<string, string>, ...args: string[]) => node("card-review", args.length ? [B, ...args] : ["_run", B], extra);
  const done = (more = {}) => write(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1: counts", hash: git("rev-parse", B).slice(0, 8), branch: B, ...more }) + "\n");
  const more = (body: string, msg = "T1: more") => { git("checkout", "-q", B); const h = commit("src/count.ts", body, msg); git("checkout", "-q", "main"); return h; };
  const prompt = () => fs.readFileSync(`${dir}/args`, "utf8");
  /** A Claude that runs `sh` before it answers: what happens while the card is read. */
  const meanwhile = (text: string, sh: string) => { const e = claude(text); fs.writeFileSync(e.CLAUDE_BIN, fs.readFileSync(e.CLAUDE_BIN, "utf8").replace("\ncat ", `\n${sh}\ncat `)); return e; };
  const record = () => read(`${state}/card-reviews/${encodeURIComponent(B)}.json`);
  let head = "";
  beforeEach(() => {
    config({ landing: false });
    head = branch();
    write(data("tasks/T1-counter.md"), "# T1: count the apples\n\nDone = it counts\n");
  });

  it("a clean L card: the review is kept, its pass recorded, its question posted in the reviewer's words", () => {
    const r = review(claude(PASS));
    expect(r).toMatchObject({ code: 0, err: "" });
    expect(fs.readFileSync(data("tasks/reports/T1-review.md"), "utf8")).toContain("Verdict: pass");
    expect(read(`${state}/reviewed.json`)[B].head).toBe(head);
    expect(board().decide).toMatchObject([{ id: "D-T1m", branch: B, kind: "feature", title: "Merge: the counter counts apples? (T1)", q: "Apples are counted as you add them.", rec: "Merge" }]);
    expect(record().state).toBe("asked");
    expect(bells()).toEqual([]);
    // read-only, and nothing of the branch's steers it
    const args = fs.readFileSync(`${dir}/args`, "utf8");
    expect(args).toMatch(/--permission-mode\ndontAsk\n--setting-sources\nuser\n--strict-mcp-config/);
    expect(args).not.toMatch(/Bash\(\*|Edit|Write/);
    expect(args).toMatch(/--disallowedTools\nBash\(git \* --output\*\)/);
    // once at a head
    expect(review(claude(PASS)).out).toContain("not reviewed");
  });
  it("findings ring the PM with the send-back and the way past them; passed over, the question goes up", () => {
    expect(review(claude(BACK)).code).toBe(0);
    expect(board().decide).toEqual([]);
    expect(bells()).toHaveLength(1);
    expect(bells()[0].text).toMatch(/found one thing: 1\. it counts from one\. Fix: start at zero.*ringmaster reply --back .* --why review.*--pass/);
    expect(node("card-review", [B, "--pass", "zero is wrong here"]).err).toContain("only the PM");
    expect(review(PM, "--pass", "zero is wrong here").code).toBe(0);
    expect(board().decide).toHaveLength(1);
    expect(fs.readFileSync(data("tasks/reports/T1-review.md"), "utf8")).toContain("passed over these findings: zero is wrong here");
  });
  it("findings go back to the member on the branch by code, twice; a third round of them rings the PM", () => {
    const tree = `${repo}-team/eng1`;
    git("worktree", "add", "-q", tree, B);
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1", now: "T1: count" }], done: [] });
    claudeRuns("eng1");
    const fix = (n: number) => { spawnSync("git", ["commit", "-q", "--allow-empty", "-m", `T1: fix ${n}`], { cwd: tree }); };
    const backs = () => fs.readFileSync(data("inbox/eng1.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(l => l.back);
    expect(review(claude(BACK)).out).toContain("1 findings, sent back to eng1");
    expect(bells()).toEqual([]);
    expect(backs()).toMatchObject([{ branch: B, text: expect.stringMatching(/^T1: its review \(round 1\) found one thing: 1\. it counts from one/) }]);
    fix(1);
    expect(review(claude(BACK)).out).toContain("sent back to eng1");
    fix(2);
    expect(review(claude(BACK)).out).toContain("the PM rung");
    expect(backs()).toHaveLength(2);
    expect(bells()).toHaveLength(1);
    expect(bells()[0].text).toContain("It has gone back 2 times already.");
  });
  it("the next round reads the fixes, on the lighter model", () => {
    review(claude(BACK));
    git("checkout", "-q", B); commit("src/count.ts", "export const n = 0;\n", "T1: from zero"); git("checkout", "-q", "main");
    expect(review(claude(PASS)).code).toBe(0);
    const args = fs.readFileSync(`${dir}/args`, "utf8");
    expect(args).toContain("round 2");
    expect(args).toContain("This round reads the fixes only");
    expect(args).toMatch(/--model\nsonnet/);
  });
  it("a card with something to see and no still picture goes to the PM for its look", () => {
    write(data("taken.json"), [card("T1", "V")]);
    review(claude(PASS));
    expect(board()).toMatchObject({ decide: [], look: [] });
    expect(bells().map(b => b.text).join()).toMatch(/passed at .*no still picture.*post its look/);
  });
  it("a card with pictures: its look goes on the board by code, with its first picture and the reviewer's words", () => {
    write(data("taken.json"), [card("T1", "V")]);
    write(data("tasks/reports/T1/count.png"), "after");
    write(data("tasks/reports/T1/count-before.png"), "before");
    const r = review(claude(PASS));
    expect(r.out, r.err).toContain("L-T1 is on the board");
    expect(board().look).toMatchObject([{ id: "L-T1", branch: B, kind: "feature", title: "The counter counts apples (T1)", what: expect.stringContaining("Apples are counted as you add them.") }]);
    expect(board().look[0].screenshot).toContain("count.png");
    expect(board().decide).toEqual([]);
    expect(bells()).toEqual([]);
    expect(record().state).toBe("asked");
  });
  it("a clean S card merges", () => {
    write(data("taken.json"), [card("T1", "S")]);
    expect(review(claude(PASS)).out).toContain("passed and merged");
    expect(git("branch", "--merged", "main")).toContain(B);
  });
  it("an answer that approved the branch before its fix is used, with no new question", () => {
    write(data("decisions.json"), { decide: [{ id: "D-T1m", title: "Merge: count (T1)", q: "x", options: ["Merge", "Not yet"], rec: "Merge", kind: "feature", branch: B, head: head.slice(0, 10) }], look: [], run: [] });
    write(data("decisions-answers.json"), { "D-T1m": "Merge" });
    git("checkout", "-q", B); commit("src/count.ts", "export const n = 0;\n", "T1: from zero"); git("checkout", "-q", "main");
    expect(review(claude(PASS)).out).toContain("merged on D-T1m");
    expect(board().decide).toEqual([]);
  });
  it("a failed run is tried once more before the PM hears", () => {
    expect(review(claude("", 1)).out).toContain("usage limit reached");
    expect(bells()).toEqual([]);
    review(claude("I had a look and it seems good."));
    expect(record()).toMatchObject({ state: "failed", tries: 2 });
    expect(bells()).toHaveLength(1);
    expect(bells()[0].text).toContain("its review didn't run, twice: it gave no verdict");
  });
  it("the watchdog's pass starts one for a recent done at its head, and none for an old one or a question already up", () => {
    const line = (more = {}) => write(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T1: counts", hash: head.slice(0, 8), branch: B, ...more }) + "\n");
    const sweep = () => { const r = spawnSync("node", ["--input-type=module", "-e", `const m = await import("${CORE}/card-review.mjs"); console.log(JSON.stringify(m.sweep({ go: (b) => m.notDue(b) })))`], { env: env(), encoding: "utf8", cwd: repo }); return JSON.parse(r.stdout); };
    line();
    expect(sweep()).toEqual([B]);
    line({ at: new Date(Date.now() - 7 * 3600_000).toISOString() });
    expect(sweep()).toEqual([]);
    line({ hash: "deadbeef" });
    expect(sweep()).toEqual([]);
    line();
    write(data("decisions.json"), { decide: [{ id: "D-T1m", title: "x", branch: B }], look: [], run: [] });
    expect(sweep()).toEqual([]);
  });
  it("a fix outside the branch, the captures say, is a new done at the same head: it is read again", () => {
    review(claude(BACK));
    expect(review(claude(PASS)).out).toContain("its review at this head is findings");
    done({ at: new Date(Date.now() + 1000).toISOString() });
    expect(review(claude(PASS)).out).toContain("D-T1m added");
    expect(prompt()).toContain("reads the fixes only");
  });
  it("work added after a pass is read in full, on the full model", () => {
    review(claude(PASS));
    more("export const n = 0, pears = 1;\n");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    review(claude(PASS));
    expect(prompt()).toContain("review what is new in full");
    expect(prompt()).not.toMatch(/--model\n/);
  });
  it("every card of a batch is named to the reviewer, not only those its branch's name gives", () => {
    write(data("taken.json"), ["T1", "T2", "T3"].map(id => card(id, "S")));
    git("branch", "-m", B, "fix/t1-t3");
    git("checkout", "-q", "fix/t1-t3"); commit("src/b.ts", "1\n", "T2: pears"); commit("src/c.ts", "1\n", "T3: plums"); git("checkout", "-q", "main");
    node("card-review", ["_run", "fix/t1-t3"], claude(BACK));
    expect(prompt()).toContain("Review T1, T3, T2, round 1");
  });
  it("a branch named for no card is read as the card it was started for, else the one its commits name", () => {
    git("branch", "-m", B, "perf/cheaper");
    expect(node("card-review", ["_run", "perf/cheaper"], claude(BACK)).code).toBe(0);
    expect(prompt()).toContain("Review T1, round 1");
    fs.rmSync(`${state}/card-reviews`, { recursive: true });
    write(data("taken.json"), [card("T1", "L"), card("T2", "L")]);
    write(data("metrics/events.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "launched", branch: "perf/cheaper", codes: ["T2"], agent: "claude" }) + "\n");
    expect(node("card-review", ["_run", "perf/cheaper"], claude(PASS))).toMatchObject({ code: 0, err: "" });
    expect(prompt()).toContain("Review T2, round 1");
    expect(board().decide).toMatchObject([{ id: "D-T2m", branch: "perf/cheaper" }]);
  });
  it("a safety review that found nothing clears itself and the question goes up; one with a finding is the PM's", () => {
    /** A commit on a file that needs a safety review, and that review, answering `text`. */
    const safety = (body: string, text: string) => {
      git("checkout", "-q", B); commit("core/permission.mjs", body, "T1: the guard");
      const r = node("security-review", ["T1"], claude(text));
      git("checkout", "-q", "main");
      return r;
    };
    expect(safety("1\n", "No vulnerabilities found.")).toMatchObject({ code: 0 });
    expect(review(claude(PASS))).toMatchObject({ code: 0, err: "" });
    expect(bells()).toEqual([]);
    expect(board().decide).toMatchObject([{ id: "D-T1m" }]);
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    expect(safety("2\n", "# Vuln 1: the guard is open\nAnyone gets in.")).toMatchObject({ code: 0 });
    expect(review(claude(PASS)).out).toContain("Its safety review comes next");
    expect(bells()).toHaveLength(1);
    expect(board().decide).toEqual([]);
  });
  it("closed or sent back while it is read: nothing merges, and a new done starts over", () => {
    write(data("taken.json"), [card("T1", "S")]);
    done();
    const back = JSON.stringify({ at: new Date().toISOString(), kind: "answer", back: true, branch: B, text: "count from zero" });
    expect(review(meanwhile(PASS, `echo '${back}' >> ${data("inbox/eng1.jsonl")}`)).out).toContain("it was sent back meanwhile");
    done();
    write(`${dir}/closed.json`, [card("T1", "S", { closed: { why: "dropped", at: "t" } })]);
    expect(review(meanwhile(PASS, `cp ${dir}/closed.json ${data("taken.json")}`)).out).toContain("T1 was closed");
    expect(git("branch", "--merged", "main")).not.toContain(B);
    expect(review(claude(PASS)).out).toContain("not reviewed: T1 was closed");
  });
  it("cut short after its pass was recorded, it goes on from there and isn't read twice", () => {
    write(`${state}/reviewed.json`, { [B]: { head, at: new Date().toISOString() } });
    write(`${state}/card-reviews/${encodeURIComponent(B)}.json`, { branch: B, id: "T1", head, state: "running", at: new Date(Date.now() - 20 * 60_000).toISOString(), pid: 99999999, round: 1, tries: 1, pass: true, findings: [], kind: "feature", title: "Apples count", changes: "They count." });
    expect(review(claude(BACK)).out).toContain("D-T1m added");
    expect(fs.existsSync(`${dir}/args`)).toBe(false);
    expect(record().state).toBe("asked");
  });
  it("one at a time: a second start while one runs does nothing", () => {
    write(`${state}/card-reviews/${encodeURIComponent(B)}.json`, { branch: B, id: "T1", head: "0".repeat(40), state: "running", at: new Date().toISOString(), pid: process.pid });
    expect(review(claude(PASS)).out).toContain("its review is running");
  });
  it("a member can't run it, and only a test names the reviewer's program", () => {
    expect(node("card-review", [B], { ...claude(PASS), RINGMASTER_SLOT: "eng1" }).err).toContain("your done starts");
    const own = `${dir}/own/claude`;
    write(own, `#!/usr/bin/env bash\necho '{"result":"no"}'\n`); fs.chmodSync(own, 0o755);
    const r = review({ ...claude(PASS), VITEST: "", RINGMASTER_CLAUDE: own });
    expect(r.out).toContain("it gave no verdict");
    expect(fs.existsSync(`${dir}/args`)).toBe(false);
  });
  it("a failed review waits a while for its second try, and few run at once", () => {
    done();
    review(claude("", 1));
    const sweep = (now: number) => JSON.parse(spawnSync("node", ["--input-type=module", "-e", `const m = await import("${CORE}/card-review.mjs"); console.log(JSON.stringify(m.sweep({ now: ${now}, go: (b) => m.notDue(b) })))`], { env: env(), encoding: "utf8", cwd: repo }).stdout);
    expect(sweep(Date.now())).toEqual([]);
    expect(sweep(Date.now() + 16 * 60_000)).toEqual([B]);
  });
  it("a verdict in bold is read", () => {
    expect(review(claude(PASS.replace("Verdict:", "**Verdict:**"))).out).toContain("D-T1m added");
  });
  it("the reviewer's answer: a pass needs both lines, and what nobody checked is kept", () => {
    expect(readAnswer(PASS)).toMatchObject({ pass: true, kind: "feature", title: "The counter counts apples", open: "" });
    expect(readAnswer(PASS.replace("Verdict: pass", "Verdict: send back"))).toMatchObject({ pass: false, findings: [expect.stringContaining("names no defect")] });
    expect(readAnswer(PASS.replace("Open: none", "Open: nobody tried a phone")).open).toBe("nobody tried a phone");
  });
});

it("the commands are the CLI's", () => {
  const r = (...a: string[]) => spawnSync(BIN, a, { env: env(), encoding: "utf8", cwd: repo });
  expect(r("overnight").stdout.trim()).toBe("Overnight merges are off.");
  expect(r("card-review").stderr).toContain("usage: ringmaster card-review");
});
