// T293 (PM review v0.21.0): 1, `ringmaster ask --look` puts a merge decide and its look up together or not at all, and a
// merge decide whose branch touches board/ without a look gets a warning naming that form; 2, the chat-ask check catches
// "if you object"; 3, the Stop guard's stale-board line doesn't say "commit it" and doesn't count a quiet spell.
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
function write(file: string, value: string | object) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const queue = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8"));
const ask = (...args: string[]) => spawnSync("node", [`${CORE}/ask.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t293-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(repo + "/README", "x");
  write(repo + "/shots/strip-before.png", "before");
  git("add", "-A"); git("commit", "-qm", "init");
  git("checkout", "-q", "-b", "feature/t289-hidden");
  write(repo + "/board/strip.js", "x");
  git("add", "-A"); git("commit", "-qm", "the strip");
  git("checkout", "-q", "main");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("1. a merge decide and its look in one step", () => {
  const D = { id: "D-T289m", title: "Merge: members run hidden (T289)", q: "Merge it?", options: ["Merge", "One more round"], rec: "Merge", branch: "feature/t289-hidden", kind: "feature", newBecause: "merge" };
  const L = (extra: object = {}) => JSON.stringify({ id: "L-T289", title: "Hidden members", what: "The strip with Watch", ...extra });
  const shot = (name = "strip-after.png") => { write(`${repo}/shots/${name}`, `after ${name}`); return `shots/${name}`; };

  it("adds both when the look passes: the look takes the decide as its for, and its branch", () => {
    const r = ask(JSON.stringify(D), "--look", L(), "--capture", shot());
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("L-T289 added, verified at feature/t289-hidden");
    expect(r.stdout).toContain("D-T289m added");
    expect(r.stdout).not.toContain("Warning: feature/t289-hidden changes what the board shows");
    const q = queue();
    expect(q.decide.map((d: { id: string }) => d.id)).toEqual(["D-T289m"]);
    expect(q.look).toHaveLength(1);
    expect(q.look[0]).toMatchObject({ id: "L-T289", for: "D-T289m", branch: "feature/t289-hidden", screenshot: "shots/strip-after.png", target: "shots/strip-before.png" });
    expect(q.look[0].verifiedAt).toBe(git("rev-parse", "--short=10", "feature/t289-hidden"));
  });

  it("adds neither when the look fails: a screenshot older than the branch head", () => {
    const old = shot();
    const past = new Date(Date.now() - 3600_000);
    fs.utimesSync(`${repo}/${old}`, past, past);
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    const r = ask(JSON.stringify(D), "--look", L(), "--capture", old);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("screenshot is older than feature/t289-hidden's head commit");
    expect(r.stderr).toContain("D-T289m not added either");
    expect(r.stdout).not.toMatch(/\badded\b/);
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
    expect(fs.existsSync(dir + "/state/look-screenshots.json")).toBe(false);
  });

  it("adds neither on the other looks-add checks: no target, sizes differ, a for naming another decide", () => {
    const png = (w: number, h: number) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.write("IHDR", 12, "ascii"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    fs.writeFileSync(`${repo}/shots/wide-before.png`, png(800, 600));
    fs.writeFileSync(`${repo}/shots/wide-after.png`, png(400, 600));
    for (const args of [
      ["--look", L({ target: "nowhere.png" }), "--capture", shot("a.png")],
      ["--look", L(), "--capture", "shots/wide-after.png"],
      ["--look", L({ for: "D-other" }), "--capture", shot("b.png")],
      ["--look", "{nope", "--capture", shot("c.png")],
    ]) {
      const r = ask(JSON.stringify(D), ...args);
      expect(r.status, args.join(" ")).toBe(1);
      expect(r.stderr).toContain("D-T289m not added either");
      expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
    }
  });

  it("a decide refused on its own words is refused before the look is read", () => {
    const r = ask(JSON.stringify({ ...D, kind: undefined }), "--look", L(), "--capture", shot());
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('needs "kind"');
    expect(queue().look).toEqual([]);
  });

  it("adds neither when the look's branch isn't the decide's, or the look has the decide's id (review 1)", () => {
    git("branch", "feature/other", "feature/t289-hidden");
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    let r = ask(JSON.stringify(D), "--look", L({ branch: "feature/other", kind: "feature" }), "--capture", shot("d.png"));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the look's branch is feature/other, but D-T289m merges feature/t289-hidden");
    expect(r.stderr).toContain("D-T289m not added either");
    r = ask(JSON.stringify(D), "--look", L({ id: "D-T289m" }), "--capture", shot("e.png"));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the look's id is D-T289m, the same as its decide's");
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
    // the same branch named on the look is fine
    r = ask(JSON.stringify(D), "--look", L({ branch: "feature/t289-hidden", target: "shots/strip-before.png" }), "--capture", shot("f.png"));
    expect(r.status, r.stderr).toBe(0);
  });

  it("--capture without --look is a usage error", () => {
    expect(ask(JSON.stringify(D), "--capture", shot()).status).toBe(2);
  });

  it("without a look, a branch touching board/ is added with a warning naming the one-step form", () => {
    const r = ask(JSON.stringify(D));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Warning: feature/t289-hidden changes what the board shows (board/strip.js) and D-T289m has no look: its merge will want one");
    expect(r.stdout).toContain("ringmaster ask '<decide json>' --look '<look json>' --capture <after.png>");
    expect(queue().decide).toHaveLength(1);
  });

  it("no warning for a branch that touches nothing the board renders (capture scripts included)", () => {
    git("checkout", "-q", "-b", "feature/t1-core", "main");
    write(repo + "/core/x.mjs", "x");
    write(repo + "/board/e2e/capture.mjs", "x");
    git("add", "-A"); git("commit", "-qm", "core");
    git("checkout", "-q", "main");
    const r = ask(JSON.stringify({ ...D, id: "D-T1m", title: "Merge: the core change (T1)", branch: "feature/t1-core" }));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("Warning:");
  });
});

describe('2. the chat-ask check catches "if you object" (core/pm-asks.mjs)', async () => {
  const { askPhrase } = await import("../core/pm-asks.mjs");
  it("catches the line the review found, and its kin", () => {
    for (const [said, phrase] of [
      ["Three defaults went in: the strip keeps its colour, Watch sits right, the count stays faint. Any of them can change if you object.", "if you object"],
      ["If you object to the order, I'll swap it.", "If you object"],
      ["Two details go in unless you object.", "unless you object"],
    ]) expect(askPhrase(said), said).toBe(phrase);
  });
  it("leaves quoted ones and the past tense alone", () => {
    for (const said of [
      'eng2 wrote "any of them can change if you object" in its report; I kept its defaults.',
      "> Any of them can change if you object.\nFrom eng2's report.",
      "I kept the order as it was, since nothing changed if you objected last time.",
    ]) expect(askPhrase(said), said).toBe("");
  });
});

describe("3. the Stop guard's stale-board line (core/pm-guard.mjs)", () => {
  const board = (min: number, people: object[] = []) => write(data("team-status.json"), { updated: new Date(Date.now() - min * 60_000).toISOString(), people, done: [] });
  const guard = () => {
    const out = execFileSync("node", [CORE + "/pm-guard.mjs"], { input: "{}", env: { ...env(), RINGMASTER_PM: "1", SESSIONS_PROBE: dir + "/probe.json" }, encoding: "utf8" });
    return out ? (JSON.parse(out).reason as string) : "";
  };
  // T363: a stale board with work running has its PM line refreshed by the harness (updated stamped now) instead of a send-back
  const refreshed = () => Date.now() - Date.parse(JSON.parse(fs.readFileSync(data("team-status.json"), "utf8")).updated) < 60_000;
  const busy = [{ who: "eng1", now: "T293: the stale line" }];

  it("counts a member with a now as work: the harness refreshes the board, and doesn't send the PM back (T363)", () => {
    board(40, busy);
    const g = guard();
    expect(g).not.toContain("last updated");
    expect(refreshed()).toBe(true);
  });

  it("counts an answer waiting for the PM, or a queued card with no hold; not a held one", () => {
    board(40);
    write(data("decisions-answers.json"), { D9: "no" });
    guard();
    expect(refreshed()).toBe(true);
    board(40);
    write(data("decisions-answers.json"), {});
    write(data("next.json"), [{ at: "t", text: "a", id: "T30", category: "harness" }]);
    guard();
    expect(refreshed()).toBe(true);
    board(40);
    write(data("next.json"), [{ at: "t", text: "a", id: "T30", category: "harness", hold: { reason: "after the designer's pick", at: "t" } }]);
    expect(guard()).toBe("");
    expect(refreshed()).toBe(false);
  });

  it("with nothing running the board isn't stale, and a quiet spell doesn't count once work starts again", () => {
    board(313);
    expect(guard()).toBe("");
    expect(refreshed()).toBe(false);
    // the morning: a member takes a card. The night isn't counted: the clock starts at the first turn end that sees it
    board(320, busy);
    guard();
    expect(refreshed()).toBe(false);
    const mark = JSON.parse(fs.readFileSync(dir + "/state/board-quiet.json", "utf8"));
    expect(Date.now() - Date.parse(mark.busySince)).toBeLessThan(60_000);
    // 20 minutes of work later with the board untouched, it's stale: refreshed
    write(dir + "/state/board-quiet.json", { busySince: new Date(Date.now() - 20 * 60_000).toISOString() });
    guard();
    expect(refreshed()).toBe(true);
    // a board updated since counts from its update
    board(5, busy);
    guard();
    expect(JSON.parse(fs.readFileSync(data("team-status.json"), "utf8")).people.some((p: { who: string }) => p.who === "PM")).toBe(false);
  });

  it("an open member ask, or a member whose Claude the registry shows running, counts as work (review 1)", () => {
    // no quiet spell seen before each check (a quiet mark would start the clock at the check itself)
    const fresh = () => fs.rmSync(dir + "/state/board-quiet.json", { force: true });
    board(40);
    expect(guard()).toBe("");
    expect(refreshed()).toBe(false);
    // a member's question waiting on the PM
    write(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "question", text: "Which way?" }) + "\n");
    fresh();
    guard();
    expect(refreshed()).toBe(true);
    fs.rmSync(data("inbox/eng1.jsonl"));
    board(40);
    expect(guard()).toBe("");
    // a member working in its slot with no now on the board: the one case the harness can't word (T363), named
    write(dir + "/state/sessions.json", { members: [{ name: "eng1", unit: "u1", tree: dir + "/proj-team/eng1", slot: true, started: Date.now() }] });
    write(dir + "/probe.json", { eng1: { unit: true, claude: 4242, status: "busy" } });
    fresh();
    expect(guard()).toContain("was last updated 40 min ago, and eng1 has a Claude running with no now on it");
    expect(refreshed()).toBe(false);
    // its Claude gone (the slot free): quiet again
    write(dir + "/probe.json", { eng1: { unit: true, claude: null } });
    expect(guard()).toBe("");
  });
});
