// T104: process by tier. Tiers set at take, the light path for small fixes (team without the template, `reviewed`,
// `merge` with no decide), batches, Touches holds, at most four
// non-overlapping H cards at a time. Run as the CLI runs them against a scratch project and its git repo.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { teamPath } from "./helpers/fake-claude";
import { firstOverlap, matches, overlaps, parseTouches } from "../core/tiers.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const BIN = ROOT + "/bin/ringmaster";
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const PM = { RINGMASTER_PM: "1" };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
/** Runs core/<script>.mjs; returns { code, out, err }. */
function run(script: string, args: string[] = [], extra: Record<string, string> = PM) {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
/** A member's worktree on `branch` (made from main), listed on the board with its tree. */
function member(name: string, branch: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree, now: `${name}'s task` });
  write(data("team-status.json"), b);
  return tree;
}
const lines = (n: number, tag = "x") => Array.from({ length: n }, (_, i) => `${tag}${i}`).join("\n") + "\n";
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t104-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "board/src/a.tsx", lines(10, "a"), "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
// a suite run a merge started may still be writing into the folder (T245): rm retries ENOTEMPTY rather than failing
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("Touches patterns", () => {
  it("matches files, folders and globs, and finds overlaps between two lists", () => {
    expect(matches("board/src/ly1/Board.tsx", "board/src/ly1/Board.tsx")).toBe(true);
    expect(matches("test/", "test/x.test.ts")).toBe(true);
    expect(matches("core", "core/next.mjs")).toBe(true);
    expect(matches("core/next.mjs", "core/next.mjs.bak")).toBe(false);
    expect(matches("board/**/*.tsx", "board/src/ly1/Board.tsx")).toBe(true);
    expect(matches("board/*.tsx", "board/src/a.tsx")).toBe(false);
    expect(overlaps("board/", "board/src/ly1/Board.tsx")).toBe(true);
    expect(overlaps("board/src/**", "board/**/*.ts")).toBe(true);
    expect(overlaps("core/next.mjs", "core/merge.mjs")).toBe(false);
    expect(firstOverlap(["core/", "board/src/a.tsx"], ["board/src/"])).toBe("board/src/a.tsx");
    expect(firstOverlap(["site/"], ["site/index.html"])).toBe("site/index.html");
    expect(parseTouches("x\nTouches: core/next.mjs, the brief template, playbook/PM.md, `test/`\n")).toEqual(["core/next.mjs", "playbook/PM.md", "test/"]);
    expect(parseTouches("no line")).toEqual([]);
  });
});

describe("tiers at take (T104 step 1)", () => {
  it("take --tier records the tier in taken.json; a bad tier is a usage error that takes nothing", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "rim colour", id: "T10" }, { category: "feature", at: "t", text: "b", id: "T11" }]);
    expect(run("next", ["take", "T10", "--tier", "s"]).out).toBe("rim colour");
    expect(read(data("taken.json"))[0]).toMatchObject({ id: "T10", tier: "S" });
    const bad = run("next", ["take", "T11", "--tier", "X"]);
    expect(bad.code).toBe(2);
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T11"]);
    // without --tier: as before, no tier
    write(data("tasks/T11-x.md"), "# T11: x\n");
    run("next", ["take", "T11"]);
    expect("tier" in read(data("taken.json"))[1]).toBe(false);
  });

  // D-harnessLine (T123): up to four H cards at once (T855), never two whose Touches (brief line, branch diff) overlap
  const brief = (id: string, touches?: string) => write(data(`tasks/${id}-x.md`), `# ${id}\n\n${touches ? `Touches: ${touches}\n` : ""}`);
  const queue = () => write(data("next.json"), [
    { category: "feature", at: "t", text: "the doorbell", id: "T20" }, { category: "feature", at: "t", text: "the guard", id: "T21" },
    { category: "feature", at: "t", text: "the merge", id: "T22" }, { category: "feature", at: "t", text: "a small fix", id: "T23" },
    { category: "feature", at: "t", text: "the playbook", id: "T24" }, { category: "feature", at: "t", text: "the hooks", id: "T25" },
  ]);
  const ids = (file: string) => read(data(file)).map((x: { id: string }) => x.id);

  it("a second H card whose Touches don't overlap the running one's starts beside it", () => {
    queue();
    brief("T20", "doorbell/ring.sh");
    brief("T21", "core/next.mjs, test/next.test.ts");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    expect(run("next", ["take", "T21", "--tier", "H"]).code).toBe(0);
    expect(ids("taken.json")).toEqual(["T20", "T21"]);
  });

  it("an H card overlapping a running one (its brief, or its branch's diff) is refused, naming the file and held after it", () => {
    queue();
    brief("T20", "core/next.mjs");
    brief("T21", "core/");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    const r = run("next", ["take", "T21", "--tier", "H"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('T20 ("the doorbell") is the unmerged harness card; H cards build 4 at once at most, never overlapping an unmerged one. Held: after T20, same core/next.mjs');
    expect(read(data("next.json"))[0].hold).toMatchObject({ reason: "after T20, same core/next.mjs", auto: { after: "T20", why: "H" } });
    expect(ids("taken.json")).toEqual(["T20"]);
    // the branch's diff counts too: T20's member changes core/merge.mjs, which T22's brief names
    commit(member("eng1", "feature/t20-doorbell"), "core/merge.mjs", "x\n", "T20 step 1");
    brief("T22", "core/merge.mjs");
    expect(run("next", ["take", "T22", "--tier", "H"]).err).toContain("Held: after T20, same core/merge.mjs");
    // a card with no Touches line can't show it's separate: it waits too
    brief("T23");
    expect(run("next", ["take", "T23", "--tier", "H"]).err).toContain("Held: after T20, no Touches line to show it's separate");
  });

  it("a running H card with no Touches line counts as overlapping: a second H card waits for it", () => {
    queue();
    brief("T20");
    brief("T21", "core/next.mjs");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    const r = run("next", ["take", "T21", "--tier", "H"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Held: after T20, T20 has no Touches line to show it's separate");
    expect(read(data("next.json"))[0].hold).toMatchObject({ auto: { after: "T20", why: "H" } });
    expect(ids("taken.json")).toEqual(["T20"]);
  });

  /** Four H cards with disjoint Touches taken, T20 first; T22, first in the queue then, overlaps none of them. */
  const takeFour = () => {
    queue();
    brief("T20", "doorbell/");
    brief("T21", "bin/");
    brief("T24", "playbook/");
    brief("T25", ".claude/");
    brief("T22", "systemd/");
    for (const id of ["T20", "T21", "T24", "T25"]) {
      const r = run("next", ["take", id, "--tier", "H"]);
      expect(r.code, r.err).toBe(0);
    }
  };

  it("a third and a fourth H card with disjoint Touches start; a fifth is refused, held after the earliest taken (T855)", () => {
    takeFour();
    expect(ids("taken.json")).toEqual(["T20", "T21", "T24", "T25"]);
    const r = run("next", ["take", "T22", "--tier", "H"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/T20 \("the doorbell"\).*T21 \("the guard"\).*T24 \("the playbook"\).*T25 \("the hooks"\) are the unmerged harness cards; H cards build 4 at once at most/);
    expect(r.err).toContain("Held: after T20, four harness cards being built");
    expect(read(data("next.json"))[0].hold).toMatchObject({ reason: "after T20, four harness cards being built", auto: { after: "T20", why: "H" } });
    expect(ids("taken.json")).toEqual(["T20", "T21", "T24", "T25"]);
  });

  it("with three H cards being built, one that overlaps any of them is still held, naming the file (T855)", () => {
    queue();
    brief("T20", "doorbell/");
    brief("T21", "bin/");
    brief("T24", "playbook/hooks.json");
    brief("T22", "systemd/, playbook/hooks.json");
    for (const id of ["T20", "T21", "T24"]) expect(run("next", ["take", id, "--tier", "H"]).code).toBe(0);
    const r = run("next", ["take", "T22", "--tier", "H"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Held: after T24, same playbook/hooks.json");
    expect(ids("taken.json")).toEqual(["T20", "T21", "T24"]);
  });

  it("the hold clears when the card it waits for finishes, and the H card may then be taken; other tiers never wait", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "the doorbell", id: "T20" }, { category: "feature", at: "t", text: "the guard", id: "T21" }, { category: "feature", at: "t", text: "a small fix", id: "T23" }]);
    brief("T20", "core/next.mjs");
    brief("T21", "core/next.mjs");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    expect(run("next", ["take", "T21", "--tier", "H"]).code).toBe(1);
    // an S card still goes, and cards taken before tiers (no tier) never count as H
    expect(run("next", ["take", "T23", "--tier", "S"]).code).toBe(0);
    // the Stop guard counts it as held
    const g = spawnSync("node", [CORE + "/pm-guard.mjs"], { env: env(PM), encoding: "utf8", input: "{}" });
    expect(g.stdout).not.toContain("waiting with no reason");
    // still held on the next run while T20 runs (its Touches hold doesn't replace the H one)
    expect(run("next").out).toContain("held: after T20, same core/next.mjs");
    // T20 finishes (`ringmaster done` marks its taken card finished, T131): the next run clears the hold, and T21 may be taken as H
    expect(run("done", ["--feature", "The doorbell (T20, D9)"]).code).toBe(0);
    expect(run("next").out).not.toContain("held");
    expect(read(data("next.json"))[0].hold).toBeUndefined();
    expect(run("next", ["take", "T21", "--tier", "H"]).code).toBe(0);
  });

  // D-effq2 (T604): only H cards being built count against the four; a built one (its member's done, no send-back since)
  // frees its place, but still holds any card whose Touches overlap it
  const inbox = (who: string, ...ls: object[]) => {
    fs.mkdirSync(data("inbox"), { recursive: true });
    fs.appendFileSync(data(`inbox/${who}.jsonl`), ls.map(l => JSON.stringify(l) + "\n").join(""));
  };
  const later = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
  const done = (who: string, code: string, branch: string, min = 1) => inbox(who, { at: later(min), kind: "done", text: `${code}: built`, branch });
  const back = (who: string, branch: string, min = 2, extra: object = {}) => inbox(who, { at: later(min), kind: "answer", text: "fix the test", back: true, branch, ...extra });

  it("a built, unmerged H card doesn't count against the four: a fifth, unrelated H card starts (T604)", () => {
    takeFour();
    done("eng1", "T20", "feature/t20-doorbell");
    const r = run("next", ["take", "T22", "--tier", "H"]);
    expect(r.code, r.err).toBe(0);
    expect(ids("taken.json")).toEqual(["T20", "T21", "T24", "T25", "T22"]);
  });

  it("a built, unmerged H card still holds a card whose Touches overlap it, named built (T604)", () => {
    queue();
    brief("T20", "core/next.mjs");
    brief("T21", "core/next.mjs, core/tiers.mjs");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    done("eng1", "T20", "feature/t20-doorbell");
    const r = run("next", ["take", "T21", "--tier", "H"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('T20 ("the doorbell", built) is the unmerged harness card');
    expect(r.err).toContain("Held: after T20, same core/next.mjs");
  });

  it("a send-back makes a built H card count again until its next done; another card's send-back or a rebase notice doesn't (T604)", () => {
    takeFour();
    done("eng1", "T20", "feature/t20-doorbell", 1);
    // a rebase notice on T20's branch, and a send-back for another card in the same pool slot's inbox: still built
    back("eng1", "feature/t20-doorbell", 2, { notice: "rebase" });
    back("eng1", "feature/t30-other", 3);
    const held = { reason: "after T20, four harness cards being built", at: "t", auto: { after: "T20", why: "H" } };
    write(data("next.json"), [{ ...read(data("next.json"))[0], hold: held }, ...read(data("next.json")).slice(1)]);
    expect(run("next").code).toBe(0);
    expect(read(data("next.json"))[0].hold).toBeUndefined();
    // T20 is sent back: four are being built again, and the hold comes back on the next take
    back("eng1", "feature/t20-doorbell", 4);
    const r = run("next", ["take", "T22", "--tier", "H"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("Held: after T20, four harness cards being built");
    // its next done frees the place again
    done("eng1", "T20", "feature/t20-doorbell", 5);
    expect(run("next").code).toBe(0);
    expect(read(data("next.json"))[0].hold).toBeUndefined();
    expect(run("next", ["take", "T22", "--tier", "H"]).code).toBe(0);
  });

  it("a done line older than the card's take (a reused code) doesn't make it built (T604)", () => {
    done("eng1", "T20", "feature/t20-old", -60);
    takeFour();
    expect(run("next", ["take", "T22", "--tier", "H"]).err).toContain("Held: after T20, four harness cards being built");
  });

  it("a folder in an H card's Touches holds it only against files a running card touches there, not the same folder (T245)", () => {
    queue();
    brief("T20", "core/, doorbell/ring.sh");
    brief("T21", "core/");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    // T20 names core/ too, but touches no file there yet: T21 starts
    expect(run("next", ["take", "T21", "--tier", "H"]).code).toBe(0);
    // once T20's branch changes a file in core/, a third card naming core/ waits for it
    commit(member("eng1", "feature/t20-doorbell"), "core/merge.mjs", "x\n", "T20 step 1");
    brief("T22", "core/");
    expect(run("next", ["take", "T22", "--tier", "H"]).err).toContain("Held: after T20, same core/merge.mjs");
  });

  it("a card held after a running H card (stacked on its branch) may be taken as H beside it; one held after another card still waits (T245)", () => {
    write(data("next.json"), [
      { category: "feature", at: "t", text: "the doorbell", id: "T20" }, { category: "feature", at: "t", text: "the guard", id: "T21" },
      { category: "feature", at: "t", text: "the merge", id: "T22" },
    ]);
    brief("T20", "core/next.mjs");
    brief("T21", "core/next.mjs");
    brief("T22", "core/next.mjs");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    expect(run("next", ["hold", "T21", "after T20, stacked on its branch", "--after", "T20"]).code).toBe(0);
    expect(run("next", ["hold", "T22", "waits for the designer's pick"]).code).toBe(0);
    const stacked = run("next", ["take", "T21", "--tier", "H"]);
    expect(stacked.code, stacked.err).toBe(0);
    expect(ids("taken.json")).toEqual(["T20", "T21"]);
    // T22 isn't stacked on T20: still refused
    const other = run("next", ["take", "T22", "--tier", "H"]);
    expect(other.code).toBe(1);
    expect(other.err).toContain("Held: after T20, same core/next.mjs");
  });

  it("a hold whose reason only names the running H card (no --after) isn't stacked: still refused (T245 review)", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "the doorbell", id: "T20" }, { category: "feature", at: "t", text: "the guard", id: "T21" }]);
    brief("T20", "core/next.mjs");
    brief("T21", "core/next.mjs");
    expect(run("next", ["take", "T20", "--tier", "H"]).code).toBe(0);
    expect(run("next", ["hold", "T21", "waiting on T20"]).code).toBe(0);
    expect(read(data("next.json"))[0].hold).toMatchObject({ after: ["T20"] });
    expect(read(data("next.json"))[0].hold.stacked).toBeUndefined();
    const r = run("next", ["take", "T21", "--tier", "H"]);
    expect(r.code).toBe(1);
    expect(ids("taken.json")).toEqual(["T20"]);
  });
});

describe("the light path: team and reviewed (T104 step 2)", () => {
  /** A stand-in terminal recording what it was asked to run; returns the file it writes. */
  function terminal() {
    const term = dir + "/term", rec = dir + "/term.args";
    write(term, `#!/bin/bash\n{ printf '%s\\n' "$PWD" "$@"; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
    fs.chmodSync(term, 0o755);
    write(dir + "/machine.json", { terminal: term });
    return rec;
  }
  const waitFor = async (f: string) => { for (let i = 0; i < 50 && !fs.existsSync(f); i++) await new Promise(r => setTimeout(r, 100)); return fs.readFileSync(f, "utf8"); };
  const open = (...a: string[]) => spawnSync(BIN, ["team", ...a], { env: env({ ...PM, PATH: teamPath(dir) }), encoding: "utf8" });

  it("an S card opens from a paragraph, on Sonnet, with the small-fix prompt; without Touches it's refused", { timeout: 30_000 }, async () => {
    write(data("taken.json"), [{ id: "T110", text: "rim colour", at: "t", tier: "S" }, { id: "T111", text: "logic", at: "t", tier: "L" }]);
    const bad = open("lev", "fix/t110-rim", "T110: the rim is grey. Done = it's white");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("T110's small brief is missing Touches:");
    const rec = terminal();
    const r = open("lev", "fix/t110-rim", "T110: the rim is grey in board/src/a.tsx. Done = it's white. Touches: board/src/a.tsx");
    expect(r.status, r.stderr).toBe(0);
    const brief = data("tasks/T110-small.md");
    expect(fs.readFileSync(brief, "utf8")).toBe("# T110: small fix\n\nthe rim is grey in board/src/a.tsx. Done = it's white. Touches: board/src/a.tsx\n");
    const args = await waitFor(rec);
    expect(args).toContain("--model\nsonnet");
    expect(args).toContain(`then ${brief} (your small fix). This is a small fix (tier S)`);
    expect(args).toContain("run only the touched tests (on the PC through ringmaster heavy) and the typecheck (through ringmaster laptop), no whole suite");
    // an L card still needs the whole template, and only S cards batch
    write(data("tasks/T111-x.md"), "# T111\n\nTarget: x\n\nDone = y\n");
    expect(open("lev2", "feature/t111-x", data("tasks/T111-x.md")).stderr).toContain("missing Stop if: Settled:");
    expect(open("lev2", "fix/t110-t111", brief, data("tasks/T111-x.md")).stderr).toContain("different tiers");
  });

  it("a batch: up to 4 S briefs to one member, each named in the prompt", { timeout: 30_000 }, async () => {
    write(data("taken.json"), ["T120", "T121", "T122", "T123", "T124"].map(id => ({ id, text: id, at: "t", tier: "S" })));
    const p = (id: string) => `${id}: fix it. Done = fixed. Touches: board/src/a.tsx`;
    expect(open("lev", "fix/t120-t121", p("T120"), p("T121"), p("T122"), p("T123"), p("T124")).stderr).toContain("a batch is at most 4 fixes, not 5");
    const rec = terminal();
    const r = open("lev", "fix/t120-t121", p("T120"), p("T121"));
    expect(r.status, r.stderr).toBe(0);
    const args = await waitFor(rec);
    expect(args).toContain(`then ${data("tasks/T120-small.md")}, then ${data("tasks/T121-small.md")} (your 2 small fixes, a batch)`);
  });

  it("reviewed records the PM's pass at the branch's head, any tier (T487); refuses a member, another head, and --drop off an S batch", () => {
    write(data("taken.json"), [{ id: "T130", text: "x", at: "t", tier: "S" }, { id: "T131", text: "y", at: "t", tier: "L" }]);
    const t = member("eng1", "fix/t130-x");
    commit(t, "board/src/a.tsx", lines(10, "b"), "T130: the fix");
    const h = head(t);
    expect(run("reviewed", ["fix/t130-x", h], {}).err).toContain("only the PM records a review");
    expect(run("reviewed", ["fix/t130-x", "abcdef1234"]).err).toContain(`fix/t130-x is at ${h}, not abcdef1234`);
    const ok = run("reviewed", ["fix/t130-x", h.slice(0, 8)]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain(`reviewed: fix/t130-x at ${h}`);
    expect(read(state + "/reviewed.json")["fix/t130-x"].head).toBe(gitIn(t, "rev-parse", "HEAD"));
    // an L card's pass is recorded too (pr open needs it with suiteOncePerCard, T487); merge still wants its decide
    const t2 = member("eng2", "feature/t131-y");
    commit(t2, "board/src/b.tsx", lines(10, "c"), "T131 step 1: the thing");
    const l = run("reviewed", ["feature/t131-y", head(t2)]);
    expect(l.code, l.err).toBe(0);
    expect(l.out).toContain("open its PR (ringmaster pr open feature/t131-y), then its look or merge decide");
    expect(read(state + "/reviewed.json")["feature/t131-y"].head).toBe(gitIn(t2, "rev-parse", "HEAD"));
    expect(run("reviewed", ["feature/t131-y", head(t2), "--drop", "T131"]).err).toContain("--drop is for an S batch, and feature/t131-y isn't an S card's branch (tier L)");
  });
});

describe("the S merge and its guard (T104 step 3; the suite after it went in T517)", () => {
  const merge = (args: string[], extra: Record<string, string> = {}) => run("merge", [...args, "--feature"], { ...PM, RINGMASTER_SUITE_ON: "laptop", ...extra });
  beforeEach(() => write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" }));
  /** An S card T<n> on fix/t<n>, committed in eng<n>'s worktree; returns the worktree. */
  function sCard(n: number, file = "board/src/a.tsx", body = lines(10, `f${n}`), name = `eng${n}`) {
    const taken = fs.existsSync(data("taken.json")) ? read(data("taken.json")) : [];
    write(data("taken.json"), [...taken, { id: `T${n}`, text: `card ${n}`, at: "t", tier: "S" }]);
    const t = member(name, `fix/t${n}`);
    commit(t, file, body, `T${n}: fix number ${n}`);
    return t;
  }
  it("an S card merges at its reviewed head with no decide; with no review, or a moved head, it's refused", () => {
    const t = sCard(140, "src/x.ts");
    expect(merge(["fix/t140"]).err).toContain("fix/t140 has no recorded review");
    run("reviewed", ["fix/t140", head(t)]);
    commit(t, "src/x.ts", lines(3, "z"), "T140: more");
    const moved = merge(["fix/t140"]);
    expect(moved.code).toBe(1);
    expect(moved.err).toContain("fix/t140 has moved since its review");
    run("reviewed", ["fix/t140", head(t)]);
    const ok = merge(["fix/t140"]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain("answer: none (an S merge");
    // the review recorded the whole sha, and what merged is that commit
    const sha = git("rev-parse", "fix/t140");
    expect(read(state + "/reviewed.json")).toEqual({});
    expect(git("rev-parse", "main^2")).toBe(sha);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t140: Fix number 140 (T140)");
    expect(read(data("team-status.json")).done).toContain("Fix number 140 (T140, eng140)");
    // a branch whose card isn't S still needs its decide
    write(data("taken.json"), [...read(data("taken.json")), { id: "T141", text: "y", at: "t", tier: "L" }]);
    member("eng141", "feature/t141");
    expect(merge(["feature/t141"]).err).toContain("isn't an S card's branch (tier L)");
  });

  it("the real diff decides: a guard file, a harness path or over 50 lines refuses and says to post a merge decide", () => {
    const g = sCard(150, "core/pm-guard.mjs");
    run("reviewed", ["fix/t150", head(g)]);
    const r = merge(["fix/t150"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/isn't a small fix: .*core\/pm-guard\.mjs.*Post a merge decide/);
    const big = sCard(151, "board/src/b.tsx", lines(60));
    run("reviewed", ["fix/t151", head(big)]);
    expect(merge(["fix/t151"]).err).toMatch(/isn't a small fix: 60 changed lines, over 50/);
    expect(git("log", "-1", "--format=%s", "main")).toBe("start");
  });

  it("what merges is the reviewed sha: a commit landing on the branch after the guard's check stays out", () => {
    const t = sCard(145, "src/x.ts");
    const sha = gitIn(t, "rev-parse", "HEAD");
    // the PM's sha must be a sha: a branch name (which would re-read the branch) is refused
    expect(run("reviewed", ["fix/t145", "fix/t145"]).err).toContain("not fix/t145");
    run("reviewed", ["fix/t145", sha.slice(0, 9)]);
    expect(read(state + "/reviewed.json")["fix/t145"].head).toBe(sha);
    // a git that commits to the branch the moment merge calls `git merge` (after every check), recording its argument
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const arg = dir + "/merge-arg", bin = dir + "/bin";
    write(bin + "/git", `#!/bin/bash
if [ "$1" = "-C" ] && [ "$3" = "merge" ] && [ "$4" = "--no-ff" ]; then
  printf '%s' "\${@: -1}" > "${arg}"
  ( cd "${t}" && echo late > late.ts && "${real}" add late.ts && "${real}" commit -qm "T145: late" )
fi
exec "${real}" "$@"
`);
    fs.chmodSync(bin + "/git", 0o755);
    const ok = merge(["fix/t145"], { PATH: `${bin}:${process.env.PATH}` });
    expect(ok.code, ok.err).toBe(0);
    expect(fs.readFileSync(arg, "utf8")).toBe(sha);
    expect(git("rev-parse", "main^2")).toBe(sha);
    expect(git("rev-parse", "fix/t145")).not.toBe(sha);
    expect(fs.existsSync(path.join(repo, "late.ts"))).toBe(false);
  });

  it("the review records the full sha; the S guard counts the project config, package.json and the test config as harness, test/ as product", () => {
    const t = sCard(155, ".ringmaster/config.json", JSON.stringify({ name: "proj", suite: "echo ok" }));
    const r = run("reviewed", ["fix/t155", head(t)]);
    expect(r.code, r.err).toBe(0);
    expect(read(state + "/reviewed.json")["fix/t155"].head).toBe(gitIn(t, "rev-parse", "HEAD"));
    expect(merge(["fix/t155"]).err).toMatch(/isn't a small fix: it touches harness paths \(\.ringmaster\/config\.json\)/);
    const p = sCard(156, "package.json", "{}\n");
    run("reviewed", ["fix/t156", head(p)]);
    expect(merge(["fix/t156"]).err).toContain("harness paths (package.json)");
    const v = sCard(157, "board/vitest.config.ts", "export default {}\n");
    run("reviewed", ["fix/t157", head(v)]);
    expect(merge(["fix/t157"]).err).toContain("harness paths (board/vitest.config.ts)");
    const ok = sCard(158, "test/rim.test.ts", lines(5));
    run("reviewed", ["fix/t158", head(ok)]);
    expect(merge(["fix/t158"]).code).toBe(0);
  });

  it("a batch with one fix dropped by the review merges the rest", () => {
    write(data("taken.json"), ["T160", "T161", "T162"].map(id => ({ id, text: `card ${id}`, at: "t", tier: "S", category: "fix" })));
    const t = member("eng1", "fix/t160-t162");
    commit(t, "src/one.ts", lines(5, "o"), "T160: the first fix");
    commit(t, "src/two.ts", lines(5, "t"), "T161: the second fix");
    commit(t, "src/three.ts", lines(5, "h"), "T162: the third fix");
    const d = run("reviewed", ["fix/t160-t162", head(t), "--drop", "T161"]);
    expect(d.code, d.err).toBe(0);
    const ok = merge(["fix/t160-t162"]);
    expect(ok.code, ok.err).toBe(0);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t160-t162: small fixes: The first fix; The third fix (T160, T162)");
    expect(fs.existsSync(path.join(repo, "src/two.ts"))).toBe(false);
    const done = read(data("team-status.json")).done;
    expect(done).toEqual(expect.arrayContaining(["The first fix (T160, eng1)", "The third fix (T162, eng1)"]));
    expect(done.join("\n")).not.toContain("T161");
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toContain("T161");
    // it keeps its category (T213 review), so take doesn't refuse it
    expect(read(data("next.json")).find((x: { id: string }) => x.id === "T161").category).toBe("fix");
  });

});

describe("Touches holds (T104 step 6)", () => {
  it("a queued card whose Touches overlap a running card's is held after it, and the hold clears when that one merges", () => {
    write(data("taken.json"), [{ id: "T87", text: "the board", at: "t", tier: "V" }]);
    const t = member("eng1", "feature/t87-board");
    commit(t, "board/src/a.tsx", lines(10, "n"), "T87: the board");
    write(data("tasks/T90-rim.md"), "# T90: rim\n\nTouches: board/src/a.tsx, test/\n");
    write(data("next.json"), [{ at: "t", text: "rim", id: "T90" }, { at: "t", text: "other", id: "T91", touches: ["core/x.mjs"] }]);
    // the Stop guard refreshes the holds before counting: T90 is held, T91 waits with no reason
    const g = spawnSync("node", [CORE + "/pm-guard.mjs"], { env: env(PM), encoding: "utf8", input: "{}" });
    expect(g.stdout).toContain("1 queued card is waiting with no reason: T91");
    expect(read(data("next.json"))[0].hold).toMatchObject({ reason: "after T87, same board/src/a.tsx", auto: { after: "T87", why: "touches" } });
    // a hold the PM wrote is left alone
    const list = read(data("next.json"));
    list[1].hold = { reason: "the designer's call", at: "t" };
    write(data("next.json"), list);
    // T87 finishes (`ringmaster done` marks its taken card finished, T131); the next `next` clears the automatic hold only
    expect(run("done", ["--feature", "The board (T87, D12)"]).code).toBe(0);
    run("next");
    const after = read(data("next.json"));
    expect(after[0].hold).toBeUndefined();
    expect(after[1].hold.reason).toBe("the designer's call");
  });
});
