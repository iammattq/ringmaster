// T364, T887: a line of the PM's whose form hides a refusal is refused with the calls to send instead, one per call, each
// of which passes as sent; nothing is rewritten. A chain whose one gate is its last command runs.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { fixInPlace, lineCommands } from "../core/tool-guard.mjs";
import { CORE, PM, env, repo } from "./helpers/harness";

const hook = (command: string, extra: Record<string, string> = PM) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", cwd: repo, tool_input: { command, description: "d" } }), env: env(extra), encoding: "utf8" });
  return out ? JSON.parse(out).hookSpecificOutput : null;
};

describe("lineCommands: a line's top-level commands as typed", () => {
  const texts = (s: string) => lineCommands(s).map((p: { start: number; end: number }) => s.slice(p.start, p.end).trim());
  it("splits at && || ; & and new lines, not inside quotes, $(…), ( … ) or a heredoc's body", () => {
    expect(texts(`cd /x && ringmaster ask "$(cat a; cat b)"; ls || echo 'a; b' & wait`)).toEqual([`cd /x`, `ringmaster ask "$(cat a; cat b)"`, `ls`, `echo 'a; b'`, `wait`]);
    expect(texts(`(cd /x; ls) && pwd`)).toEqual([`(cd /x; ls)`, `pwd`]);
    expect(texts(`cat > d.json <<'EOF'\n{"q":"a; b && c"}\nEOF\nringmaster ask "$(cat d.json)"`)).toEqual([`cat > d.json <<'EOF'\n{"q":"a; b && c"}\nEOF`, `ringmaster ask "$(cat d.json)"`]);
    expect(texts(`ringmaster ask x 2>&1 | tail -3 # done; ok`)).toEqual([`ringmaster ask x 2>&1 | tail -3 # done; ok`]);
  });
  it("gives each command's pipeline stages", () => {
    const s = `ringmaster ask "$(cat d | head)" 2>&1 |& tail -3`;
    expect(lineCommands(s)[0].stages.map(([a, b]: number[]) => s.slice(a, b).trim())).toEqual([`ringmaster ask "$(cat d | head)" 2>&1`, `tail -3`]);
  });
});

describe("a pipe into tail or head is refused with the command without it", () => {
  const cases: [string, string][] = [
    [`ringmaster ask "$(cat d.json)" 2>&1 | tail -3`, `ringmaster ask "$(cat d.json)" 2>&1`],
    [`ringmaster looks add '{"id":"L1"}' --capture x.png |& tail -n 2`, `ringmaster looks add '{"id":"L1"}' --capture x.png`],
    [`ringmaster ask '{"q":"a | tail; b"}' | head -3`, `ringmaster ask '{"q":"a | tail; b"}'`],
    [`node core/looks.mjs add '{}' | grep x | tail -1`, `node core/looks.mjs add '{}'`],
    // merge too: its exit was tail's the same way (T356: merge chained after a cd, into tail)
    [`cd /x && ringmaster merge feature/x D1 --feature 2>&1 | tail -20`, `cd /x && ringmaster merge feature/x D1 --feature 2>&1`],
    [`cat > /tmp/d.json <<'EOF'\n{"q":"x | tail; y"}\nEOF\nringmaster ask "$(cat /tmp/d.json)" 2>&1 | tail -2`, `cat > /tmp/d.json <<'EOF' &&\n{"q":"x | tail; y"}\nEOF\nringmaster ask "$(cat /tmp/d.json)" 2>&1`],
  ];
  for (const [sent, ran] of cases) it(`names the call for: ${sent.split("\n").at(-1)}`, () => {
    const f = fixInPlace(sent);
    expect(f.command).toBe(ran);
    expect(f.deny).toMatch(/exit code is (tail|head)'s/);
    expect(f.deny!.endsWith(`Send this call instead:\n\n${ran}`)).toBe(true);
    expect(fixInPlace(ran)).toEqual({});
  });
  it("leaves help into head, and other commands, alone", () => {
    expect(fixInPlace(`ringmaster ask --help 2>&1 | head -20`)).toEqual({});
    expect(fixInPlace(`ringmaster status | tail -3`)).toEqual({});
    expect(fixInPlace(`ls | tail -2`)).toEqual({});
    expect(fixInPlace(`echo 'ringmaster ask x | tail'`)).toEqual({});
  });
  it("refuses it inside a $(…) or backquote, or through tee, too", () => {
    expect(fixInPlace(`out=$(ringmaster ask '{"id":"D1"}' | tail -1)`).deny).toMatch(/exit code is tail's/);
    expect(fixInPlace("x=`ringmaster looks add l.json | head`; echo $x").deny).toMatch(/into head/);
    expect(fixInPlace(`ringmaster ask x | tee out.log | tail -2`).deny).toMatch(/Run it bare/);
  });
});

describe("a chain runs when its one gate is its last command", () => {
  const runs = [
    `cd /home/x/ringmaster && ringmaster ask "$(cat /tmp/d.json)"`,
    `cd ~/x && ringmaster merge fix/t325 D-T325m --member eng3`,
    `S=/tmp/s && ringmaster ask "$(cat $S/d.json)" --look "$(cat $S/l.json)" --capture x.png`,
    `f=/tmp/d.json && sed -i 's/a/b/' $f && ringmaster ask "$(cat $f)"`,
    // a heredoc is joined by an && on its first line (T624: its closing new line is no &&)
    `cat > /tmp/d.json <<'EOF' &&\n{"id":"D1","q":"one; two"}\nEOF\nringmaster ask "$(cat /tmp/d.json)"`,
    `F=$(mktemp) && ringmaster ask "$(cat $F)"`,
    `ringmaster next category T304 feature && ringmaster next hold T304 "waiting" && ringmaster ask "$(cat d.json)"`,
    `S=/tmp/s && cat > /tmp/s/m.txt <<'EOF' &&\nnotes; more\nEOF\nringmaster merge feature/x D1`,
    `echo "a | tail; b" && ringmaster ask "x; y | head"`,
    `(cd /x && ls) && ringmaster ask d`,
    `ringmaster ask <<'EOF'\n{"a": 1}; echo\nEOF`,
  ];
  for (const cmd of runs) it(`runs as sent: ${cmd.split("\n")[0]}`, () => expect(fixInPlace(cmd)).toEqual({}));
});

describe("what stays refused names the calls to send", () => {
  it("a command after the gate: the gate's call, then the rest", () => {
    const f = fixInPlace(`ringmaster withdraw R-macq 'superseded' && ringmaster next hold T274 "waiting on D-T274air"`);
    expect(f.deny).toMatch(/ringmaster withdraw must be the last command of its call/);
    expect(f.deny).toContain(`Call 1:\nringmaster withdraw R-macq 'superseded'\n\nCall 2:\nringmaster next hold T274 "waiting on D-T274air"`);
    expect(fixInPlace(`ringmaster merge feature/x D2 || echo failed`).deny).toContain(`Call 1:\nringmaster merge feature/x D2\n\nCall 2:\necho failed`);
  });
  it("two gates: one call each, a later call keeping the line's cd and variables", () => {
    const f = fixInPlace(`cd /x; S=/tmp/s; ringmaster withdraw L1 'reposting' && cat > /tmp/s/d.json <<'EOF'\n{"id":"D1"}\nEOF\nringmaster ask "$(cat $S/d.json)" 2>&1 | tail -1 && ringmaster looks add "$(cat $S/l.json)"`);
    expect(f.deny).toMatch(/ringmaster withdraw and ringmaster ask must be the last command/);
    expect(f.deny).toMatch(/auto mode denies a chained withdraw and merge/);
    expect(f.deny).toContain(`Call 1:\ncd /x && S=/tmp/s && ringmaster withdraw L1 'reposting'\n\n`);
    // the tail is cut off here too; `looks add` after the ask is a call of its own
    expect(f.deny).toContain(`Call 2:\ncd /x && S=/tmp/s && cat > /tmp/s/d.json <<'EOF' &&\n{"id":"D1"}\nEOF\nringmaster ask "$(cat $S/d.json)" 2>&1\n\n`);
    expect(f.deny).toContain(`Call 3:\ncd /x && S=/tmp/s && ringmaster looks add "$(cat $S/l.json)"`);
    expect(fixInPlace(`ringmaster withdraw D1 'stale' && ringmaster merge feature/x L-T1`).deny).toContain(`Call 1:\nringmaster withdraw D1 'stale'\n\nCall 2:\nringmaster merge feature/x L-T1`);
  });
  it("each call it names passes the guard as sent", () => {
    const f = fixInPlace(`cd /x; S=/tmp/s; ringmaster withdraw L1 'x' && ringmaster ask "$(cat $S/d.json)" | tail -1; ringmaster status`);
    const calls = f.deny!.split(/\n\nCall \d+:\n/).slice(1);
    expect(calls).toHaveLength(3);
    for (const c of calls) expect(fixInPlace(c)).toEqual({});
  });
  it("before a merge or withdraw: only setup, joined by &&", () => {
    // ; instead of &&: a failed cd still merges, from the wrong tree
    expect(fixInPlace(`cd /x; ringmaster merge feature/x D1`).deny).toMatch(/Before ringmaster merge, only a cd, variables or a heredoc written to a file, each joined by &&[^]*this call instead:\n\ncd \/x && ringmaster merge feature\/x D1$/);
    expect(fixInPlace(`cd /x || ringmaster merge feature/x D1`).deny).toMatch(/\n\ncd \/x && ringmaster merge feature\/x D1$/);
    expect(fixInPlace(`cd /x; ringmaster merge feature/x D1 2>&1 | tail -3`).deny).toMatch(/\n\ncd \/x && ringmaster merge feature\/x D1 2>&1$/);
    expect(fixInPlace(`cd /x\nS=/s\nringmaster withdraw D1 x`).deny).toMatch(/\n\ncd \/x && S=\/s && ringmaster withdraw D1 x$/);
    expect(fixInPlace(`cd /x && S=/s && ringmaster withdraw D1 x`)).toEqual({});
  });
  it("a state change before a merge or withdraw goes in a call of its own, even joined by &&", () => {
    expect(fixInPlace(`ringmaster next done T1; ringmaster merge feature/x D1`).deny).toContain(`Call 1:\nringmaster next done T1\n\nCall 2:\nringmaster merge feature/x D1`);
    const f = fixInPlace(`git checkout main && cd /x && ringmaster withdraw D1 'stale'`);
    expect(f.deny).toContain(`Call 1:\ngit checkout main && cd /x\n\nCall 2:\ncd /x && ringmaster withdraw D1 'stale'`);
  });
  it("everything before an ask is joined by &&: a failed cd posts it on the wrong board", () => {
    expect(fixInPlace(`git push origin fix/x; ringmaster ask d`).deny).toMatch(/Join each command before ringmaster ask to the next with &&[^]*\n\ngit push origin fix\/x && ringmaster ask d$/);
    expect(fixInPlace(`ringmaster next done T1\nringmaster ask d`).deny).toMatch(/\n\nringmaster next done T1 && ringmaster ask d$/);
    // T925: the answer is a call of its own
    expect(fixInPlace(`ringmaster answer D1\nringmaster ask d`).deny).toContain(`Call 1:\nringmaster answer D1\n\nCall 2:\nringmaster ask d`);
    expect(fixInPlace(`cd /x; S=/s; ringmaster ask d`).command).toBe(`cd /x && S=/s && ringmaster ask d`);
    expect(fixInPlace(`cd /x || ringmaster ask d`).deny).toMatch(/\n\ncd \/x && ringmaster ask d$/);
    expect(fixInPlace(`cd /x && S=/s && ringmaster ask d`)).toEqual({});
    expect(fixInPlace(`git push origin fix/x && ringmaster ask d`)).toEqual({});
  });
  it("| and ; inside double quotes don't split the line", () => {
    expect(fixInPlace(`echo "x; ringmaster merge f D1" && ringmaster ask d`)).toEqual({});
    expect(fixInPlace(`ringmaster ask "{\\"q\\":\\"a | tail -3; b\\"}"`)).toEqual({});
    expect(fixInPlace(`ringmaster ask "a; b" | tail -1`).command).toBe(`ringmaster ask "a; b"`);
    expect(fixInPlace(`cd /x && echo "a; b" && ringmaster merge feature/x D1`).deny).toMatch(/Call 1:\ncd \/x && echo "a; b"\n\nCall 2:\ncd \/x && ringmaster merge feature\/x D1$/);
  });
  it("a gate inside a { …; } group or an if, for or while body is refused with its own call", () => {
    for (const c of [`{ cd /x; ringmaster merge feature/x D1; }`, `if true; then ringmaster ask d; fi`, `for i in 1 2; do ringmaster withdraw D$i x; done`, `while read l; do ringmaster ask "$l"; done < a.txt`])
      expect(fixInPlace(c).deny).toMatch(/in a call without a \{ …; \} group or an if, for, while or case body/);
    // the line is split at the loop's ; too, so a loop anywhere in the line refuses it: conservative
    expect(fixInPlace(`for f in a b; do echo $f; done && ringmaster ask d`).deny).toMatch(/in a call without/);
  });
  it("a subshell holding a gate is refused as a chain inside a script", () => {
    expect(fixInPlace(`(cd /x; ringmaster merge feature/x D1)`).deny).toMatch(/inside a script/);
    expect(fixInPlace(`(cd /x && ringmaster ask d) 2>&1 | tail -2`).deny).toBeDefined();
    expect(fixInPlace(`(ringmaster ask d)`)).toEqual({});
  });
  it("a gate in the background, or inside a script, is refused as before", () => {
    expect(fixInPlace(`ringmaster merge feature/x D1 &`).deny).toMatch(/in the foreground/);
    expect(fixInPlace(`bash -c "ringmaster ask x; ls"`).deny).toMatch(/inside a script/);
  });
});

describe("the hook", () => {
  it("refuses a piped gate with the call to send, and rewrites nothing", () => {
    const out = hook(`cd /x && ringmaster ask '{"id":"D1"}' 2>&1 | tail -3`);
    expect(out.permissionDecision).toBe("deny");
    expect(out.updatedInput).toBeUndefined();
    expect(out.permissionDecisionReason).toContain(`Send this call instead:\n\ncd /x && ringmaster ask '{"id":"D1"}' 2>&1`);
  });
  it("denies a chain it can't run, with the calls; a member's line is left alone", () => {
    const out = hook(`ringmaster withdraw D1 'x' && ringmaster merge feature/x L1`);
    expect(out.permissionDecision).toBe("deny");
    expect(out.permissionDecisionReason).toMatch(/Call 2:\nringmaster merge feature\/x L1$/);
    expect(hook(`ringmaster withdraw D1 'x' && ringmaster merge feature/x L1`, {})).toBeNull();
    expect(hook(`ringmaster ask '{"id":"D1"}' | tail -3`, {})).toBeNull();
  });
  it("lets a plain chain ending in the gate through untouched", () => expect(hook(`cd /x && ringmaster ask "$(cat d.json)"`)).toBeNull());
});
