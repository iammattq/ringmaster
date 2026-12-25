// T935 (D-rev069 B): a round the PM accepted, or whose points the designer dismissed, is none of the three; a rounds question
// asked again names the one it replaces; a second read of one head keeps the first one's rulings; --status. A made-up repo,
// the real commands, a stand-in Codex.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CODEX_BIN: dir + "/codex", ...(pm ? { RINGMASTER_PM: "1" } : {}) };
}
const cmd = (pm: boolean, script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(pm), encoding: "utf8", cwd: repo });
const ok = (r: ReturnType<typeof cmd>) => { expect(r.status, r.stderr + r.stdout).toBe(0); return r; };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const json = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const questions = () => json("decisions.json").decide;
const ids = () => questions().map((q: any) => q.id);
const head = () => git("rev-parse", "HEAD");
const at = (n: number) => `core/permission.mjs:${n}`;
function fix(...n: number[]) {
  work.push(...n);
  fs.writeFileSync(repo + "/core/permission.mjs", Array.from({ length: 200 }, (_, i) => `line ${i + 1}${" changed".repeat(work.filter(x => x === i + 1).length)}`).join("\n") + "\n");
  git("add", "."); git("commit", "-qm", `T1 fix ${n.join(" ")}`);
}
type Found = number | [line: number, tag: string];
/** One run of the review as the member, Codex reporting a finding at each line, tagged as a repeat where it says so. */
function round(...found: Found[]) {
  fs.writeFileSync(dir + "/out.md", found.map(f => [f].flat() as [number, string?]).map(([n, tag], i) => `# Finding ${i + 1}\n\n${tag ? `**Repeat of:** ${tag}\n\n` : ""}**Location:** ${at(n)}\n\n**Impact:** Bad.\n`).join("\n") || "No findings");
  return pmAsks(cmd(false, "security-review", "T1"), data("."), item => cmd(true, "ask", item));
}
const accept = (...n: number[]) => n.forEach(x => ok(cmd(true, "security-review", "T1", "--accept", head(), String(x), "Not worth a fix.")));
const verdict = (...a: string[]) => cmd(true, "security-review", "T1", "--verdict", head(), ...a);
const status = () => ok(cmd(false, "security-review", "T1", "--status")).stdout;
/** The designer's press on the board's page. */
function press(id: string, text: string) {
  put("decisions-answers.json", { ...(fs.existsSync(data("decisions-answers.json")) ? json("decisions-answers.json") : {}), [id]: text });
  fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "answer", id, text, designer: true }) + "\n");
}
/** A rounds question worded by the PM. */
const ask = (id: string, extra: object = {}) => cmd(true, "ask", JSON.stringify({ id, feature: "T1 safety rounds", title: "T1: one more safety round for its last fix?", q: "The last fix hasn't been read.", options: ["One more round", "Stop"], rec: "One more round", newBecause: "One fix since.", ...extra }));
const three = () => { for (const n of [20, 40, 60]) { ok(round(n)); if (n < 60) fix(n); } };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t935-"));
  repo = path.join(dir, "proj");
  work = [];
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", [{ id: "T1", tier: "H", agent: "claude" }]);
  put("settings.json", { pm: { harness: "codex" } }); // whose reviewer is Codex (T970)
  put("decisions.json", { decide: [], look: [] });
  fs.writeFileSync(dir + "/codex", `#!${process.execPath}\nconst fs = require("fs"), a = process.argv.slice(2);\nfs.copyFileSync(${JSON.stringify(dir + "/out.md")}, a[a.indexOf("--output-last-message") + 1]);\n`, { mode: 0o755 });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", "");
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "init");
  git("checkout", "-qb", "t1-card");
  fix(10, 20, 40, 60, 80, 100);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a round that was ruled on is none of the three", () => {
  it("an earlier round the PM accepted: the fourth runs, and the fifth asks", () => {
    ok(round(20)); accept(1); fix(20);
    ok(round(40)); fix(40);
    ok(round(60)); fix(60);
    ok(round(80)); fix(80);
    expect(ids()).toEqual([]);
    expect(round(100).stderr).toContain("D-T1rounds4");
    expect(questions()[0].q).toContain("3 rounds of the safety review each found something new");
  });

  it("only with every finding accepted", () => {
    ok(round(20, 40)); accept(1); fix(20);
    ok(round(60)); fix(60);
    ok(round(80)); fix(80);
    expect(round(100).status).toBe(1);
    expect(ids()).toEqual(["D-T1rounds3"]);
  });

  it("the third, accepted once the question was up: the next one runs, and says to take the question off", () => {
    three(); const read = head(); fix(60);
    expect(round(80).status).toBe(1);
    ok(cmd(true, "security-review", "T1", "--accept", read, "1", "Not worth a fix."));
    expect(ok(round(80)).stdout).toContain("D-T1rounds3 isn't needed any more");
  });

  it("the designer's Stop stands, whatever the PM accepts after it", () => {
    three(); const read = head(); fix(60); round(80);
    press("D-T1rounds3", "Stop");
    ok(cmd(true, "security-review", "T1", "--accept", read, "1", "Not worth a fix."));
    expect(round(80).stderr).toContain(`"Stop"`);
  });

  it("the designer's Stop stands too when it comes on that question after the next round ran", () => {
    three(); const read = head(); fix(60); round(80);
    ok(cmd(true, "security-review", "T1", "--accept", read, "1", "Not worth a fix."));
    ok(round(80)); fix(80);
    press("D-T1rounds3", "Stop");
    expect(round(100).stderr).toContain(`"Stop"`);
  });

  it("the last one, after a third that was cleared: nothing is asked", () => {
    three(); ok(verdict("clear", "Checked.")); fix(60);
    ok(round(80)); accept(1); fix(80);
    expect(ok(round(100)).stdout).toContain("every finding of the last round");
    expect(ids()).toEqual([]);
  });

  it("one after a One more round leaves that go standing; one with something new uses it", () => {
    three(); fix(60); round(80);
    press("D-T1rounds3", "One more round");
    ok(round(80)); const read = head(); fix(80);
    expect(round(100).status).toBe(1); // the fourth isn't ruled on: its own question goes up, in place of the third's
    expect(questions().at(-1)).toMatchObject({ id: "D-T1rounds4", supersedes: "D-T1rounds3" });
    ok(cmd(true, "security-review", "T1", "--accept", read, "1", "Not worth a fix."));
    ok(round(100)); fix(100);
    expect(round(120).stderr).toContain("D-T1rounds5");
  });

  it("a slight point counts until the designer has dismissed it", () => {
    ok(round(20)); fix(20); ok(round(40)); fix(40); ok(round(60));
    ok(verdict("disputed", "--rec", "dismiss", "Real but slight."));
    const branchHead = head(), dismiss = "Merge, dismissing the minor points";
    fix(60);
    expect(round(80).stderr).toContain("D-T1rounds3");
    git("reset", "-q", "--hard", branchHead);
    ok(ask("D-T1m", { title: "Merge: permissions read once (T1)", q: `${at(60)} stays as it is.`, options: [dismiss, "Require a fix"], rec: dismiss, branch: "t1-card", kind: "feature" }));
    press("D-T1m", dismiss);
    fix(60);
    ok(round(80));
  });

  it("a point reopened after it was accepted counts again", () => {
    ok(round(20)); accept(1); fix(20);
    ok(round([40, "round 1, finding 1"], 41));
    ok(verdict("confirmed", "--reopen", "1", "A hole after all.")); fix(40);
    ok(round(60)); fix(60);
    expect(round(80).stderr).toContain("D-T1rounds3");
  });
});

describe("a rounds question asked again", () => {
  it("is refused without supersedes while the earlier one is on the board, naming it", () => {
    three(); fix(60); round(80);
    const r = ask("D-T1rounds3b");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`"supersedes": "D-T1rounds3"`);
    expect(ids()).toEqual(["D-T1rounds3"]);
    expect(ask("D-T1rounds3b", { supersedes: "D-T1safety" }).stderr).toContain(`"supersedes": "D-T1rounds3"`);
    ok(ask("D-T1rounds3b", { supersedes: "D-T1rounds3" }));
    expect(ask("D-T1rounds3c", { supersedes: "D-T1rounds3" }).stderr).toContain(`"supersedes": "D-T1rounds3b"`);
  });

  it("and once that one is in the ledger, but not over another card's", () => {
    three(); fix(60); round(80);
    press("D-T1rounds3", "What are these? One more round");
    ok(cmd(true, "answer", "D-T1rounds3"));
    expect(ask("D-T1rounds3b").stderr).toContain(`"supersedes": "D-T1rounds3"`);
    ok(ask("D-T12rounds3"));
    ok(ask("D-T1safety"));
  });
});

it("the newest rounds question is the one asked last, though an older one is still on the board", () => {
  three(); fix(60); round(80);
  press("D-T1rounds3", "One more round");
  ok(round(80)); fix(80); round(100);
  press("D-T1rounds4", "What are these? One more round");
  ok(cmd(true, "answer", "D-T1rounds4"));
  expect(ids()).toEqual(["D-T1rounds3"]);
  expect(ask("D-T1rounds4b").stderr).toContain(`"supersedes": "D-T1rounds4"`);
});

it("a verdict refused halfway keeps a finding tied to the point it repeats", () => {
  ok(round(20)); ok(verdict("disputed", "--rec", "fix", "The reviewers disagree."));
  const [q] = ids();
  press(q, "Dismiss the finding"); fix(20);
  ok(round([40, "round 1, finding 1"])); ok(verdict("clear", "Dismissed before."));
  press(q, "Require a fix");
  expect(verdict("disputed", "It needs a look.").stderr).toContain("needs --rec");
  ok(verdict("clear", "Harmless here.")); fix(40);
  expect(ok(round([60, "round 2, finding 1"])).stdout).toContain("(1 new)");
});

describe("one head read twice", () => {
  /** T929: cleared, then read again at the same head, which repeats the point. */
  beforeEach(() => {
    ok(round(20)); ok(verdict("clear", "What the brief asks for."));
    ok(round([20, "round 1, finding 1"], 40));
  });

  it("the repeat gets the same answer before and after its verdict", () => {
    expect(ok(verdict("clear", "Accepted before.")).stdout).toContain("Left out as repeats: Finding 1");
    expect(ok(verdict("clear", "Accepted before.")).stdout).toContain("Left out as repeats: Finding 1");
    expect(verdict("clear", "--not-repeat", "1", "Not that one.").stderr).toContain("here one of 1");
  });

  it("and the merge check holds to it", () => {
    ok(verdict("clear", "Accepted before."));
    const r = spawnSync("node", ["--input-type=module", "-e", `const { checkSecurityReview: c } = await import(${JSON.stringify(`${CORE}/security-review.mjs`)}); c("t1-card", ${JSON.stringify(head())}, {});`], { env: env(true), encoding: "utf8", cwd: repo });
    expect(r.stderr).toBe("");
  });

  it("reopening the point on the second read reopens the first's, and nothing later takes it as settled", () => {
    ok(verdict("confirmed", "--reopen", "1", "A hole after all."));
    fix(20);
    ok(round([60, "round 1, finding 1"]));
    expect(ok(verdict("clear", "Fixed.")).stdout).not.toContain("Left out");
  });
});

describe("--status", () => {
  /** Every file under the board's data and state, with its bytes. */
  const files = () => [data(""), dir + "/state"].flatMap(d => fs.existsSync(d) ? fs.readdirSync(d, { recursive: true, withFileTypes: true }).map(f => path.join(f.parentPath, f.name)) : []).sort()
    .map(f => [f, fs.statSync(f).isFile() ? fs.readFileSync(f, "utf8") : ""]);

  it("says the round, the cap and the verdict at the newest head, and writes nothing", () => {
    expect(status()).toContain("no safety round yet");
    ok(round(20)); accept(1); fix(20);
    ok(round(40)); ok(verdict("confirmed", "A hole."));
    const before = files(), said = status();
    expect(said).toContain("T1: round 2, 1 counted toward the cap of 3");
    expect(said).toContain(`confirmed at ${head().slice(0, 10)}: A hole.`);
    expect(files()).toEqual(before);
    fix(40);
    expect(status()).toContain(`no verdict at ${head().slice(0, 10)}`);
  });

  it("takes nothing else with it", () => {
    expect(cmd(false, "security-review", "T1", "--status", "x").status).toBe(1);
  });
});
