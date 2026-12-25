// T924: fewer safety presses. Minor points are settled by the merge question's own answer, a "One more round" or "Merge with
// the gaps" already given isn't asked for again, and the rounds question counts the card's own commits. A made-up repo, the
// real commands.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { randomUUID } from "node:crypto";
import { touchLines } from "../core/board/press-touch.mjs";
import { pressPayload } from "../core/press-sign.mjs";
import { keyFile, passkey } from "./helpers/passkey";
import { pmAsks } from "./helpers/rounds-ask";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, work: number[];
/** T803: with a key, the scripts read the test's own key list, and press() can sign. */
let key: ReturnType<typeof passkey> | null = null;
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function env(pm: boolean) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", ...(pm ? { RINGMASTER_PM: "1" } : {}),
    ...(key ? { NODE_OPTIONS: `--import ${path.resolve(__dirname, "helpers/press-keys-hook.mjs")}`, TEST_PRESS_KEYS: `${dir}/etc-ringmaster/press-keys.json` } : {}) };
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t924-"));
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

describe("minor points: one press", () => {
  const minor = () => { round(at(20)); const r = verdict("dismiss"); expect(r.status, r.stderr).toBe(0); return r; };

  it("--rec dismiss posts nothing and says what the merge question needs", () => {
    const r = minor();
    expect(ids()).toEqual([]);
    for (const words of [DISMISS, FIX, at(20)]) expect(r.stdout).toContain(words);
  });

  it("--rec fix keeps its own question, and a confirmed one sends the card back", () => {
    round(at(20));
    expect(verdict("fix").status).toBe(0);
    expect(ids()).toEqual([`D-T1security${head().slice(0, 10)}`]);
    expect(ask().stderr).toContain("must dismiss the finding");
    fix(20); round(at(40));
    expect(run("security-review", "T1", "--verdict", head(), "confirmed", "A hole.").status).toBe(0);
    expect(ask({ q: `${at(40)} stays.` }).stderr).toContain("confirmed unfixed");
  });

  it("the merge question must name each point, offer both answers, and have no other way to merge: one refusal says all of it", () => {
    minor();
    const r = ask(plain);
    expect(r.status).toBe(1);
    for (const words of [at(20), `the option "${DISMISS}"`, `"Merge" would merge without`, `the option "${FIX}"`]) expect(r.stderr).toContain(words);
    expect(ask({ options: [DISMISS, "Merge", FIX] }).stderr).toContain(`"Merge" would merge without`);
    expect(ask({ options: [DISMISS, "Hold"] }).stderr).toContain(`the option "${FIX}"`);
    expect(ids()).toEqual([]);
    const good = ask({ options: [DISMISS, `${DISMISS}, then a release`, FIX, "Hold"] });
    expect(good.status, good.stderr).toBe(0);
  });

  it("its dismissing answer is the Dismiss, on the board and once cleared; anything else isn't", () => {
    minor();
    expect(ask().status).toBe(0);
    expect(guard()).toContain("no answer from the designer dismisses");
    for (const said of ["Hold", "Merge", `${DISMISS} but only the first`]) { press("D-T1m", said); expect(guard(), said).toContain("no answer from the designer dismisses"); }
    for (const said of [DISMISS, `${DISMISS}: thanks`]) { press("D-T1m", said); expect(guard(), said).toBe(""); }
    expect(rulings()).toEqual(["dismissed"]);
    landed();
    expect(guard()).toBe("");
    expect(rulings()).toEqual(["dismissed"]);
  });

  it("words that aren't the designer's own press dismiss nothing once cleared", () => {
    minor();
    expect(ask().status).toBe(0);
    press("D-T1m", DISMISS, false);
    landed();
    expect(guard()).toContain("no answer from the designer dismisses");
    expect(rulings()).toEqual([""]);
  });

  it("nor on the board, when the page didn't stamp it", () => {
    minor();
    ask(); press("D-T1m", DISMISS, false);
    expect(guard()).toContain("no answer from the designer dismisses");
  });

  it("Require a fix holds that head until a question that supersedes it is answered", () => {
    minor();
    ask(); press("D-T1m", FIX);
    expect(guard()).toContain(`answered "${FIX}" on D-T1m`);
    expect(run("answer", "D-T1m").status).toBe(0);
    expect(rulings()).toEqual(["to be fixed"]);
    expect(ask({ id: "D-T1m2" }).stderr).toContain("supersedes D-T1m");
    const r = ask({ id: "D-T1m2", supersedes: "D-T1m" });
    expect(r.status, r.stderr).toBe(0);
    expect(guard("D-T1m2")).toContain(FIX);
    press("D-T1m2", DISMISS);
    expect(guard("D-T1m2")).toBe("");
  });

  it("Require a fix the PM filed for the designer holds it too", () => {
    minor();
    ask();
    expect(run("answer", "D-T1m", FIX).status).toBe(0);
    expect(ids()).toEqual([]);
    expect(rulings()).toEqual(["to be fixed"]);
    expect(ask({ id: "D-T1m2" }).stderr).toContain("supersedes D-T1m");
  });

  it("a dismissal on a question that was already up takes back no Require a fix", () => {
    minor();
    ask(); ask({ id: "D-T1n", title: "Merge: permissions read once, then a release (T1)" });
    expect(ids()).toEqual(["D-T1m", "D-T1n"]);
    press("D-T1m", FIX); press("D-T1n", DISMISS);
    expect(guard("D-T1n")).toContain(`answered "${FIX}" on D-T1m`);
    press("D-T1m", DISMISS);
    expect(guard("D-T1n")).toBe("");
  });

  it("the answer covers the head it was asked at, not a later round's minor points", () => {
    minor();
    ask(); press("D-T1m", DISMISS);
    expect(guard()).toBe("");
    fix(20); round(at(40));
    expect(verdict("dismiss").status).toBe(0);
    expect(guard()).toContain(at(40));
  });

  it("with a point outside the change too, one option says both", () => {
    round(at(20), "core/next.mjs:5");
    expect(verdict("dismiss").status).toBe(0);
    const q = `${at(20)} and core/next.mjs:5 stay as they are.`, both = `${DISMISS}, with the points outside this change listed`;
    for (const wrong of [{ q }, { ...plain, q }, plain]) {
      const said = ask(wrong).stderr;
      expect(said).toContain("points outside this change are open");
      expect(said).toContain(`"${both}"`);
      expect(said).not.toContain('"Merge with the points');
    }
    const r = ask({ q, options: [both, FIX], rec: both });
    expect(r.status, r.stderr).toBe(0);
    press("D-T1m", both);
    expect(guard()).toBe("");
  });
});

describe("no repeat ask", () => {
  // D-T897fix: the PM's own question about the round, answered before the next run
  const T897 = { id: "D-T1fix", title: "T1's safety round found a real hole: fix it?" };

  it("One more round on the fix question lets the next run go, once", () => {
    three();
    asked(T897, "One more round");
    fix(60);
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("D-T1fix is the go");
    expect(ids()).toEqual(["D-T1fix"]);
    fix(80);
    expect(round(at(100)).stderr).toContain("D-T1rounds4, which the PM asks");
  });

  it("filed, it still counts, and one still on the board as a rounds question is said to be spare", () => {
    three(); fix(60);
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    asked(T897, "One more round");
    expect(run("answer", "D-T1fix").status, "filed").toBe(0);
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("ringmaster withdraw D-T1rounds3");
  });

  for (const [what, q, said, designer] of [
    ["another answer", T897, "Stop", true],
    ["words that aren't the button", T897, "One more round? No", true],
    ["an answer the designer didn't press", T897, "One more round", false],
    ["a question about another card", { ...T897, id: "D-T2fix", title: "T2's safety round found a real hole: fix it?" }, "One more round", true],
    ["another card's question that names this one", { ...T897, id: "D-T2fix", title: "Should T2 repeat the safety check T1 had?" }, "One more round", true],
    ["a question that isn't about safety", { ...T897, title: "T1's design round: another?" }, "One more round", true],
  ] as [string, object, string, boolean][])
    it(`${what} is no go`, () => {
      three();
      asked(q, said, designer);
      fix(60);
      expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    });

  it("nor is one from before the round, or before a Stop on the rounds question", () => {
    round(at(20)); fix(20); round(at(40)); fix(40);
    asked(T897, "One more round");
    round(at(60)); fix(60);
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    press("D-T1fix", "One more round");
    expect(round(at(80)).stderr, "asked before the round, pressed after it").toContain("D-T1rounds3, still open");
    press("D-T1rounds3", "Stop");
    expect(round(at(80)).stderr).toContain('answered "Stop"');
  });

  it("nor one pressed while the round was still running", () => {
    three(); fix(60);
    asked(T897, "One more round");
    const rows = rounds(), later = new Date(Date.now() + 60_000).toISOString();
    const save = (last: object) => fs.writeFileSync(data("security-reviews.jsonl"), [...rows.slice(0, 2), last].map(r => JSON.stringify(r)).join("\n") + "\n");
    save({ ...rows[2], done: later });
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    save({ ...rows[2], done: undefined, ms: 60_000 });
    expect(round(at(80)).stderr).toContain("D-T1rounds3, still open");
    save(rows[2]);
    expect(round(at(80)).status).toBe(0);
  });

  it("nor one the designer took back, or pressed on a merge question whose branch is its look's", () => {
    three(); fix(60);
    asked(T897, "One more round"); press("D-T1fix", "Stop");
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    press("D-T1fix", "One more round");
    put("decisions.json", { decide: questions(), look: [{ id: "L-T1", for: "D-T1fix", branch: "t1-card", verifiedAt: head().slice(0, 10) }] });
    expect(round(at(80)).stderr).toContain("D-T1rounds3, still open");
  });

  // D-T772rounds3: answered "Merge with the gaps", then the same points were asked about again
  it("Merge with the gaps dismisses that round's minor points: the merge question goes up plain", () => {
    three();
    const cardHead = head();
    fix(60);
    expect(round(at(80)).status).toBe(1);
    press("D-T1rounds3", "Merge with the gaps");
    git("reset", "-q", "--hard", cardHead);
    for (const filed of [false, true]) {
      if (filed) expect(run("answer", "D-T1rounds3").status).toBe(0);
      else { const r = verdict("dismiss"); expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain("D-T1rounds3 settles"); }
      const r = ask({ ...plain, id: filed ? "D-T1m2" : "D-T1m" });
      expect(r.status, r.stderr).toBe(0);
      expect(guard(filed ? "D-T1m2" : "D-T1m")).toBe("");
    }
    expect(ids()).toEqual(["D-T1m", "D-T1m2"]);
  });

  it("only the designer's own press does, and on a replacement only about the same round", () => {
    three();
    const cardHead = head(), third = rounds()[2];
    fix(60);
    expect(round(at(80)).status).toBe(1);
    git("reset", "-q", "--hard", cardHead);
    expect(verdict("dismiss").status).toBe(0);
    press("D-T1rounds3", "Merge with the gaps", false);
    expect(ask(plain).stderr).toContain(at(60));
    const now = () => new Date().toISOString();
    put("decisions.json", { decide: [...questions(), { id: "D-T1gaps", supersedes: "D-T1rounds3", title: "What next? (T1)", options: ["Merge with the gaps", "Stop"], asked: now() }], look: [] });
    press("D-T1gaps", "Merge with the gaps");
    expect(rulings().at(-1)).toBe("dismissed");
    // another round came between the first question and the one that replaced it
    const [first, second] = questions();
    fs.appendFileSync(data("security-reviews.jsonl"), JSON.stringify({ ...third, digest: "0".repeat(64), head: "0".repeat(40), at: now(), done: now() }) + "\n");
    put("decisions.json", { decide: [first, { ...second, asked: now() }], look: [] });
    press("D-T1gaps", "Merge with the gaps");
    expect(ask(plain).stderr).toContain(at(60));
  });

  it("it takes back no Require a fix, and leaves a point tagged as a repeat to be named", () => {
    three();
    expect(verdict("dismiss").status).toBe(0);
    const q = { q: `${at(60)} stays as it is.` };
    expect(ask(q).status).toBe(0);
    press("D-T1m", FIX);
    const now = new Date().toISOString();
    put("decisions.json", { decide: [...questions(), { id: "D-T1rounds3", title: "What next? (T1)", options: ["Merge with the gaps", "One more round", "Stop"], asked: now }], look: [] });
    press("D-T1rounds3", "Merge with the gaps");
    expect(guard()).toContain(`answered "${FIX}" on D-T1m`);
    put("decisions.json", { decide: questions().slice(1), look: [] });
    expect(rulings().at(-1)).toBe("dismissed");
    fs.writeFileSync(data("security-reviews.jsonl"), rounds().map((r, i) => JSON.stringify(i < 2 ? r : { ...r, places: r.places.map((p: any) => ({ ...p, repeat: { round: 1, finding: 1, digest: rounds()[0].digest, head: rounds()[0].head } })) })).join("\n") + "\n");
    expect(ask({ ...plain, id: "D-T1m2" }).stderr).toContain(at(60));
  });

  it("it doesn't dismiss the points of another round", () => {
    three(); fix(60);
    expect(round(at(80)).status).toBe(1);
    press("D-T1rounds3", "Merge with the gaps");
    asked(T897, "One more round");
    expect(round(at(80)).status).toBe(0);
    expect(verdict("dismiss").stdout).toContain("the merge question settles");
    expect(ask(plain).stderr).toContain(at(80));
  });
});

describe("the rounds question counts the card's own commits", () => {
  const rec = () => { expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks"); return questions()[0].rec; };

  it("a fix in the file the round named recommends another round", () => {
    three(); fix(60);
    expect(rec()).toMatch(/^One more round: 1 commit of this card's own/);
  });

  it("main merged in since, or another card, counts none: merge with the gaps", () => {
    three();
    for (const [branch, line] of [["main", 150], ["t9-other", 170]] as [string, number][]) {
      git("checkout", "-q", ...(branch === "main" ? [branch] : ["-b", branch, "main"]));
      write("core/permission.mjs", lines(...(branch === "main" ? [150] : [150, line])), `${branch} work`);
      git("checkout", "-q", "t1-card");
      git("merge", "-q", "--no-ff", "-m", `Merge ${branch}`, branch);
    }
    expect(rec()).toMatch(/^Merge with the gaps/);
    expect(questions()[0].q).toContain("4 commits made since");
  });

  it("nor does the card's own commit in another file, unless a finding's place can't be read", () => {
    three();
    write("core/next.mjs", lines(3), "T1 elsewhere");
    expect(rec()).toMatch(/^Merge with the gaps/);
  });

  it("a place that can't be read counts every commit of the card", () => {
    round(at(20)); fix(20); round(at(40)); fix(40); round("somewhere in the parser");
    write("core/next.mjs", lines(3), "T1 elsewhere");
    expect(rec()).toMatch(/^One more round/);
  });
});

describe("signed presses (T803)", () => {
  const keys = (cutover: object = {}) => { key = passkey(); keyFile(dir, { keys: [key.entry], cutover }); };
  const cut = () => keys({ [repo]: "2026-01-01T00:00:00Z" });
  /** A press on the board's page, and its row in the record of presses. */
  function touch(id: string, text: string, signed = true) {
    const items = touchLines(repo, json("decisions.json"), [{ id, words: text }], () => null);
    expect(items.length).toBe(text === FIX || text === "Hold" ? 0 : 1);
    fs.appendFileSync(data("answer-presses.jsonl"), JSON.stringify({ at: new Date().toISOString(), press: randomUUID(), kind: "answer", ids: [id], status: "received", ...(signed ? { signed: key!.sign(pressPayload({ project: repo, items })) } : {}) }) + "\n");
    press(id, text);
  }
  const minor = () => { round(at(20)); const r = verdict("dismiss"); expect(r.status, r.stderr).toBe(0); expect(ask().status).toBe(0); };
  const misses = () => { try { return fs.readFileSync(dir + "/state/press-misses.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  afterEach(() => { key = null; });

  it("in the trial an unsigned dismissal counts, and is logged", () => {
    keys(); minor();
    touch("D-T1m", DISMISS, false);
    expect(guard()).toBe("");
    expect(misses()).toMatchObject([{ reader: "security-review", id: "D-T1m", why: "it isn't signed", refused: false }]);
  });

  it("after the cut-over only a signed one dismisses the minor points, on the board and once cleared", () => {
    cut(); minor();
    touch("D-T1m", DISMISS, false);
    expect(guard()).toContain("no answer from the designer dismisses");
    touch("D-T1m", DISMISS);
    expect(guard()).toBe("");
    landed();
    expect(rulings()).toEqual(["dismissed"]);
  });

  it("Require a fix needs no touch", () => {
    cut(); minor();
    touch("D-T1m", FIX, false);
    expect(guard()).toContain(`answered "${FIX}" on D-T1m`);
  });

  it("One more round on the rounds question needs the signature", () => {
    cut(); three(); fix(60);
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    touch("D-T1rounds3", "One more round", false);
    const no = round(at(80));
    expect(no.status).not.toBe(0);
    expect(no.stderr).toContain("the designer's touch on D-T1rounds3 doesn't check out: it isn't signed");
    touch("D-T1rounds3", "One more round");
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
  });

  it("on a question that replaced it by way of another, each step is signed", () => {
    cut(); three(); fix(60);
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    const queue = questions(), asked = new Date().toISOString(), next = { title: "What next? (T1)", options: ["One more round", "Stop"], asked };
    const chain = (middle: string) => put("decisions.json", { decide: [...queue, { id: "D-T1b", supersedes: middle, ...next }, { id: "D-T1c", supersedes: "D-T1b", ...next }], look: [] });
    chain("D-T8other"); touch("D-T1c", "One more round");
    chain("D-T1rounds3");
    const no = round(at(80));
    expect(no.status).not.toBe(0);
    expect(no.stderr).toContain("it wasn't signed as replacing D-T1rounds3");
    touch("D-T1c", "One more round");
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
  });

  it("a name asked again after the one that replaced it (T949) is signed back to the first question", () => {
    cut(); three(); fix(60);
    expect(round(at(80)).stderr).toContain("D-T1rounds3, which the PM asks");
    const post = (id: string, supersedes: string) => { const r = run("ask", JSON.stringify({ id, supersedes, feature: "T1 safety", title: "T1: another safety round?", q: "The last fix hasn't been read.", options: ["One more round", "Stop"], rec: "One more round", wake: true, newBecause: "new", noBranch: "nothing merges on it" })); expect(r.status, r.stderr).toBe(0); };
    const answered = (id: string, text: string, signed = true) => { if (text === "One more round") touch(id, text, signed); else press(id, text); const r = run("answer", id); expect(r.status, r.stderr).toBe(0); };
    answered("D-T1rounds3", "What's going on here?");
    post("D-T1again", "D-T1rounds3"); answered("D-T1again", "What does it cost?");
    post("D-T1more", "D-T1again"); answered("D-T1more", "Who asked for it?");
    post("D-T1again", "D-T1more"); touch("D-T1again", "One more round", false);
    expect(round(at(80)).stderr).toContain("the designer's touch on D-T1again doesn't check out: it isn't signed");
    answered("D-T1again", "One more round");
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
  });

  it("and so does one on the PM's own safety question", () => {
    cut(); three();
    const T897 = { id: "D-T1fix", title: "T1's safety round found a real hole: fix it?" };
    asked(T897, "One more round"); fix(60);
    expect(round(at(80)).status).not.toBe(0);
    touch("D-T1fix", "One more round");
    const r = round(at(80));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("D-T1fix is the go");
  });
});

it("the PM's guide says both", () => {
  const guide = fs.readFileSync(path.resolve(CORE, "../playbook/pm/review.md"), "utf8");
  expect(guide).toMatch(/`--rec dismiss`.*“Merge, dismissing the minor points” and “Require a fix”/);
  expect(guide).toMatch(/Merge with the gaps.*also the Dismiss.*“One more round”.*the go for the next run/);
});
