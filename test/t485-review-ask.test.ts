// T485 (D-reviewask): `ringmaster review-ask` posts only a send-back the designer reads at a glance. It refuses a review
// with no Defects: list of "<where>: <problem> → <fix>" lines, a finding over 200 characters or holding markdown marks,
// and a finding placed on a capture without --look; it prints the question and options before it posts; --look puts the
// send-back's screenshots up with it; the send-back's answers log merge false, sendBack true; the dry run reads every
// registered project's review files.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, ROOT, dir, repo, env, data, write, read, git, config } from "./helpers/harness";
import { MAX_FINDING, reviewShape, shapeDryRun } from "../core/review-gate.mjs";

const ask = (...a: string[]) => spawnSync("node", [CORE + "/review-gate.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const answer = (...a: string[]) => spawnSync("node", [CORE + "/answer.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };

// the shape one project's T292 review came in: headings and numbered paragraphs, no Defects list
const T292 = `# T292 review

## Findings

1. **The tray** opens under the fold on a phone, so the first row is hidden until you scroll.

2. The copy on the second step still says "soon".
`;

describe("1. reviewShape", () => {
  it("refuses the T292 shape for having no Defects list, naming its first line", () => {
    expect(reviewShape(T292)).toMatchObject({ reason: "no Defects list", line: "# T292 review" });
  });

  it("refuses over 200 characters of problem and fix; 200 passes", () => {
    const at = (n: number) => `Defects:\n- core/x.mjs:12: ${"p".repeat(n - 100)} → ${"f".repeat(100)}\n`;
    expect(reviewShape(at(MAX_FINDING))).toEqual({ ok: true, visible: [] });
    expect(reviewShape(at(MAX_FINDING + 1))).toMatchObject({ reason: "over 200 characters" });
  });

  it("refuses ** and a heading #; '#3 slot' passes", () => {
    expect(reviewShape("Defects:\n- a.mjs:1: the **bold** rim → fix it\n")).toMatchObject({ reason: "markdown marks", line: "a.mjs:1: the **bold** rim → fix it" });
    expect(reviewShape("Defects:\n- ## x: the rim → fix it\n")).toMatchObject({ reason: "markdown marks" });
    expect(reviewShape("Defects:\n- board.mjs:4: the ## x heading shows → drop it\n")).toMatchObject({ reason: "markdown marks" });
    expect(reviewShape("Defects:\n- board.mjs:4: the #3 slot is empty → fill it\n").ok).toBe(true);
  });

  it("passes core/x.mjs:12: a → b; refuses an item with no where or no →", () => {
    expect(reviewShape("Defects:\n- core/x.mjs:12: a → b\n")).toEqual({ ok: true, visible: [] });
    expect(reviewShape("Defects:\n- the timer never stops → clear it\n")).toMatchObject({ reason: "no where or no →", line: "the timer never stops → clear it" });
    expect(reviewShape("Defects:\n- core/x.mjs:12: the timer never stops\n")).toMatchObject({ reason: "no where or no →" });
  });

  it("refuses a numbered Defects list (readReview reads it as no findings: one project's T129, T270)", () => {
    expect(reviewShape("Verdict: send back\nDefects:\n1. The page runs at 20 ms a frame → bring it under 16\n")).toMatchObject({ reason: "numbered, not - lines", line: "1. The page runs at 20 ms a frame → bring it under 16" });
  });

  it("joins continuation lines; passes a passing review; lists capture-placed findings as visible", () => {
    expect(reviewShape("Defects:\n- a.mjs:1: the timer\n  never stops → clear it\nPictures:\n- **x**\n").ok).toBe(true);
    expect(reviewShape("Verdict: pass\nDefects: none\n").ok).toBe(true);
    expect(reviewShape("Verdict: pass\n").ok).toBe(true);
    expect(reviewShape("Defects:\n- shots/board-after.PNG: the bell is clipped → move it in\n- a.mjs:1: x → y\n- clip.webm: it stutters → slow it\n").visible)
      .toEqual(["shots/board-after.PNG: the bell is clipped → move it in", "clip.webm: it stutters → slow it"]);
  });
});

describe("2-3. review-ask: the refusals, the print, --look", () => {
  beforeEach(() => {
    config({ reviewApproval: true }); // T642: review-ask asks only where send-backs wait on the designer
    git("init", "-q", "-b", "main");
    write(repo + "/shots/board-before.png", "before");
    git("add", "-A"); git("commit", "-qm", "init");
    git("checkout", "-q", "-b", "feature/t90-fold");
    write(repo + "/board/fold.js", "x");
    git("add", "-A"); git("commit", "-qm", "the fold");
    git("checkout", "-q", "main");
  });

  it("a refusal names the line and leaves decisions.json unchanged", () => {
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    for (const [text, says] of [
      [T292, 'no "Defects:" list'],
      ["Defects:\n- the rim is grey → make it white\n", "no where before the problem"],
      [`Defects:\n- a.md: ${"w".repeat(201)} → x\n`, "over 200"],
      ["Defects:\n- a.md: the **rim** → make it white\n", 'the markdown mark "**"'],
      ["Verdict: send back\nDefects:\n1. The rim is grey.\n", "its Defects are numbered"],
    ]) {
      write(`${dir}/r.md`, text);
      const r = ask("T90", `${dir}/r.md`);
      expect(r.status, text).toBe(1);
      expect(r.stderr).toContain(says);
      expect(r.stderr).toContain("Nothing asked.");
      expect(r.stdout).not.toContain("Title:");
    }
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
  });

  it("a no-Defects wall that names a file is refused for having no list, not for its code words (review r1)", () => {
    write(`${dir}/r.md`, "# T90 review\n\nThe timer in core/x.mjs never stops, so the card keeps counting.\n");
    const r = ask("T90", `${dir}/r.md`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('no "Defects:" list');
    expect(r.stderr).not.toContain("still says");
  });

  it("a good review prints its title, question and options (rec marked) before ask's output, then posts", () => {
    write(`${dir}/r.md`, "Verdict: send back\nDefects:\n- report.md: the timer never stops → clear it when the card is done\n");
    const r = ask("T90", `${dir}/r.md`);
    expect(r.status, r.stderr).toBe(0);
    const out = r.stdout;
    const at = (s: string) => out.indexOf(s);
    expect(at("Title: T90: send back?")).toBeGreaterThanOrEqual(0);
    expect(at("Question:")).toBeGreaterThan(at("Title:"));
    expect(out).toContain("  - the timer never stops. Fix: clear it when the card is done");
    expect(out).toContain("  1. Send it back: clear it when the card is done  (rec)");
    expect(out).toContain("  2. Merge as is, gaps listed\n");
    expect(at("D-T90sb1 added")).toBeGreaterThan(at("  3. Stop"));
    expect(out).toContain("--why review");
    expect(read(data("decisions.json")).decide[0]).toMatchObject({ id: "D-T90sb1", sendBack: true });
  });

  it("a capture-placed finding is refused without --look, naming it; with a look, decide and look go up together", () => {
    write(`${dir}/r.md`, "Defects:\n- shots/board-after.png: the bell is clipped at the right → move it in from the edge\n");
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    let r = ask("T90", `${dir}/r.md`);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("shots/board-after.png: the bell is clipped");
    expect(r.stderr).toContain("--look");
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);

    write(repo + "/shots/board-after.png", "after");
    const look = JSON.stringify({ id: "L-T90sb1", title: "The clipped bell", what: "The bell at the right edge", branch: "feature/t90-fold", kind: "feature" });
    r = ask("T90", `${dir}/r.md`, "--look", look, "--capture", "shots/board-after.png");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const q = read(data("decisions.json"));
    expect(q.decide.map((d: { id: string }) => d.id)).toEqual(["D-T90sb1"]);
    expect(q.look).toHaveLength(1);
    expect(q.look[0]).toMatchObject({ id: "L-T90sb1", for: "D-T90sb1", branch: "feature/t90-fold", sendBack: true, screenshot: "shots/board-after.png" });
  });

  it("a look that fails ask's checks leaves both off", () => {
    write(`${dir}/r.md`, "Defects:\n- shots/board-after.png: the bell is clipped → move it in\n");
    write(repo + "/shots/board-after.png", "after");
    const before = fs.readFileSync(data("decisions.json"), "utf8");
    const r = ask("T90", `${dir}/r.md`, "--look", JSON.stringify({ id: "L-x", title: "t", what: "w", branch: "feature/t90-fold", kind: "fix", target: "nowhere.png" }), "--capture", "shots/board-after.png");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D-T90sb1 not added either");
    expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
  });

  it("--capture without --look is a usage error", () => {
    write(`${dir}/r.md`, "Defects:\n- a.md: x → y\n");
    expect(ask("T90", `${dir}/r.md`, "--capture", "a.png").status).toBe(2);
  });
});

describe("2b. T642: with reviewApproval off, review-ask refuses and posts nothing", () => {
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "init");
    write(repo + "/shots/board-after.png", "after");
  });

  for (const [label, extra] of [["false", { reviewApproval: false }], ["missing", {}]] as const) {
    it(`reviewApproval ${label}: refused with the straight-to-the-member words, with and without --look; nothing goes up`, () => {
      config(extra);
      const before = fs.readFileSync(data("decisions.json"), "utf8");
      write(`${dir}/r.md`, "Defects:\n- shots/board-after.png: the bell is clipped → move it in\n");
      const look = JSON.stringify({ id: "L-T90sb1", title: "The clipped bell", what: "The bell", branch: "main", kind: "feature" });
      for (const extraArgs of [[], ["--look", look, "--capture", "shots/board-after.png"]]) {
        const r = ask("T90", `${dir}/r.md`, ...extraArgs);
        expect(r.status, r.stdout + r.stderr).toBe(1);
        expect(r.stderr).toContain("this project's send-backs go straight to the member");
        expect(r.stderr).toContain('"reviewApproval" is off in .ringmaster/config.json, D-T640how');
        expect(r.stderr).toContain('ringmaster reply --back <member> --why <reason> "<what to fix>"');
        expect(r.stderr).toContain("Nothing asked.");
        expect(r.stdout).not.toContain("Title:");
        expect(r.stdout + r.stderr).not.toContain("asking anyway");
      }
      // refused before the review file is read: a file that isn't there gets the same refusal
      const gone = ask("T90", `${dir}/nowhere.md`);
      expect(gone.status).toBe(1);
      expect(gone.stderr).toContain("go straight to the member");
      expect(fs.readFileSync(data("decisions.json"), "utf8")).toBe(before);
    });
  }

  it("--dry-run is unchanged: it still lists the switched-off project and reads its review files", () => {
    write(`${dir}/machine.json`, { projects: [repo] });
    write(data("reviews/T1.md"), T292);
    const r = ask("--dry-run");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).not.toContain("go straight to the member");
    expect(r.stdout).toContain(`off     proj  ${repo}`);
    expect(r.stdout).toContain("proj: 1 files, 0 pass, 0 would post, 1 would refuse (no Defects list 1), 0 findings need --look");
  });
});

describe("4. a send-back's answers log merge false, sendBack true", () => {
  it("a send-back pair clears, while a merge decision accepts a manual Hold only", () => {
    write(data("decisions.json"), {
      decide: [
        { id: "D-T90sb1", sendBack: true, title: "T90: send back?", q: "?", options: ["Send it back: x", "Merge as is, gaps listed", "Stop"], rec: "Send it back: x" },
        { id: "D-T91m", title: "Merge T91", q: "?", options: ["Merge", "Hold"], rec: "Merge", branch: "feature/t91", kind: "fix" },
      ],
      look: [{ id: "L-T90sb1", for: "D-T90sb1", sendBack: true, what: "the bell", branch: "feature/t90-fold", verifiedAt: "abc1234567" }],
      run: [],
    });
    expect(answer("D-T91m", "Merge").status).toBe(1);
    expect(events().some(e => e.id === "D-T91m")).toBe(false);
    for (const [id, a] of [["L-T90sb1", "Good"], ["D-T90sb1", "Send it back: x"], ["D-T91m", "Hold"]]) {
      const r = answer(id, a);
      expect(r.status, r.stderr).toBe(0);
    }
    const by = Object.fromEntries(events().filter(e => e.kind === "answered").map(e => [e.id, e]));
    expect(by["L-T90sb1"]).toMatchObject({ merge: false, sendBack: true });
    expect(by["D-T90sb1"]).toMatchObject({ merge: false, sendBack: true });
    expect(by["D-T91m"].merge).toBe(true);
    expect(by["D-T91m"].sendBack).toBeUndefined();
  });

  it("the decide answered while its look is still up: the look's branch doesn't make it a merge", () => {
    write(data("decisions.json"), {
      decide: [{ id: "D-T90sb1", sendBack: true, title: "T90: send back?", q: "?", options: ["Send it back: x", "Stop"], rec: "Send it back: x" }],
      look: [{ id: "L-T90sb1", for: "D-T90sb1", what: "the bell", branch: "feature/t90-fold", verifiedAt: "abc1234567" }],
      run: [],
    });
    expect(answer("D-T90sb1", "Stop").status).toBe(0);
    expect(events().find(e => e.id === "D-T90sb1")).toMatchObject({ merge: false, sendBack: true });
  });
});

describe("5. the words", () => {
  it("reviewer.md names the 200-character limit and the capture as the where", () => {
    const t = fs.readFileSync(path.join(ROOT, "playbook/reviewer.md"), "utf8");
    expect(t).toContain("under 200 characters");
    expect(t).toMatch(/takes the bare capture file name as its where/);
    expect(t).toContain("isn't read as a picture");
    expect(t).toMatch(/no markdown marks/);
  });
  it("pm/review.md and the usage name the shape, --look and --why", () => {
    const pm = fs.readFileSync(path.join(ROOT, "playbook/pm/review.md"), "utf8");
    expect(pm).toContain("--look '<look json>'");
    expect(pm).toContain("--why review|pictures");
    expect(fs.readFileSync(path.join(ROOT, "bin/ringmaster"), "utf8")).toContain("review-ask <card> <review file> [--look");
  });
});

describe("6. the dry run", () => {
  it("reads each project's review files and counts passes, refusals by reason, and findings needing --look", () => {
    const other = `${dir}/lg`;
    write(path.join(other, ".ringmaster/config.json"), { name: "lg", dataDir: ".ringmaster" });
    write(path.join(other, ".ringmaster/reviews/T1.md"), "Defects:\n- after.png: the rim → whiten it\n- a.mjs:2: x → y\n");
    write(path.join(other, ".ringmaster/tasks/reports/T2-review.md"), T292);
    write(path.join(other, ".ringmaster/tasks/reports/T3-review.md"), "Verdict: pass\nDefects: none\n");
    write(path.join(other, ".ringmaster/tasks/reports/PM-review-v1.md"), T292); // the PM's own review: not read
    write(path.join(other, ".ringmaster/tasks/reports/T4.md"), T292); // a member's report: not read
    write(path.join(other, ".ringmaster/reviews/notes.txt"), T292); // not .md: not read
    const [row, gone] = shapeDryRun([other, `${dir}/gone`]);
    expect(row).toMatchObject({ name: "lg", files: 3, passes: 1, ok: 1, visible: 1, refused: { "no Defects list": 1 } });
    expect(row.refusals).toEqual([expect.objectContaining({ file: path.join(other, ".ringmaster/tasks/reports/T2-review.md"), line: "# T292 review" })]);
    expect(gone).toMatchObject({ name: "gone", missing: true });
  });

  it("review-ask --dry-run prints the shape table", () => {
    write(`${dir}/machine.json`, { projects: [repo] });
    write(data("reviews/T1.md"), T292);
    const r = ask("--dry-run");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("proj: 1 files, 0 pass, 0 would post, 1 would refuse (no Defects list 1), 0 findings need --look");
  });
});
