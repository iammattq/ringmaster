// T609 (D-T596m): the cards check (writesCards) finds each cp and mv outside quoted text wherever it stands, and closes
// the older gaps main has too (mv -t, a glob, a cd into the data folder, >| and >&, a cp into the data folder as a
// directory), while quoted mentions and copies taken out still pass.
import { describe, expect, it } from "vitest";
import { writesCards } from "../core/tool-guard.mjs";

const D = "/home/u/proj/private";
const refused = (cmds: string[], name = "next.json") => { for (const c of cmds) expect(writesCards(c, D), c).toBe(name); };
const passed = (cmds: string[]) => { for (const c of cmds) expect(writesCards(c, D), c).toBe(""); };

describe("T609 (1): a cp is found anywhere outside quoted text", () => {
  it("refuses a cp writing the cards whatever stands before it", () => refused([
    "env cp -t private /tmp/next.json",
    "echo $(cp -t private /tmp/next.json)",
    "x=$(cp /tmp/next.json private/)",
    `echo "$(cp -t private /tmp/next.json)"`,
    "echo `cp -t private /tmp/next.json`",
    "/usr/bin/cp -t private /tmp/next.json",
    "\\cp -t private /tmp/next.json",
    "if true; then cp -t private /tmp/next.json; fi",
    "for f in a; do cp -t private /tmp/next.json; done",
    "{ cp -t private /tmp/next.json ; }",
    "time cp -t private /tmp/next.json",
    "nohup cp -t private /tmp/next.json",
    "xargs cp -t private /tmp/next.json",
    "VAR=1 cp -t private /tmp/next.json",
    "! cp -t private /tmp/next.json",
  ]));
  it("keeps T596's refusals", () => {
    refused([
      "cp -t private /tmp/next.json", "cp --target-directory=private /tmp/next.json", "cp /tmp/next.json private/",
      "cp -t private /tmp/next.json 2>&1", "cd /x && cp -t private /tmp/next.json", "(cp /tmp/next.json private/)",
      "command cp -t private /tmp/next.json", "cp /tmp/x private/next.json",
    ]);
    refused(["sudo cp -t private /tmp/taken.json"], "taken.json");
  });
  it("reads a quoted script that sh -c, bash -c or eval runs", () => {
    refused([`bash -c "mv private/next.json /tmp/x"`, `sh -c 'cp -t private /tmp/next.json'`, `eval "cp /tmp/next.json private/"`]);
    refused([`bash -lc "echo x >| private/taken.json"`], "taken.json");
  });
});

describe("T609 (2): the older gaps main has", () => {
  it("refuses mv with -t, a glob, or after a cd into the data folder", () => refused([
    "mv -t /tmp private/*",
    `mv -t /tmp ${D}/next.json`,
    "cd private && mv *.json /tmp/x",
    "cd private; mv . /tmp/x",
    "cd private && mv $F /tmp/x",
    "mv ../x/private/* /tmp",
  ]));
  it("passes an mv of other files in the data folder (review 1)", () => passed([
    "mv /tmp/a.md private/tasks/",
    "cd private && git mv tasks/T46.md tasks/MP1.md",
    "cd private; mv a b",
    "mv private/tasks/a.md private/tasks/b.md",
  ]));
  it("refuses a >|, >& or &> redirect onto the cards", () => refused([
    "echo x >| private/next.json", "echo x 2>| private/next.json", "echo x >& private/next.json", "echo x &> private/next.json",
  ]));
  it("refuses a cp into the data folder as a directory when its sources could be the cards", () => refused([
    "cp /tmp/next.json private/",
    "cp /tmp/x/* private/",
    "cp -r /tmp/x/ private",
    "ls /tmp/*.json | xargs cp -t private",
    "cd private && cp -r /tmp/x/. .",
  ]));
});

describe("T609 security review: a quoted command word, a backquote after cp or mv, a script piped into a shell", () => {
  it("reads a command word in quotes or escaped as the word", () => {
    refused([`"mv" private/next.json /tmp/x`, `$'mv' private/next.json /tmp/x`, `"/bin/mv" private/next.json /tmp/x`, `m""v private/next.json /tmp/x`,
      "m\\v private/next.json /tmp/x", `"cp" -t private /tmp/next.json`]);
    refused([`'mv' /tmp/evil private/taken.json`], "taken.json");
  });
  it("reads past a backquote or $( ) among a cp's or mv's words", () => refused([
    "mv `true` private/next.json /tmp/x",
    "cp `true` /tmp/evil/next.json private/",
    "cp $(echo -t; echo private) /tmp/next.json",
  ]));
  it("reads a quoted script piped into a shell or given as a here-string", () => {
    refused([`echo "mv private/next.json /tmp/x" | sh`, `echo 'mv private/next.json /tmp/x' | bash`]);
    refused([`sh <<< 'mv /home/x/proj/private/taken.json /tmp/x'`], "taken.json");
  });
  it("reads a cards name hidden by quotes or a glob", () => refused([`cp /tmp/x private/next"".json`, "cp /tmp/x private/nex?.json"]));
});

describe("T609 self-review: more ways a shell runs a quoted script; quoted words that only mention cp or mv", () => {
  it("reads a script piped through a pipeline into a shell, written then run, or run by a shell with flags before -c", () => refused([
    `echo "mv private/next.json /tmp/x" | cat | sh`,
    `echo "mv private/next.json /tmp/x" | tee /tmp/s.sh | sh`,
    `echo "mv private/next.json /tmp/x" > /tmp/s.sh; sh /tmp/s.sh`,
    `echo "mv private/next.json /tmp" |& sh`,
    `echo "mv private/next.json /tmp" | xargs sh -c`,
    `fish -c "mv private/next.json /tmp"`,
    `sh -c -e "mv private/next.json /tmp"`,
    `sh -o errexit -c "mv private/next.json /tmp"`,
    `bash -O extglob -c "mv private/next.json /tmp"`,
  ]));
  it("reads the words after a -c script as its $0 $1 $@", () => refused([
    `bash -c 'mv "$1" /tmp' _ private/next.json`, `bash -c 'mv "$@" /tmp' _ private/next.json`, `bash -c 'mv $0 /tmp' private/next.json`,
  ]));
  it("passes a quoted cp or mv that isn't a command, a quoted path with spaces, and a cd that is only echoed", () => passed([
    `rg "cp" private`, `rg 'mv' private/tasks`, `git grep "mv" -- private`, `git log --grep="mv" private`, `echo "mv" private`,
    `ringmaster say T9 "cp" private`, `grep -r cp private`, `mv a "my private notes"`, `echo cd private; mv a b`,
  ]));
});

describe("T609 (3): mentions and copies out still pass", () => {
  it("passes quoted text that says cp or mv and the file", () => passed([
    `git commit -m "fix cp of next.json handling"`,
    `echo "cp next.json"`,
    `rg 'cp next.json'`,
    `git commit -m "mv x to private/ and fix cp of next.json"`,
    `ringmaster say T9 "mv next.json was wrong"`,
    `git commit -m "fix cp of $(date) next.json"`,
    `echo "cp next.json" | grep cp`,
    `ringmaster say T9 'cd private && mv x y'`,
  ]));
  it("passes a copy taken out to a clean /tmp path, and other plain copies", () => passed([
    "cp private/next.json /tmp/next.json",
    "cp private/next.json /tmp/s/n.json 2>/dev/null",
    `cp ${D}/taken.json /tmp/claude-1000/x/scratchpad/taken.json`,
    `bash -c "cp private/next.json /tmp/n.json"`,
    "git show main:private/next.json > /tmp/x",
    "cat private/next.json | jq .",
    "cp /tmp/a.md private/",
    "cp /tmp/a.md private/tasks/",
    "cd private && cp tasks/a.md /tmp/a.md",
    "echo hi > /tmp/x 2>&1 && cp a b",
    "scp a host:b",
  ]));
});
