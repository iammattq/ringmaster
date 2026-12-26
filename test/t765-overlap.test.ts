// T765: two running cards whose branches change the same files ring the PM once at the check-in, and again when a new
// file joins; a card stacked on the other, or one that already merged the other in, doesn't. Run against a scratch project.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { furtherBehind, overlapAlarms, runningOverlaps } from "../core/tiers.mjs";

const CORE = path.resolve(__dirname, "..", "core");
const branch = (n: number, over = {}) => ({ branch: `feature/t${n}-x`, ids: [`T${n}`], base: "", at: `2026-12-0${n}`, built: false, ...over });
const all = (_a: unknown, _b: unknown, files: string[]) => files;

describe("the running pairs on the same files", () => {
  const pairs = (branches: ReturnType<typeof branch>[], files: Record<string, string[]>) =>
    runningOverlaps(branches, (x: { ids: string[] }) => files[x.ids[0]], all).map((o: any) => [o.a.ids[0], o.b.ids[0], o.files]);

  it("names each pair and the files both change", () => {
    expect(pairs([branch(1), branch(2), branch(3)], { T1: ["a", "b"], T2: ["b", "c"], T3: ["c"] })).toEqual([["T1", "T2", ["b"]], ["T2", "T3", ["c"]]]);
  });

  it("leaves out a pair stacked one on the other, directly or through a third, and keeps two on the same base", () => {
    const on = (n: number) => ({ base: `feature/t${n}-x` });
    const same = { T1: ["a"], T2: ["a"], T3: ["a"] };
    expect(pairs([branch(1), branch(2, on(1)), branch(3, on(2))], same)).toEqual([]);
    expect(pairs([branch(1), branch(2, on(1)), branch(3, on(1))], same)).toEqual([["T2", "T3", ["a"]]]);
  });

  it("leaves out a test and a guide both change, and names only the code beside them (T1039)", () => {
    expect(pairs([branch(1), branch(2)], { T1: ["test/a.test.ts", "playbook/PM.md"], T2: ["playbook/PM.md", "test/a.test.ts"] })).toEqual([]);
    expect(pairs([branch(1), branch(2)], { T1: ["test/a.test.ts", "core/a.mjs"], T2: ["test/a.test.ts", "core/a.mjs"] })).toEqual([["T1", "T2", ["core/a.mjs"]]]);
  });

  it("leaves out two branches of the same card", () => {
    expect(pairs([branch(1), branch(2, { ids: ["T1"] })], { T1: ["a"] })).toEqual([]);
  });
});

describe("which card is further behind", () => {
  const behind = (a: object, b: object, commits: Record<string, number>) => furtherBehind(branch(1, a), branch(2, b), (x: any) => commits[x.ids[0]]).ids[0];
  it("is the one still being built, then the one with fewer commits, then the later start", () => {
    expect(behind({ built: true }, {}, { T1: 1, T2: 9 })).toBe("T2");
    expect(behind({}, {}, { T1: 1, T2: 9 })).toBe("T1");
    expect(behind({}, {}, { T1: 3, T2: 3 })).toBe("T2");
  });
});

describe("the alarm", () => {
  const branches = [branch(1), branch(2)];
  const at = (files: string[], seen = {}, on = branches) => overlapAlarms(on, seen, { overlaps: ([a, b]: any[]) => (b && files.length ? [{ a, b, files }] : []), behind: (_a: any, b: any) => b });

  it("rings once per pair and files, whichever order the branches come in, and again for a new file, which leads", () => {
    const first = at(["a"]);
    expect(first.lines).toEqual(["alarm: T1 and T2 both change a: T2 is further behind, so it merges T1 in when that lands, or early if both are near done"]);
    expect(at(["a"], first.seen, [branches[1], branches[0]]).lines).toEqual([]);
    const second = at(["a", "b"], first.seen);
    expect(second.lines[0]).toContain("both change b, a:");
    expect(at(["b"], second.seen).lines).toEqual([]);
  });

  it("doesn't ring again for a file that left and came back, and forgets a pair once one lands", () => {
    const first = at(["a"]);
    const gone = at([], first.seen);
    expect(at(["a"], gone.seen).lines).toEqual([]);
    expect(at([], first.seen, [branches[0]])).toEqual({ lines: [], seen: {} });
  });

  it("names five files at most", () => {
    expect(at(["a", "b", "c", "d", "e"]).lines[0]).toContain("both change a, b, c, d, e:");
    expect(at(["a", "b", "c", "d", "e", "f", "g"]).lines[0]).toContain("both change a, b, c, d, e, +2 more:");
  });
});

describe("through the check-in, on real branches", () => {
  let dir: string, repo: string, state: string;
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER|HEAVY)_/.test(k)) e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_SYSTEMCTL: "false" };
  };
  const data = (rel: string) => path.join(repo, ".ringmaster", rel);
  const write = (file: string, value: unknown) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  };
  const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" }).trim();
  const commit = (cwd: string, ...files: string[]) => {
    for (const f of files) write(path.join(cwd, f), `${fs.existsSync(path.join(cwd, f)) ? fs.readFileSync(path.join(cwd, f), "utf8") : ""}${path.basename(cwd)}\n`);
    git(cwd, "add", ...files);
    git(cwd, "commit", "-qm", `change ${files.join(" ")}`);
  };
  /** A member on card T<n>, in its own worktree on a branch from `from`. */
  const member = (n: number, from = "main") => {
    const tree = `${dir}/eng${n}`, name = `feature/t${n}-x`;
    git(repo, "worktree", "add", "-q", "-b", name, tree, from);
    if (from !== "main") git(repo, "config", `branch.${name}.ringmasterBase`, from);
    const board = read(data("team-status.json"));
    write(data("team-status.json"), { ...board, people: [...board.people, { who: `eng${n}`, tree, now: `T${n}: work` }] });
    write(data("taken.json"), [...read(data("taken.json")), { id: `T${n}`, text: "work", at: `2026-12-0${n}T00:00:00Z`, tier: "L" }]);
    return tree;
  };
  const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { cwd: repo, env: env(), encoding: "utf8" }).split("\n").filter(l => l.startsWith("alarm: "));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t765-"));
    repo = dir + "/proj";
    state = dir + "/state";
    fs.mkdirSync(state, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    write(repo + "/.gitignore", ".ringmaster/\n");
    write(repo + "/shared.ts", "start\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "start");
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(data("decisions-answers.json"), {});
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    write(data("taken.json"), []);
    write(dir + "/machine.json", {});
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("rings once with both cards and the file, again for a new one, and stays quiet once one lands", () => {
    const one = member(1), two = member(2);
    ring();
    commit(one, "shared.ts");
    commit(one, "one.ts");
    commit(two, "shared.ts");
    expect(ring()).toEqual(["alarm: T1 and T2 both change shared.ts: T2 is further behind, so it merges T1 in when that lands, or early if both are near done"]);
    expect(ring()).toEqual([]);
    commit(two, "one.ts");
    expect(ring()[0]).toContain("both change one.ts, shared.ts:");
    git(repo, "merge", "-q", "--no-ff", "-m", "Merge t1-x: work (T1)", "feature/t1-x");
    expect(ring()).toEqual([]);
    expect(read(state + "/checkin.json").alerts.overlaps).toBeUndefined();
  });

  it("is quiet for a test and a guide both change, then rings for the code file alone (T1039)", () => {
    const one = member(1), two = member(2);
    ring();
    for (const tree of [one, two]) commit(tree, "test/a.test.ts", "docs/day.md");
    expect(ring()).toEqual([]);
    for (const tree of [one, two]) commit(tree, "shared.ts");
    expect(ring()[0]).toContain("T1 and T2 both change shared.ts: ");
  });

  it("is quiet for a stacked pair, and doesn't count the base's files, or main's, as the stacked card's", () => {
    const one = member(1);
    commit(one, "shared.ts", "one.ts");
    const two = member(2, "feature/t1-x");
    commit(two, "shared.ts", "two.ts");
    const three = member(3);
    commit(three, "one.ts", "late.ts");
    // main moves, and the stacked card merges it in
    commit(repo, "late.ts");
    git(two, "merge", "-q", "-m", "merge main", "main");
    ring();
    expect(Object.keys(read(state + "/checkin.json").alerts.overlaps)).toEqual([JSON.stringify(["feature/t1-x", "feature/t3-x"])]);
  });

  it("is quiet once one card has merged the other in, until both change a file again", () => {
    const one = member(1), two = member(2);
    commit(one, "one.ts");
    commit(two, "two.ts");
    git(two, "merge", "-q", "-m", "merge one", "feature/t1-x");
    ring();
    commit(one, "one.ts");
    expect(ring()).toEqual([]);
    commit(two, "one.ts");
    expect(ring()[0]).toContain("T1 and T2 both change one.ts:");
  });

  it("still counts a card whose member has moved on, by the branch it was launched on", () => {
    const one = member(1), two = member(2);
    commit(one, "shared.ts");
    commit(two, "shared.ts");
    write(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", codes: ["T1"], member: "eng1", branch: "feature/t1-x", at: "2026-12-01T00:00:00Z" }) + "\n");
    git(one, "checkout", "-q", "-b", "feature/t9-y", "main");
    expect(ring()[0]).toContain("T1 and T2 both change shared.ts:");
  });
});
