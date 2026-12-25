// T949: three points left from T944's safety review: the kept questions stay in the state folder, an answer is read in the
// section it was filed under, and a question's name used again counts for nothing on the review. A made-up repo, the real commands.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pmAsks } from "./helpers/rounds-ask";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, work: number[];
const STATE = () => dir + "/states/proj";
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function env(pm: boolean) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: STATE(), RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", ...(pm ? { RINGMASTER_PM: "1" } : {}) };
}
const cmd = (pm: boolean, script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(pm), encoding: "utf8", cwd: repo });
const run = (script: string, ...args: string[]) => cmd(true, script, ...args);
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const json = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const head = () => git("rev-parse", "HEAD");
const questions = () => json("decisions.json").decide;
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
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t949-"));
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

describe("the kept questions stay in the state folder (1)", () => {
  /** The project's state folder moved out, a link left in its place. */
  function moveOut() {
    const out = dir + "/outside";
    fs.renameSync(STATE(), out); fs.symlinkSync(out, STATE());
    return out;
  }

  it("a state folder that is a link leading outside takes no question, and none is posted", () => {
    minor();
    fs.mkdirSync(STATE(), { recursive: true });
    const out = moveOut(), r = ask();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("leads outside the state folder");
    expect(fs.existsSync(out + "/security-asked")).toBe(false);
    expect(questions()).toEqual([]);
  });

  it("nor is a ruling read through one", () => {
    minor();
    up(ask()); press("D-T1m", DISMISS); landed();
    expect(guard()).toBe("");
    moveOut();
    expect(guard()).toContain("leads outside the state folder");
  });
});

describe("an answer is read in the section it was filed under (3)", () => {
  const EVENTS = "metrics/events.jsonl";
  /** Hold under General, then the same question sent back, filed by the PM under Zeta, then a dismissal elsewhere. */
  function filedElsewhere() {
    minor();
    up(ask()); press("D-T1m", "Hold"); up(run("answer", "D-T1m"));
    up(ask()); up(run("answer", "D-T1m", FIX, "--feature", "Zeta"));
    byHand({ id: "D-T1m3" }); press("D-T1m3", DISMISS);
  }
  const events = () => fs.readFileSync(data(EVENTS), "utf8").trim().split("\n").map(l => JSON.parse(l));

  it("a Require a fix filed with --feature still rules, though that name has an older answer under General", () => {
    filedElsewhere();
    expect(events().filter(e => e.kind === "answered").map(e => e.feature)).toEqual(["General", "Zeta"]);
    expect(guard("D-T1m3")).toContain(`answered "${FIX}" on D-T1m`);
  });

  it("one filed before its section was recorded reads as it did", () => {
    filedElsewhere();
    fs.writeFileSync(data(EVENTS), events().map(({ feature, ...e }) => JSON.stringify(e)).join("\n") + "\n");
    expect(guard("D-T1m3")).toBe("");
  });
});

/** A question about T1's safety rounds, or what `q` makes of it. */
const again = (q: object) => ({ id: "D-T1again", feature: "T1 safety", title: "T1: another safety round?", q: "The last fix hasn't been read.", options: ["One more round", "Stop"], rec: "One more round", wake: true, newBecause: "new", noBranch: "nothing merges on it", ...q });
const tryAsk = (q: object) => run("ask", JSON.stringify(again(q)));
const post = (q: object) => up(tryAsk(q));
/** One posted before ask held a safety question's name to its review: up, and kept as replacing the last use of the name it names. */
function posted(q: { supersedes?: string } & Record<string, unknown>) {
  const asked = new Date().toISOString(), item = { ...again(q), asked };
  const last = fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).findLast(e => e.kind === "answered" && e.id === q.supersedes);
  fs.writeFileSync(`${STATE()}/security-asked/${createHash("sha256").update(`${item.id}:${asked}`).digest("hex")}.json`, JSON.stringify({ ...item, ...(last ? { replaces: last.asked } : {}) }));
  put("decisions.json", { decide: [...questions(), item], look: [] });
}
/** Three rounds and their question, up. */
function open() { three(); fix(60); expect(round(at(80)).status).toBe(1); }
const answered = (id: string, said: string) => { press(id, said); up(run("answer", id)); };
const replacing = { supersedes: "D-T1rounds3" };
const other = { feature: "Docs", title: "Rename the glossary page?", q: "Its name is long.", options: ["Rename it", "Stop"], rec: "Rename it" };
/** The dispute's question, asked back about, then answered by one that replaced it. The first one's id. */
function dispute(said: string) {
  expect(round(at(20)).status).toBe(0);
  up(verdict("fix"));
  const first = questions()[0].id;
  answered(first, "What does it let through?");
  post({ supersedes: first, options: [FIX, "Dismiss the finding"], rec: FIX }); answered("D-T1again", said);
  return first;
}

describe("a question's name used again counts for nothing on the review (4)", () => {
  for (const said of ["Stop", "What is this about?"])
    for (const cleared of [false, true])
      it(`"${said}" on it leaves the go its earlier posting gave${cleared ? ", cleared too" : ""}`, () => {
        open();
        answered("D-T1rounds3", "Stop");
        post(replacing); answered("D-T1again", "One more round");
        posted(other); press("D-T1again", said);
        if (cleared) up(run("answer", "D-T1again"));
        up(round(at(80)));
      });

  it("nor does it take back a go on the first question", () => {
    open();
    post(replacing); answered("D-T1again", "What's going on here?");
    press("D-T1rounds3", "One more round");
    posted(other); press("D-T1again", "Stop");
    up(round(at(80)));
  });

  for (const cleared of [false, true])
    it(`a One more round on it doesn't lift the Stop its earlier posting gave${cleared ? ", cleared too" : ""}`, () => {
      open();
      answered("D-T1rounds3", "What's going on here?");
      post(replacing); answered("D-T1again", "Stop");
      posted({ ...other, options: ["One more round", "Stop"], rec: "Stop" }); press("D-T1again", "One more round");
      if (cleared) up(run("answer", "D-T1again"));
      expect(round(at(80)).stderr).toContain('"Stop" on D-T1again');
    });

  it("one asked again about the review counts, each posting of it", () => {
    open();
    answered("D-T1rounds3", "Stop");
    post(replacing); answered("D-T1again", "One more round");
    post({ supersedes: "D-T1again", meets: "D-T1rounds3: another fix has landed since" }); press("D-T1again", "Stop");
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1again');
  });

  // the ledger marks every line of a name replaced, the review's too
  const docs = { ...other, id: "D-T1docs", supersedes: "D-T1again" };

  it("nor is a question that replaced the other matter read for the review", () => {
    open();
    answered("D-T1rounds3", "Stop");
    post(replacing); answered("D-T1again", "One more round");
    posted(other); answered("D-T1again", "Rename it");
    posted(docs); answered("D-T1docs", "Stop");
    up(round(at(80)));
  });

  it("nor does a One more round on that one lift the review's Stop", () => {
    open();
    answered("D-T1rounds3", "What's going on here?");
    post(replacing); answered("D-T1again", "Stop");
    posted(other); answered("D-T1again", "Rename it");
    posted({ ...docs, options: ["One more round", "Stop"], rec: "Stop" }); answered("D-T1docs", "One more round");
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1again');
  });

  it("and the question that did replace the review's is still the one read", () => {
    open();
    answered("D-T1rounds3", "Stop");
    post(replacing); answered("D-T1again", "Stop");
    post({ id: "D-T1last", supersedes: "D-T1again", meets: "D-T1again: another fix has landed since" }); answered("D-T1last", "One more round");
    posted(other); answered("D-T1again", "Rename it");
    posted(docs); answered("D-T1docs", "Stop");
    up(round(at(80)));
  });

  describe("on a dispute", () => {
    /** The same, that one's name then used for another matter. */
    function disputed(said: string, then: string) {
      dispute(said);
      posted({ ...other, options: ["Rename it", FIX] }); answered("D-T1again", then);
    }

    it("the reused name's answer leaves the dismissal", () => {
      disputed("Dismiss the finding", FIX);
      expect(guard()).toBe("");
    });

    it("a dismissal on the question that replaced the other matter isn't the review's", () => {
      disputed(FIX, "Rename it");
      posted({ ...docs, options: ["Dismiss the old name", "Keep it"], rec: "Keep it" }); answered("D-T1docs", "Dismiss the old name");
      expect(guard()).toContain("must dismiss the finding on D-T1again");
    });
  });
});

describe("ask holds a name in a safety question's chain to it (D-T949m)", () => {
  const DROP = "Dismiss the finding", fixOrDrop = { options: [FIX, DROP], rec: FIX };
  /** Refused, naming the question to supersede, with nothing put up. */
  function refused(q: object, latest: string) {
    const r = tryAsk(q);
    expect(r.status, r.stdout).toBe(1);
    expect(r.stderr).toContain(`"supersedes": "${latest}"`);
    expect(questions()).toEqual([]);
  }

  it("a dispute's answered question asked again must say it replaces the one before", () => {
    const first = dispute(DROP);
    refused(fixOrDrop, "D-T1again");
    refused({ ...fixOrDrop, supersedes: first }, "D-T1again"); // not the latest
    refused({ ...fixOrDrop, id: first }, "D-T1again"); // the dispute's own name
    expect(guard()).toBe("");
  });

  it("and its Require a fix then counts, up and once cleared", () => {
    dispute(DROP);
    post({ ...fixOrDrop, supersedes: "D-T1again" });
    expect(guard()).toContain("must dismiss the finding on D-T1again");
    press("D-T1again", FIX);
    expect(guard()).toContain("must dismiss the finding on D-T1again");
    up(run("answer", "D-T1again"));
    expect(guard()).toContain("must dismiss the finding on D-T1again");
  });

  it("so does its dismissal, after a Require a fix", () => {
    dispute(FIX);
    post({ ...fixOrDrop, supersedes: "D-T1again" }); answered("D-T1again", DROP);
    expect(guard()).toBe("");
  });

  it("a new name goes up, on another matter or this one", () => {
    dispute(DROP);
    post({ ...other, id: "D-T1docs" });
    post({ ...fixOrDrop, id: "D-T1more" });
    expect(questions().map((d: any) => d.id)).toEqual(["D-T1docs", "D-T1more"]);
  });

  it("one that replaces a name used for another matter before this check counts for the review", () => {
    dispute(DROP);
    posted(other); answered("D-T1again", "Rename it");
    post({ ...fixOrDrop, id: "D-T1more", supersedes: "D-T1again" }); answered("D-T1more", FIX);
    expect(guard()).toContain("must dismiss the finding on D-T1more");
  });

  it("so does a Stop on one about the rounds", () => {
    open();
    answered("D-T1rounds3", "What's going on here?");
    post(replacing); answered("D-T1again", "One more round");
    posted(other); answered("D-T1again", "Rename it");
    post({ id: "D-T1more", supersedes: "D-T1again" }); answered("D-T1more", "Stop");
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1more');
  });

  it("a rounds question asked back about goes up again as replacing itself, and its answer counts", () => {
    open();
    const buttons = { id: "D-T1rounds3", options: questions()[0].options, rec: undefined };
    answered("D-T1rounds3", "What's going on here?");
    refused(buttons, "D-T1rounds3");
    post({ ...buttons, supersedes: "D-T1rounds3" });
    expect(round(at(80)).stderr).toContain("D-T1rounds3, still open on the board");
    answered("D-T1rounds3", "One more round");
    up(round(at(80)));
  });

  it("so does its draft, after a press that didn't count, and a Stop on it holds", () => {
    open();
    put("decisions-answers.json", { "D-T1rounds3": "One more round" });
    fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "answer", id: "D-T1rounds3", text: "One more round", designer: true, decideChanged: true }) + "\n");
    up(run("answer", "D-T1rounds3"));
    expect(round(at(80)).status).toBe(1); // the PM posts the draft
    expect(questions().map((d: any) => [d.id, d.supersedes])).toEqual([["D-T1rounds3", "D-T1rounds3"]]);
    answered("D-T1rounds3", "Stop");
    expect(round(at(80)).stderr).toContain('"Stop" on D-T1rounds3');
  });

  it("a name asked again after the one that replaced it is read for its new answer", () => {
    open();
    answered("D-T1rounds3", "What's going on here?");
    post(replacing); answered("D-T1again", "What does it cost?");
    post({ id: "D-T1more", supersedes: "D-T1again" }); answered("D-T1more", "Who asked for it?");
    refused({}, "D-T1more");
    post({ supersedes: "D-T1more" }); answered("D-T1again", "One more round");
    up(round(at(80)));
  });

  it("an older name waits while the one that replaced it is on the board, whose answer would hide the new one's", () => {
    expect(round(at(20)).status).toBe(0);
    up(verdict("fix"));
    const first = questions()[0].id;
    answered(first, "What does it let through?");
    post({ ...fixOrDrop, supersedes: first });
    const r = tryAsk({ ...fixOrDrop, id: first, supersedes: "D-T1again" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/D-T1again .*is still on the board.*ringmaster withdraw D-T1again/);
    expect(questions().map((d: any) => d.id)).toEqual(["D-T1again"]);
    up(run("withdraw", "D-T1again", "asked under the first name"));
    post({ ...fixOrDrop, id: first, supersedes: first }); answered(first, FIX);
    expect(guard()).toContain(`must dismiss the finding on ${first}`);
  });

  it("one taken off the board to reword it still says what it replaces", () => {
    const first = dispute(DROP);
    post({ ...fixOrDrop, id: "D-T1more", supersedes: "D-T1again" });
    up(run("withdraw", "D-T1more", "its words were wrong"));
    expect(first).not.toBe("D-T1more");
    refused({ ...fixOrDrop, id: "D-T1more" }, "D-T1again");
    post({ ...fixOrDrop, id: "D-T1more", supersedes: "D-T1again" }); answered("D-T1more", FIX);
    expect(guard()).toContain("must dismiss the finding on D-T1more");
  });

  it("and can go up again while the one it replaces is still there", () => {
    open();
    post(replacing);
    up(run("withdraw", "D-T1again", "its words were wrong"));
    post(replacing);
    expect(questions().map((d: any) => d.id)).toEqual(["D-T1rounds3", "D-T1again"]);
    answered("D-T1again", "What does it cost?"); // nor does the older one, still up, hold it once answered
    post({ supersedes: "D-T1again" });
  });

  it("the refusal quotes the review's question, not another matter's under its name", () => {
    dispute(DROP);
    posted({ ...other, supersedes: undefined }); answered("D-T1again", "Rename it");
    const r = tryAsk(fixOrDrop);
    expect(r.stderr).toContain("T1: another safety round?");
    expect(r.stderr).not.toContain("Rename the glossary page?");
  });

  it("a dispute whose verdict was never written can be put again", () => {
    expect(round(at(20)).status).toBe(0);
    up(verdict("fix"));
    const first = questions()[0].id, kept = STATE() + "/security-verdicts", file = `${kept}/${fs.readdirSync(kept)[0]}`;
    answered(first, "What does it let through?");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"disputed"', '"pending"')); // cut short after asking
    up(verdict("fix"));
    expect(questions().map((d: any) => [d.id, d.supersedes])).toEqual([[first, first]]);
  });

  it("one withdrawn with no answer goes up again as it was", () => {
    open();
    const d = questions()[0];
    up(run("withdraw", "D-T1rounds3", "its words were wrong"));
    up(run("ask", JSON.stringify({ ...d, asked: undefined })));
  });
});
