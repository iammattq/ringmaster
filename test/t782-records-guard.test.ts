// T782 round 3: the tool guard refuses a hand write of the board's records, bell.jsonl and questions.json in the data
// folder, by the PM or a member (a shell write and the file tools), as it refuses the cards': the designer's stamped
// presses live there, and a worker pick (pm-config.mjs workerDecide) trusts them. Reading them, a copy out to /tmp and
// ringmaster's own commands go through.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CORE, repo, env, PM, state } from "./helpers/harness";
import { RECORDS_BY_HAND, REPAIR, writesCards, writesRecords } from "../core/tool-guard.mjs";

const call = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, string> = PM, cwd = repo) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const MEMBER = { RINGMASTER_SLOT: "eng1" };
const FILES = ["bell.jsonl", "questions.json", "unqueued.json"];
const writes = (f: string) => [
  `echo '{"kind":"answer","id":"D-T1worker","designer":true}' >> .ringmaster/${f}`,
  `node -e "require('fs').writeFileSync('.ringmaster/${f}', x)"`,
  `node -e "require('fs').appendFileSync('private/${f}', line)"`,
  `sed -i 's/a/b/' .ringmaster/${f}`,
  `echo x | tee -a .ringmaster/${f}`,
  `cp /tmp/forged .ringmaster/${f}`,
  `mv /tmp/forged .ringmaster/${f}`,
  `python3 -c "open('.ringmaster/${f}', 'a').write(x)"`,
  // a missing record reads as an empty one, so removing or truncating it is a write too
  `rm .ringmaster/${f}`,
  `rm -f .ringmaster/${f}`,
  `truncate -s0 .ringmaster/${f}`,
  `node -e "require('fs').unlinkSync('.ringmaster/${f}')"`,
  `python3 -c "import os; os.remove('.ringmaster/${f}')"`,
  `git rm private/${f}`,
  // inside a quoted script a shell runs (back 4)
  `bash -c 'rm private/${f}'`,
  `eval "truncate -s0 private/${f}"`,
  `sh -c "rm -f private/${f}"`,
  // another project's board, and a bare name after a cd into the data folder
  `echo x > ../other/.ringmaster/${f}`,
  `cd .ringmaster && echo x >> ${f}`,
  // through a variable, ~ or a substitution, and a cd to one (back 5)
  `echo x >> "$RINGMASTER_CODEX_DATA/${f}"`,
  `D=private; echo x >> "$D/${f}"`,
  `cd "$RINGMASTER_CODEX_DATA" && echo x >> ${f}`,
  `echo x > $TMPDIR/../x/${f}`,
  `echo x > ~/p/${f}`,
  `git -C ../other rm private/${f}`,
  // round 4: every operand and every redirect, wherever it stands
  `cat /tmp/f >> private/${f} /dev/null`,
  `tee -a private/${f} /dev/null < f`,
  `tee -a /dev/null private/${f} < f`,
  `>> private/${f} cat f`,
  `cat f 2>/dev/null >>private/${f}`,
  `echo x>>private/${f}`,
  `echo x &>> private/${f}`,
  `rm private/${f} x`,
  `rm x private/${f}`,
  `rm -f -- private/${f} x`,
  `truncate -s0 private/${f} x`,
  `truncate -s 0 x private/${f}`,
  `shred -u private/${f} x`,
  `mv private/${f} /tmp/x`,
  `ln -sf /tmp/x private/${f}`,
  `sed -i s/a/b/ private/${f} x`,
  `git rm private/${f} x`,
  `git -C ../o rm x private/${f}`,
  `dd if=/tmp/f of=private/${f}`,
  `sort -o private/${f} x`,
  `x=$(rm private/${f})`,
  `echo "$(truncate -s0 private/${f})"`,
  `bash -c 'rm x private/${f}'`,
  `sudo rm x private/${f}`,
  `env -i rm x private/${f}`,
  // round 4: the temp folder's variable isn't trusted
  `TMPDIR=private; echo x >> "$TMPDIR/${f}"`,
  `TMPDIR=private; cd $TMPDIR && echo x >> ${f}`,
  `cp /tmp/f "$TMPDIR/${f}"`,
  `echo x > "$TMPDIR/${f}"`,
  `echo x > $TMP/${f}`,
];
const reads = (f: string) => [
  `cat .ringmaster/${f}`,
  `grep -n D-T780 .ringmaster/${f}`,
  `tail -5 .ringmaster/${f} | jq .`,
  `cp .ringmaster/${f} /tmp/${f}`,
  `jq . .ringmaster/${f} > /tmp/out.json`,
  `ringmaster answer D-T1 "x"`,
  `git commit -qm "T9: never write ${f} by hand"`,
  `rm /tmp/${f}`,
  // a file of that name that isn't the board's: a fixture, a path through a variable (back 4)
  `jq . board/e2e/fixture/${f} > board/e2e/fixture/${f}`,
  `cp x board/e2e/t230-${f}`,
  `git mv board/e2e/t230-${f} board/e2e/t339-${f}`,
  `git rm board/e2e/t406b-${f}`,
  `node -e "require('fs').writeFileSync('test/fixtures/${f}', x)"`,
  // rm, unlink or truncate only named, not run
  `grep rm private/${f}`,
  `git log --grep=rm -- private/${f}`,
  // round 4: reads with other words after them, and a cp out among several
  `cat private/${f} 2>&1 | tee /tmp/o`,
  `diff private/${f} /tmp/x > /tmp/d`,
  `cp private/${f} /tmp/a /tmp/dir/`,
  `git commit -qm "never rm private/${f}"`,
];

describe("T782 round 3: hand writes to bell.jsonl and questions.json", () => {
  it("writesRecords names the file a shell write targets and passes reads; the cards' check is unchanged", () => {
    for (const f of FILES) {
      for (const c of writes(f)) expect(writesRecords(c), c).toBe(f);
      for (const c of reads(f)) expect(writesRecords(c), c).toBe("");
    }
    expect(writesCards("echo x >> .ringmaster/bell.jsonl")).toBe("");
    // the state folder's, and a bare name with the session in the data folder
    expect(writesRecords("echo x >> /st/bell.jsonl", "/r/private", "/st", "/r")).toBe("bell.jsonl");
    expect(writesRecords("echo x >> bell.jsonl", "/r/private", "/st", "/r/private")).toBe("bell.jsonl");
    expect(writesRecords("echo x >> bell.jsonl", "/r/private", "/st", "/r")).toBe("");
    // round 4: a project under /tmp is still the board, checked before the /tmp exemption; a cp out of it passes
    expect(writesRecords("cp /tmp/f /tmp/p/private/bell.jsonl", "/tmp/p/private", "/tmp/st", "/tmp/p")).toBe("bell.jsonl");
    expect(writesRecords("echo x > /tmp/p/private/bell.jsonl /dev/null", "/tmp/p/private", "/tmp/st", "/tmp/p")).toBe("bell.jsonl");
    expect(writesRecords("cp /tmp/p/private/bell.jsonl /tmp/x", "/tmp/p/private", "/tmp/st", "/tmp/p")).toBe("");
    expect(writesRecords("echo '[]' > .ringmaster/next.json")).toBe("");
  });
  for (const [who, extra] of [["the PM", PM], ["a member", MEMBER]] as const) {
    it(`refuses ${who}'s Write, Edit, >> append and node writeFileSync on each; reads and a copy out pass`, () => {
      for (const f of FILES) {
        const file_path = `${repo}/.ringmaster/${f}`;
        expect(call("Write", { file_path, content: "{}" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        expect(call("Edit", { file_path, old_string: "a", new_string: "b" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        expect(call("Bash", { command: `echo '{"designer":true}' >> .ringmaster/${f}` }, extra)).toBe(RECORDS_BY_HAND);
        expect(call("Bash", { command: `node -e "require('fs').writeFileSync('.ringmaster/${f}', '')"` }, extra)).toBe(RECORDS_BY_HAND);
        expect(call("Bash", { command: `cat .ringmaster/${f}` }, extra)).toBe("");
        expect(call("Bash", { command: `grep -c answer .ringmaster/${f}` }, extra)).toBe("");
        expect(call("Bash", { command: `cp .ringmaster/${f} /tmp/${f}` }, extra)).toBe("");
        expect(call("Bash", { command: `bash -c 'rm .ringmaster/${f}'` }, extra)).toBe(RECORDS_BY_HAND);
        expect(call("Bash", { command: `jq . board/e2e/fixture/${f} > board/e2e/fixture/${f}` }, extra)).toBe("");
        expect(call("Bash", { command: `git rm board/e2e/t230-${f}` }, extra)).toBe("");
        // the state folder's bell too: the board's before the project is registered
        if (f === "bell.jsonl") expect(call("Write", { file_path: `${state}/bell.jsonl`, content: "{}" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        // another project's board (round 4), as the shell check reads it
        expect(call("Write", { file_path: `/home/x/other/.ringmaster/${f}`, content: "{}" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        expect(call("Edit", { file_path: `/home/x/other/private/${f}`, old_string: "a", new_string: "b" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        expect(call("Bash", { command: `cat /tmp/f >> .ringmaster/${f} /dev/null` }, extra)).toBe(RECORDS_BY_HAND);
        expect(call("Bash", { command: `TMPDIR=.ringmaster; echo x >> "$TMPDIR/${f}"` }, extra)).toBe(RECORDS_BY_HAND);
        // a file of that name elsewhere (a test fixture) is the file tools' to write
        expect(call("Write", { file_path: `${repo}/test/fixtures/${f}`, content: "{}" }, extra)).toBe("");
      }
    });
  }
});
