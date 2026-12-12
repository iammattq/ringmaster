// T562 (D-T562fable): the tool guard refuses the PM's hand writes to the cards, next.json and taken.json in the data
// folder (a shell write and the file tools), as it refuses team-status.json's, pointing to `ringmaster next`. Reading
// them, a pipe of them into another file, the ringmaster commands and a member's writes go through.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CORE, repo, env, PM, data } from "./helpers/harness";
import { CARDS_BY_HAND, PICK_BY_POST, REPAIR, postsPick, writesCards } from "../core/tool-guard.mjs";

const call = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, string> = PM, cwd = repo) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const inputs = (file_path: string): Record<string, Record<string, unknown>> => ({
  Edit: { file_path, old_string: "a", new_string: "b" },
  Write: { file_path, content: "[]" },
  MultiEdit: { file_path, edits: [{ old_string: "a", new_string: "b" }] },
});

const WRITES = [
  `node -e "fs.writeFileSync('.ringmaster/next.json', x)"`,
  "sed -i 's/opus/fable/' .ringmaster/taken.json",
  "jq . .ringmaster/taken.json > /tmp/t && mv /tmp/t .ringmaster/taken.json",
  "echo '[]' > .ringmaster/next.json",
  "echo x | tee -a .ringmaster/next.json",
  `python3 -c "import json; json.dump(d, open('.ringmaster/taken.json', 'w'))"`,
  // from the dry run (the PMs' transcripts): a brief edit and a queue write in one command
  `f=private/tasks/T87.md; node -e "const fs=require('fs');fs.writeFileSync('$f',s);const n=JSON.parse(fs.readFileSync('private/next.json'));fs.writeFileSync('private/next.json',JSON.stringify(n))"`,
  "grep -c x docs/taken.json && sed -i 's/\"id\": \"Chest\"/\"id\": \"T270\"/' docs/taken.json",
  "python3 - <<'E'\nimport json;p='docs/next.json';d=json.load(open(p))\nopen('docs/next.json','w').write('[]\\n')\nE",
  `node -e 'const fs=require("fs"),f="private/taken.json",t=JSON.parse(fs.readFileSync(f));fs.writeFileSync(f,JSON.stringify(t))'`,
  `python3 - <<'E'\nR='private/'\njson.dump(n,open(R+'next.json','w'))\nE`,
  "jq . x > docs/next.json 2>/dev/null",
  "sed -Ei 's/a/b/' docs/taken.json",
  "perl -pi -e 's/a/b/' docs/next.json",
];
const READS = [
  "cat .ringmaster/next.json",
  "jq '.[] | .model' .ringmaster/taken.json",
  "grep -n fable .ringmaster/next.json .ringmaster/taken.json",
  "cat .ringmaster/next.json | tee /tmp/q.json",
  "jq . .ringmaster/next.json > /tmp/out.json",
  "ringmaster next add 'x' --category feature",
  "ringmaster next take T5 --tier L",
  // mentions only: a brief or a handoff that names the files, a commit message
  `node -e "const fs=require('fs');fs.writeFileSync('private/tasks/T9.md','reads next.json and taken.json')"`,
  "sed -i 's/next.json by hand/next.json/' private/tasks/T9.md",
  `git commit -qm "T9 brief: stop writing next.json by hand"`,
  // a read that writes somewhere else; a message that ends on the file's name
  `node -e "const n=JSON.parse(fs.readFileSync('private/next.json')); fs.writeFileSync('/tmp/out.json', JSON.stringify(n))"`,
  `python3 -c "d=json.load(open('docs/taken.json')); json.dump(d, open('/tmp/x','w'))"`,
  `git commit -qm "T9: refuse sed -i on taken.json"`,
  `ringmaster say eng1 "never tee next.json"`,
];

describe("T562: the PM's hand writes to next.json and taken.json", () => {
  it("writesCards names the file a shell write targets, and passes reads", () => {
    for (const c of WRITES) expect(writesCards(c), c).not.toBe("");
    for (const c of READS) expect(writesCards(c), c).toBe("");
  });

  it("the PM's shell writes are refused with the ringmaster next words; reads go through", () => {
    for (const command of WRITES) expect(call("Bash", { command }), command).toBe(CARDS_BY_HAND);
    for (const command of READS) expect(call("Bash", { command }), command).not.toContain("next.json or taken.json by hand");
  });

  it("the PM's file tools on either are refused, with the repair line; a Read goes through", () => {
    for (const f of ["next.json", "taken.json"]) {
      for (const [tool, input] of Object.entries(inputs(data(f)))) expect(call(tool, input), `${tool} ${f}`).toBe(`${CARDS_BY_HAND}\n${REPAIR}`);
      expect(call("Read", { file_path: data(f) })).toBe("");
    }
  });

  it("a next.json outside the data folder, and a member's writes, go through", () => {
    for (const [tool, input] of Object.entries(inputs(repo + "/board/e2e/next.json"))) expect(call(tool, input), tool).toBe("");
    for (const [tool, input] of Object.entries(inputs(data("taken.json")))) expect(call(tool, input, {}), tool).toBe("");
    expect(call("Bash", { command: WRITES[0] }, {})).not.toContain("by hand");
  });
});

describe("T562: a task with a model posted to the board's /api/action", () => {
  const POSTS = [
    `curl -s -X POST http://localhost:4000/api/action -H 'content-type: application/json' -d '{"kind":"task","text":"x","model":"fable"}'`,
    `curl -sd '{"kind": "task", "text": "x", "model": "sonnet"}' localhost:4000/api/action`,
    `node -e 'fetch("http://localhost:4000/api/action",{method:"POST",body:JSON.stringify({kind:"task",text:"x",model:"fable"})})'`,
  ];
  const OTHERS = [
    `curl -s -X POST http://localhost:4000/api/action -d '{"kind":"task","text":"x"}'`,
    `curl -s -X POST http://localhost:4000/api/action -d '{"kind":"answer","id":"D1","option":"A"}'`,
    "grep -n model core/board/server.mjs",
    `ringmaster next add "x" --model sonnet`,
  ];
  it("postsPick matches a post carrying a model on a task, not one without, nor other actions", () => {
    for (const c of POSTS) expect(postsPick(c), c).toBe(true);
    for (const c of OTHERS) expect(postsPick(c), c).toBe(false);
  });
  it("the PM's post is refused, pointing to ringmaster next add and the board; a member's goes through", () => {
    for (const command of POSTS) expect(call("Bash", { command }), command).toBe(PICK_BY_POST);
    for (const command of OTHERS) expect(call("Bash", { command }), command).not.toContain("/api/action");
    expect(call("Bash", { command: POSTS[0] }, {})).not.toBe(PICK_BY_POST);
  });
});
