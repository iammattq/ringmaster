import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t736-"));
const repo = dir + "/project", state = dir + "/state";
for (const key of Object.keys(process.env)) if (key.startsWith("RINGMASTER_")) delete process.env[key];
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
const put = (name: string, value: unknown) => fs.writeFileSync(repo + "/.ringmaster/" + name + ".json", JSON.stringify(value));
const read = (name: string) => JSON.parse(fs.readFileSync(repo + "/.ringmaster/" + name + ".json", "utf8"));
const config = { name: "project", dataDir: ".ringmaster", suite: "true", landing: true };
put("config", config);
fs.writeFileSync(dir + "/machine.json", "{}");
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=test", "-c", "user.email=test@test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
git("init", "-q", "-b", "main");
git("commit", "-qm", "start", "--allow-empty");
const start = git("rev-parse", "HEAD");

function card(branch: string, codes: string[]) {
  git("checkout", "-qb", branch);
  fs.writeFileSync(repo + "/" + codes[0], branch);
  git("add", codes[0]);
  git("commit", "-qm", codes[0]);
  const id = "D-" + codes[0] + "-merge";
  return { branch, codes, id, args: [branch, id, "--expect", "Merge"], sha: git("rev-parse", "HEAD"), at: new Date().toISOString() };
}
const base = card("feature/t542-t536-minors", ["T542", "T536"]);
const stack = card("feature/t545-t542-minors", ["T545", "T542"]);
git("checkout", "-q", "main");
const other = card("feature/t555-other", ["T555"]);
git("checkout", "-q", "main");
const S = await import("../core/suite.mjs");
const plan = [{ version: "v0.62.0", items: ["T1"], status: "planned" }, { version: "v0.63.0", items: ["T536"], status: "planned" }];
const queue = (entries: object[]) => fs.writeFileSync(state + "/held-merges.json", JSON.stringify(entries));
const landed: string[] = [], lines: string[] = [];
const round = (versions = plan) => S.round((line: string) => lines.push(line), {
  plan: versions,
  checkOf: (h: typeof base) => ({ ok: true, sha: h.sha, msg: "Merge " + h.branch }),
  run: () => ({ state: "green", code: 0, text: "" }),
  ff: (batch: typeof base[]) => {
    for (const h of batch) { landed.push(h.branch); S.dropHeld(h.branch); }
    return { ok: true };
  },
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("reset", "-q", "--hard", start);
  git("branch", "-f", base.branch, base.sha);
  put("config", config);
  put("decisions", { decide: [{ id: base.id, title: "Merge T542: Base work", branch: base.branch, head: base.sha, kind: "feature" }], look: [], run: [] });
  put("decisions-answers", { [base.id]: "Merge" });
  put("team-status", { people: [{ who: "PM" }], done: ["Feature: Stack work (T545, T542, D-T545-merge)"] });
  fs.rmSync(state, { recursive: true, force: true });
  fs.mkdirSync(state);
  landed.length = lines.length = 0;
});

it("holds an unplanned stack carrying a release-held head, then admits the base first after tagging", async () => {
  queue([base, stack]);
  await round();
  expect(landed).toEqual([]);
  expect(S.readHeld().map(h => h.waiting)).toMatchObject([0, 1].map(() => ({ on: "release", versions: ["v0.62.0"] })));
  expect(lines).toContain("landing: T545 holds T542's commits: it waits for v0.62.0 to be released");
  await round([{ ...plan[0], status: "tagged" }, plan[1]]);
  expect(landed).toEqual([base.branch, stack.branch]);
});

it("holds a stack in the oldest version, leaves unrelated heads alone and orders the base first", async () => {
  queue([stack, other, base]);
  await round([{ ...plan[0], items: ["T545"] }, plan[1]]);
  expect(landed).toEqual([other.branch]);
  await round([]);
  expect(landed).toEqual([other.branch, base.branch, stack.branch]);
});

it("lands a stack with a base that has no release wait", async () => {
  queue([base, stack]);
  await round([]);
  expect(landed).toEqual([base.branch, stack.branch]);
});

it("does not inherit a sent-back base's release wait", async () => {
  queue([{ ...base, back: { head: base.sha } }, stack]);
  await round();
  expect(landed).toEqual([stack.branch]);
});

function carry() {
  git("merge", "--no-ff", "-qm", "Merge T545 (T545, T542)", stack.sha);
  return git("rev-parse", "main");
}

it("finishes the carried base once, preserving the stack's done line", async () => {
  queue([base]);
  const at = carry();
  git("commit", "--allow-empty", "-qm", "later");
  const before = read("team-status").done;
  await round();
  await round();
  expect(S.readHeld(), lines.join("\n")).toEqual([]);
  expect(lines.filter(l => l.includes("landed through"))).toEqual(["landing: T542 landed through Merge T545 (T545, T542) at " + at.slice(0, 10)]);
  expect(read("team-status").done).toEqual([expect.stringMatching(/\(T536, D-T542-merge\)$/), ...before]);
  expect(read("decisions").decide).toEqual([]);
  expect(landed).toEqual([]);
});

it("finishes a newly queued base immediately after the fast-forward and adds its missing done line", async () => {
  put("team-status", { people: [{ who: "PM" }], done: [] });
  queue([stack]);
  await S.round((l: string) => lines.push(l), {
    plan: [],
    checkOf: () => ({ ok: true, sha: stack.sha, msg: "Merge T545" }),
    run: () => ({ state: "green", code: 0, text: "" }),
    ff: () => { carry(); queue([base]); return { ok: true }; },
    wake: () => false,
  });
  expect(S.readHeld(), lines.join("\n")).toEqual([]);
  expect(read("team-status").done).toEqual([expect.stringContaining("T542")]);
  expect(lines.join("\n")).toContain("T542 landed through Merge T545");
});

it("leaves an older entry without a recorded sha on its original release wait", async () => {
  carry();
  queue([{ ...base, sha: undefined }]);
  await round();
  expect(S.readHeld()).toMatchObject([{ waiting: { on: "release" } }]);
});

it("does not finish an approved commit under a newer unlanded fix", async () => {
  carry();
  git("branch", "-f", base.branch, stack.sha);
  git("checkout", "-q", base.branch);
  git("commit", "-qm", "fix", "--allow-empty");
  git("checkout", "-q", "main");
  queue([{ ...base, back: { head: base.sha } }]);
  await S.round((line: string) => lines.push(line), { plan: [], run: () => { throw new Error("unreviewed fix admitted"); } });
  expect(S.readHeld()).toMatchObject([{ waiting: { on: "reviewer" } }]);
  expect(lines.join("\n")).not.toContain("merge stopped");
  expect(read("decisions").decide).toHaveLength(1);
});

it.each(["answer", "review", "PR", "sha", "ancestry", "moved"])("refuses a carried finish with a missing or mismatched %s", reason => {
  const at = reason === "ancestry" ? start : carry();
  queue([{ ...base, sha: reason === "sha" ? undefined : base.sha }]);
  if (reason === "answer") put("decisions-answers", {});
  if (reason === "review" || reason === "PR") put("config", { ...config, devRemote: "https://github.com/o/project" });
  if (reason === "PR") fs.writeFileSync(state + "/reviewed.json", JSON.stringify({ [base.branch]: { head: base.sha } }));
  if (reason === "moved") git("branch", "-f", base.branch, stack.sha);
  const r = spawnSync("node", [path.resolve(__dirname, "../core/merge.mjs"), ...base.args, "--landed", at, "--carried"], { cwd: repo, encoding: "utf8" });
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(reason === "answer" ? /hasn't answered/ : reason === "review" ? /no reviewer pass/ : reason === "PR" ? /no open PR/ : /does not carry/);
  expect(S.readHeld()).toHaveLength(1);
  expect(read("decisions").decide).toHaveLength(1);
});

it("does not hold unrelated work off main for a fix whose old head is already on main", async () => {
  carry();
  git("checkout", "-q", base.branch);
  git("commit", "-qm", "fix", "--allow-empty");
  git("checkout", "-q", "main");
  const fresh = card("feature/t556-fresh", ["T556"]);
  git("checkout", "-q", "main");
  queue([base, fresh]);
  await round();
  expect(landed).toEqual([fresh.branch]);
  expect(S.readHeld()).toMatchObject([{ sha: base.sha, waiting: { on: "release" } }]);
});

it("skips the done output when every code already has a line", () => {
  const done = ["Stack (T545, T542)", "Earlier work (T536)"];
  put("team-status", { people: [{ who: "PM" }], done });
  queue([base]);
  const r = spawnSync("node", [path.resolve(__dirname, "../core/merge.mjs"), ...base.args, "--landed", carry(), "--carried"], { cwd: repo, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  expect(r.stdout).not.toMatch(/^done:/m);
  expect(read("team-status").done).toEqual(done);
});

function devPr(remoteState = "MERGED", head = base.sha, bucket = "pass") {
  const devRemote = "https://github.com/o/project";
  const bare = state + "/dev.git";
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  git("config", "remote.dev.url", devRemote);
  git("config", "url." + bare + ".insteadOf", devRemote);
  put("config", { ...config, devRemote });
  const write = (file: string, value: unknown) => fs.writeFileSync(state + "/" + file, JSON.stringify(value));
  write("reviewed.json", { [base.branch]: { head: base.sha } });
  write("prs.json", { [base.branch]: { number: 193, state: "open", head: base.sha, repo: "o/project", url: devRemote + "/pull/193" } });
  const stub = state + "/stub";
  fs.mkdirSync(stub + "/checks", { recursive: true });
  write("stub/prs.json", [{ number: 193, headRefOid: head, state: remoteState }]);
  write("stub/checks/193.json", ["Test suite", "Private-data scan"].map(name => ({ name, bucket })));
  process.env.RINGMASTER_GH = stub + "/gh";
  fs.writeFileSync(stub + "/gh", `#!/bin/sh\nGH_STUB_DIR='${stub}' GH_STUB_BARE='${bare}' exec node '${path.resolve(__dirname, "helpers/gh-stub.mjs")}' "$@"\n`, { mode: 0o755 });
  carry();
  queue([base]);
}

it("accepts GitHub's merged PR at the approved head only in recovery and wakes the PM", async () => {
  devPr();
  expect(S.check(base).why).toContain("is merged on GitHub");
  const wakes: string[][] = [];
  await S.round((l: string) => lines.push(l), { wake: (codes: string[]) => { wakes.push(codes); return true; } });
  expect(lines.join("\n")).toContain("T542 landed through Merge T545");
  expect(S.readHeld()).toEqual([]);
  expect(read("decisions").decide).toEqual([]);
  expect(read("team-status").done[0]).toMatch(/\(T536, D-T542-merge\)$/);
  expect(fs.readFileSync(state + "/stub/comments/193", "utf8")).toContain("Approved by the designer");
  expect(wakes).toEqual([base.codes]);
  expect(fs.readFileSync(state + "/bell-digest.json", "utf8")).toContain("landed T542, T536 on main");
});

it.each(["wrong head", "closed", "failed checks"])("drops a terminal refusal once and rings with the reason (%s)", async reason => {
  devPr(reason === "closed" ? "CLOSED" : "MERGED", reason === "wrong head" ? stack.sha : base.sha, reason === "failed checks" ? "fail" : "pass");
  await round();
  await round();
  expect(S.readHeld()).toEqual([]);
  expect(read("decisions").decide).toHaveLength(1);
  const stopped = lines.filter(l => l.includes("merge stopped at its guard step"));
  expect(stopped).toHaveLength(1);
  expect(stopped[0]).toContain(reason === "closed" ? "closed on GitHub" : reason === "wrong head" ? "merged on GitHub" : "failed");
  const bells = fs.readFileSync(state + "/bell.jsonl", "utf8").trim().split("\n");
  expect(bells.map(l => JSON.parse(l).text)).toEqual(stopped);
});

it("retries pending checks without repeating the same reason", async () => {
  devPr("MERGED", base.sha, "pending");
  await round();
  await round();
  expect(S.readHeld()).toMatchObject([{ waiting: { on: "checks" } }]);
  expect(lines.filter(l => l.includes("finish stopped"))).toHaveLength(1);
  expect(fs.existsSync(state + "/bell.jsonl")).toBe(false);
});
