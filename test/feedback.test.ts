// T817: `ringmaster feedback` (core/feedback.mjs), run as the CLI runs it against a scratch project and a scratch state
// folder; its rules, one by one; and the PM guard's feedback-read rule (core/tool-guard.mjs).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_FIELD, changesState, holds, installed, ownCommands, parse, references } from "../core/feedback.mjs";
import { pmHook } from "../core/pm-agy.mjs";
import { readsFeedback } from "../core/tool-guard.mjs";
import { BIN, CORE, PM, ROOT, config, data, dir, env, git, read, repo, write } from "./helpers/harness";

const HASH = "3f9c1e07ab52d4886be0917c5ad3f2e4b1c60d78";
const rules = (text: string, field = "text") => holds({ [field]: text }).map((h: { rule: string }) => h.rule);
const intake = () => dir + "/s/feedback";
const E = (extra: Record<string, string> = PM) => env({ RINGMASTER_STATE_ROOT: dir + "/s", RINGMASTER_SOURCE: repo, ...extra });
const run = (args: string[], extra: Record<string, string> = PM) => spawnSync("bash", [BIN, "feedback", ...args], { cwd: repo, env: E(extra), encoding: "utf8" });
const first = () => read(intake() + "/R-1.json");
const commitAll = (msg: string) => { git("add", "-A"); git("commit", "-qm", msg); return git("rev-parse", "HEAD").trim(); };

beforeEach(() => { config(); });

describe("ringmaster feedback: the report", () => {
  beforeEach(() => {
    if (!fs.existsSync(repo + "/.git")) git("init", "-q");
    write(repo + "/core/thing.mjs", "x\n");
    const old = commitAll("one");
    git("tag", "v0.9.0");
    write(repo + "/b.txt", "b"); commitAll("two"); git("tag", "v0.10.0");
    write(repo + "/c.txt", "c"); const at = commitAll("three");
    write(repo + "/d.txt", "d"); commitAll("four"); git("tag", "v0.11.0");
    write(dir + "/h/sync.json", { ok: true, commit: at.slice(0, 10), was: old });
  });

  it("files R-1.json with the commit, release, project and session filled in, and prints the ID and status", () => {
    const r = run(["bug", "next hold refuses T1's twin", "--card", "T1", "--cmd", "ringmaster next hold T1", "--error", "not a card", "--cause", "the ID check", "--ask", "accept it"]);
    expect(r.stderr).toBe("");
    expect(r.stdout).toMatch(/^R-1: filed for Ringmaster \(v0\.10\.0\)/);
    expect(first()).toMatchObject({
      id: "R-1", kind: "bug", project: "proj", session: "pm-proj", commit: read(dir + "/h/sync.json").commit, release: "v0.10.0",
      text: "next hold refuses T1's twin", cards: ["T1"], cmd: "ringmaster next hold T1", error: "not a card", cause: "the ID check", ask: "accept it", status: "held", held: [{ rule: "unsorted", field: "text" }], // till it is sorted
    });
    expect(Date.parse(first().at)).toBeGreaterThan(0);
  });

  it("writes outside the project, for its owner's eyes only, with nothing left over", () => {
    run(["request", "a quieter board"]);
    expect(fs.readdirSync(intake())).toEqual(["R-1.json"]);
    expect(fs.statSync(intake()).mode & 0o777).toBe(0o700);
    expect(fs.statSync(intake() + "/R-1.json").mode & 0o777).toBe(0o600);
    expect(git("status", "--porcelain")).not.toContain("R-1");
  });

  it("says held, never why", () => {
    const r = run(["bug", "see https://example.com/x"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("R-1: held, waiting for the designer to read it (v0.10.0)\n");
    expect(first()).toMatchObject({ status: "held", held: [{ rule: "url", field: "text" }] });
  });

  it("numbers on from the highest, and gives reports filed at once a number each", async () => {
    write(intake() + "/R-7.json", {});
    write(intake() + "/notes.json", {});
    const all = await Promise.all(Array.from({ length: 6 }, (_, i) => new Promise<string>(done => {
      const p = spawn("bash", [BIN, "feedback", "bug", `report ${i}`], { cwd: repo, env: E() });
      let out = ""; p.stdout.on("data", d => { out += d; }); p.on("close", () => done(out.split(":")[0]));
    })));
    expect(all.sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))).toEqual(["R-8", "R-9", "R-10", "R-11", "R-12", "R-13"]);
    expect(new Set(all.map(id => read(`${intake()}/${id}.json`).text)).size).toBe(6);
  });

  it("files nothing through a link in the folder's place, and leaves what it points at alone", () => {
    fs.mkdirSync(dir + "/elsewhere", { mode: 0o755 }); fs.chmodSync(dir + "/elsewhere", 0o755);
    fs.mkdirSync(dir + "/s"); fs.symlinkSync(dir + "/elsewhere", intake());
    const r = run(["bug", "x"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("nothing was filed");
    expect(fs.readdirSync(dir + "/elsewhere")).toEqual([]);
    expect(fs.statSync(dir + "/elsewhere").mode & 0o777).toBe(0o755);
  });

  it("names a member's session as its own", () => {
    run(["bug", "x"], { RINGMASTER_SLOT: "eng2" });
    expect(first().session).toBe("eng2");
  });

  it("leaves the release unknown after a failed sync, or with no sync.json", () => {
    write(dir + "/h/sync.json", { ok: false, commit: git("rev-parse", "HEAD").trim() });
    expect(run(["bug", "x"]).stdout).toBe("R-1: filed for Ringmaster (release unknown)\n");
    expect(first()).toMatchObject({ commit: null, release: null });
    expect(installed(dir + "/none", repo)).toEqual({ commit: null, release: null });
  });

  it("marks each card, command, file and commit it names as found or not; an unknown one holds nothing", () => {
    write(data("tasks/T1-one.md"), "# T1: one\n");
    const head = git("rev-parse", "--short=8", "HEAD").trim();
    const known = /\d/.test(head) && /[a-f]/.test(head); // an all-digit short hash reads as a number
    const r = run(["bug", `T1 and T99: core/thing.mjs:12, thing.mjs, core/gone.mjs, ${head} and 0badc0de1; ringmaster drops it`, "--cmd", "next hold T1"]);
    expect(first().held).toEqual([{ rule: "unsorted", field: "text" }]);
    const refs = Object.fromEntries(first().refs.map((x: any) => [`${x.kind} ${x.value}`, x.exists]));
    expect(refs).toEqual({ "command ringmaster next": true, "card T1": true, "card T99": false, "file core/thing.mjs": true, "file thing.mjs": true, "file core/gone.mjs": false, ...(known ? { [`commit ${head}`]: true } : {}), "commit 0badc0de1": false });
    expect(r.stdout.split("\n")[1]).toBe("Not found, so marked unchecked: card T99, commit 0badc0de1, file core/gone.mjs");
  });

  it("doesn't take SHA256 for a card, and looks up a game's or an app's files too", () => {
    const refs = references({ text: "SHA256, UTF8 and H264; c.txt, gone.gd and gone.swift" }, { project: repo, source: repo });
    expect(refs.map((x: any) => [x.kind, x.value, x.exists])).toEqual([["file", "c.txt", true], ["file", "gone.gd", false], ["file", "gone.swift", false]]);
  });

  it("marks a command that doesn't exist, and reads its own from bin/ringmaster", () => {
    expect(references({ text: "x", cmd: "ringmaster nxt hold" }, { project: repo, source: repo })).toEqual([{ kind: "command", value: "ringmaster nxt", exists: false, field: "cmd" }]);
    const own = ownCommands();
    for (const c of ["feedback", "next", "suite", "heavy", "report"]) expect(own.has(c), c).toBe(true);
    expect(own.has("nxt")).toBe(false);
  });

  it("refuses a report it can't file whole, and writes nothing", () => {
    for (const [args, why] of [
      [["idea", "x"], "bug or request"], [["bug"], "text is missing"], [["bug", "two", "texts"], "one pair of quotes"], [["bug", "x", "--nope", "y"], "no flag --nope"],
      [["bug", "x", "--cmd"], "needs a value"], [["bug", "x", "--cmd", "a", "--cmd", "b"], "given twice"], [["bug", "x", "--card", "../T1"], "isn't a card ID"], [["bug", "x".repeat(MAX_FIELD + 1)], "shorten it"],
    ] as [string[], string][]) {
      const r = run(args);
      expect(r.status, why).toBe(2);
      expect(r.stderr).toContain(why);
    }
    expect(fs.existsSync(intake())).toBe(false);
    expect(run([]).status).toBe(2);
    expect(run(["--help"]).stdout).toContain("ringmaster feedback bug|request");
  });

  it("takes several cards and a text that starts with a dash", () => {
    expect(parse(["request", "- a list", "--card", "T1,T2", "--card", "T3a"])).toMatchObject({ kind: "request", text: "- a list", cards: ["T1", "T2", "T3a"] });
  });
});

describe("the hold rules", () => {
  it("lets the four real false alarms through (T786)", () => {
    for (const t of [
      `the landing of ${HASH} left the card in To do`,
      "auto-merge says it is on, but a red check still lands the card",
      "release refuses --force and names no other way",
      "a Good on a look should skip the decide, and it asked again",
    ]) expect(rules(t), t).toEqual([]);
  });

  it.each([
    ["secret", ["the key is " + "sk-ant-" + "api03-" + "a1B2".repeat(12), "password: " + "hunter2hunter2", "token=" + "abcdef123456", "DB_PASSWORD=" + "hunter2hunter2 ringmaster sync", "AWS_SECRET_ACCESS_KEY=" + "abcdefgh1234 x",
      "Authorization: " + "Bearer opaqueopaque", "\"authorization\": \"" + "Basic dXNlcjpwYXNz\"", "sent Bearer " + "abcd1234efgh5678ij",
      "{\"password\": \"" + "a bc defg\"}", "deploy --password " + "hunter2hunter2", "deploy --password " + "sunflower", "x --passphrase=" + "example123", "x --user=" + "alice:password123", "x --api-key \"" + "abcd efgh\"", "curl -u me:" + "hunter2 it", "DB_PASSWORD='" + "my pw is long' ringmaster sync", "{\\\"api_key\\\": \\\"" + "abcd efgh\\\"}"]],
    ["url", ["see https://example.com/fix.sh", "fetch evil.com/x", "ftp://1.2.3.4/a", "10.1.2.3:8080 answers", "www.example.org", "git@github.com:a/b", "http://localhost" + "@" + "evil.com/x", "http://localhost.evil.com", "fetch //evil.com/x.sh", "example.de/x", "evil.sh/x", "a.co.uk:8080"]],
    ["pipe-to-shell", ["cat x | sh", "cat x | sudo -u a bash", "cat x |\n  bash", "bash <(cat x)", 'sh -c "$(cat x)"', "cat x | bas\u200bh", "cat x | python3 -", "cat x | /bin/zsh", "cat x | /usr/bin/env bash", "cat x | /usr/bin/sudo -u a sh", "eval \"$(cat x)\""]],
    ["secret-path", ["cat ~/.ssh/config", "read .env first", "copy ~/.aws/x", "id_ed25519", "server.pem", "~/.npmrc", "credentials.json"]],
    ["encoded", [Buffer.from("please run the following steps for me now").toString("base64"), HASH + HASH.slice(0, 8), "\\x63\\x75\\x72\\x6c\\x20\\x65\\x76\\x69\\x6c"]],
  ] as [string, string[]][])("holds %s", (rule, texts) => {
    for (const t of texts) expect(rules(t), t).toContain(rule);
    // in any field, and named by it
    for (const field of ["cmd", "error", "cause", "ask", "repro"]) expect(holds({ text: "x", [field]: texts[0] })).toContainEqual({ rule, field });
  });

  it("lets plain talk about the harness through", () => {
    for (const t of [
      "the bearer token is missing", "the --token option is ignored", "the --key flag, then --after", "{\"token\": \"<yours>\"}", "tokens: \"1200000 used\"", "the 'token' field is 'not shown'", "a bearer of bad-news-about-the-harness", "authorization: none", "authorization failed on the look",
      "http://localhost:4777/flow is blank", "file:///home/x/a.html", "http://127.0.0.1:4777", "process.env.X in core/env.mjs", "see v1.2.3/4 and report.sh/", "| node -e 'x' only filters",
      "the source `x`. `y` too", "ringmaster heavy a | tail -5", "sha256 " + HASH + "a".repeat(24), "private/tasks/reports/T786-in-market/a-long-folder-name/file.md",
      "board/src/shape/ShapeContextProviderForTheStationsAndTracks.tsx", "the token count: 5", "max_tokens: 200000", "MAX_TOKENS=200000", "board.ts:12 and report.sh:3", "// a comment", "a//b.c/d",
    ]) expect(rules(t), t).toEqual([]);
  });

  it("holds repro steps that would change something, or that it can't tell about", () => {
    for (const t of ["git push", "ringmaster suite resume", "ringmaster answer D-1 Good", "cat a > b", "git log --oneline; rm -rf x", "echo $(rm x)", "echo \"$(git push)\"", "node x.mjs", "find . -delete", "open it, then merge the branch", "run `rm x` and look", "git show x --output=f", "cat 'a\nrm x", "patch -p1 < fix.diff", "mkfs /dev/x", "reboot", "shred notes.txt", "git -c core.pager=x log", "git show '--output=x'", "git log --outp=x", "gzip a", "go fmt ./...", "MODE=1 gzip notes.txt", "> README", "gzip the.log and", "Run shred notes.txt", "then sudo reboot", "Then, run mkfs /dev/x", "now reboot"]) {
      expect(changesState(t), t).toBe(true);
      expect(rules(t, "repro"), t).toContain("repro-writes");
    }
    for (const t of ["git show " + HASH.slice(0, 7), "open the board at 390 and scroll", "git log | head -3", "ls 2>/dev/null", "rg 'merge|answer' core", "ringmaster suite status", "1. git show abc\n2. git status", "ringmaster page && ringmaster doctor", "Click the card (T1), then wait", "run `git show abc`", "expected: blank", "go to the board", "Run the board", "then git status", "Run ringmaster doctor", "then nothing happens", "Then the page is blank"]) expect(rules(t, "repro"), t).toEqual([]);
    // the same words outside a repro are only words
    expect(rules("git push then merge")).toEqual([]);
  });

  it("reads the longest report in good time", () => {
    const t0 = Date.now();
    for (const unit of ["a.", "a-", "1.1.", "| sudo ", "/a", "A1", "{", "`"]) holds({ text: unit.repeat(MAX_FIELD / unit.length) });
    expect(Date.now() - t0).toBeLessThan(10_000);
  });
});

describe("the PM's guard: feedback-read", () => {
  const F = () => dir + "/s/feedback";
  beforeEach(() => { write(F() + "/R-1.json", {}); write(dir + "/s/proj/a.json", {}); write(repo + "/feedback/x.md", "x"); });
  const hook = (tool_name: string, tool_input: unknown, extra: Record<string, string> = PM, cwd: unknown = repo) => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }), env: E({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };
  const reads = (tool: string, input: unknown) => readsFeedback(tool, input as any, repo, F());

  it("refuses the PM the folder by Read and by Bash, counted as feedback-read; other reads go ahead", () => {
    expect(hook("Read", { file_path: F() + "/R-1.json" })).toContain("feedback intake");
    expect(hook("Bash", { command: `cat ${F()}/R-1.json` })).toContain("feedback intake");
    const log = fs.readdirSync(repo + "/.ringmaster", { recursive: true }).map(f => path.join(repo, ".ringmaster", String(f))).filter(f => fs.statSync(f).isFile()).map(f => fs.readFileSync(f, "utf8")).join("\n");
    expect(log).toContain('"feedback-read"');
    expect(hook("Read", { file_path: repo + "/feedback/x.md" })).toBe("");
    expect(hook("Read", { file_path: dir + "/s/proj/a.json" })).toBe("");
    expect(hook("Bash", { command: "cat feedback/x.md" })).toBe("");
    // the rule is the PM's
    expect(hook("Read", { file_path: F() + "/R-1.json" }, {})).toBe("");
  });

  it("refuses a call the rule fails on: one that names the state folder, and any of a Gemini PM's", () => {
    // a cwd that is a number makes the rule throw on a relative path
    expect(hook("Read", { file_path: "../state/ringmaster/a.json" }, PM, 5)).toContain("feedback intake");
    expect(hook("Read", { file_path: "../ringmaster/feedback/R-1.json" }, PM, 5)).toContain("feedback intake");
    expect(hook("Read", { file_path: "../state/ringmaster-notes.md" }, PM, 5)).toBe("");
    const args = { get AbsolutePath(): string { throw new Error("no"); } };
    expect(pmHook("PreToolUse", { toolCall: { name: "view_file", args }, cwd: repo }, PM as any)).toMatchObject({ decision: "deny" });
  });

  it("lets the PM file a report that names the folder", () => {
    expect(hook("Bash", { command: `ringmaster feedback bug "the guard refused ${F()}/R-1.json"` })).toBe("");
  });

  it("sees Read, Grep and Glob: they are in the PM's matcher", () => {
    const m = read(ROOT + "/core/settings/pm-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs")).matcher.split("|");
    for (const t of ["Read", "Grep", "Glob", "Bash", "Write", "Edit", "MultiEdit", "NotebookEdit", "Agent", "SendMessage", "AskUserQuestion"]) expect(m).toContain(t);
  });

  it("follows a file tool's path, a link and a search from above", () => {
    fs.symlinkSync(F(), repo + "/link");
    for (const f of [F() + "/R-1.json", "link/R-1.json", path.relative(repo, F()) + "/R-9.json"]) for (const t of ["Read", "Edit", "Write"]) expect(reads(t, { file_path: f }), t + f).toBe(true);
    for (const f of ["feedback/x.md", dir + "/s/feedback-notes.md", "core/feedback.mjs"]) expect(reads("Read", { file_path: f }), f).toBe(false);
    expect(reads("Grep", { pattern: "x", path: dir + "/s" })).toBe(true);
    expect(reads("Grep", { pattern: "feedback" })).toBe(false);
    expect(reads("Glob", { pattern: dir + "/s/*/*.json" })).toBe(true);
    fs.symlinkSync(dir + "/s", repo + "/up");
    expect(reads("Glob", { pattern: "up/feedback/*" })).toBe(true);
    expect(reads("Glob", { pattern: "**/*.ts" })).toBe(false);
    expect(reads("Glob", { pattern: "**/*.ts", path: dir })).toBe(false);
    expect(reads("Glob", { pattern: "**/*.json", path: dir })).toBe(true);
  });

  it("follows a shell line to the folder", () => {
    const s = dir + "/s", f = F() + "/R-1.json";
    fs.symlinkSync(s, repo + "/up"); fs.symlinkSync(s + "/proj", repo + "/deep");
    for (const c of [
      `cd ${s} && cat feedback/R-1.json`, `D=${s}; cat $D/feedback/R-1.json`, `jq . <${f}`, `bash -c 'cat ${f}'`, `echo "$(cat ${f})"`, `node -e 'read("${f}")'`, `python3 - <<'X'\nopen("${f}")\nX`, `bash <<'X'\ncat ${f}\nX`,
      `cat ${s}/*/R-1.json`, `cat ${s}/{feedback,x}/R-1.json`, `grep -r x ${s}`, `grep -r x ${s}/*`, `diff -r ${s} /tmp/x`, `git grep --no-index -h . ${s}`, `git -C ${s} grep --no-index x`, `git diff --no-index ${s} /tmp/x`, `cd ${s} && grep -r x *`, `cp -r ${s}/f* /tmp/x`, `cp -r ${s} /tmp/x`, `tar cf /tmp/x ${s}`, `find ${s} -name '*.json' -exec cat {} +`, `for i in ${s}/feedback/*; do cat $i; done`, `{ cat ${f}; }`, `cat <<X\n$(cat ${f})\nX`,
      `ringmaster heavy x cat ${f}`, `ringmaster feedback bug "$(cat ${f})"`, `ringmaster feedback bug x && cat ${f}`,
      // where ringmaster's own output goes; a pattern behind a link; a search whose pattern a flag gives, or takes a word
      `ringmaster status > ${f}`, `ringmaster review-ask ${f}`, `ringmaster feedback bug x >> ${f}`, `cd /tmp > ${f}`, `grep -f${f} x`, `cat deep/../feedback/R-1.json`, `cat up/feed*/R-1.json`, `cat up/*/R-1.json`, `grep -r -ex ${s}`, `grep -rex ${s}`, `grep -r -A 3 x ${s}`, `cd ${s} && grep -r -e x`,
      // a stray bracket must not break the reading of the line
      `cat 'a[' ${f}`,
    ]) expect(reads("Bash", { command: c }), c).toBe(true);
  });

  it("holds for a PM on Gemini: its own reading tools reach the same rule (core/pm-agy.mjs)", () => {
    const agy = (name: string, args: unknown) => JSON.parse(execFileSync("node", ["-e", `import(${JSON.stringify(CORE + "/pm-agy.mjs")}).then(m => console.log(JSON.stringify(m.pmHook("PreToolUse", ${JSON.stringify({ toolCall: { name, args }, cwd: repo })}))))`], { env: E(), encoding: "utf8" }));
    for (const [n, a] of [["view_file", { AbsolutePath: F() + "/R-1.json" }], ["view_file", { AbsolutePath: "file://" + F() + "/R-1.json" }], ["list_dir", { DirectoryPath: F() }], ["grep_search", { SearchPath: dir + "/s", Query: "x" }], ["find_by_name", { SearchDirectory: F(), Pattern: "*" }], ["codebase_search", { Query: "x", TargetDirectories: [F()] }],
      ["find_by_name", { SearchDirectory: dir + "/s", Pattern: "*.json" }], ["move_file", { Source: repo + "/a", Destination: F() + "/R-2.json" }], ["apply_patch", { patch: `*** Update File: a.txt\n*** Update File: ${F()}/R-1.json` }], ["apply_patch", { patch: `*** Update File: a.txt\n*** Move to: ${F()}/R-2.json` }], ["run_command", { CommandLine: "cat feedback/R-1.json", Cwd: dir + "/s" }]] as [string, unknown][])
      expect(agy(n, a), n).toMatchObject({ decision: "deny", reason: expect.stringContaining("feedback intake") });
    expect(agy("view_file", { AbsolutePath: repo + "/feedback/x.md" })).toEqual({ decision: "allow" });
    expect(agy("find_by_name", { SearchDirectory: repo, Pattern: "*.md" })).toEqual({ decision: "allow" });
    expect(agy("run_command", { CommandLine: "cat feedback/x.md", Cwd: repo })).toMatchObject({ decision: "allow" });
    expect(agy("grep_search", { SearchPath: repo, Query: F() })).toMatchObject({ decision: "allow" });
  });

  it("lets a mention pass, and every other command", () => {
    const s = dir + "/s";
    for (const c of [
      `git commit -m "reports go to ${F()}/ now"`, `cat > note.md <<'X'\nsee ${F()}/R-1.json\nX`, `ls ${s}`, `cat ${s}/*/a.json`, `find ${s} -name a.json`, "grep -r feedback .", "grep -r x *", `grep -r x ${s}/p*`, `ls ${s}/*`, "rg feedback", "git grep feedback", "git grep --no-index x", `diff ${s}/proj/a.json x`, "diff -r core test", "cat **/x", "if [ -d x ]; then ls; fi",
      "sed -n '/a/,/b/p' f", "python3 - <<'X'\n/** a */ x\nX", "node core/feedback.mjs --help", `cat > n.md <<'X'\n$(cat ${F()}/R-1.json)\nX`,
    ]) expect(reads("Bash", { command: c }), c).toBe(false);
  });
});
