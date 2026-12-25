// T944: a safety question settles only what it showed the designer, and counts only a press it received (T924's review,
// findings 1, 2, 5 and 6). A made-up repo, the real commands.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { questionDigest } from "../core/knowledge-docs.mjs";
import { pmAsks } from "./helpers/rounds-ask";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, work: number[];
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function env(pm: boolean) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", ...(pm ? { RINGMASTER_PM: "1" } : {}) };
}
const cmd = (pm: boolean, script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(pm), encoding: "utf8", cwd: repo });
const run = (script: string, ...args: string[]) => cmd(true, script, ...args);
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const json = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const head = () => git("rev-parse", "HEAD");
const questions = () => json("decisions.json").decide;
const ids = () => questions().map((q: any) => q.id);
const rounds = () => fs.readFileSync(data("security-reviews.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
const lines = (...changed: number[]) => Array.from({ length: 200 }, (_, i) => `line ${i + 1}${" changed".repeat(changed.filter(n => n === i + 1).length)}`).join("\n") + "\n";
const at = (n: number) => `core/permission.mjs:${n}`;
function write(file: string, text: string, subject: string) {
  fs.writeFileSync(`${repo}/${file}`, text);
  git("add", "."); git("commit", "-qm", subject);
}
function fix(...n: number[]) { work.push(...n); write("core/permission.mjs", lines(...work), `T1 fix ${n.join(" ")}`); }
const finding = (n: number, where: string) => `# Finding ${n}\n\n**Location:** ${where}\n\n**Impact:** Bad.\n`;
/** One run of the review as the member, its stand-in reviewer reporting a finding at each place. */
function round(...places: string[]) {
  fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1, duration_ms: 1, result: places.map((p, i) => finding(i + 1, p)).join("\n") || "No findings." }));
  return pmAsks(cmd(false, "security-review", "T1"), data("."), item => cmd(true, "ask", item));
}
const verdict = (rec: string) => run("security-review", "T1", "--verdict", head(), "disputed", "--rec", rec, "A real but slight point.");
/** Three rounds, each with a finding at a new place; a fix after each but the last. */
function three() {
  for (const n of [20, 40, 60]) { const r = round(at(n)); expect(r.status, r.stderr).toBe(0); if (n < 60) fix(n); }
}
/** The designer's press on the board's page. */
function press(id: string, text: string, designer = true) {
  put("decisions-answers.json", { ...(fs.existsSync(data("decisions-answers.json")) ? json("decisions-answers.json") : {}), [id]: text });
  fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "answer", id, text, ...(designer ? { designer } : {}) }) + "\n");
}
const DISMISS = "Merge, dismissing the minor points", FIX = "Require a fix";
const merge = (extra: object = {}) => ({ id: "D-T1m", title: "Merge: permissions read once (T1)", q: `It passed review. ${at(20)} stays as it is.`, options: [DISMISS, FIX, "Hold"], rec: DISMISS, branch: "t1-card", kind: "feature", newBecause: "new", ...extra });
const ask = (extra: object = {}) => run("ask", JSON.stringify(merge(extra)));
const plain = { q: "It passed review.", options: ["Merge", "Hold"], rec: "Merge" };
/** What merge's guard asks of the safety review, for a merge on the question `id`. */
function guard(id = "D-T1m") {
  const item = questions().find((d: any) => d.id === id);
  const code = `const { checkSecurityReview: c } = await import(${JSON.stringify(`${CORE}/security-review.mjs`)}); try { c("t1-card", ${JSON.stringify(head())}, ${JSON.stringify(item ? { decide: item } : {})}, true); } catch (e) { console.log(e.message); }`;
  const r = spawnSync("node", ["--input-type=module", "-e", code], { env: env(true), encoding: "utf8", cwd: repo });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}
/** The merge question off the board, as the landing clears it once its card is in (core/answer.mjs's event). */
function landed(id = "D-T1m") {
  const d = questions().find((q: any) => q.id === id), now = new Date().toISOString();
  fs.mkdirSync(data("metrics"), { recursive: true });
  fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at: now, kind: "answered", id, asked: d.asked, answered: now, cleared: now, merge: true, branch: d.branch, head: d.head, approved: true }) + "\n");
  put("decisions.json", { decide: questions().filter((q: any) => q.id !== id), look: [] });
}
/** How each point of the card's rounds is ruled, as the next round's repeats go by. */
function rulings() {
  const code = `const { earlierPoints: e, readLines: l } = await import(${JSON.stringify(`${CORE}/security-review.mjs`)}); console.log(JSON.stringify(e(l()).map(p => p.ruling)));`;
  const r = spawnSync("node", ["--input-type=module", "-e", code], { env: env(true), encoding: "utf8", cwd: repo });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}
/** A question of the PM's own, posted and answered. */
function asked(q: object, said: string, designer = true) {
  const r = run("ask", JSON.stringify({ feature: "T1 safety", q: "The last round found a hole.", options: ["One more round", "Stop"], rec: "One more round", wake: true, newBecause: "new", noBranch: "nothing merges on it", ...q }));
  expect(r.status, r.stderr + r.stdout).toBe(0);
  press((q as any).id, said, designer);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t944-"));
  repo = path.join(dir, "proj");
  work = [];
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", [{ id: "T1", tier: "H", agent: "codex" }]);
  put("decisions.json", { decide: [], look: [] });
  fs.writeFileSync(dir + "/claude", `#!/bin/sh\ncat "${dir}/out.json"\n`, { mode: 0o755 });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", lines());
  fs.writeFileSync(repo + "/core/next.mjs", lines());
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "init");
  git("checkout", "-qb", "t1-card");
  fix(10, 20, 40, 60, 80);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const minor = () => { expect(round(at(20)).status).toBe(0); const r = verdict("dismiss"); expect(r.status, r.stderr).toBe(0); };
const up = (r: ReturnType<typeof ask>) => expect(r.status, r.stderr + r.stdout).toBe(0);
/** On the queue without ringmaster ask's checks. */
const byHand = (extra: object) => put("decisions.json", { decide: [...questions(), { ...merge(), head: head(), asked: new Date().toISOString(), ...extra }], look: [] });
const NONE = "no answer from the designer dismisses";

describe("a dismissal counts only on a question that named the points (finding 1)", () => {
  const unnamed = { id: "D-T1n", title: "Merge: permissions read once, then a release (T1)", q: "It passed review." };

  it("a later merge question can't offer it without naming them, though they are dismissed already", () => {
    minor();
    up(ask()); press("D-T1m", DISMISS);
    const r = ask(unnamed);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`doesn't name ${at(20)}`);
    expect(ids()).toEqual(["D-T1m"]);
    up(ask({ ...unnamed, ...plain })); // one that dismisses nothing needs no names
    press("D-T1m", "Hold"); press("D-T1n", "Merge");
    expect(guard("D-T1n")).toContain(NONE);
  });

  it("one that got up all the same settles nothing, on the board or cleared", () => {
    minor();
    up(ask({ ...plain, id: "D-T1k", options: [DISMISS, FIX], rec: DISMISS, q: `${at(20)} stays.` })); // copies are kept from here on
    byHand(unnamed); press("D-T1n", DISMISS);
    expect(guard("D-T1n")).toContain(NONE);
    landed("D-T1n");
    expect(guard("D-T1n")).toContain(NONE);
    expect(rulings()).toEqual([""]);
  });

  it("the check is kept with that posting of the question: another one under its id has none", () => {
    minor();
    up(ask()); press("D-T1m", DISMISS); landed();
    expect(guard()).toBe("");
    const events = fs.readFileSync(data("metrics/events.jsonl"), "utf8");
    byHand({ id: "D-T1m", q: "It passed review." }); press("D-T1m", DISMISS); landed();
    fs.writeFileSync(data("metrics/events.jsonl"), fs.readFileSync(data("metrics/events.jsonl"), "utf8").slice(events.length));
    expect(guard()).toContain(NONE);
  });
});

describe("a dismissal counts only as pressed on the words that named them", () => {
  /** The last press as the board records it: with the digest of the question its page showed. */
  const showed = (q: any, extra: object = {}) => {
    const all = fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)), last = all.pop();
    fs.writeFileSync(data("bell.jsonl"), [...all, { ...last, question: questionDigest(q), decideChanged: undefined, ...extra }].map(b => JSON.stringify(b)).join("\n") + "\n");
  };

  for (const cleared of [false, true])
    it(cleared ? "cleared" : "on the board", () => {
      minor();
      up(ask()); press("D-T1m", DISMISS);
      const q = questions()[0];
      if (cleared) landed();
      showed({ ...q, q: "It passed review." });
      expect(guard()).toContain(NONE);
      showed(q, { decideChanged: true });
      expect(guard()).toContain(NONE);
      showed(q);
      expect(guard()).toBe("");
    });

  it("one whose branch is its look's keeps its dismissal once cleared", () => {
    minor();
    const { branch, kind, ...own } = merge() as any;
    const r = run("ask", JSON.stringify({ ...own, title: "Keep the permissions change? (T1)", noBranch: "its look has the branch" }));
    up(r);
    const look = [{ id: "L-T1", for: "D-T1m", branch: "t1-card", verifiedAt: head().slice(0, 10) }];
    put("decisions.json", { decide: questions(), look });
    press("D-T1m", DISMISS);
    expect(guard()).toBe("");
    const d = questions()[0], now = new Date().toISOString();
    fs.mkdirSync(data("metrics"), { recursive: true });
    fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at: now, kind: "answered", id: d.id, asked: d.asked, answered: now, cleared: now, branch: "t1-card", head: look[0].verifiedAt, approved: true }) + "\n");
    put("decisions.json", { decide: [], look: [] });
    expect(guard()).toBe("");
  });
});

describe("a dismissal takes back a Require a fix only by naming it (finding 2)", () => {
  const second = { id: "D-T1m2", supersedes: "D-T1m" }, third = { id: "D-T1m3", title: "Merge: permissions read once, then a release (T1)" };
  const sentBack = () => { minor(); up(ask()); press("D-T1m", FIX); up(ask(second)); press("D-T1m2", DISMISS); expect(guard("D-T1m2")).toBe(""); };

  for (const cleared of [false, true])
    it(`one that doesn't say it replaces it leaves it standing once the replacement's dismissal is taken back${cleared ? ", cleared too" : ""}`, () => {
      sentBack();
      up(ask(third));
      press("D-T1m2", "Hold"); press("D-T1m3", DISMISS);
      if (cleared) landed("D-T1m3");
      expect(guard("D-T1m3")).toContain(`answered "${FIX}" on D-T1m`);
    });

  for (const cleared of [false, true])
    it(`through a chain of replacements it counts${cleared ? ", cleared too" : ""}`, () => {
      sentBack();
      up(ask({ ...third, supersedes: "D-T1m2" }));
      press("D-T1m2", "Hold"); press("D-T1m3", DISMISS);
      if (cleared) for (const id of ["D-T1m", "D-T1m2", "D-T1m3"]) landed(id);
      expect(guard("D-T1m3")).toBe("");
    });

  it("naming an earlier question with the same id doesn't take back the later one's", () => {
    minor();
    up(ask()); press("D-T1m", "Hold");
    up(ask(second)); landed(); landed("D-T1m2");
    put("decisions-answers.json", {});
    up(ask()); press("D-T1m", FIX);
    expect(ask({ ...third, supersedes: "D-T1m2" }).stderr).toContain("supersedes D-T1m");
    byHand({ ...third, supersedes: "D-T1m2" }); press("D-T1m3", DISMISS);
    expect(guard("D-T1m3")).toContain(`answered "${FIX}" on D-T1m`);
    up(ask({ id: "D-T1m4", title: third.title, supersedes: "D-T1m" })); press("D-T1m4", DISMISS);
    expect(guard("D-T1m4")).toBe("");
  });

  it("an id since used for another branch's question leads to that one, not to the ruling", () => {
    minor();
    up(ask()); press("D-T1m", FIX); up(run("answer", "D-T1m"));
    const now = new Date().toISOString();
    fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at: now, kind: "answered", id: "D-T1m", asked: now, answered: now, cleared: now, branch: "t9-other", head: "0".repeat(40), approved: true }) + "\n");
    expect(ask(second).stderr).toContain("supersedes D-T1m");
    byHand(second); press("D-T1m2", DISMISS);
    expect(guard("D-T1m2")).toContain(`answered "${FIX}" on D-T1m`);
  });

  it("each posting of an id has its own answer: a Hold before it isn't sent back too", () => {
    minor();
    for (const said of ["Hold", FIX]) { up(ask()); press("D-T1m", said); up(run("answer", "D-T1m")); }
    up(ask(second)); press("D-T1m2", DISMISS);
    expect(guard("D-T1m2")).toBe("");
  });

  it("what it replaces is what it said when it was asked", () => {
    minor();
    up(ask()); up(ask(third));
    press("D-T1m", FIX);
    up(ask({ id: "D-T1m4", supersedes: "D-T1m" })); up(ask({ ...third, id: "D-T1m5", supersedes: "D-T1m4" }));
    up(ask({ ...plain, id: "D-T1m6", supersedes: "D-T1m", options: [DISMISS, FIX], rec: DISMISS, q: `${at(20)} stays.` }));
    const q = questions();
    q.at(-1).supersedes = "D-T1m3";
    put("decisions.json", { decide: q, look: [] });
    press("D-T1m6", DISMISS);
    expect(guard("D-T1m6"), "changed on the board since").toContain(`answered "${FIX}" on D-T1m`);
    q.at(-1).supersedes = "D-T1m";
    put("decisions.json", { decide: q, look: [] });
    expect(guard("D-T1m6")).toBe("");
  });

  it("two sent back need both named", () => {
    minor();
    up(ask()); up(ask(third));
    press("D-T1m", FIX); press("D-T1m3", FIX);
    up(ask({ id: "D-T1m4", supersedes: "D-T1m3" })); press("D-T1m4", DISMISS);
    expect(guard("D-T1m4")).toContain(`answered "${FIX}" on D-T1m`);
    up(ask({ id: "D-T1m5", supersedes: "D-T1m" })); press("D-T1m5", DISMISS);
    expect(guard("D-T1m5")).toBe("");
  });
});

const GO = { id: "D-T1fix", title: "T1's safety round found a real hole: fix it?" };

describe("One more round counts only as a press on this posting of the question (finding 5)", () => {
  it("not one on an earlier question with the same id, whose later answer the PM filed", () => {
    three(); fix(60);
    asked(GO, "One more round");
    up(run("answer", "D-T1fix"));
    up(run("ask", JSON.stringify({ ...GO, feature: "T1 safety", q: "It found another.", options: ["One more round", "Stop"], rec: "Stop", wake: true, newBecause: "new", noBranch: "nothing merges on it" })));
    up(run("answer", "D-T1fix", "One more round"));
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
  });

  it("nor one on words that have changed since, or that the page showed out of date", () => {
    three(); fix(60);
    asked(GO, "One more round");
    const bell = fs.readFileSync(data("bell.jsonl"), "utf8"), last = JSON.parse(bell.trim().split("\n").at(-1)!);
    const stamped = (extra: object) => fs.writeFileSync(data("bell.jsonl"), JSON.stringify({ ...last, ...extra }) + "\n");
    stamped({ question: "0".repeat(64) });
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    stamped({ decideChanged: true });
    expect(round(at(80)).stderr).toContain("D-T1rounds3, still open");
    stamped({});
    up(round(at(80)));
  });

  it("nor, once filed, one on other words than it was asked in", () => {
    three(); fix(60);
    asked(GO, "One more round");
    const item = questions()[0], last = JSON.parse(fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n").at(-1)!);
    const stamped = (q: object) => fs.writeFileSync(data("bell.jsonl"), JSON.stringify({ ...last, question: questionDigest(q as any) }) + "\n");
    stamped({ ...item, q: "Something else." });
    up(run("answer", "D-T1fix"));
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    stamped(item);
    up(round(at(80)));
  });

  it("nor when the PM filed other words than the press", () => {
    three(); fix(60);
    asked(GO, "One more round: only the last fix");
    put("decisions-answers.json", {});
    up(run("answer", "D-T1fix", "One more round"));
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
  });
});

describe("a Stop stands until the designer presses for another round (finding 6)", () => {
  const again = { id: "D-T1rounds3b", supersedes: "D-T1rounds3", title: "T1: one more safety round after all?" };
  const post = (q: object) => up(run("ask", JSON.stringify({ feature: "T1 safety", q: "The last fix hasn't been read.", options: ["One more round", "Stop"], rec: "One more round", wake: true, newBecause: "new", noBranch: "nothing merges on it", ...q })));
  /** Three rounds, their question up, an older "One more round" elsewhere, then Stop. */
  function stopped() {
    three(); const read = head(); fix(60);
    expect(round(at(80)).status).toBe(1);
    asked(GO, "One more round");
    press("D-T1rounds3", "Stop");
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
    return read;
  }

  for (const filed of [false, true])
    it(`an unanswered replacement doesn't lift it${filed ? ", filed too" : ""}`, () => {
      stopped();
      if (filed) up(run("answer", "D-T1rounds3"));
      post(again);
      expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
      expect(ids()).toContain("D-T1rounds3b");
      press("D-T1rounds3b", "One more round");
      up(round(at(80)));
    });

  it("nor with every point of that round accepted since", () => {
    const read = stopped();
    post(again);
    up(run("security-review", "T1", "--accept", read, "1", "Not worth a fix."));
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
  });

  it("own words on a question asked again close nothing, but the older go doesn't pass them, nor does an accepted round", () => {
    three(); const read = head(); fix(60);
    expect(round(at(80)).status).toBe(1);
    asked(GO, "One more round");
    press("D-T1rounds3", "What's going on here?");
    post(again);
    expect(round(at(80)).stderr).toContain("D-T1rounds3b, still open");
    up(run("security-review", "T1", "--accept", read, "1", "Not worth a fix."));
    expect(round(at(80)).stderr).toContain("D-T1rounds3b, still open");
    press("D-T1rounds3b", "One more round");
    up(round(at(80)));
  });

  it("nor does a One more round on that same question that isn't the designer's press", () => {
    stopped();
    press("D-T1rounds3", "One more round", false);
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
    press("D-T1rounds3", "One more round");
    up(round(at(80)));
  });

  it("one with no known time stands over its replacement's One more round", () => {
    three(); fix(60);
    expect(round(at(80)).status).toBe(1);
    post(again);
    put("decisions-answers.json", { "D-T1rounds3": "Stop" });
    press("D-T1rounds3b", "One more round");
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
    press("D-T1rounds3", "One more round");
    up(round(at(80)));
  });

  it("one on a replacement stands once it is filed, though the first question is still up with a One more round", () => {
    three(); fix(60);
    expect(round(at(80)).status).toBe(1);
    press("D-T1rounds3", "One more round");
    post(again); press("D-T1rounds3b", "Stop");
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1rounds3b');
    up(run("answer", "D-T1rounds3b"));
    expect(ids()).toEqual(["D-T1rounds3"]);
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1rounds3b');
    press("D-T1rounds3", "One more round");
    up(round(at(80)));
  });

  it("a One more round on a page out of date lifts nothing, and is no go by itself", () => {
    const stale = () => {
      const all = fs.readFileSync(data("bell.jsonl"), "utf8").trim().split("\n"), last = JSON.parse(all.pop()!);
      fs.writeFileSync(data("bell.jsonl"), [...all, JSON.stringify({ ...last, decideChanged: true })].join("\n") + "\n");
    };
    three(); fix(60);
    expect(round(at(80)).status).toBe(1);
    press("D-T1rounds3", "One more round"); stale();
    expect(round(at(80)).stderr).toContain("D-T1rounds3, still open");
    press("D-T1rounds3", "Stop");
    post(again); press("D-T1rounds3b", "One more round"); stale();
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
    press("D-T1rounds3b", "One more round");
    up(round(at(80)));
  });

  it("one pressed on the first question after its replacement's One more round stands too; a later go elsewhere lifts it", () => {
    three(); fix(60);
    expect(round(at(80)).status).toBe(1);
    post(again);
    press("D-T1rounds3b", "One more round"); press("D-T1rounds3", "Stop");
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
    asked(GO, "One more round");
    up(round(at(80)));
  });
});

describe("an answer given before copies were kept counts as it did", () => {
  /** The copies gone, as for questions asked before there were any. */
  const drop = () => { for (const f of fs.readdirSync(dir + "/state", { recursive: true }) as string[]) if (f.endsWith("security-asked")) fs.rmSync(path.join(dir, "state", f), { recursive: true }); };

  it("a dismissal cleared then, with no copy of its question, still dismisses; one asked since needs its copy", () => {
    minor();
    up(ask()); press("D-T1m", DISMISS); landed(); drop();
    expect(guard()).toBe("");
    expect(rulings()).toEqual(["dismissed"]);
    up(ask({ ...plain, id: "D-T1k", title: "Merge: later (T1)" })); // the first one kept
    expect(guard()).toBe("");
    press("D-T1k", "Hold");
    byHand({ id: "D-T1n" }); press("D-T1n", DISMISS); landed("D-T1n");
    const file = data("metrics/events.jsonl"), events = fs.readFileSync(file, "utf8").trim().split("\n");
    fs.writeFileSync(file, events.at(-1) + "\n");
    expect(guard("D-T1n")).toContain(NONE);
  });

  it("and takes back a Require a fix from before it, as it did", () => {
    minor();
    up(ask()); press("D-T1m", FIX); up(run("answer", "D-T1m"));
    up(ask({ id: "D-T1m2", supersedes: "D-T1m" })); press("D-T1m2", DISMISS); landed("D-T1m2"); drop();
    expect(guard("D-T1m2")).toBe("");
  });
});

describe("the self-review's points", () => {
  it("a chain begun before copies were kept still leads through", () => {
    minor();
    up(ask()); press("D-T1m", FIX); up(run("answer", "D-T1m"));
    up(ask({ id: "D-T1m2", supersedes: "D-T1m" })); press("D-T1m2", FIX); up(run("answer", "D-T1m2"));
    for (const f of fs.readdirSync(dir + "/state", { recursive: true }) as string[]) if (f.endsWith("security-asked")) fs.rmSync(path.join(dir, "state", f), { recursive: true });
    up(ask({ id: "D-T1m3", supersedes: "D-T1m2" })); press("D-T1m3", DISMISS);
    expect(guard("D-T1m3")).toBe("");
  });

  it("an answer filed with no feature is found though the id was used under one", () => {
    minor();
    up(ask({ feature: "Zeta" })); press("D-T1m", "Hold"); up(run("answer", "D-T1m"));
    // General's lines come before Zeta's
    const file = data("decided.md"), text = fs.readFileSync(file, "utf8"), at = text.indexOf("## Zeta");
    expect(at).toBeGreaterThan(-1);
    fs.writeFileSync(file, `${text.slice(0, at)}## General\n\n- D-T9x · 2026-12-01 · Another matter — Yes\n\n${text.slice(at)}`);
    const { feature, ...own } = merge() as any;
    up(run("ask", JSON.stringify(own))); up(run("answer", "D-T1m", FIX));
    byHand({ id: "D-T1m3" }); press("D-T1m3", DISMISS);
    expect(guard("D-T1m3")).toContain(`answered "${FIX}" on D-T1m`);
  });

  it("a Stop the PM filed has its own time, not that of an older press of the same words", () => {
    const post = (supersedes: string, extra: object = {}) => up(run("ask", JSON.stringify({ ...extra, id: "D-T1again", feature: "T1 safety", title: "T1: another safety round?", q: "The last fix hasn't been read.", options: ["One more round", "Stop"], rec: "One more round", wake: true, newBecause: "new", noBranch: "nothing merges on it", supersedes })));
    three(); fix(60);
    expect(round(at(80)).status).toBe(1);
    post("D-T1rounds3"); press("D-T1again", "Stop"); up(run("answer", "D-T1again"));
    press("D-T1rounds3", "One more round");
    up(round(at(80))); fix(80);
    expect(round(at(100)).stderr).toContain("D-T1rounds4, which the PM asks");
    post("D-T1rounds4", { meets: "D-T1again: another fix has landed since" }); up(run("answer", "D-T1again", "Stop"));
    expect(round(at(100)).stderr).toContain('"Stop" on D-T1again');
  });
});

describe("the third review's points", () => {
  const kept = () => path.join(dir, "state", (fs.readdirSync(dir + "/state", { recursive: true }) as string[]).find(f => f.endsWith("security-asked"))!);

  it("a question isn't kept, nor posted, through a link that leads out of the state folder (1)", () => {
    minor();
    up(ask()); press("D-T1m", DISMISS); landed();
    const folder = kept(), out = dir + "/outside";
    fs.renameSync(folder, out); fs.symlinkSync(out, folder);
    const before = fs.readdirSync(out).length, r = ask({ id: "D-T1m2" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("leads outside the state folder");
    expect(fs.readdirSync(out)).toHaveLength(before);
    expect(ids()).toEqual([]);
    expect(guard()).toContain("leads outside the state folder"); // nor read through one
  });

  it("each posting's answer is found in its own feature's lines (2)", () => {
    minor();
    up(ask({ feature: "Zeta" })); up(ask({ id: "D-T1z", title: "Merge: another (T1)", feature: "Alpha" }));
    press("D-T1z", "Hold"); up(run("answer", "D-T1z")); // Alpha's section comes first in the ledger
    press("D-T1m", "Hold"); up(run("answer", "D-T1m"));
    up(ask({ feature: "Alpha" })); up(run("answer", "D-T1m", FIX)); // filed by the PM, no press
    expect(ask({ id: "D-T1m3", title: "Merge: unrelated (T1)" }).stderr).toContain("supersedes D-T1m");
    byHand({ id: "D-T1m3" }); press("D-T1m3", DISMISS);
    expect(guard("D-T1m3")).toContain(`answered "${FIX}" on D-T1m`);
    up(ask({ id: "D-T1m4", supersedes: "D-T1m" })); press("D-T1m4", DISMISS);
    expect(guard("D-T1m4")).toBe("");
  });

  it("a Require a fix the PM filed outranks the press before it (3)", () => {
    minor();
    up(ask()); press("D-T1m", "Hold");
    put("decisions-answers.json", {});
    up(run("answer", "D-T1m", FIX));
    expect(ask({ id: "D-T1m3", title: "Merge: unrelated (T1)" }).stderr).toContain("supersedes D-T1m");
    byHand({ id: "D-T1m3" }); press("D-T1m3", DISMISS);
    expect(guard("D-T1m3")).toContain(`answered "${FIX}" on D-T1m`);
  });

  it("nor does a dismissal that doesn't count hide the one pressed before it on that question", () => {
    minor();
    up(ask()); press("D-T1m", FIX); press("D-T1m", DISMISS);
    const file = data("bell.jsonl"), all = fs.readFileSync(file, "utf8").trim().split("\n"), last = JSON.parse(all.pop()!);
    fs.writeFileSync(file, [...all, JSON.stringify({ ...last, decideChanged: true })].join("\n") + "\n");
    expect(guard()).toContain(`answered "${FIX}" on D-T1m`);
  });

  it("a replacement leads to the posting it replaced, though that one was withdrawn (4)", () => {
    minor();
    up(ask()); press("D-T1m", FIX); up(run("answer", "D-T1m"));
    const { branch, kind, ...own } = merge() as any;
    up(run("ask", JSON.stringify({ ...own, title: "Keep the old names? (T1)", q: "Another matter.", options: ["Keep them", "Hold"], rec: "Keep them", noBranch: "nothing merges on it" }))); // the id again
    expect(ask({ id: "D-T1m2", supersedes: "D-T1m" }).stderr).toContain("supersedes D-T1m");
    // up all the same, kept as ask keeps it, and the one it replaced taken off
    byHand({ id: "D-T1m2", supersedes: "D-T1m" });
    const code = `const { keepAsked } = await import(${JSON.stringify(`${CORE}/security-review.mjs`)}); keepAsked(${JSON.stringify(questions().at(-1))});`;
    const r = spawnSync("node", ["--input-type=module", "-e", code], { env: env(true), encoding: "utf8", cwd: repo });
    expect(r.status, r.stderr).toBe(0);
    put("decisions.json", { decide: questions().filter((d: any) => d.id !== "D-T1m"), look: [] });
    press("D-T1m2", DISMISS);
    expect(guard("D-T1m2")).toContain(`answered "${FIX}" on D-T1m`);
  });
});

describe("a Stop is never hidden (the third review's 6 and 7)", () => {
  const post = (q: object) => up(run("ask", JSON.stringify({ feature: "T1 safety", q: "The last fix hasn't been read.", options: ["One more round", "Stop"], rec: "One more round", wake: true, newBecause: "new", noBranch: "nothing merges on it", ...q })));
  const again = { id: "D-T1rounds3b", supersedes: "D-T1rounds3", title: "T1: one more safety round after all?" };
  function open() { three(); const read = head(); fix(60); expect(round(at(80)).status).toBe(1); return read; }

  it("by a stale One more round on the same question, with the round's points accepted (7)", () => {
    const read = open();
    press("D-T1rounds3", "Stop"); head(); press("D-T1rounds3", "One more round"); // git between them: not in one millisecond
    const file = data("bell.jsonl"), all = fs.readFileSync(file, "utf8").trim().split("\n"), last = JSON.parse(all.pop()!);
    const stamped = (extra: object) => fs.writeFileSync(file, [...all, JSON.stringify({ ...last, ...extra })].join("\n") + "\n");
    stamped({ decideChanged: true });
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
    up(run("security-review", "T1", "--accept", read, "1", "Not worth a fix."));
    expect(round(at(80)).stderr).toContain('answered "Stop" on D-T1rounds3');
    stamped({});
    up(round(at(80)));
  });

  it("by its question's id used again for something else (6)", () => {
    open();
    press("D-T1rounds3", "One more round");
    post(again); press("D-T1rounds3b", "Stop"); up(run("answer", "D-T1rounds3b"));
    // the id again, on a question that replaces none of them
    put("decisions.json", { decide: [...questions(), { id: "D-T1rounds3b", feature: "Other", title: "Another matter", q: "Again?", options: ["One more round", "Stop"], asked: new Date().toISOString() }], look: [] });
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1rounds3b');
    press("D-T1rounds3b", "One more round");
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1rounds3b');
    press("D-T1rounds3", "One more round");
    up(round(at(80)));
  });
});
