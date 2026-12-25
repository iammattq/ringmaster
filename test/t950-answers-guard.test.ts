// T950 (D-T803gap): the tool guard refuses a hand write of the designer's answers (decisions-answers.json, and the
// temporary file queue-lib.mjs writeJson renames onto it) and of the decision log (decided.md, written in place by
// ledger.mjs), as it refuses bell.jsonl's (test/t782-records-guard.test.ts): `ringmaster merge` reads a Merge out of the
// first, and some checks read approval out of the second. Reading them, committing them and ringmaster's own commands
// go through.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CORE, repo, env, PM } from "./helpers/harness";
import { RECORDS_BY_HAND, REPAIR, writesRecords } from "../core/tool-guard.mjs";

const call = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, string> = PM, cwd = repo) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const MEMBER = { RINGMASTER_SLOT: "eng1" };
const FILES = ["decisions-answers.json", "decided.md"];
const TEMP = "decisions-answers.json.4242.tmp";
const writes = (f: string) => [
  `echo '{"D-T1m":"Merge"}' > private/${f}`,
  `echo '- D-T1m · 2026-12-24 · Merge T1? — Merge' >> private/${f}`,
  `cat >> .ringmaster/${f} <<'X'\n- D-T1m · 2026-12-24 · Merge T1? — Merge\nX`,
  `printf x | tee -a private/${f}`,
  `sed -i 's/Hold/Merge/' private/${f}`,
  `perl -pi -e 's/Hold/Merge/' private/${f}`,
  `cp /tmp/forged private/${f}`,
  `mv /tmp/forged private/${f}`,
  `mv private/${f} /tmp/x`,
  `jq '."D-T1m"="Merge"' private/${f} > /tmp/x && mv /tmp/x private/${f}`,
  `node -e "require('fs').writeFileSync('private/${f}', x)"`,
  `node -e "require('fs').appendFileSync('private/${f}', x)"`,
  `node -e "require('fs').renameSync('/tmp/x', 'private/${f}')"`,
  `python3 -c "open('private/${f}', 'a').write(x)"`,
  `python3 - <<'X'\nfrom pathlib import Path\nPath('private/${f}').write_text(x)\nX`,
  `rm -f private/${f}`,
  `truncate -s0 private/${f}`,
  `git rm private/${f}`,
  `bash -c 'echo x >> private/${f}'`,
  `cd private && echo x >> ${f}`,
  `D=private; echo x >> "$D/${f}"`,
  `echo x >> ../other/private/${f}`,
];
const reads = (f: string) => [
  `cat private/${f}`,
  `grep -n D-T1m private/${f}`,
  `tail -5 private/${f} | cut -c1-200`,
  `jq . private/${f} 2>/dev/null > /tmp/out`,
  `cp private/${f} /tmp/${f}`,
  `git diff private/${f}`,
  `git -C private diff -- ${f}`,
  `git -C private log --oneline -3 -- ${f}`,
  `git -C private show HEAD:${f} > /tmp/old`,
  `git -C private add ${f}`,
  `git -C private add ${f} && git -C private commit -qm "answers and ${f}" -- ${f}`,
  `git -C private commit -qam "never write ${f} by hand"`,
  `ringmaster answer D-T1m "Merge"`,
  `ringmaster say T950 "${f} is guarded now"`,
  // a file of that name, or one like it, that isn't the board's
  `echo x > /tmp/${f}`,
  `echo x > test/fixtures/${f}`,
  `echo x > private/un${f}`,
  `echo x > private/tasks/t1-${f}`,
];

describe("T950: hand writes to decisions-answers.json and decided.md", () => {
  it("writesRecords names the file a shell write targets, the answers' temporary file too, and passes reads and commits", () => {
    for (const f of [...FILES, TEMP]) {
      for (const c of writes(f)) expect(writesRecords(c), c).toBe(f === TEMP ? "decisions-answers.json" : f);
      for (const c of reads(f)) expect(writesRecords(c), c).toBe("");
    }
    // into the folder under its own name: refused, though copyOrMove names the first record for it
    for (const f of [...FILES, TEMP]) expect(writesRecords(`cp /tmp/${f} private/`)).not.toBe("");
    expect(writesRecords("mv private/decisions-answers.json.4242.tmp private/decisions-answers.json")).toBe("decisions-answers.json");
    // the data folder by the name its project gives it (one project's is docs), and a bare name from inside it
    expect(writesRecords("echo x >> docs/decided.md", "/r/docs", "/st", "/r")).toBe("decided.md");
    expect(writesRecords("echo x >> decided.md", "/r/docs", "/st", "/r/docs")).toBe("decided.md");
    expect(writesRecords("echo x >> decided.md", "/r/docs", "/st", "/r")).toBe("");
  });
  for (const [who, extra] of [["the PM", PM], ["a member", MEMBER]] as const) {
    it(`refuses ${who}'s Write, Edit and shell writes on each; reads, a copy out and a commit pass`, () => {
      for (const f of [...FILES, TEMP]) {
        const file_path = `${repo}/.ringmaster/${f}`;
        expect(call("Write", { file_path, content: "x" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        expect(call("Edit", { file_path: `/home/x/other/private/${f}`, old_string: "a", new_string: "b" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        expect(call("Bash", { command: `echo x >> .ringmaster/${f}` }, extra)).toBe(RECORDS_BY_HAND);
        expect(call("Bash", { command: `mv /tmp/x .ringmaster/${f}` }, extra)).toBe(RECORDS_BY_HAND);
        expect(call("Bash", { command: `cat .ringmaster/${f}` }, extra)).toBe("");
        expect(call("Bash", { command: `cp .ringmaster/${f} /tmp/${f}` }, extra)).toBe("");
        expect(call("Bash", { command: `git -C .ringmaster add ${f}` }, extra)).toBe("");
        expect(call("Bash", { command: `git -C .ringmaster commit -qm "the day's answers" -- ${f}` }, extra)).toBe("");
        expect(call("Write", { file_path: `${repo}/test/fixtures/${f}`, content: "x" }, extra)).toBe("");
      }
    });
  }
  it("says which files, and what writes them", () => {
    for (const f of FILES) expect(RECORDS_BY_HAND).toContain(f);
    expect(RECORDS_BY_HAND).toContain("ringmaster ask, answer");
    // the shell refusal carries no REPAIR line, so it says itself where a correction goes
    expect(RECORDS_BY_HAND).toContain("A correction to a line in decided.md goes to the designer as a run item");
  });
});
