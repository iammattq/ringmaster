import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { CORE, data, dir, env, git, read, repo, state, write } from "./helpers/harness";

const branch = "feature/t739-ask-ready";
const decide = { id: "D-T739m", title: "Merge the new checks", q: "Merge?", kind: "feature", branch, newBecause: "New checks" };
const run = { id: "R-login", kind: "run", title: "Sign in", what: "Choose your account", checked: "The app is installed" };
const queue = () => read(data("decisions.json"));
const ask = (item: object, ...args: string[]) => spawnSync("node", [CORE + "/ask.mjs", JSON.stringify(item), ...args],
  { cwd: repo, encoding: "utf8", env: env() });

function makeBranch(file = "core/ask.mjs") {
  write(data("taken.json"), [{ id: "T739", agent: "codex" }]);
  git("init", "-q", "-b", "main");
  git("commit", "--allow-empty", "-qm", "start");
  git("checkout", "-qb", branch);
  write(repo + "/" + file, "change");
  git("add", file);
  git("commit", "-qm", "T739 change");
  git("checkout", "-q", "main");
}

it("holds a merge question until its security review is clear", () => {
  makeBranch();
  const result = ask(decide);
  expect(result.status, result.stdout).toBe(1);
  expect(result.stderr).toMatch(/ringmaster security-review T739.*verdict/);
  expect(queue().decide).toEqual([]);
});

it("names a blank in a command and leaves the run off the queue", () => {
  const result = ask({ ...run, commands: ["open app", "signin <your login>"] });
  expect(result.status, result.stdout).toBe(1);
  expect(result.stderr).toContain("<your login>");
  expect(queue().run).toEqual([]);
});

function checkWords(message: string) {
  expect(message.trim().split("\n")).toHaveLength(1);
  const result = ask({ id: "D-words", title: "Can we proceed?", q: message, newBecause: "Check wording" });
  expect(result.status, result.stderr).toBe(0);
}

it("refuses the paired look too, the review said once in one plain line", () => {
  makeBranch();
  const result = ask(decide, "--look", JSON.stringify({ id: "L-T739", what: "The checks" }));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("ringmaster security-review T739");
  expect(queue()).toEqual({ decide: [], look: [], run: [] });
  const review = result.stderr.split("\n").filter(l => l.includes("ringmaster security-review T739"));
  expect(review).toHaveLength(1);
  checkWords(review[0].replace(/^\d+\. /, ""));
});

function recordReview() {
  const head = git("rev-parse", branch).trim(), base = git("rev-parse", "main").trim();
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const digest = hash("Reviewed");
  write(data("tasks/reports/T739-security.md"), "Reviewed");
  write(data("security-reviews.jsonl"), JSON.stringify({ id: "T739", branch, head, base, author: "codex", provider: "claude", digest }));
  const verdictFile = state + "/security-verdicts/" + hash(branch + ":" + head) + ".json";
  return { head, verdict: (verdict: string) => write(verdictFile, { digest, verdict, reason: "Fix the file permissions" }) };
}

it("asks only for the missing verdict and keeps the short stamp once clear", () => {
  makeBranch();
  const { head, verdict } = recordReview();
  const missing = ask(decide);
  expect(missing.status).toBe(1);
  expect(missing.stderr.trim()).toBe(`D-T739m not added: T739 needs the PM reviewer's verdict: ringmaster security-review T739 --verdict ${head} clear|confirmed|disputed "<reason>"`);
  expect(queue().decide).toEqual([]);
  checkWords(missing.stderr);
  verdict("clear");
  const result = ask(decide);
  expect(result.status, result.stderr).toBe(0);
  expect(queue().decide).toContainEqual(expect.objectContaining({ id: decide.id, head: head.slice(0, 10) }));
});

it("posts a branch needing no review", () => {
  makeBranch("README.md");
  const result = ask(decide);
  expect(result.status, result.stderr).toBe(0);
  expect(queue().decide[0].branch).toBe(branch);
});

it.each(["<ID>", "<path>", "<your Tailscale login>", "<sign-in name>"])("names %s in plain words", blank => {
  const result = ask({ ...run, commands: [`signin ${blank}`] });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(blank);
  expect(result.stderr).toContain('"what"');
  checkWords(result.stderr);
});

it("still catches a quoted login blank in a JSON value", () => {
  const result = ask({ ...run, commands: ['"src": ["<your Tailscale login>"]'] });
  expect(result.status).toBe(1);
  expect(result.stderr.trim()).toBe('R-login not added: fill in <your Tailscale login> in the command or put the question in "what"');
});

it("keeps a blank embedded in a quoted address", () => {
  const result = ask({ ...run, commands: ['connect "user:<password>@localhost"'] });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("<password>");
});

it.each(['signin "<your login>"', 'signin "<password>"', 'ssh "<host>"', "grep -c '<svg>' file"])("flags a whole quoted argument in %s", command => {
  const result = ask({ ...run, commands: [command] });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(command.match(/<[^>]+>/)![0]);
  expect(queue().run).toEqual([]);
});

it("allows tags in longer quoted text, redirects, heredocs and comparisons", () => {
  const commands = ['git commit -m "Fix <Button> padding"', "cat < file > out 2>&1", "cat <<EOF\nhello\nEOF", "echo '1 < 2 > 0'"];
  const result = ask({ ...run, commands });
  expect(result.status, result.stderr).toBe(0);
  expect(queue().run[0].commands).toEqual(commands);
});

it("allows blanks with a reason the step cannot be checked", () => {
  const result = ask({ ...run, commands: ["signin <your login>"], notCheckable: "Only you know the account" });
  expect(result.status, result.stderr).toBe(0);
  expect(queue().run[0].id).toBe(run.id);
});

it("reports a confirmed finding without asking for a repeat review", () => {
  makeBranch();
  recordReview().verdict("confirmed");
  const result = ask(decide);
  expect(result.status).toBe(1);
  expect(result.stderr.trim()).toBe("D-T739m not added: T739 has a confirmed unfixed security finding: Fix the file permissions");
  expect(queue().decide).toEqual([]);
  checkWords(result.stderr);
});

function addLook(item: object, ...flags: string[]) {
  return spawnSync("node", [CORE + "/looks.mjs", "add", JSON.stringify({ id: "L-T739", what: "Review the checks", ...item }), ...flags],
    { cwd: repo, encoding: "utf8", env: env() });
}

function addBranchLook() {
  write(repo + "/after.png", "shot");
  write(repo + "/target.txt", "target");
  return addLook({ branch, kind: "feature", target: "target.txt", noBefore: "New page" }, "--capture", "after.png");
}

it("holds a standalone look for a missing review and then a missing verdict", () => {
  makeBranch();
  const missing = addBranchLook();
  expect(missing.status).toBe(1);
  expect(missing.stderr).toMatch(/ringmaster security-review T739.*verdict/);
  expect(queue().look).toEqual([]);
  const { verdict } = recordReview();
  const pending = addBranchLook();
  expect(pending.status).toBe(1);
  expect(pending.stderr).toContain("ringmaster security-review T739 --verdict");
  expect(pending.stderr).not.toContain("in the member's copy");
  expect(queue().look).toEqual([]);
  verdict("clear");
  const clear = addBranchLook();
  expect(clear.status, clear.stderr).toBe(0);
  expect(queue().look[0].branch).toBe(branch);
});

it("posts a standalone look when its branch needs no review", () => {
  makeBranch("README.md");
  const result = addBranchLook();
  expect(result.status, result.stderr).toBe(0);
  expect(queue().look[0].branch).toBe(branch);
});

it("posts a study without a branch", () => {
  write(dir + "/machine.json", { previewsDir: dir + "/previews", remoteHost: "laptop.example-tail.ts.net" });
  write(dir + "/previews/study/index.html", "Study");
  const result = addLook({ study: true, link: "https://laptop.example-tail.ts.net/preview/study/" });
  expect(result.status, result.stderr).toBe(0);
  expect(queue().look[0].study).toBe(true);
});
