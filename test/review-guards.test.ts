// Guards from the v0.5.0 PM review (T120, D-review050): findings 1, 3, 5 and 6, each tested both ways: what is now
// let through, and what is still refused or still raised.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORE, PM, ROOT, data, dir, env, guard, state, write } from "./helpers/harness";
import { releaseState, warningRun } from "../core/release.mjs";

/** The doorbell's /ask guard (doorbell/hooks/ask.ts bashWrites) on each command, run by node itself (it strips the
 *  types; vitest can't load the plugin's tsconfig): what it denies, or null. */
function bashWrites(commands: string[]): (string | null)[] {
  const js = `const m = await import(${JSON.stringify(ROOT + "/doorbell/hooks/ask.ts")}); process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map(c => m.bashWrites(c))))`;
  return JSON.parse(execFileSync("node", ["--input-type=module", "-e", js, JSON.stringify(commands)], { encoding: "utf8" }));
}

/** A transcript whose current turn starts with `prompt` and ends with a plain reply. */
function turn(prompt: string) {
  const f = path.join(dir, "turn.jsonl");
  const lines = [
    { message: { role: "user", content: prompt } },
    { message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "git status" } }] } },
    { message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } },
    { message: { role: "assistant", content: [{ type: "text", text: "eng3 is idle because T50 waits on the PC." }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  return f;
}
const ASK = "Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer.\n\nwhy is eng3 idle?";

describe("(1) the Stop guard on an /ask turn", () => {
  it("sends back no answers, queued cards, looks, board age, alarms or promises; the same state on a plain turn still does", () => {
    write(data("decisions-answers.json"), { D9: "no" });
    write(data("next.json"), [{ at: "t", text: "a", id: "T30" }]);
    write(data("decisions.json"), { decide: [], look: [{ id: "L1", what: "x" }], run: [] });
    write(data("team-status.json"), { updated: new Date(Date.now() - 40 * 60000).toISOString(), people: [], done: [] });
    write(data("watch.json"), { runs: [{ id: "W-eng1", title: "eng1 silent 20 min", what: "", commands: [] }] });
    const said = "From now on I check the PC first.";
    expect(guard({ transcript_path: turn(ASK), last_assistant_message: said, session_id: "s1" })).toBe("");
    const age = () => Date.now() - Date.parse(JSON.parse(fs.readFileSync(data("team-status.json"), "utf8")).updated);
    expect(age()).toBeGreaterThan(30 * 60_000);
    // the next plain turn: each comes up (the /ask turn left every latch as it was); the old board the harness
    // refreshes itself (T363)
    const why = guard({ transcript_path: turn("go on"), last_assistant_message: said, session_id: "s1" });
    for (const s of ['answered on the board: D9 "no"', "1 queued card is waiting with no reason: T30", "fail the gate", "eng1 silent 20 min", 'You wrote "From now on"'])
      expect(why, s).toContain(s);
    expect(age()).toBeLessThan(60_000);
  });
});

describe("(3) the tool guard reads the command being run, not text quoted inside it", () => {
  /** The tool guard's deny reason for a Bash call ("" if it goes ahead), as the PM (default) or a member ({}), the PC up. */
  const bash = (command: string, extra: Record<string, string> = PM) => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: "/x" }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };
  const SAFE = [
    // a brief written with a heredoc: its body names tests, vitest, a suite and a build
    "cat > /tmp/brief.md <<'EOF'\n# T200\nRun the touched tests; npx vitest run test/a.test.ts | tail, then pnpm test on the PC.\nNever pnpm build.\nEOF",
    "cat <<EOF > notes.md\nvitest; pnpm test && jest\nEOF\ngit status",
    "tee x.md <<-'END'\n\tnpx vitest\n\tEND",
    // looking for a run
    "echo 'pnpm test' | sudo grep bash", "echo 'pnpm test' | xargs grep -l x", "git commit -m 'pnpm test passes' -m \"see | bash -s\"", 'echo "pnpm test" | grep -E "a|bash b"', "echo 'pnpm test' | xargs -r grep bash", "ps aux | stdbuf -oL grep bash",
    "ps aux | grep vitest", "ps aux | grep -E 'vitest|jest' | grep -v grep", "ps -ef | grep \"npx vitest run\"", "pgrep -af vitest",
    // a node -e script with arrows (and words like test in it)
    `node -e "const q = JSON.parse(require('fs').readFileSync('x.json')); console.log(q.run.filter(r => r.id === 'test').length)"`,
    "node -e 'for (const l of [1, 2]) [l].map(x => x > 1 ? \"pnpm test\" : \"tsc\")'",
    // quoted text in a commit message or an echo; a comment
    `git commit -m "T200: the tests; npx vitest run passes"`, `echo "run pnpm test | npx jest on the PC"`, "ls # then npx vitest",
    // arithmetic is no heredoc: the lines after it are still read
    "echo $((1<<2))\ngit status", `echo "$((a << b))" | cat`, `echo "cd x; npx vitest run" | grep vitest`,
  ];
  const RUNS = [
    "npx vitest run", "pnpm test", "pnpm vitest run --maxWorkers=2 test/a.test.ts", "npx tsc --noEmit",
    // a real run beside quoted text, on another line, in a shell's script, in a substitution, in a heredoc a shell reads
    `echo "tests next" && pnpm test`, "cd board\nnpx vitest run", "bash -c 'cd board && npx vitest run'", "timeout 600 sh -c \"pnpm test\"",
    `eval "npx vitest run"`, `echo "$(pnpm test)"`, "echo \"`npx vitest run`\"", "bash <<'EOF'\ncd board\npnpm test\nEOF", "pnpm vitest run \\\n  test/a.test.ts",
    // review round 2: a shell reading its script from a pipe or a here-string; flags around -c; an unquoted substitution
    "cat <<'EOF' | bash\ncd board\nnpx vitest run\nEOF", `echo "cd x; npx vitest run" | bash`, "printf 'pnpm test' | sh -s", `echo 'cd x && pnpm test' | bash -`,
    `bash <<< "cd x; pnpm test"`, "sh <<< 'npx vitest run'", "echo pnpm test | bash",
    "bash --login -c 'pnpm test'", "bash -o pipefail -c 'cd x && npx vitest run'", "bash -c -- 'pnpm test'", "sh -e -o errexit -c \"npx vitest run\"",
    "echo $(pnpm test)", "x=`npx vitest run`",
    // review round 3: words and redirections after the shell, prefixes with flags, xargs; a quoted ) in a substitution
    'echo "pnpm test" | bash 2>&1', "echo 'pnpm test' | bash > log", 'echo "pnpm test" | bash -s -- x', "echo 'npx vitest run' | bash -s arg",
    'echo "pnpm test" | xargs sh -c', "echo 'pnpm test' | xargs -I{} sh -c {}", 'echo "pnpm test" | command bash', "echo 'pnpm test' | sudo -u x bash",
    'echo "pnpm test" | nice -n 5 bash', 'x=$(echo ")"; pnpm test)',
    // review round 4: |& and a | ending a line; a prefix flag's argument after a cluster or a long flag
    "echo 'pnpm test' |& bash", "echo 'pnpm test' |\nbash", "echo 'pnpm test' | sudo -Hu x bash", "echo 'pnpm test' | timeout --signal KILL 5 bash",
    // review round 5: an escaped quote hides no pipe; sudo's own argument flags
    "echo 'pnpm test' | grep -v x\\' | bash; echo '.'", "echo 'pnpm test' | sudo -p x bash",
    // review round 6: a no-argument flag clustered with one that takes a word, outside stdbuf
    "echo 'pnpm test' | env -iC /tmp bash", "echo 'pnpm test' | xargs -oI {} bash", "echo 'pnpm test' | xargs -oE END sh",
  ];
  it("lets the PM run commands whose quoted text or heredoc body says tests or vitest", () => {
    for (const c of SAFE) expect(bash(c), c).toBe("");
  });
  it("still refuses the PM a real test run or typecheck, however it is wrapped (D261)", () => {
    for (const c of RUNS) expect(bash(c), c).toContain("the member runs it on the PC and reports (D261)");
  }, 20_000); // ~55 synchronous node spawns of the guard, ~100 ms apiece, 5 s+ on a busy PC (T353)
  it("members: quoted text passes, a whole suite and a test run still go to the PC, a heavy run on the PC still goes", () => {
    for (const c of SAFE) expect(bash(c, {}), c).toBe("");
    for (const c of ["npx vitest run", "pnpm test", "bash -c 'cd board && npx vitest run'", `echo "$(pnpm test)"`, "cd x\npnpm build", "bash <<'EOF'\npnpm test\nEOF"])
      expect(bash(c, {}), c).toContain("on the laptop while the PC is up");
    expect(bash(`node -e "require('playwright').chromium.launch()"`, {})).toContain("No headless browsers");
    expect(bash("node - <<'EOF'\nrequire('puppeteer').launch()\nEOF", {})).toContain("No headless browsers");
    expect(bash("pnpm vitest run --maxWorkers=2 test/a.test.ts", {})).toContain("No test runs");
    for (const c of ["ringmaster heavy t --kind suite --on pc npx vitest run", "ringmaster heavy \"t 1\" --on pc pnpm test"])
      expect(bash(c, {}), c).toBe("");
  });
  it("leaves the PM's other refusals as they were: a team-status.json write", () => {
    expect(bash(`node -e "const f='private/team-status.json';fs.writeFileSync(f,'{}')"`)).toContain("ringmaster done");
    expect(bash("cat > private/team-status.json <<'EOF'\n{}\nEOF")).toContain("ringmaster done");
  });
});

describe("(3) the /ask guard reads redirections in the command, not in quoted text", () => {
  it("an arrow or > in a quoted script, an echo or a heredoc's body is no write", () => {
    const cmds = [
      `node -e "const a = [1, 2].filter(x => x > 1); console.log(a)"`, "node -e 'console.log([1].map(x => x))'", `echo "a > b"`,
      "grep -n '=>' core/*.mjs", "python3 - <<'EOF'\nprint(1 > 0)\nEOF", "jq '.runs | map(select(.n > 2))' x.json", "echo $((1 << 2))", `echo "ls; rm f" | grep rm`, "echo 'rm f' | xargs grep -l x", `echo "x" | grep -E "a|bash b"`,
    ];
    bashWrites(cmds).forEach((w, i) => expect(w, cmds[i]).toBeNull());
  });
  it("a real redirection or write is still caught, quoted or in a shell's script", () => {
    const cmds = [
      "echo x > f", `node -e "x => x" > out.txt`, "cat > f <<'EOF'\nhi\nEOF", "bash -c 'echo x > f'", `sh -c "rm -rf x"`,
      `echo "$(git commit -m x)"`, "bash <<'EOF'\ngit push\nEOF", `echo "ls; rm f" | sh`, "cat <<'EOF' | bash\nrm -rf x\nEOF", `bash <<< "git push"`,
      "bash --login -c 'rm x'", "bash -o pipefail -c 'git push'", "echo $((1<<2))\nrm x", "echo $(git push)", 'echo "rm f" | bash 2>&1', "echo 'git push' | bash -s -- x", 'echo "rm f" | xargs sh -c', "echo 'rm f' | sudo -u x bash", 'x=$(echo ")"; git push)', "echo 'rm f' |& bash", "echo 'rm f' |\nbash", "echo 'rm f' | sudo -Hu x bash", "echo 'rm f' | grep -v x\\' | bash; echo '.'", "echo 'rm f' | env -iC /tmp bash", "echo 'rm f' | xargs -oI {} bash", "ls\ngit commit -m x", "sed -i 's/a/b/' f", `git commit -m "x => y"`,
    ];
    bashWrites(cmds).forEach((w, i) => expect(w, cmds[i]).not.toBeNull());
  });
});

describe("(5) the older-harness notice", () => {
  it("shows once per session, whatever the doorbell's version; a new session is told again", () => {
    const rel = (v: string, body: string) => write(`${dir}/h/releases/${v}/doorbell/hooks/a.ts`, body);
    rel("aaaa", "one"); rel("bbbb", "two"); rel("cccc", "three"); rel("dddd", "four");
    fs.symlinkSync("releases/dddd", dir + "/h/current");
    write(state + "/doorbell.json", { version: "aaaa" });
    expect(guard({ session_id: "s1" })).toContain("older harness version (aaaa; current is dddd)");
    // the doorbell's version moves in the same session (v0.5.0 review: 01:54/02:01, 04:08/04:39): not again
    for (const v of ["bbbb", "cccc", "aaaa"]) {
      write(state + "/doorbell.json", { version: v });
      expect(guard({ session_id: "s1" }), v).toBe("");
    }
    expect(guard({ session_id: "s2" })).toContain("older harness version (aaaa; current is dddd)");
    expect(guard({ session_id: "s2" })).toBe("");
  });
});

describe("(6) Not now on the release warning", () => {
  const at = (count: number, tags: { tag: string }[] = []) => releaseState(Array.from({ length: count }, (_, i) => ({ text: `F ${i} (T${i})`, release: null })), tags, []);
  it("holds until the next multiple of 10 (T197)", () => {
    const d = { count: 11, latest: null };
    for (const n of [11, 12, 16, 17, 19]) expect(warningRun(at(n), d), String(n)).toBeNull();
    expect(warningRun(at(12), null)).not.toBeNull();
  });
  it("at 20 it is back, still dismissable; a new tag brings it back too", () => {
    const back = warningRun(at(20), { count: 11, latest: null });
    expect(back).not.toBeNull();
    expect(back!.dismiss).toBeUndefined();
    expect(warningRun(at(12, [{ tag: "v0.1.0" }]), { count: 12, latest: null })).toMatchObject({ title: "12 features and fixes since v0.1.0" });
  });
});
