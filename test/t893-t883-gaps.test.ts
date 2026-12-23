// T893: the gaps T883 left in the feedback-read rule's reading of a find (core/tool-guard.mjs readsFeedback): a filter that
// spells out the intake, a link in another start folder, and -execdir's look through a big folder.
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { readsFeedback } from "../core/tool-guard.mjs";
import { config, dir, repo, write } from "./helpers/harness";

const S = () => dir + "/s", F = () => S() + "/feedback", R1 = () => F() + "/R-1.json";
const bash = (command: string, cwd = repo) => readsFeedback("Bash", { command } as any, cwd, F());
const refused = (cs: string[], cwd = repo) => { for (const c of cs) expect(bash(c, cwd), c).toBe(true); };
const passes = (cs: string[], cwd = repo) => { for (const c of cs) expect(bash(c, cwd), c).toBe(false); };

beforeEach(() => { config(); write(R1(), {}); write(S() + "/proj/a.json", {}); });

describe("a filter that spells out the intake", () => {
  it("is a path where a start folder holds the intake, whatever reads what is found", () => {
    refused([
      `find ${S()} -path '${F()}/*' -delete`, `find ${S()} -path '${F()}/*' | while read f; do cat "$f"; done`, `find ${S()} -path '${F()}/*' | tar -cf x -T -`, `cat $(find ${S()} -path '${F()}/*')`,
      `find ${S()} -wholename '${R1()}' -delete`, `find ${S()} -ipath "${F()}/*" -delete`, `find ${S()} -regex '${F()}/.*' -delete`, `find ${S()} -regex '${F().replaceAll(".", "\\.")}/R-1\\.json' -delete`, `find ${S()} -iregex '${S()}/feed.*' -delete`,
      `find ${repo} ${S()} -path '${F()}/*' -delete`, `find ${dir}/{x,s} -path '${F()}/*' -delete`, `find ${dir}/s* -path '${F()}/*' -delete`, `find ${S()}/proj/.. -path '${S()}/proj/../feedback/*' -delete`,
    ]);
    refused(["find . -path './feedback/*' -delete", "find -name feedback | while read d; do cat $d/*; done"], S());
  });

  it("is one too where the start folder isn't known, or the filter gets there by a link under it", () => {
    fs.symlinkSync(R1(), repo + "/alias.json");
    refused([
      `find $D -path '${F()}/*' -delete`, `find "$(cat where)" -path '${F()}/*' -delete`, `echo ${S()} | xargs -I X find X -path '${F()}/*' -delete`, `sh -c 'find "$1" -path "${F()}/*" -delete' _ ${S()}`,
      `find ${repo} -path '${repo}/alias.json' | while read f; do cat "$f"; done`, `find ${repo}/al* -name x -o -path '${repo}/alias.json' -delete`,
    ]);
  });

  it("may have no value: the rest of the line is read all the same", () => {
    refused(["find . -path; cat feedback/R-1.json", "find . -regex\ncat feedback/R-1.json"], S());
    // find stops at the missing value and prints nothing
    passes(["find . -path", "find . -name | xargs cat", "find . -name; cat proj/a.json"], S());
  });

  it("is still a pattern where nothing it names can be found", () => {
    passes([`find ${repo} -path '${F()}/*'`, `find ${S()}/proj -path '${F()}/*' -delete`, `find ${S()} -path '*/proj/*' -delete`, `find ${S()} -path '${S()}/proj/*' | while read f; do cat "$f"; done`, `find ${S()} -regex '${S()}/proj/.*' -delete`]);
  });
});

describe("a link in another start folder", () => {
  const calls = (o: string) => [`find ${S()} ${o} -name alias.json -exec cat {} +`, `find ${o} ${S()} -name alias.json | xargs cat`, `find ${S()} ${o.slice(0, -1)}* -name alias.json -exec cat {} +`, `find ${S()} ${o.slice(0, -1)}{r,x} -name alias.json | xargs cat`];
  it("is looked for before a filter lets a reader through", () => {
    const o = dir + "/other";
    write(o + "/deep/a.json", {});
    passes(calls(o));
    fs.symlinkSync("a.json", o + "/deep/near");
    passes(calls(o));
    fs.symlinkSync(R1(), o + "/deep/alias.json");
    refused(calls(o));
    passes([`find ${S()} ${o} -name alias.json | xargs ls -la`]);
  });

  it("lets off a start folder that isn't there", () => passes([`find ${dir}/none ${S()} -name zzz | xargs cat`]));
});

describe("-execdir in a folder too big to look through", () => {
  /** Runs with a folder that lists more entries than the check looks at. */
  const big = (run: () => void) => {
    const at = repo + "/big", real = fs.readdirSync;
    fs.mkdirSync(at);
    const many = Array.from({ length: 50_001 }, (_, n) => ({ name: `f${n}`, isDirectory: () => false, isSymbolicLink: () => false }));
    (fs as any).readdirSync = (p: string, ...a: unknown[]) => String(p) === at ? many : (real as any)(p, ...a);
    try { run(); } finally { (fs as any).readdirSync = real; }
  };

  it("passes a command that names nothing but bare words", () => big(() => passes([
    "find . -name .git -execdir git status \\;", "find . -name '*.mjs' -execdir head -n 3 {} +", "find . -execdir mv {} {}.bak \\;", "find . -execdir grep -n x {} \\;", "find . -execdir sh -c 'git status' \\;", "find . -execdir /usr/bin/git -c a=b status \\;", "find . -name '*.ts' -execdir cp {} /tmp/out/{} \\;",
  ])));

  it("still refuses one whose words may lead elsewhere", () => big(() => refused([
    "find . -execdir cat ../../x \\;", "find . -execdir cat way/R-1.json \\;", "find . -execdir cat {}/../x \\;", "find . -execdir sh -c 'cd ..; ls' \\;", "find . -execdir sh -c 'cat *' \\;", "find . -execdir sh -c 'cat $X' \\;", "find . -execdir grep --file=../x y \\;", "find . -execdir env -C ../x cat y \\;", "find . -execdir sh -c '/bin/cat ../x' \\;", "find . -execdir cat /x/{}/../y \\;",
  ])));

  it("still finds the intake from a folder further down", () => {
    fs.mkdirSync(S() + "/deep/er/est", { recursive: true });
    refused([`find ${S()}/deep -execdir cat ../../feedback/R-1.json \\;`, `find ${S()}/deep -execdir env -C ../../feedback cat R-1.json \\;`, `find ${S()}/deep -execdir grep -f../../feedback/R-1.json x \\;`]);
    refused([`find ${S()} -name proj -execdir cat R-1.json \\;`]);
  });
});
