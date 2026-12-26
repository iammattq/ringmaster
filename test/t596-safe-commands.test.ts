// T596 (D-effqH, T565, T586): the checks stop refusing safe commands. A reviewer's Bash is no longer read by its text:
// its repo's HEAD, branch and git status are recorded at its first command and compared at its SubagentStop, and a
// difference goes to the PM's inbox. The cards check lets copies out and brief text through; the laptop's browser check
// skips heredoc bodies and files a command only edits or checks; the gate chain joins a leading scratchpad or report
// write to ask, merge or withdraw; ask's word check names a word to say instead.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, dir, repo, state, env, PM, data } from "./helpers/harness";
import { writesCards, laptopRefusal, fixInPlace, scratchWrite, reviewerChanges, noteReviewerStart, REVIEWER_INBOX } from "../core/tool-guard.mjs";
import { inboxOf, REVIEWER_INBOX as METRICS_REVIEWER_INBOX } from "../core/metrics.mjs";

/** Runs the tool guard as a hook; returns the deny reason, or "" if the call goes ahead. A member's session unless `extra`. */
const hook = (input: Record<string, unknown>, extra: Record<string, string> = {}) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify(input), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const inbox = () => { try { return fs.readFileSync(data("inbox/reviewer.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

describe("T596 (1): the reviewer's repo, compared at its start and stop", () => {
  let work: string;
  const g = (...a: string[]) => execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" });
  beforeEach(() => {
    work = dir + "/work";
    fs.mkdirSync(work, { recursive: true });
    g("init", "-q", "-b", "main");
    fs.writeFileSync(work + "/a.txt", "a\n");
    fs.writeFileSync(work + "/b.txt", "b\n");
    g("add", "."); g("commit", "-qm", "one");
    g("branch", "other");
  });
  const rb = (command: string, agent_id = "ag1") => hook({ hook_event_name: "PreToolUse", tool_name: "Bash", agent_type: "reviewer", agent_id, tool_input: { command }, cwd: work });
  const stop = (agent_type = "reviewer", agent_id = "ag1", extra: Record<string, string> = {}) => hook({ hook_event_name: "SubagentStop", agent_type, agent_id, cwd: work }, extra);

  it("lets a reviewer's reads through, those the text check refused included", () => {
    for (const c of [
      `grep -n "a > b" core/tool-guard.mjs`,
      `echo "HEAD > main"`,
      "git merge-base main HEAD",
      "git merge-tree --write-tree main other",
      `node -e "console.log(require('fs').readFileSync('a.txt','utf8'))"`,
      `python3 -c "print(open('a.txt').read())"`,
      `grep -rn "git commit\\|rm -rf\\|mv \\|> /dev" core/`,
      "mkdir -p /tmp/t596-review && ls /tmp/t596-review",
      "git diff main..HEAD", "cat a.txt | grep a",
    ]) expect(rb(c), c).toBe("");
    // reads change nothing: nothing for the PM at the stop
    stop();
    expect(inbox()).toEqual([]);
    expect(fs.readdirSync(state + "/reviewer-state")).toEqual([]);
  });

  const changes: [string, () => void, RegExp][] = [
    ["git commit", () => { fs.writeFileSync(work + "/a.txt", "changed\n"); g("commit", "-qam", "two"); }, /HEAD [0-9a-f]{10} → [0-9a-f]{10}/],
    ["git checkout <branch>", () => g("checkout", "-q", "other"), /branch main → other/],
    ["rm of a repo file", () => fs.rmSync(work + "/b.txt"), /git status gained "D b\.txt"/],
    ["a redirect onto a repo file", () => fs.writeFileSync(work + "/a.txt", "over\n"), /git status gained "M a\.txt"/],
  ];
  for (const [what, act, said] of changes) {
    it(`reports ${what} during a review to the PM's inbox at the stop, as a change while it ran`, () => {
      expect(rb("git status")).toBe("");
      act();
      expect(rb("git log -1")).toBe(""); // a later call keeps the first record
      stop();
      const lines = inbox();
      expect(lines).toHaveLength(1);
      // a progress line: shown in the PM's check-in, never an open ask that holds its stop (review 1)
      expect(lines[0].kind).toBe("progress");
      expect(lines[0].text).toMatch(said);
      expect(lines[0].text).toContain("the repo changed while");
      expect(lines[0].text).toContain("agent ag1");
      expect(lines[0].text).not.toMatch(/reviewer (wrote|changed)/);
      // the record is used once
      stop();
      expect(inbox()).toHaveLength(1);
    });
  }

  it("reports a branch moved elsewhere: a commit in another worktree, a git branch -f from main (review 1)", () => {
    g("worktree", "add", "-q", dir + "/wt", "-b", "fix/t9");
    expect(rb("git status")).toBe("");
    fs.writeFileSync(dir + "/wt/a.txt", "wt\n");
    execFileSync("git", ["-C", dir + "/wt", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "wt"]);
    g("branch", "-f", "other", "fix/t9");
    stop();
    const [line] = inbox();
    expect(line.text).toMatch(/branches moved: .*fix\/t9 [0-9a-f]{10} → [0-9a-f]{10}/);
    expect(line.text).toMatch(/other [0-9a-f]{10} → [0-9a-f]{10}/);
    expect(line.text).not.toContain("HEAD ");
  });

  it("the reviewer inbox file is left out of inboxOf, as bench.jsonl is (review 1)", () => {
    expect(REVIEWER_INBOX).toBe(METRICS_REVIEWER_INBOX);
    fs.mkdirSync(data("inbox"), { recursive: true });
    fs.writeFileSync(data("inbox/reviewer.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "progress", text: "x" }) + "\n");
    fs.writeFileSync(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "question", text: "y" }) + "\n");
    expect(inboxOf(data("inbox")).map((l: { who: string }) => l.who)).toEqual(["eng1"]);
  });

  it("a status line that went away counts too, and an untouched line doesn't", () => {
    fs.writeFileSync(work + "/b.txt", "dirty\n");
    fs.writeFileSync(work + "/c.txt", "new\n");
    expect(noteReviewerStart({ agent_type: "reviewer", agent_id: "x", cwd: work }, dir + "/rs")).toBe(true);
    g("checkout", "--", "b.txt");
    const found = reviewerChanges({ agent_type: "reviewer", agent_id: "x" }, dir + "/rs");
    expect(found).toMatchObject({ repo: fs.realpathSync(work) });
    expect((found as { changes: string[] }).changes).toEqual(['git status lost "M b.txt"']);
    // no record: nothing to compare
    expect(reviewerChanges({ agent_type: "reviewer", agent_id: "x" }, dir + "/rs")).toBeNull();
  });

  it("a team session's SubagentStop for another sub-agent, or a reviewer that ran no Bash, writes nothing", () => {
    // another agent's Bash makes no record, and its stop reads none
    hook({ hook_event_name: "PreToolUse", tool_name: "Bash", agent_type: "Explore", agent_id: "e1", tool_input: { command: "git status" }, cwd: work });
    g("checkout", "-q", "other");
    stop("Explore", "e1");
    stop("general-purpose", "e2");
    stop("reviewer", "never-ran");
    expect(inbox()).toEqual([]);
    expect(fs.existsSync(state + "/reviewer-state")).toBe(false);
  });

  it("the PM's reviewer is compared too, its line naming the PM's own reviewer", () => {
    expect(hook({ hook_event_name: "PreToolUse", tool_name: "Bash", agent_type: "reviewer", agent_id: "p1", tool_input: { command: "git diff" }, cwd: work }, PM)).toBe("");
    g("checkout", "-q", "other");
    hook({ hook_event_name: "SubagentStop", agent_type: "reviewer", agent_id: "p1", cwd: work }, PM);
    expect(inbox().map(l => l.text)).toEqual([expect.stringContaining("while your reviewer ran")]);
  });

  it("team sessions send SubagentStop to the tool guard", () => {
    // reads: core/settings
    const s = JSON.parse(fs.readFileSync(CORE + "/settings/team-settings.json", "utf8"));
    expect(JSON.stringify(s.hooks.SubagentStop)).toContain("tool-guard.mjs");
  });
});

describe("T596 (2): the cards check lets copies out and brief text through", () => {
  const D = "/home/u/proj/private";
  it("passes a copy taken out and a heredoc brief line that ends in > next.json", () => {
    for (const c of [
      "cp private/next.json /tmp/next.json",
      `cp ${D}/taken.json /tmp/claude-1000/x/scratchpad/taken.json`,
      "git show HEAD:private/next.json > /tmp/old-next.json",
      "cat > private/tasks/T9.md <<'EOF'\nThe PM ran jq . x > next.json\nEOF",
    ]) expect(writesCards(c, D), c).toBe("");
  });
  it("still refuses writes onto them", () => {
    for (const c of [
      "cp /tmp/n.json private/next.json",
      "jq . x > private/next.json",
      "git show HEAD:private/next.json > private/next.json",
      "cat > private/next.json <<'EOF'\n[]\nEOF",
      "python3 - <<'E'\nopen(\"private/next.json\",\"w\").write(\"[]\")\nE",
      // only /tmp counts as out: another project's board, or a folder under this one, is still cards
      "jq . x > /home/u/other/private/next.json",
      `jq . x > ${D}/sub/next.json`,
    ]) expect(writesCards(c, D), c).toBe("next.json");
    expect(writesCards("jq . x > /tmp/next.json", ""), "no data folder known").toBe("next.json");
    // review 1: mv onto the cards (a /tmp target is cp's and a redirect's only), a heredoc piped into a shell, a .. target,
    // a variable set twice
    for (const c of [
      "mv /tmp/n.json private/next.json",
      "cat <<'EOF' | bash\njq . x > private/next.json\nEOF",
      `cp /tmp/n.json /tmp/..${D}/next.json`,
      "S=private; cp /tmp/n.json $S/next.json; S=/tmp/s",
    ]) expect(writesCards(c, D), c).toBe("next.json");
    // send-back 2: a target is one whole token under /tmp in [A-Za-z0-9_./-] (no variable, ~, quote, brace, bracket or
    // glob read), and any mv naming the cards or moving out of the data folder
    for (const c of [
      `cp private/next.json /tmp/{.,.}.${D}/next.json`,
      `cp x /tmp/"..${D}/next.json"`,
      `cp x /tmp/"..${D}/"next.json`,
      `git show main:next.json > "/tmp/..${D}/"next.json`,
      `cp x /tmp/.[.]${D}/next.json`,
      "S=/tmp/s; cp private/next.json $S/next.json",
      "cp x ~/next.json",
      "mv private/next.json /tmp/",
      "mv /tmp/next.json /tmp/old.json",
      "mv private/* /tmp/x",
      `mv ${D} /tmp/x`,
    ]) expect(writesCards(c, D), c).toBe("next.json");
    expect(writesCards("mv private/taken.json /tmp/", D)).toBe("taken.json");
    // send-back 3: a cp naming the cards ends in its /tmp target (no -t, no data folder as a directory)
    for (const c of ["cp -t private /tmp/next.json", "cp --target-directory=private /tmp/next.json", "cp /tmp/next.json private/", "cp -t private /tmp/next.json 2>&1"])
      expect(writesCards(c, D), c).toBe("next.json");
    expect(writesCards("cp private/next.json /tmp/s/n.json 2>/dev/null", D)).toBe("");
    // round 4 (D-T596round): quoted text that says cp and the file is only a mention
    for (const c of [`git commit -m "fix cp of next.json handling"`, `echo "cp next.json"`, `rg 'cp next.json'`])
      expect(writesCards(c, D), c).toBe("");
    for (const c of ["cd /x && cp -t private /tmp/next.json", "(cp /tmp/next.json private/)", "sudo cp -t private /tmp/taken.json"])
      expect(writesCards(c, D), c).toBeTruthy();
  });
});

describe("T596 (3): the laptop's browser check skips heredoc bodies and files only edited or checked", () => {
  const PW = "play" + "wright";
  const kind = (c: string) => laptopRefusal(c, "/x", {}, false, true)?.kind ?? "";
  it("passes a capture script written with cat, a syntax check, and an e2e file another script edits", () => {
    for (const c of [
      `cat > /tmp/cap.mjs <<'EOF'\nimport { chromium } from "${PW}";\nEOF`,
      "node --check board/e2e/t1.mjs",
      "node tools/fix.mjs board/e2e/t1.mjs",
      "sh -n board/e2e/t566-pc.sh",
    ]) expect(kind(c), c).toBe("");
  });
  it("still refuses a browser script run on the laptop", () => {
    for (const c of [
      "node board/e2e/t1.mjs",
      `node - <<'EOF'\nconst { chromium } = require("${PW}")\nEOF`,
      "sh board/e2e/t566-pc.sh",
      `node -e 'require("${PW}")'`,
      // review 1: a flag cluster ending in o takes the option's name
      "sh -euo pipefail board/e2e/t566-pc.sh",
      "bash -o pipefail board/e2e/t566-pc.sh",
    ]) expect(kind(c), c).toBe("browser");
  });
});

describe("T596 (4): a scratchpad or report write before a gate stays in its call, joined by &&", () => {
  const S = "/tmp/claude-1000/-home-mq-Projects-ringmaster/x/scratchpad";
  it("names the call with a leading scratchpad or report write joined to merge, withdraw and ask with &&", () => {
    const cases: [string, string][] = [
      ["printf '# T9 review\\n' > private/tasks/reports/T9-review.md; ringmaster merge fix/t9-x",
        "printf '# T9 review\\n' > private/tasks/reports/T9-review.md && ringmaster merge fix/t9-x"],
      [`cd /tmp; cat > ${S}/a.json <<'EOF'\n{"id":"D-x2"}\nEOF\nringmaster withdraw D-x "why"`,
        `cd /tmp && cat > ${S}/a.json <<'EOF' &&\n{"id":"D-x2"}\nEOF\nringmaster withdraw D-x "why"`],
      [`echo '{"id":"D-z2"}' > ${S}/z2.json; ringmaster ask "$(cat ${S}/z2.json)"`,
        `echo '{"id":"D-z2"}' > ${S}/z2.json && ringmaster ask "$(cat ${S}/z2.json)"`],
    ];
    for (const [sent, ran] of cases) {
      const r = fixInPlace(sent) as { command?: string; deny?: string };
      expect(r.command, sent).toBe(ran);
      expect(r.deny).toContain("Send this call instead:\n\n" + ran);
    }
  });
  it("still refuses a write elsewhere, code that starts programs, and a command after the gate", () => {
    for (const c of [
      "printf x > core/a.mjs; ringmaster merge fix/t9-x",
      "rm -rf private/x && ringmaster withdraw D-x \"why\"",
      `python3 - <<'EOF'\nimport subprocess\nsubprocess.run(["git","push"])\nopen("/tmp/a","w")\nEOF\nringmaster merge fix/t9-x`,
      `cat > ${S}/a.json <<'EOF'\n{}\nEOF\nringmaster withdraw D-x "why" && ringmaster say T9 "done"`,
      `git push; ringmaster ask "$(cat ${S}/a.json)"`,
      `python3 tools/edit.py ${S}/a.json; ringmaster withdraw D-x "why"`,
      // a || runs the next only when one fails; a & sends one to the background
      `printf x > ${S}/a || ringmaster withdraw D-x "why"`,
      `printf x > ${S}/a & ringmaster withdraw D-x "why"`,
      // review 1: sed, python and node are no scratch writes at all; process substitution; a variable set twice
      `sed -i 'e git push --force' /tmp/x; ringmaster merge fix/x`,
      `sed -i '1w /etc/y' /tmp/x; ringmaster merge fix/x`,
      `sed -i s/a/b/ ${S}/a.json; ringmaster merge fix/x`,
      `cat <(git push --force) > /tmp/a; ringmaster merge fix/x`,
      `printf x >(git push) > /tmp/a; ringmaster merge fix/x`,
      `python3 -c 'import shutil; shutil.rmtree("core")' /tmp/a; ringmaster withdraw D-x "why"`,
      `python3 -c 'open("Makefile","w")' /tmp/a; ringmaster withdraw D-x "why"`,
      `python3 -c 'import os; os.execvp("git", ["git","push"])' /tmp/a; ringmaster withdraw D-x "why"`,
      `F=${S}/a.json && python3 - "$F" <<'EOF'\nimport json,sys\nopen(sys.argv[1],"w").write("x")\nEOF\nringmaster withdraw D-x "why"`,
      `S=${S}; node -e 'require("fs").writeFileSync(process.argv[1],"x")' $S/b.json; ringmaster withdraw D-y "why"`,
      `jq '.id="D-z2"' ${S}/z.json > ${S}/z2.json; ringmaster withdraw D-z "why"`,
      `S=core; printf x > $S/a.mjs; S=/tmp/s; ringmaster merge fix/x`,
      `S=/tmp/s; S=core; printf x > $S/a.mjs; ringmaster merge fix/x`,
      // send-back 2: a target is typed out in full, in [A-Za-z0-9_./-] (no variable, quote, brace, bracket or glob); a
      // token with a < or > that isn't a redirect; a head ending in a backslash; a heredoc's quoting read from its operator
      `S=${S}; cat > $S/a.json <<'EOF'\n{"id":"D-x2"}\nEOF\nringmaster withdraw D-x "why"`,
      `echo a>core/x.mjs > /tmp/y; ringmaster merge fix/x`,
      `echo a {fd}>core/x > /tmp/y; ringmaster merge fix/x`,
      `echo x > /tmp/"../home/u/proj/core/e.mjs"; ringmaster merge fix/x`,
      `tee /tmp/{.,.}./home/u/proj/core/e.mjs; ringmaster merge fix/x`,
      `echo x > /tmp/.[.]/home/u/proj/core/e.mjs; ringmaster merge fix/x`,
      `cat <<'EOF' > /tmp/a \\\n> core/e.mjs\nEOF\nringmaster merge fix/x`,
      `cat <<EOF > /tmp/a '<<"'\n$(git push --force)\nEOF\nringmaster merge fix/x`,
      // send-back 3: T364's heredoc route reads scratchWrite too (another file, a $( body, a trailing backslash); printf -v
      `cat > core/e.mjs <<'EOF'\nx\nEOF\nringmaster merge fix/x`,
      `cat > /tmp/e.md <<EOF\n$(git push --force)\nEOF\nringmaster merge fix/x`,
      `cat > /tmp/a <<'EOF' \\\n> core/e.mjs\nEOF\nringmaster merge fix/x`,
      `printf -v PATH /tmp/bin > /tmp/a; ringmaster merge fix/x`,
      `printf -v BASH_ENV /tmp/evil.sh > /tmp/a && ringmaster merge fix/x`,
    ]) expect((fixInPlace(c) as { deny?: string }).deny, c).toBeTruthy();
  });
  it("runs a quoted heredoc into /tmp before a gate as sent (send-back 3), joined by && on its first line (T624)", () => {
    expect(fixInPlace(`cat > ${S}/r.md <<'EOF' &&\nThe review; $(not run)\nEOF\nringmaster merge fix/x`)).toEqual({});
  });
  it("scratchWrite: writes only into /tmp or tasks/reports/", () => {
    for (const c of [`cat > ${S}/a <<'EOF'\nx\nEOF`, "echo x >> /tmp/a", "tee /tmp/a /tmp/b", "printf x > tasks/reports/T9.md", "printf x > private/tasks/reports/T9.md",
      "cat <<EOF > /tmp/a.md\nhello\nEOF", "cat << 'EOF' > /tmp/a\n$(x)\nEOF", "echo x 2>&1 > /tmp/a", "tee -a /tmp/a"])
      expect(scratchWrite(c), c).toBe(true);
    for (const c of ["echo x > core/a.mjs", "tee core/a.mjs", "sed -i s/a/b/ core/a.mjs", "echo x > /tmp/../home/a", "cat > $(pwd)/a <<'EOF'\nx\nEOF", `node -e 'require("fs").writeFileSync("core/a.mjs","x")'`,
      // the self-review's: perl, sed's w flag, a relative write beside a /tmp read, a report folder elsewhere, a $(…) a heredoc expands
      `perl -i -pe 's/a/b/' /tmp/x`, `sed -i 's/a/b/w /etc/y' /tmp/x`, `python3 -c 'open("next.json","w").write(open("/tmp/x").read())'`,
      "printf x > /etc/tasks/reports/x", "cat > /tmp/a <<EOF\n$(rm -rf ~)\nEOF",
      // review 1: sed and jq at all, process substitution, a variable not set before it
      `sed -i s/a/b/ ${S}/a.json`, "jq . x > /tmp/a", "cat <(git push) > /tmp/a", "echo x >(git push) > /tmp/a", "printf x > $S/a",
      // send-back 2
      "echo a>core/x.mjs > /tmp/y", "echo a {fd}>core/x > /tmp/y", `cat <<'EOF' > /tmp/"../core/e.mjs"\nx\nEOF`,
      "tee /tmp/{.,.}./core/e.mjs", "echo x > /tmp/.[.]/core/e.mjs", "cat <<'EOF' > /tmp/a \\\n> core/e.mjs\nEOF",
      `cat <<EOF > /tmp/a '<<"'\n$(git push --force)\nEOF`, "echo x > ~/a", "echo x > /tmp/a*", "echo x > '/tmp/a'",
      // send-back 3
      "printf -v PATH /tmp/bin > /tmp/a", "printf -vBASH_ENV x > /tmp/a"])
      expect(scratchWrite(c), c).toBe(false);
  });
});

describe("T596 (5): ask's word check names a word to say instead", () => {
  const ask = (item: object) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify(item)], { env: env(PM), encoding: "utf8", cwd: repo });
  const D = (extra: Record<string, unknown> = {}) => ({ id: "D9", title: "Queue the fixes?", q: "Three small fixes from the review.", rec: "A: one small task", options: ["A", "B"], newBecause: "new review", ...extra });
  it("refuses an internal word, naming its replacement", () => {
    const r = ask(D({ title: "Pick the tier", rec: "A: skip the doorbell" }));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain(`for "tier", say "size"`);
    expect(r.stderr).toContain(`for "doorbell", say "the notice that wakes me"`);
    expect(JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")).decide).toEqual([]);
  });
  it("passes the replacement words", () => {
    const r = ask(D({ title: "Pick the size", rec: "A: skip the notice that wakes me" }));
    expect(r.stderr).not.toContain("the team's own");
    expect(r.status).toBe(0);
  });
});
