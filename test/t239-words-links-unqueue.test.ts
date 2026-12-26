// T239 (PM review v0.16.0): finding 3, the words "trust", "bypass", "hook", "guard" and "worktree" refused in what the
// designer reads; finding 9, a repo-relative link that exists turned into its file:// link by `ask` and `looks add`
// instead of a refusal, and `ringmaster next unqueue <id> "<why>"`.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fileLink } from "../core/queue-lib.mjs";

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
const read = (rel: string) => JSON.parse(fs.readFileSync(data(rel), "utf8"));
const run = (script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}`, ...args], { env: env(), encoding: "utf8", cwd: repo });
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t239a-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions-answers.json"), {});
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(repo + "/before.png", "x");
  write(repo + "/shot.png", "y");
  write(repo + "/private/tasks/reports/T9/frame.png", "z");
  git("add", "-A"); git("commit", "-qm", "init");
  git("branch", "feat/x");
  // the screenshot is taken after the head commit, as for real: written before it, a commit that lands in the next
  // second (its time is whole seconds) left it "older than feat/x's head commit" for the look gate (T358)
  const later = new Date(Date.now() + 2000);
  fs.utimesSync(repo + "/shot.png", later, later);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const D = (extra: Record<string, unknown> = {}) => JSON.stringify({ id: "D9", title: "Queue the fixes?", q: "Three small fixes.", rec: "A: one small task", options: ["A", "B"], newBecause: "new review", ...extra });

describe("ask refuses the review's new internal words (finding 3)", () => {
  it("names each of them, any case", () => {
    const terms = ["trust", "bypass", "hook", "guard", "worktree"];
    const r = run("ask.mjs", D({ rec: `A: the ${terms.join(", ").toUpperCase()} are skipped` }));
    expect(r.status).not.toBe(0);
    for (const term of terms) expect(r.stderr).toContain(`"${term}"`);
    expect(read("decisions.json").decide).toEqual([]);
  });
  it("whole words only: trusty, fishhook, guards, worktrees, bypassed pass", () => {
    // whole words only, as the list matched before: "bypassed" and "hooks" are other words
    const r = run("ask.mjs", D({ q: "a trusty fishhook, the guards, our worktrees, bypassed" }));
    expect(r.status, r.stderr).toBe(0);
  });
});

describe("a repo-relative link that exists becomes file:// (finding 9)", () => {
  it("fileLink: relative or absolute path that exists → file://; URLs, file:// and paths to nothing stay", () => {
    expect(fileLink("before.png", repo)).toBe(`file://${repo}/before.png`);
    expect(fileLink("private/tasks/reports/T9", repo)).toBe(`file://${repo}/private/tasks/reports/T9`);
    expect(fileLink(`${repo}/shot.png`, repo)).toBe(`file://${repo}/shot.png`);
    expect(fileLink("http://localhost:5173/x", repo)).toBe("http://localhost:5173/x");
    expect(fileLink("file:///a/b", repo)).toBe("file:///a/b");
    expect(fileLink("nowhere.png", repo)).toBe("nowhere.png");
  });
  it("ask stores it as file:// and adds the decide", () => {
    const r = run("ask.mjs", D({ link: "private/tasks/reports/T9/frame.png" }));
    expect(r.status, r.stderr).toBe(0);
    expect(read("decisions.json").decide[0].link).toBe(`file://${repo}/private/tasks/reports/T9/frame.png`);
  });
  it("ask still refuses a relative path to nothing", () => {
    const r = run("ask.mjs", D({ link: "board" }));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("link should be");
  });
  it("looks add stores it as file://", () => {
    const r = run("looks.mjs", "add", JSON.stringify({ id: "L1", title: "t", what: "w", feature: "X", target: "before.png", branch: "feat/x", kind: "feature", screenshot: "shot.png", link: "private/tasks/reports/T9/frame.png" }));
    expect(r.status, r.stderr).toBe(0);
    expect(read("decisions.json").look[0].link).toBe(`file://${repo}/private/tasks/reports/T9/frame.png`);
  });
});

describe("ringmaster next unqueue (finding 9)", () => {
  const queue = [{ id: "T50", text: "first", at: "2026-11-26T10:00:00Z", category: "Board" }, { id: "T51", text: "second", at: "2026-11-26T10:01:00Z" }];
  it("takes a queued card off with its why: not taken, kept in unqueued.json, on the PM log", () => {
    write(data("next.json"), queue);
    const r = run("next.mjs", "unqueue", "T50", "the designer dropped it");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Unqueued: T50 (the designer dropped it)");
    expect(read("next.json").map((x: { id: string }) => x.id)).toEqual(["T51"]);
    expect(fs.existsSync(data("taken.json"))).toBe(false);
    const gone = read("unqueued.json");
    expect(gone).toHaveLength(1);
    expect(gone[0]).toMatchObject({ id: "T50", text: "first", unqueued: { why: "the designer dropped it" } });
    expect(read("pm-log.json")[0].text).toBe("Took T50 off the queue: the designer dropped it");
  });
  it("refuses a card that isn't queued (a taken one included), and no why", () => {
    write(data("next.json"), queue);
    write(data("taken.json"), [{ id: "T40", text: "taken", at: "x" }]);
    let r = run("next.mjs", "unqueue", "T40", "why");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("T40 isn't a queued card (T50, T51)");
    r = run("next.mjs", "unqueue", "T50");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('usage: ringmaster next unqueue');
    expect(read("next.json")).toHaveLength(2);
  });
});
