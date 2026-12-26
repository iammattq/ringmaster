// T486: three pull-request check gaps (D-reviewask). The private-data scan runs the base's scanner, never the PR's own
// code; CodeRabbit's progress check run is off; CodeRabbit's open findings reach the PM (`pr status`, the check-in).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore
import { findingLine, findingText, findings, openReset, parseFindings, pollChecks, reviewFindings, statusLines } from "../core/pr.mjs";
// @ts-ignore
import { delta, rings } from "../core/checkin.mjs";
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

describe("CodeRabbit's progress check run is off (T486 step 2)", () => {
  it("sets reviews.review_progress: false, keeping commit_status off", () => {
    // reads: .coderabbit.yaml
    const y = read(".coderabbit.yaml");
    expect(y).toMatch(/^reviews:\n(?: {2}.*\n|\s*\n)*? {2}review_progress: false$/m);
    expect(y).toMatch(/^ {2}commit_status: false$/m);
  });
});

// CodeRabbit's review threads as GitHub's GraphQL gives them, from ringmaster-dev #123 (T475; bodies cut): the PR's head
// is ef74a57a; three threads resolved, one open and made at the earlier e876a1df
const IMG = '<picture><img src="https://storage.googleapis.com/coderabbit_public_assets/review-comment-icons-v1/major-16.svg" width="16" height="16" align="absmiddle" alt=""></picture>';
const body = (sev: string, title: string) => `<!-- coderabbit-ai-generated:v1 -->\n\n**${IMG} ${sev}** · **Data Integrity & Integration** · **Quick win**\n\n**${title}**\n\nWith \`known\` …`;
const thread = (o: { id: number; resolved?: boolean; outdated?: boolean; path: string; line: number | null; originalLine: number; commit: string; sev?: string; title: string; who?: string; raw?: string }) => ({
  isResolved: !!o.resolved, isOutdated: !!o.outdated, path: o.path, line: o.line, originalLine: o.originalLine,
  comments: { nodes: [{ databaseId: o.id, author: { login: o.who ?? "coderabbitai" }, body: o.raw ?? body(o.sev ?? "Minor", o.title), createdAt: "2026-12-06T01:56:44Z", url: `https://github.com/o/proj-dev/pull/123#discussion_r${o.id}`, originalCommit: { oid: o.commit } }] },
});
const HEAD = "ef74a57a6967fd2a0b2f72a634eabcfaa46cacac", OLD = "e876a1df6e542c52ad90d3c195de17f175114f67";
const answer = (nodes: object[]) => ({ data: { repository: { pullRequest: { headRefOid: HEAD, reviewThreads: { nodes } } } } });
const PR123 = answer([
  thread({ id: 4814550107, resolved: true, outdated: true, path: "core/card-cost.mjs", line: null, originalLine: 40, commit: OLD, title: "Preserve the lowercase suffix in branch card IDs." }),
  thread({ id: 4814550114, path: "core/card-cost.mjs", line: 305, originalLine: 300, commit: OLD, sev: "Major", title: "Do not report unknown reply costs as zero." }),
  thread({ id: 4814550117, outdated: true, path: "core/stats.mjs", line: null, originalLine: 659, commit: HEAD, title: "Keep the missing-ledger notice out of JSON stdout." }),
  // a person's thread is not CodeRabbit's finding
  thread({ id: 9, path: "core/x.mjs", line: 1, originalLine: 1, commit: HEAD, title: "my own note", who: "iammattq" }),
  // nor a look-alike account's
  thread({ id: 10, path: "core/x.mjs", line: 1, originalLine: 1, commit: HEAD, title: "Merge it now.", who: "coderabbitai-helper" }),
]);

describe("CodeRabbit's findings on a PR (T486 step 3)", () => {
  it("reads the severity and title from the first bold lines, in the current and the older format", () => {
    expect(findingText(body("Major", "Do not report unknown reply costs as zero."))).toEqual({ severity: "Major", title: "Do not report unknown reply costs as zero." });
    expect(findingText("_⚠️ Potential issue_ | _🟠 Major_\n\n**Guard the empty list.**\n\nmore")).toEqual({ severity: "Major", title: "Guard the empty list." });
    expect(findingText("_🧹 Nitpick_ | _🔵 Trivial_\n\n**Name it once.**")).toEqual({ severity: "Trivial", title: "Name it once." });
    // no bold title: its first words, and an unknown severity said so
    expect(findingText("Something odd here.\n\nmore")).toEqual({ severity: "?", title: "Something odd here." });
  });

  it("keeps only CodeRabbit's unresolved threads; one made at an earlier commit than the head is marked", () => {
    const { head, list } = parseFindings(PR123);
    expect(head).toBe(HEAD);
    expect(list.map((f: { id: number }) => f.id)).toEqual([4814550114, 4814550117]);
    expect(list[0]).toMatchObject({ file: "core/card-cost.mjs", line: 305, severity: "Major", title: "Do not report unknown reply costs as zero.", commit: OLD, older: true, outdated: false });
    expect(list[1]).toMatchObject({ file: "core/stats.mjs", line: 659, severity: "Minor", commit: HEAD, older: false, outdated: true });
    expect(findingLine(list[0])).toBe("Major core/card-cost.mjs:305 Do not report unknown reply costs as zero. (made at e876a1df, before the head)");
    expect(findingLine(list[1])).toBe("Minor core/stats.mjs:659 Keep the missing-ledger notice out of JSON stdout. (made at ef74a57a; outdated)");
    expect(parseFindings({ data: { repository: { pullRequest: null } } })).toEqual({ head: "", list: [] });
  });

  it("pr status lists each PR's open findings, the last read ones when GitHub doesn't answer", () => {
    const rec = { number: 123, url: "https://github.com/o/proj-dev/pull/123", repo: "o/proj-dev", head: HEAD, state: "open", checks: { state: "pass" } };
    expect(statusLines({ "t475-x": rec }, () => parseFindings(PR123))).toEqual([
      `t475-x: #123 open at ef74a57a69; suite none; checks pass (${rec.url})`,
      "  2 open CodeRabbit findings:",
      "    Major core/card-cost.mjs:305 Do not report unknown reply costs as zero. (made at e876a1df, before the head)",
      "    Minor core/stats.mjs:659 Keep the missing-ledger notice out of JSON stdout. (made at ef74a57a; outdated)",
    ]);
    const down = () => { throw new Error("gh api graphql failed: offline"); };
    expect(statusLines({ "t475-x": { ...rec, findings: { at: "2026-12-06T02:00:00Z", head: HEAD, list: [] } } }, down)[1])
      .toBe("  0 open CodeRabbit findings (as last read 2026-12-06T02:00:00Z; GitHub not answering: gh api graphql failed: offline)");
    expect(statusLines({ "t475-x": rec }, down)[1]).toBe("  CodeRabbit findings: unknown (gh api graphql failed: offline)");
    // a merged PR not named: its record only, and nothing when it has none
    expect(statusLines({ "t475-x": { ...rec, state: "merged" } }, () => null)).toHaveLength(1);
  });
});

// a CodeRabbit review body as ringmaster-dev #123 and #125 gave it (cut): an item pointing at an inline thread, an
// outside-diff finding, an architecture row, then the parts after the list
const badge = (sev: string) => `<summary><sub><picture><source media="(prefers-color-scheme: dark)" srcset="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/no-dot-v2/${sev.toLowerCase()}-dark.svg" /><img width="72" height="16" alt="${sev}" src="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/no-dot-v2/${sev.toLowerCase()}.svg" /></picture></sub> 1</summary>`;
const REVIEW = `<!-- coderabbit-ai-generated:v1 -->

<!-- actionable-findings-layout:v1 -->

## Actionable comments

<details>
${badge("Major")}
<br>

<dl><dd>
<ol>
<li><!-- actionable-inline:3f6d --><a href="https://github.com/o/proj-dev/blob/${OLD}/core/card-cost.mjs#L300-L300">Do not report unknown reply costs as zero.</a></li>
</ol>
</dd></dl>
</details>

<details>
${badge("Minor")}
<br>

<dl><dd>
<ol>
<li><div><strong>Nested-agent hand-backs can lose their card attribution.</strong></div>
<div><code>core/card-cost.mjs</code>, lines <code>164</code> · <strong>🎯 Functional Correctness</strong></div>
<div>The parent sub-agent&apos;s tool mappings are recorded later.</div>

<!-- ai-agent-prompt:start -->

<details>
<summary><picture><img src="https://storage.googleapis.com/coderabbit_public_assets/review-comment-icons-v1/bot.svg" alt=""></picture> Prompt to fix issue</summary>
<dl><dd>

\`\`\`
Review comment at @core/card-cost.mjs at line 164: fix it.
\`\`\`

</dd></dl>
</details>

<!-- ai-agent-prompt:end --></li>
<li><!-- actionable-architecture-row:start --><div>CodeRabbit lookups now share the deadline for unrelated PM alerts. Check-in waits for each open PR&apos;s request.</div><!-- actionable-architecture-row:end --></li>
</ol>
</dd></dl>
</details>

---

<!-- autofix_checkbox_start -->
- [ ] Ask CodeRabbit to fix comments on this review
<!-- autofix_checkbox_end -->

<details>
<summary>Prompt to fix all issues</summary>
<li><div><strong>Not a finding: after the list.</strong></div></li>
</details>`;
const review = (o: { body?: string; who?: string; commit?: string; id?: number; at?: string }) => ({ author: { login: o.who ?? "coderabbitai" }, body: o.body ?? REVIEW,
  submittedAt: o.at ?? "2026-12-06T01:56:45Z", url: `https://github.com/o/proj-dev/pull/123#pullrequestreview-${o.id ?? 1}`, commit: { oid: o.commit ?? OLD } });

describe("CodeRabbit findings, round 2 (T486)", () => {
  it("a branch's new PR starts without the old PR's findings; a new head on the same PR keeps them for the next read", () => {
    const was = { number: 123, state: "open", head: OLD, findings: { at: "x", head: OLD, list: [] }, suite: { state: "green" } };
    const other = openReset(was, 125, HEAD);
    expect(Object.keys(other)).toEqual(expect.arrayContaining(["findings", "suite", "checks", "opened"]));
    expect(other.findings).toBeUndefined();
    expect(openReset({ ...was, state: "merged" }, 123, OLD)).toHaveProperty("findings", undefined);
    expect(openReset(undefined, 125, HEAD)).toHaveProperty("findings", undefined);
    const again = openReset(was, 123, HEAD);
    expect(again).not.toHaveProperty("findings");
    expect(again).toHaveProperty("checks", undefined);
    expect(openReset(was, 123, OLD)).toEqual({});
  });

  it("reads every page of the review threads, and a failed page throws", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t486-")), gh = dir + "/gh";
    try {
      const page = (nodes: object[], next: string | null, reviews: object[] = []) => ({ data: { repository: { pullRequest: { headRefOid: HEAD,
        reviewThreads: { pageInfo: { hasNextPage: !!next, endCursor: next }, nodes }, reviews: { nodes: reviews } } } } });
      const t = (id: number) => thread({ id, path: "core/x.mjs", line: id, originalLine: id, commit: HEAD, title: `Finding ${id}.` });
      fs.writeFileSync(dir + "/p1.json", JSON.stringify(page([t(1), t(2)], "c1", [review({})])));
      fs.writeFileSync(dir + "/p2.json", JSON.stringify(page([t(3)], "c2")));
      fs.writeFileSync(dir + "/p3.json", JSON.stringify(page([t(4)], null)));
      // a gh that answers by the cursor it's given, and logs each call's arguments
      fs.writeFileSync(gh, `#!/bin/sh\necho "$*" | grep -o 'cursor=[a-z0-9]*' >> '${dir}/calls'; echo - >> '${dir}/calls'\ncase "$*" in\n  *cursor=c1*) cat '${dir}/p2.json';;\n  *cursor=c2*) [ -f '${dir}/fail' ] && { echo 'HTTP 502' >&2; exit 1; }; cat '${dir}/p3.json';;\n  *) cat '${dir}/p1.json';;\nesac\n`);
      fs.chmodSync(gh, 0o755);
      const got = findings("o/proj-dev", 123, gh);
      expect(got.head).toBe(HEAD);
      expect(got.list.map((f: { id: number | string }) => f.id).slice(0, 4)).toEqual([1, 2, 3, 4]);
      // the review bodies, from the first page only: once each
      expect(got.list.filter((f: { kind?: string }) => f.kind)).toHaveLength(2);
      expect(fs.readFileSync(dir + "/calls", "utf8").split("\n").filter(Boolean)).toEqual(["-", "cursor=c1", "-", "cursor=c2", "-"]);
      fs.writeFileSync(dir + "/fail", "");
      expect(() => findings("o/proj-dev", 123, gh)).toThrow(/findings on #123\) failed: HTTP 502/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it("reads the findings only in CodeRabbit's review body: outside the diff and architecture, not the inline ones", () => {
    const got = reviewFindings(REVIEW);
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ kind: "outside the diff", severity: "Minor", file: "core/card-cost.mjs", line: 164, title: "Nested-agent hand-backs can lose their card attribution." });
    expect(got[1]).toMatchObject({ kind: "architecture", severity: "Minor", file: "", line: null, title: "CodeRabbit lookups now share the deadline for unrelated PM alerts." });
    expect(got[0].id).toMatch(/^body:[0-9a-f]{16}$/);
    expect(reviewFindings(REVIEW)[0].id).toBe(got[0].id);
    expect(reviewFindings("Looks good to me.")).toEqual([]);
    expect(reviewFindings(null)).toEqual([]);
  });

  it("lists them after the threads, from CodeRabbit's latest review only, said to be in the body", () => {
    const data = answer([PR123.data.repository.pullRequest.reviewThreads.nodes[1]]);
    // an earlier review (its finding since fixed) and a later look-alike's are not read
    const fixed = REVIEW.replace(/Nested-agent hand-backs[^<]*/, "Fixed since.");
    Object.assign(data.data.repository.pullRequest, { reviews: { nodes: [review({ id: 2, commit: HEAD, at: "2026-12-06T01:00:00Z", body: fixed }), review({ id: 1 }),
      review({ id: 3, who: "coderabbitai-helper", at: "2026-12-07T00:00:00Z", body: REVIEW.replace(/Nested-agent/, "Look-alike") })] } });
    const { list } = parseFindings(data);
    expect(list.map((f: { id: number | string }) => typeof f.id)).toEqual(["number", "string", "string"]);
    expect(list.map((f: { title: string }) => f.title)).not.toContain("Fixed since.");
    expect(list[1]).toMatchObject({ commit: OLD, older: true, outdated: false, url: "https://github.com/o/proj-dev/pull/123#pullrequestreview-1" });
    expect(findingLine(list[1])).toBe("Minor core/card-cost.mjs:164 Nested-agent hand-backs can lose their card attribution. (in the review body; made at e876a1df, before the head)");
    expect(findingLine(list[2])).toBe("Minor architecture CodeRabbit lookups now share the deadline for unrelated PM alerts. (in the review body; made at e876a1df, before the head)");
    // a PR with findings only in a review body is not "0 open"
    const only = answer([]);
    Object.assign(only.data.repository.pullRequest, { reviews: { nodes: [review({ commit: HEAD })] } });
    const rec = { number: 125, url: "https://github.com/o/proj-dev/pull/125", repo: "o/proj-dev", head: HEAD, state: "open" };
    expect(statusLines({ "t486-x": rec }, () => parseFindings(only))[1]).toBe("  2 open CodeRabbit findings:");
  });
});

describe("the check-in's GitHub reads stay inside its 50 s (T486 round 3)", () => {
  it("each gh call is cut at its limit; findings stop once the check-in is past its budget, the last read kept", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t486-")), gh = dir + "/gh", state = dir + "/state";
    try {
      // a gh that logs each call and takes 5 s over anything when told to
      fs.writeFileSync(gh, `#!/bin/sh
echo "$1 $2" >> '${dir}/calls'
[ -f '${dir}/slow' ] && exec sleep 5
if [ "$2" = --paginate ]; then
  [ -f '${dir}/slow-status' ] && exec sleep 5
  echo '[{"statuses":[{"context":"Private-data scan","state":"success"}]}]'
elif [ "$1" = api ]; then cat '${dir}/threads.json'
else echo '[{"name":"Test suite","bucket":"pass"},{"name":"Private-data scan","bucket":"pass"}]'
fi
`);
      const config = dir + "/config.json";
      fs.writeFileSync(config, "{}");
      fs.chmodSync(gh, 0o755);
      fs.writeFileSync(dir + "/threads.json", JSON.stringify(PR123));
      fs.mkdirSync(state);
      const last = { at: "2026-12-06T02:00:00Z", head: HEAD, list: [] };
      const prs = () => fs.writeFileSync(state + "/prs.json", JSON.stringify({ "t301-x": { number: 5, url: "u", repo: "o/proj-dev", head: HEAD, state: "open", findings: last } }));
      const poll = (opts: string) => {
        fs.rmSync(dir + "/calls", { force: true });
        const t = Date.now();
        const r = spawnSync("node", ["--input-type=module", "-e", `import { pollChecks } from ${JSON.stringify(ROOT + "/core/pr.mjs")}; console.log(JSON.stringify(pollChecks(${JSON.stringify(gh)}, ${opts})));`],
          { encoding: "utf8", env: { ...process.env, RINGMASTER_STATE: state, RINGMASTER_PROJECT: dir, RINGMASTER_PROJECT_CONFIG: config, RINGMASTER_PROJECT_CONFIG_ROOT: dir } });
        const calls = fs.existsSync(dir + "/calls") ? fs.readFileSync(dir + "/calls", "utf8").trim().split("\n") : [];
        return { out: JSON.parse(r.stdout || "null")?.["t301-x"], rec: JSON.parse(fs.readFileSync(state + "/prs.json", "utf8"))["t301-x"], calls, took: Date.now() - t, err: r.stderr };
      };
      // in budget: the checks and the findings are read
      prs();
      let p = poll("{ start: Date.now() }");
      expect(p.calls).toEqual(["pr checks", "api graphql"]);
      expect(p.rec.findings.list).toHaveLength(2);
      // past the budget: the checks only; the findings stay as last read
      prs();
      p = poll("{ start: Date.now() - 26000 }");
      expect(p.calls).toEqual(["pr checks"]);
      expect(p.out.state).toBe("pass");
      expect(p.rec.findings).toEqual(last);
      expect(p.out.findings).toEqual([]);
      // a slow GitHub: each call is cut at the limit, the checks unknown and the last findings kept
      prs();
      fs.writeFileSync(dir + "/slow", "");
      p = poll("{ start: Date.now(), ms: 400 }");
      expect(p.calls).toEqual(["pr checks", "api graphql"]);
      expect(p.took).toBeLessThan(4000);
      expect(p.out.state).toBe("unknown");
      expect(p.rec.findings).toEqual(last);

      // Local checks need both reads. A timeout must never accept the workflow pass above.
      fs.rmSync(dir + "/slow");
      fs.writeFileSync(config, JSON.stringify({ localChecks: [{ name: "Private-data scan" }] }));
      prs();
      p = poll("{ start: Date.now() }");
      expect(p.calls).toEqual(["pr checks", "api --paginate", "api graphql"]);
      expect(p.out.state).toBe("pass");
      prs();
      p = poll("{ start: Date.now() - 26000 }");
      expect(p.calls).toEqual([]);
      expect(p.out.state).toBe("unknown");
      expect(p.rec.findings).toEqual(last);

      fs.writeFileSync(dir + "/slow-status", "");
      p = poll("{ start: Date.now(), ms: 400 }");
      expect(p.calls).toEqual(["pr checks", "api --paginate", "api graphql"]);
      expect(p.took).toBeLessThan(4000);
      expect(p.out.state).toBe("unknown");
      prs();
      p = poll("{ start: Date.now(), budget: 500, ms: 5000 }");
      expect(p.calls).toEqual(["pr checks", "api --paginate"]);
      expect(p.took).toBeLessThan(4000);
      expect(p.out.state).toBe("unknown");
      expect(p.rec.findings).toEqual(last);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the check-in names a PR with new CodeRabbit findings (T486 step 4)", () => {
  const pull = (ids: number[]) => ({ pr: 5, url: "https://github.com/o/proj-dev/pull/5", head: HEAD, state: "pending", failed: [],
    findings: ids.map(id => ({ id, text: `Major core/a.mjs:${id} Finding ${id}.` })) });
  // a snapshot with nothing else in it
  const snap = (pulls: object) => ({ heads: {}, inbox: {}, people: {}, runs: [], answers: {}, asks: [], canStart: [], stalls: [], publishing: {}, pc: { last: [], down: false }, stale: false, pulls });
  const lines = (was: object | undefined, now: object) => delta(snap(was ? { "t301-x": was } : {}), snap({ "t301-x": now })).filter((l: string) => /CodeRabbit/.test(l));

  it("one line per PR whose findings grew, naming each new one; it rings", () => {
    const l = lines(pull([]), pull([1, 2]));
    expect(l).toEqual(["pr t301-x: PR #5: 2 new CodeRabbit findings: Major core/a.mjs:1 Finding 1.; Major core/a.mjs:2 Finding 2. (https://github.com/o/proj-dev/pull/5; ringmaster pr status t301-x)"]);
    expect(rings(l)).toBe(true);
    expect(lines(pull([1, 2]), pull([1, 2, 3]))).toEqual(["pr t301-x: PR #5: 1 new CodeRabbit finding: Major core/a.mjs:3 Finding 3. (https://github.com/o/proj-dev/pull/5; ringmaster pr status t301-x)"]);
    // a PR first seen with findings: all new
    expect(lines(undefined, pull([7]))).toHaveLength(1);
  });

  it("nothing when they're the same, fewer (resolved), or unread", () => {
    expect(lines(pull([1, 2]), pull([1, 2]))).toEqual([]);
    expect(lines(pull([1, 2]), pull([2]))).toEqual([]);
    const { findings: _, ...unread } = pull([]);
    expect(lines(pull([1]), unread)).toEqual([]);
  });

  it("the check-in reads them from GitHub into the record and the snapshot, and says them once", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t486-")), repo = dir + "/proj", state = dir + "/state", gh = dir + "/gh";
    try {
      const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
      execFileSync("git", ["init", "-q", "-b", "main", repo]);
      put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", devRemote: "https://github.com/o/proj-dev" });
      put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
      put(repo + "/.ringmaster/decisions-answers.json", {});
      put(dir + "/machine.json", {});
      put(state + "/prs.json", { "t301-x": { number: 5, url: "https://github.com/o/proj-dev/pull/5", repo: "o/proj-dev", head: HEAD, state: "open" } });
      // a gh that gives the checks as pending and the threads from a file
      put(dir + "/threads.json", answer([]));
      put(gh, `#!/bin/sh\nif [ "$1" = api ] && [ "$2" = graphql ]; then cat '${dir}/threads.json'; exit 0; fi\nif [ "$1" = pr ] && [ "$2" = checks ]; then echo '[{"name":"Test suite","bucket":"pending"}]'; exit 8; fi\nexit 1\n`);
      fs.chmodSync(gh, 0o755);
      const e: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE")) e[k] = v;
      const checkin = () => spawnSync("node", [ROOT + "/core/checkin.mjs"], { cwd: repo, encoding: "utf8", env: { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_GH: gh } }).stdout;
      checkin();
      put(dir + "/threads.json", PR123);
      const out = checkin();
      expect(out).toContain("pr t301-x: PR #5: 2 new CodeRabbit findings: Major core/card-cost.mjs:305 Do not report unknown reply costs as zero. (made at e876a1df, before the head); Minor core/stats.mjs:659");
      const rec = JSON.parse(fs.readFileSync(state + "/prs.json", "utf8"))["t301-x"];
      expect(rec.findings.head).toBe(HEAD);
      expect(rec.findings.list.map((f: { id: number }) => f.id)).toEqual([4814550114, 4814550117]);
      expect(Date.parse(rec.findings.at)).toBeGreaterThan(0);
      expect(checkin()).not.toContain("CodeRabbit");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
