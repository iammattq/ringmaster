// T245 (PM review v0.17.0): finding 7, the PM's guard refuses `ringmaster ask`, `withdraw` or `merge` chained with another
// command; the carried pipe-check miss, an apostrophe inside double quotes hid a piped ask; and (added after the review)
// a `git push` onto main or master in another project's repository is refused in every session.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { chainedGate, gatePipedToTail, pushesOtherMain } from "../core/tool-guard.mjs";
import { CORE, PM, dir, env, git, repo } from "./helpers/harness";

const hook = (command: string, extra: Record<string, string> = PM, cwd = repo) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", cwd, tool_input: { command } }), env: env(extra), encoding: "utf8" });
  return out ? JSON.parse(out).hookSpecificOutput : null;
};

describe("one ask, withdraw or merge per call (finding 7)", () => {
  const chained = [
    [`ringmaster withdraw D1 'stale' && ringmaster merge feature/x L-T1`, "withdraw"],
    [`cd /x; ringmaster ask "$(cat d.json)"`, "ask"],
    [`ringmaster merge feature/x D2 || echo failed`, "merge"],
    [`F=$(mktemp)\nringmaster ask "$(cat $F)"`, "ask"],
    [`node core/withdraw.mjs D1 why && ls`, "withdraw"],
  ];
  for (const [cmd, what] of chained) it(`refuses: ${cmd}`, () => expect(chainedGate(cmd)).toBe(what));
  const alone = [
    `ringmaster ask "$(cat d.json)"`,
    `ringmaster ask '{"q":"one; two && three"}'`,
    `ringmaster merge feature/x D2 2>&1`,
    `ringmaster status && git log -1`,
    `ringmaster merge --help; echo`,
    `ringmaster ask <<'EOF'\n{"a": 1}; echo\nEOF`,
  ];
  for (const cmd of alone) it(`lets through: ${cmd}`, () => expect(chainedGate(cmd)).toBe(""));

  it("the PM's hook denies it, naming one per call; a member's doesn't", () => {
    const out = hook(`ringmaster withdraw D1 'x' && ringmaster merge feature/x L1`);
    expect(out?.permissionDecision).toBe("deny");
    expect(out?.permissionDecisionReason).toMatch(/ringmaster withdraw and ringmaster merge must be the last command of its call, one per call/);
    expect(hook(`ringmaster withdraw D1 'x' && ringmaster merge feature/x L1`, {})).toBeNull();
  });
});

describe("the pipe check: an apostrophe inside double quotes", () => {
  it("doesn't hide a later piped ask", () => {
    expect(gatePipedToTail(`echo "it's"; out=$(ringmaster ask '{}' | tail -2)`)).toBe("tail");
    expect(gatePipedToTail(`x="don't"; y=$(ringmaster ask "$(cat d.json)" | tail)`)).toBe("tail");
    expect(gatePipedToTail(`echo "it's"; out=$(ringmaster looks add L1 | head -1)`)).toBe("head");
  });
  it("single-quoted text is still skipped", () => {
    expect(gatePipedToTail(`echo '$(ringmaster ask x | tail)'`)).toBe("");
    expect(gatePipedToTail(`echo "it's fine" | tail`)).toBe("");
  });
});

describe("git push onto another project's main (added after the review)", () => {
  function repos() {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const other = dir + "/levain";
    execFileSync("git", ["init", "-q", "-b", "main", other]);
    execFileSync("git", ["-C", other, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"]);
    const wt = dir + "/wt";
    git("worktree", "add", "-q", "-b", "feature/a", wt);
    return { other, wt };
  }

  it("refuses a push onto main or master there, by -C, by cd, or from its folder", () => {
    const { other } = repos();
    expect(pushesOtherMain(`git -C ${other} push origin feature/x:main`, repo, repo)).toBe(other);
    expect(pushesOtherMain(`git -C ../levain push origin +HEAD:refs/heads/master`, repo, repo)).toBe(other);
    expect(pushesOtherMain(`cd ${other} && git push origin main`, repo, repo)).toBe(other);
    expect(pushesOtherMain(`git push`, other, repo)).toBe(other);
    expect(pushesOtherMain(`git push -u origin`, other, repo)).toBe(other);
    expect(pushesOtherMain(`git push --all origin`, other, repo)).toBe(other);
  });

  it("refuses a push whose remote is that repository's folder or URL, and a cd in a subshell or by $HOME (review 1)", () => {
    const { other } = repos();
    const realOther = fs.realpathSync(other);
    expect(pushesOtherMain(`git push ../levain X:main`, repo, repo)).toBe(realOther);
    expect(pushesOtherMain(`git push ${other} HEAD:refs/heads/master`, repo, repo)).toBe(realOther);
    expect(pushesOtherMain(`git push file://${other} HEAD:main`, repo, repo)).toBe(realOther);
    expect(pushesOtherMain(`git push --repo=../levain HEAD:main`, repo, repo)).toBe(realOther);
    expect(pushesOtherMain(`git push git@github.com:someone/levain-ds HEAD:main`, repo, repo)).toBe("git@github.com:someone/levain-ds");
    expect(pushesOtherMain(`git push https://github.com/someone/levain-ds.git X:main`, repo, repo)).toBe("https://github.com/someone/levain-ds.git");
    // a named remote of the project that points at the other repository
    git("remote", "add", "levain", other);
    expect(pushesOtherMain(`git push levain HEAD:main`, repo, repo)).toBe(realOther);
    expect(pushesOtherMain(`(cd ${other} && git push origin main)`, repo, repo)).toBe(other);
    const home = process.env.HOME;
    process.env.HOME = dir;
    try {
      expect(pushesOtherMain(`cd "$HOME/levain" && git push origin main`, repo, repo)).toBe(other);
      expect(pushesOtherMain(`cd \${HOME}/levain; git push origin X:main`, repo, repo)).toBe(other);
    } finally { process.env.HOME = home; }
  });

  it("refuses a HEAD or @ refspec while that repository has main checked out (review 2)", () => {
    const { other } = repos();
    for (const cmd of [`git push origin HEAD`, `git push -u origin HEAD`, `git push origin @`, `git push origin +HEAD`]) expect(pushesOtherMain(cmd, other, repo), cmd).toBe(other);
    expect(pushesOtherMain(`git -C ../levain push origin HEAD`, repo, repo)).toBe(other);
    expect(pushesOtherMain(`(cd ../levain && git push origin HEAD)`, repo, repo)).toBe(other);
    // from the project's main, HEAD pushed to the other repository's folder lands on its main
    expect(pushesOtherMain(`git push ../levain HEAD`, repo, repo)).toBe(fs.realpathSync(other));
    // a branch checked out there: HEAD is that branch, let through; HEAD:main still refused
    execFileSync("git", ["-C", other, "checkout", "-q", "-b", "feature/y"]);
    expect(pushesOtherMain(`git push origin HEAD`, other, repo)).toBe("");
    expect(pushesOtherMain(`git push origin @`, other, repo)).toBe("");
    expect(pushesOtherMain(`git push origin HEAD:main`, other, repo)).toBe(other);
  });

  it("lets through a push to the project's own remote by URL or folder, and a push after a subshell's cd ends", () => {
    const { other } = repos();
    git("remote", "add", "origin", "git@github.com:someone/ringmaster.git");
    expect(pushesOtherMain(`git push https://github.com/someone/ringmaster HEAD:main`, repo, repo)).toBe("");
    expect(pushesOtherMain(`git push git@github.com:someone/ringmaster.git HEAD:main`, repo, repo)).toBe("");
    const bare = dir + "/own.git";
    execFileSync("git", ["init", "-q", "--bare", bare]);
    git("remote", "add", "backup", bare);
    expect(pushesOtherMain(`git push ${bare} HEAD:main`, repo, repo)).toBe("");
    expect(pushesOtherMain(`git push backup HEAD:main`, repo, repo)).toBe("");
    expect(pushesOtherMain(`(cd ${other} && git log -1) && git push origin HEAD:main`, repo, repo)).toBe("");
    expect(pushesOtherMain(`git push ../levain feature/x`, repo, repo)).toBe("");
  });

  it("publicRepo (T257): the project's public copy, in https and git@ forms, from any clone", () => {
    const { other } = repos();
    const pub = "https://github.com/iammattq/ringmaster";
    for (const url of [pub, pub + ".git", "git@github.com:iammattq/ringmaster.git", "ssh://git@github.com/iammattq/ringmaster"]) {
      expect(pushesOtherMain(`git push ${url} HEAD:main`, repo, repo, pub), url).toBe("");
    }
    // a clone whose origin is the public copy, pushed by -C
    const clone = dir + "/public-clone";
    execFileSync("git", ["init", "-q", "-b", "main", clone]);
    execFileSync("git", ["-C", clone, "remote", "add", "origin", "git@github.com:iammattq/ringmaster.git"]);
    expect(pushesOtherMain(`git -C ${clone} push origin HEAD:main`, repo, repo, pub)).toBe("");
    // another project's main is still refused with it set
    expect(pushesOtherMain(`git push https://github.com/iammattq/levain-ds HEAD:main`, repo, repo, pub)).toBe("https://github.com/iammattq/levain-ds");
    expect(pushesOtherMain(`git -C ${other} push origin HEAD:main`, repo, repo, pub)).toBe(other);
  });

  it("with no publicRepo, the public copy counts as another project's", () => {
    repos();
    const clone = dir + "/public-clone";
    execFileSync("git", ["init", "-q", "-b", "main", clone]);
    execFileSync("git", ["-C", clone, "remote", "add", "origin", "git@github.com:iammattq/ringmaster.git"]);
    expect(pushesOtherMain(`git push https://github.com/iammattq/ringmaster HEAD:main`, repo, repo, "")).toBe("https://github.com/iammattq/ringmaster");
    expect(pushesOtherMain(`git -C ${clone} push origin HEAD:main`, repo, repo, "")).toBe("git@github.com:iammattq/ringmaster.git");
  });

  it("lets through a branch push there, and any push in the project or its worktrees", () => {
    const { other, wt } = repos();
    expect(pushesOtherMain(`git -C ${other} push origin feature/x`, repo, repo)).toBe("");
    expect(pushesOtherMain(`git -C ${other} push origin main:feature/main-copy`, repo, repo)).toBe("");
    expect(pushesOtherMain(`git push origin main`, repo, repo)).toBe("");
    expect(pushesOtherMain(`git push origin HEAD:main`, wt, repo)).toBe("");
    expect(pushesOtherMain(`git -C ${other} log --oneline -1 main`, repo, repo)).toBe("");
  });

  it("the hook denies it in any session, naming that project's PM", () => {
    const { other } = repos();
    for (const extra of [PM, {}]) {
      const out = hook(`git -C ${other} push origin T201:main`, extra);
      expect(out?.permissionDecision).toBe("deny");
      expect(out?.permissionDecisionReason).toMatch(/send it to that project's PM/);
    }
    expect(fs.existsSync(other)).toBe(true);
  });
});
