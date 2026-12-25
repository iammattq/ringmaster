// T963: at the round limit the safety review leaves the draft of its rounds question in the PM's inbox and posts nothing;
// the PM's own question, by its id, gates the next run. A made-up repo, the real commands.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { delta } from "../core/checkin.mjs";
import { KEPT_INBOX } from "../core/metrics.mjs";
import { DRAFTS_INBOX } from "../core/security-review.mjs";
import { drafts as draftsIn } from "./helpers/rounds-ask";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, work: number[];
const git = (...a: string[]) => {
  const r = spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
function cmd(pm: boolean, script: string, ...args: string[]) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { encoding: "utf8", cwd: repo, env: { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h",
    RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CLAUDE_BIN: dir + "/claude", ...(pm ? { RINGMASTER_PM: "1" } : {}) } });
}
const ok = (r: ReturnType<typeof cmd>) => { expect(r.status, r.stderr).toBe(0); return r; };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const put = (rel: string, v: unknown) => fs.writeFileSync(data(rel), JSON.stringify(v));
const questions = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")).decide;
const drafts = () => draftsIn(data("."));
const head = () => git("rev-parse", "HEAD");
const at = (n: number) => `core/permission.mjs:${n}`;
function fix(...n: number[]) {
  work.push(...n);
  fs.writeFileSync(repo + "/core/permission.mjs", Array.from({ length: 200 }, (_, i) => `line ${i + 1}${" changed".repeat(work.filter(x => x === i + 1).length)}`).join("\n") + "\n");
  git("add", "."); git("commit", "-qm", `T1 fix ${n.join(" ")}`);
}
/** One run of the review as the member, its stand-in reviewer reporting a finding at each line. */
function round(...lines: number[]) {
  fs.writeFileSync(dir + "/out.json", JSON.stringify({ is_error: false, total_cost_usd: 1, duration_ms: 1, result: lines.map((n, i) => `# Finding ${i + 1}\n\n**Location:** ${at(n)}\n\n**Impact:** Bad.\n`).join("\n") || "No findings." }));
  return cmd(false, "security-review", "T1");
}
const BUTTONS = ["Merge with the gaps", "One more round", "Stop"];
/** The PM's own question, in its own words. */
const ask = (id = "D-T1rounds3", extra: object = {}) => ok(cmd(true, "ask", JSON.stringify({ id, feature: "T1", title: "T1: is the last hole worth a fix?", q: "A member could read one file more.", options: BUTTONS,
  rec: "Stop: the hole is worth more than the card", newBecause: "A third round found another.", noBranch: "nothing merges on it", ...extra })));
/** The designer's press on the board's page. */
function press(id: string, text: string) {
  put("decisions-answers.json", { [id]: text });
  fs.appendFileSync(data("bell.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "answer", id, text, designer: true }) + "\n");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t963-"));
  repo = path.join(dir, "proj");
  work = [];
  fs.mkdirSync(repo + "/.ringmaster/tasks", { recursive: true });
  put("config.json", { name: "proj" });
  put("taken.json", [{ id: "T1", tier: "H", agent: "codex" }]);
  put("decisions.json", { decide: [], look: [] });
  fs.writeFileSync(dir + "/claude", `#!/bin/sh\ncat "${dir}/out.json"\n`, { mode: 0o755 });
  fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
  fs.mkdirSync(repo + "/core");
  fs.writeFileSync(repo + "/core/permission.mjs", "");
  git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "init");
  git("checkout", "-qb", "t1-card");
  fix(10, 20, 40, 60, 80, 100);
  for (const n of [20, 40, 60]) { ok(round(n)); fix(n); }
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("at the round limit", () => {
  it("the draft goes to the PM's inbox, nothing goes on the board, and the member hears that the PM asks", () => {
    const r = round(80);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D-T1rounds3, which the PM asks");
    expect(r.stderr).toContain("report.sh blocked with D-T1rounds3");
    expect(questions()).toEqual([]);
    const [line, ...more] = drafts();
    expect(more).toEqual([]);
    expect(line).toMatchObject({ kind: "notice", draft: { id: "D-T1rounds3", options: BUTTONS, link: data("tasks/reports/T1-security.md") } });
    expect(line.draft.rec).toMatch(/^One more round: 1 commit/);
    expect(line.text).toContain(`Finding 1 at ${at(60)}`);
    expect(line.text).toContain("Suggested rec: One more round: 1 commit");
  });

  it("the check-in's cut line still has the id, the three buttons and the finding's place", () => {
    round(80);
    const box = { n: 1, tail: [JSON.stringify(drafts()[0])] };
    const base = { heads: {}, people: {}, inbox: {}, answers: {}, runs: {}, waits: [], can: {}, pc: { last: [], running: [], queued: [] } };
    const said = delta(base, { ...base, inbox: { kept: box } }).find((l: string) => l.startsWith("kept notice: "));
    for (const x of ["D-T1rounds3", ...BUTTONS, at(60)]) expect(said).toContain(x);
  });

  it("a second refused run adds no line, before the PM has asked or after", () => {
    round(80); fix(80); round(80);
    expect(drafts()).toHaveLength(1);
    ask();
    expect(round(80).stderr).toContain("D-T1rounds3, still open on the board");
    expect(drafts()).toHaveLength(1);
    expect(questions()).toHaveLength(1);
  });

  it("leaves a new draft when the question was asked and cleared on words that aren't an answer to it", () => {
    round(80); ask();
    press("D-T1rounds3", "One more round");
    fs.writeFileSync(data("bell.jsonl"), ""); // the press is gone: the filed words alone are no go
    ok(cmd(true, "answer", "D-T1rounds3"));
    fs.writeFileSync(data("decided.md"), "");
    fs.rmSync(data("decisions-answers.json"), { force: true });
    expect(round(80).stderr).toContain("D-T1rounds3, which the PM asks");
    expect(drafts()).toHaveLength(2);
  });

  it("and when it was withdrawn", () => {
    round(80); ask();
    ok(cmd(true, "withdraw", "D-T1rounds3", "Worded badly."));
    round(80); round(80);
    expect(drafts()).toHaveLength(2);
    expect(questions()).toEqual([]);
  });

  it("the draft goes up as it is, with the PM's own words in it", () => {
    round(80);
    ok(cmd(true, "ask", JSON.stringify({ ...drafts()[0].draft, q: `${at(60)} lets a member read one file more.`, rec: "Stop: the hole is worth more than the card" })));
    expect(questions()[0]).toMatchObject({ id: "D-T1rounds3", options: BUTTONS, rec: "Stop: the hole is worth more than the card" });
  });

  it("writes through no link, and says so", () => {
    fs.mkdirSync(data("inbox"), { recursive: true });
    fs.writeFileSync(dir + "/outside", "");
    fs.symlinkSync(dir + "/outside", data("inbox/kept.jsonl"));
    const r = round(80);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the draft of D-T1rounds3 couldn't be left in the PM's inbox");
    expect(fs.readFileSync(dir + "/outside", "utf8")).toBe("");
  });
});

it("nor reads a copy of an asked question through a link that leads outside", () => {
  round(80); ask();
  ok(cmd(true, "withdraw", "D-T1rounds3", "Worded badly."));
  const asked = dir + "/state/security-asked", copy = fs.readdirSync(asked).find(f => f !== "since.json")!;
  fs.renameSync(`${asked}/${copy}`, dir + "/outside.json");
  fs.symlinkSync(dir + "/outside.json", `${asked}/${copy}`);
  expect(round(80).stderr).toContain("the draft of D-T1rounds3 couldn't be left in the PM's inbox");
  expect(drafts()).toHaveLength(1);
});

describe("the PM's own question", () => {
  it("One more round on it lets one run go; the next draft replaces it", () => {
    round(80); ask();
    press("D-T1rounds3", "One more round");
    ok(round(80)); fix(80);
    expect(round(100).stderr).toContain("D-T1rounds4, which the PM asks");
    expect(drafts().at(-1).draft).toMatchObject({ id: "D-T1rounds4", supersedes: "D-T1rounds3" });
    expect(questions().map((q: any) => q.id)).toEqual(["D-T1rounds3"]);
  });

  for (const said of ["Merge with the gaps", "Stop"])
    it(`"${said}" on it runs no more, and leaves no draft`, () => {
      round(80); ask();
      press("D-T1rounds3", said);
      expect(round(80).stderr).toContain(`the designer answered "${said}" on D-T1rounds3`);
      expect(drafts()).toHaveLength(1);
    });

  it("one posted before any refused run is honoured too", () => {
    ask();
    expect(round(80).stderr).toContain("D-T1rounds3, still open on the board");
    expect(drafts()).toEqual([]);
    press("D-T1rounds3", "One more round");
    ok(round(80));
  });
});

it("the drafts' inbox file is the harness's own, no member's", () => {
  expect(DRAFTS_INBOX).toBe(KEPT_INBOX);
});

it("the PM's guide says who posts it, under which id and with which buttons", () => {
  const guide = fs.readFileSync(path.resolve(CORE, "../playbook/pm/review.md"), "utf8");
  expect(guide).toMatch(/draft of one question in your inbox, `D-<ID>rounds<n>`.*You post it with `ringmaster ask`: exactly that id and the buttons “Merge with the gaps”, “One more round” and “Stop”/);
});
