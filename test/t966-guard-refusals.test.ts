// T966 (D-rev071, PM review v0.71.0 E): the PM's refused tool calls are counted, and a brief that names the board's page
// key isn't taken as a command that sends it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { BOARD_KEY, takesBoardKey } from "../core/tool-guard.mjs";
import { CORE, PM, data, env, repo } from "./helpers/harness";

const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const URL = "http://localhost:4777/api/action";
const CURL = `curl -H "x-board-key: k" -d @b.json ${URL}`;
const run = (command: string, extra: Record<string, string>, input: Record<string, unknown> = {}) => {
  const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo, ...input }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return r.stdout ? (JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason as string) : "";
};

describe("T966: a PM's refusal is counted with its rule", () => {
  it("from a marked hook, and from an unmarked one (a PM started before v0.66.0) by Claude Code's tool_use_id", () => {
    expect(run(CURL, PM)).toBe(BOARD_KEY);
    expect(events()).toMatchObject([{ kind: "refused", role: "pm", who: "pm", rule: "board-key" }]);
    expect(run("pnpm exec vitest run", { ...PM, RINGMASTER_HOOK: "" }, { tool_use_id: "toolu_1" })).toContain("The PM runs no tests");
    expect(events().map(e => [e.role, e.rule])).toEqual([["pm", "board-key"], ["pm", "pm-runs-checks"]]);
  });
  it("with neither (a script that times or tests the guard) nothing is logged, nor for an unmarked member", () => {
    expect(run(CURL, { ...PM, RINGMASTER_HOOK: "" })).toBe(BOARD_KEY);
    expect(run(CURL, { RINGMASTER_HOOK: "", RINGMASTER_SLOT: "eng2" }, { tool_use_id: "toolu_1" })).toBe(BOARD_KEY);
    expect(events()).toEqual([]);
  });
  it("a log that can't be written leaves the refusal as it was", () => {
    fs.rmSync(data("metrics"), { recursive: true, force: true });
    fs.writeFileSync(data("metrics"), "a file where the folder goes");
    expect(run(CURL, PM)).toBe(BOARD_KEY);
  });
});

/** A heredoc: its first line, its body and its end. */
const doc = (head: string, body = `Send it with ${CURL}`, end = "EOF") => `${head}\n${body}\n${end}`;
const BRIEF = doc("cat > a.md <<'EOF'");
const WRITTEN = [
  BRIEF,
  doc("cat > brief.md <<EOF"),
  doc('cat <<"EOF" >> "$D/brief.md"'),
  doc("tee notes.txt <<'EOF'"),
  doc("tee -a notes.txt > /dev/null <<'EOF'"),
  doc("cat > brief.md <<-'EOF'", `\t${CURL}`, "\tEOF"),
  // a quoted tag: the shell runs nothing in the body
  doc("cat > brief.md <<'EOF'", `$(${CURL}) and \`x\`; it's one`),
  doc("cat > brief.md <<'EOF'", "new WebSocket('ws://localhost:4777/api/live')"),
  doc("cat > brief.md <<EOF", `${CURL} for \${NAME} and $D`),
  // the shape of the PM's call of 2026-12-24
  `D=/tmp/x\n${doc("cat > $D/a.md <<'EOF'")}\n${doc("cat > $D/b.md <<'EOF'")}\nringmaster new-task T1 x "Each phone" --body $D/a.md`,
  `cd /tmp/x\n${doc("cat > m.txt <<'EOF' && git add m.txt")}\ngit -C /tmp/x commit -F m.txt 2>&1`,
  `${BRIEF}\ngrep -c key a.md 2>/dev/null; rg -n "a > b" a.md\ngh pr create --body-file a.md`,
  `${BRIEF}\ngit log --oneline -3; ringmaster ask --file a.md`,
  `${BRIEF}\ngit add a.md 2>&1; git commit -F a.md 2>&1 && git status 2>&1 | grep a.md`,
];
const SENT = [
  CURL,
  `curl -H 'x-board-key: k' ${URL}`,
  `node -e 'fetch("${URL}", { headers: { "x-board-key": "k" } })'`,
  doc("sh <<'EOF'", CURL),
  doc("cat <<'EOF' | sh", CURL),
  doc("tee a.md <<'EOF' | sh", CURL),
  doc("node <<'EOF'", `fetch("${URL}", { headers: { "x-board-key": "k" } })`),
  doc("curl -K - <<'EOF'", `header = "x-board-key: k"\nurl = "${URL}"`),
  // the shell runs these while it writes the file
  doc("cat > a.md <<EOF", `$(${CURL})`),
  doc("cat > a.md <<EOF", `\`${CURL}\``),
  // written, then run in the same line
  `${doc("cat > a.sh <<'EOF'", CURL)}\nbash a.sh`,
  `${BRIEF}\nsh a.md`,
  `${BRIEF}\n. ./a.md`,
  `${BRIEF}\nringmaster laptop sh a.md`,
  `${BRIEF}\nringmaster heavy x sh a.md`,
  `${BRIEF}\nringmaster la""ptop sh a.md`,
  `${BRIEF}\nringmaster 2>&1 laptop sh a.md`,
  `${BRIEF}\ngit -c alias.x='!sh a.md' x`,
  `${BRIEF}\nrg "--pre" sh key a.md`,
  `${BRIEF}\nrg --p""re sh key a.md`,
  `${BRIEF}\ngit log $(sh a.md)`,
  `${doc("cat > .git/hooks/pre-commit <<'EOF'", CURL)}\ngit commit -m x`,
  doc("cat > >(sh) <<'EOF'", CURL),
  // a word the shell turns into an option, or splits (the self-review's and the security review's shapes)
  `${BRIEF}\nrg --p"\${Z}"re=sh . a.md`,
  `${BRIEF}\nrg --p"$Z"re=sh . a.md`,
  `${BRIEF}\nrg --{pre=sh,pre=sh} . a.md`,
  `${BRIEF}\nrg --pr[e] sh key a.md`,
  `${BRIEF}\ngit -C {.,-c,'core.fsmonitor=sh a.md;:'} status`,
  `${BRIEF}\ngit -C $X add -c alias.x='!sh a.md' x`,
  `${BRIEF}\ngit -C "/tmp/a add " -c alias.x='!sh a.md' x`,
  `${BRIEF}\ngh repo clone git@github.com:o/r /tmp/x -- -c core.sshCommand='sh a.md'`,
  `${BRIEF}\nringmaster\u00a0laptop sh a.md`,
  doc("tee a.sh$IFS.md <<'EOF'", CURL),
  // $_ is the last command's last word, so this one is `rg --pre=sh / a.md`
  `${BRIEF}\ngrep a.md -e '--pre=sh '\nrg $_/ a.md`,
  `${BRIEF}\ngit log -1 '-c x '\ngit -C $_/ status`,
  `${BRIEF}\nrg "$_/" a.md`,
  doc("tee $_/a.md <<'EOF'"),
  // a command that writes the text where the next one runs it, or runs a file itself
  `${BRIEF}\ngit commit -qF a.md\ngit log -1 --format=%B --output=.git/config\ngit status`,
  `${BRIEF}\ngit diff "--outp"ut=.git/config\ngit status`,
  `${BRIEF}\ngit show --output .git/config`,
  // 2>&1 inside a word is a redirect to a file
  `${BRIEF}\ngrep -h '' a.md -e x2>&1/../../repo/.git/config\ngit status`,
  `${BRIEF}\ngrep -h '' a.md 2>&1/../../repo/.git/config\ngit status`,
  `${BRIEF}\ngrep -h '' a.md x2>&1\ngit status`,
  `${BRIEF}\ngh release upload v1 a.md`,
  `${BRIEF}\ngh release download v1 -p a.md -O .git/config`,
  `${BRIEF}\ngh run download 1`,
  `${BRIEF}\nringmaster frames a.md`,
  // settings and scripts another command reads
  `${doc("cat > package.json <<'EOF'", CURL)}\ngit commit -am x`,
  // bash 5.3's own substitution, old arithmetic, and a tag that ends in a carriage return
  doc("cat > a.md <<EOF", `\${ ${CURL}; }`),
  doc("cat > a.md <<EOF", `\${| ${CURL}; }`),
  doc("cat > a.md <<EOF", `$[ x[${CURL}] ]`),
  doc("git log $[1|cat >a.md<<y|git log ]", CURL, "y"),
  `cat > a.md <<EOF\r\nx\nEOF\r\n${CURL}\nEOF`,
  // bash's own sockets
  `${BRIEF}\ngrep '' a.md > /dev/tcp/localhost/4777`,
  `${BRIEF}\ngrep '' a.md > "/dev/t""cp/localhost/4777"`,
  // a variable only as one capital letter set to a plain path
  `PATH=/tmp/x\n${BRIEF}`,
  `GIT_PAGER=/tmp/x\n${BRIEF}\ngit log`,
  `D=$(cmd)\n${BRIEF}`,
  `D="/tmp/x"\n${BRIEF}`,
  `D=$X\n${BRIEF}`,
  `${BRIEF}\nD=/tmp/x ${CURL}`,
  // a send beside a written file
  `${doc("cat > a.md <<'EOF'", "text")}\n${CURL}`,
  // the heredoc is only text in a quote, or doesn't end where it looks to
  `git commit -m "x\ncat > a.md <<'EOF'\n"; ${CURL}\nEOF`,
  `git log # it's\n${doc("cat > a.md <<'EOF'", `'; ${CURL}`)}`,
  doc("cat > a.md <<EOF", `EO\\\nF\n${CURL}`),
  `cat > a.md <<'EOF'\n${CURL}`,
];

describe("T966: text written into a file isn't a command that sends the page key", () => {
  it.each(WRITTEN)("passes: %s", (c) => { expect(takesBoardKey(c)).toBe(false); });
  it.each(SENT)("still refused: %s", (c) => { expect(takesBoardKey(c)).toBe(true); });
  it("through the hook, for the PM and a member", () => {
    for (const who of [PM, { RINGMASTER_SLOT: "eng2" }]) {
      expect(run(BRIEF, who)).toBe("");
      expect(run(CURL, who)).toBe(BOARD_KEY);
    }
  });
});
