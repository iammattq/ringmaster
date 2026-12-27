// T486: three pull-request check gaps (D-reviewask). The private-data scan runs the base's scanner, never the PR's own
// code. Since T1079 (D-crgone) no review findings are read: `pr status` and the check-in read a PR's checks only, and the
// check-in's GitHub reads stay inside its time.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore
import { openReset, statusLines } from "../core/pr.mjs";
// @ts-ignore
import { delta } from "../core/checkin.mjs";
// @ts-ignore
import { checksState } from "../core/publish.mjs";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
/** A job's lines in a workflow file (two-space-indented job keys). */
const job = (yml: string, name: string) => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(yml)?.[1] ?? "";
/** A job's steps: each "- " item at six spaces, as its text. */
const steps = (j: string) => j.split(/\n(?=      - )/).slice(1);

describe("the private-data scan never runs the PR's own code (T486 step 1, D-T486scan)", () => {
  const yml = read(".github/workflows/private-data-scan.yml");
  const scan = job(yml, "scan");

  it("is its own workflow, run from main's copy (pull_request_target), with a read-only token and no secrets", () => {
    expect(yml).toMatch(/^on:\n  pull_request_target:\n    branches: \[main\]\n\n/m);
    // no other trigger runs it from the PR's copy
    expect(yml).not.toMatch(/^  pull_request:/m);
    expect(yml).toMatch(/^permissions:\n  contents: read\n\n/m);
    expect(yml).not.toMatch(/secrets\./);
    // the only job, under the required check name
    expect(yml.split(/\n(?=  [a-z-]+:\n)/).filter(b => /^  [a-z-]+:\n/.test(b.replace(/^[\s\S]*?\njobs:\n/, "")))).toHaveLength(1);
    expect(scan).toContain("    name: Private-data scan\n");
  });

  it("release-check.yml keeps a scan of the same name for the rollout, also from the base, the head as data (round 1)", () => {
    const old = job(read(".github/workflows/release-check.yml"), "scan");
    expect(old).toContain("    name: Private-data scan\n");
    const checkouts = steps(old).filter(s => s.includes("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]).toContain("ref: ${{ github.event.pull_request.base.sha }}");
    expect(old).not.toMatch(/ref: \$\{\{ github\.event\.pull_request\.head/);
    expect(old).not.toMatch(/git (checkout|switch|worktree|reset|restore)\b|pnpm|npm /);
    expect(old).toContain('run: node core/release-scan.mjs "$BASE" "$HEAD"');
  });

  it("a name with two runs passes only when every run of it that ran passed (checksState)", () => {
    const scan = (bucket: string) => ({ name: "Private-data scan", bucket, link: "" });
    const suite = { name: "Test suite", bucket: "pass", link: "" };
    // the PR's edited job passing can't outvote main's run failing, still going, or cancelled
    expect(checksState([suite, scan("pass"), scan("fail")])).toMatchObject({ state: "fail", failed: [{ name: "Private-data scan" }] });
    expect(checksState([suite, scan("pass"), scan("pending")])).toEqual({ state: "pending", failed: [], pending: ["Private-data scan"] });
    expect(checksState([suite, scan("pass"), scan("cancel")]).state).toBe("fail");
    expect(checksState([suite, scan("pass"), scan("pass")])).toEqual({ state: "pass", failed: [], pending: [] });
    // a skipped run ran nothing: it neither passes a name nor holds it (the dev repo's skipped "Test suite" job beside the PC's status)
    expect(checksState([suite, { ...suite, bucket: "skipping" }, scan("pass")]).state).toBe("pass");
    expect(checksState([suite, scan("skipping")])).toEqual({ state: "pending", failed: [], pending: ["Private-data scan"] });
    // one run, as before
    expect(checksState([suite, scan("pass")]).state).toBe("pass");
    expect(checksState([suite])).toEqual({ state: "pending", failed: [], pending: ["Private-data scan"] });
  });

  it("checks out the base for the script; the head is fetched as data, never checked out or run", () => {
    const checkouts = steps(scan).filter(s => s.includes("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]).toContain("ref: ${{ github.event.pull_request.base.sha }}");
    expect(scan).not.toMatch(/ref: \$\{\{ github\.event\.pull_request\.head/);
    const fetch = steps(scan).find(s => /git fetch/.test(s)) ?? "";
    expect(fetch).toMatch(/git fetch --no-tags -q origin "\+refs\/pull\/\$NUMBER\/head:refs\/remotes\/pr\/head"/);
    // nothing puts the head's files in the tree, or runs them
    expect(scan).not.toMatch(/git (checkout|switch|worktree|reset|restore|archive|merge|pull)\b/);
    expect(scan).not.toMatch(/pnpm|npm |yarn|refs\/remotes\/pr\/head:/);
    // every run line is a git read or the base's scanner; the head's sha only through env, never in a run line
    const runs = steps(scan).flatMap(s => /run: \|\n([\s\S]*)/.exec(s)?.[1].split("\n").map(l => l.trim()).filter(Boolean) ?? /run: (.*)/.exec(s)?.[1] ?? []);
    expect(runs).toEqual([
      'git fetch --no-tags -q origin "+refs/pull/$NUMBER/head:refs/remotes/pr/head"',
      'git cat-file -e "$HEAD^{commit}"',
      'node core/release-scan.mjs "$BASE" "$HEAD"',
    ]);
    const order = steps(scan).map(s => (s.includes("actions/checkout@") ? "checkout" : /git fetch/.test(s) ? "fetch" : s.includes("release-scan") ? "scan" : "other"));
    expect(order.indexOf("checkout")).toBeLessThan(order.indexOf("fetch"));
    expect(order.indexOf("fetch")).toBeLessThan(order.indexOf("scan"));
  });
});

const HEAD = "ef74a57a6967fd2a0b2f72a634eabcfaa46cacac", OLD = "e876a1df6e542c52ad90d3c195de17f175114f67";
// a finding as a record or snapshot from before T1079 may still hold it
const FOUND = { id: 1, file: "core/a.mjs", line: 1, severity: "Major", title: "Old finding." };
const LAST = { at: "2026-12-06T02:00:00Z", head: HEAD, list: [FOUND] };
const URL = "https://github.com/o/proj-dev/pull/";

describe("a branch's record on pr open", () => {
  it("another PR starts over; a new head on the same PR clears only the checks", () => {
    const was = { number: 123, state: "open", head: OLD, suite: { state: "green" } };
    for (const fresh of [openReset(was, 125, HEAD), openReset({ ...was, state: "merged" }, 123, OLD), openReset(undefined, 125, HEAD)])
      expect(Object.keys(fresh).sort()).toEqual(["checks", "opened", "suite"]);
    expect(openReset(was, 123, HEAD)).toEqual({ checks: undefined });
    expect(openReset(was, 123, OLD)).toEqual({});
  });
});

describe("an old prs.json with findings and a release review's record (T1079)", () => {
  const rec = { number: 5, url: URL + 5, repo: "o/proj-dev", head: HEAD, state: "open", findings: LAST };
  const review = { number: 4, url: URL + 4, repo: "o/proj-dev", head: OLD, state: "closed", review: true, codes: [], findings: LAST };

  it("pr status lists each record's checks as last seen, and no findings", () => {
    expect(statusLines({ "t301-x": { ...rec, checks: { state: "pass" } }, "review/v0.2.0": review })).toEqual([
      `t301-x: #5 open at ef74a57a69; suite none; checks pass (${rec.url})`,
      `review/v0.2.0: #4 closed at e876a1df6e; suite none; checks unread (${review.url})`,
    ]);
  });

  it("an old snapshot's findings are ignored", () => {
    const pull = { pr: 5, url: rec.url, head: HEAD, state: "pending", failed: [] };
    const snap = (x: object) => ({ heads: {}, inbox: {}, people: {}, runs: [], answers: {}, asks: [], canStart: [], stalls: [], publishing: {}, pc: { last: [], down: false }, stale: false, pulls: { "t301-x": x } });
    const old = { ...pull, findings: [{ id: 1, text: "Major core/a.mjs:1 Old finding." }] };
    expect(delta(snap(old), snap(pull))).toEqual([]);
    expect(delta(snap(pull), snap(old))).toEqual([]);
  });

  it("the check-in and pr status read the checks and ask GitHub for no review threads", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t486-")), repo = dir + "/proj", state = dir + "/state", gh = dir + "/gh";
    try {
      const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
      execFileSync("git", ["init", "-q", "-b", "main", repo]);
      put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", devRemote: "https://github.com/o/proj-dev" });
      put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
      put(repo + "/.ringmaster/decisions-answers.json", {});
      put(dir + "/machine.json", {});
      put(state + "/prs.json", { "t301-x": rec, "review/v0.2.0": review });
      // a gh that logs each call, and gives the checks as passed
      put(gh, `#!/bin/sh\necho "$1 $2 $3" >> '${dir}/calls'\nif [ "$1" = pr ] && [ "$2" = checks ]; then echo '[{"name":"Test suite","bucket":"pass"},{"name":"Private-data scan","bucket":"pass"}]'; exit 0; fi\nexit 1\n`);
      fs.chmodSync(gh, 0o755);
      const e: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE")) e[k] = v;
      const run = (...a: string[]) => spawnSync("node", a, { cwd: repo, encoding: "utf8", env: { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_GH: gh } });
      const calls = () => (fs.existsSync(dir + "/calls") ? fs.readFileSync(dir + "/calls", "utf8").trim().split("\n") : []);

      const checkin = run(ROOT + "/core/checkin.mjs");
      expect(checkin.status, checkin.stderr).toBe(0);
      expect(checkin.stdout).not.toContain("finding");
      expect(calls()).toEqual(["pr checks 5"]);
      expect(JSON.parse(fs.readFileSync(state + "/prs.json", "utf8"))["t301-x"].checks).toMatchObject({ state: "pass", head: HEAD });
      expect(JSON.parse(fs.readFileSync(state + "/checkin.json", "utf8")).pulls["t301-x"]).not.toHaveProperty("findings");

      for (const args of [["status"], ["status", "review/v0.2.0"]]) {
        const status = run(ROOT + "/core/pr.mjs", ...args);
        expect(status.status, status.stderr).toBe(0);
        expect(status.stdout).toContain("review/v0.2.0: #4 closed");
        expect(status.stdout).not.toContain("finding");
      }
      expect(calls()).toEqual(["pr checks 5"]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the check-in's GitHub reads stay inside its 50 s (T486 round 3)", () => {
  it("each gh call is cut at its limit; local checks past the budget leave the verdict unknown", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t486-")), gh = dir + "/gh", state = dir + "/state";
    try {
      // a gh that logs each call and takes 5 s over anything when told to
      fs.writeFileSync(gh, `#!/bin/sh
echo "$1 $2" >> '${dir}/calls'
[ -f '${dir}/slow' ] && exec sleep 5
if [ "$2" = --paginate ]; then
  [ -f '${dir}/slow-status' ] && exec sleep 5
  echo '[{"statuses":[{"context":"Private-data scan","state":"success"}]}]'
else echo '[{"name":"Test suite","bucket":"pass"},{"name":"Private-data scan","bucket":"pass"}]'
fi
`);
      const config = dir + "/config.json";
      fs.writeFileSync(config, "{}");
      fs.chmodSync(gh, 0o755);
      fs.mkdirSync(state);
      const prs = () => fs.writeFileSync(state + "/prs.json", JSON.stringify({ "t301-x": { number: 5, url: "u", repo: "o/proj-dev", head: HEAD, state: "open" } }));
      const poll = (opts: string) => {
        fs.rmSync(dir + "/calls", { force: true });
        const t = Date.now();
        const r = spawnSync("node", ["--input-type=module", "-e", `import { pollChecks } from ${JSON.stringify(ROOT + "/core/pr.mjs")}; console.log(JSON.stringify(pollChecks(${JSON.stringify(gh)}, ${opts})));`],
          { encoding: "utf8", env: { ...process.env, RINGMASTER_STATE: state, RINGMASTER_PROJECT: dir, RINGMASTER_PROJECT_CONFIG: config, RINGMASTER_PROJECT_CONFIG_ROOT: dir } });
        const calls = fs.existsSync(dir + "/calls") ? fs.readFileSync(dir + "/calls", "utf8").trim().split("\n") : [];
        return { out: JSON.parse(r.stdout || "null")?.["t301-x"], calls, took: Date.now() - t };
      };
      // past the budget, no local checks: the one checks read is still made
      prs();
      let p = poll("{ start: Date.now() - 26000 }");
      expect(p.calls).toEqual(["pr checks"]);
      expect(p.out.state).toBe("pass");
      // a slow GitHub: the call is cut at its limit, the checks unknown
      prs();
      fs.writeFileSync(dir + "/slow", "");
      p = poll("{ start: Date.now(), ms: 400 }");
      expect(p.calls).toEqual(["pr checks"]);
      expect(p.took).toBeLessThan(4000);
      expect(p.out.state).toBe("unknown");

      // Local checks need both reads. A timeout must never accept the workflow pass above.
      fs.rmSync(dir + "/slow");
      fs.writeFileSync(config, JSON.stringify({ localChecks: [{ name: "Private-data scan" }] }));
      prs();
      p = poll("{ start: Date.now() }");
      expect(p.calls).toEqual(["pr checks", "api --paginate"]);
      expect(p.out.state).toBe("pass");
      prs();
      p = poll("{ start: Date.now() - 26000 }");
      expect(p.calls).toEqual([]);
      expect(p.out.state).toBe("unknown");

      fs.writeFileSync(dir + "/slow-status", "");
      for (const opts of ["{ start: Date.now(), ms: 400 }", "{ start: Date.now(), budget: 500, ms: 5000 }"]) {
        prs();
        p = poll(opts);
        expect(p.calls).toEqual(["pr checks", "api --paginate"]);
        expect(p.took).toBeLessThan(4000);
        expect(p.out.state).toBe("unknown");
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
