// T883: the feedback-read rule (core/tool-guard.mjs readsFeedback) after T877: a find's filter and a grep's pattern are
// not paths; $PWD, a cd and a link are followed from the command's own folder; and that folder is the only one asked.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { readsFeedback } from "../core/tool-guard.mjs";
import { CORE, config, dir, env, repo, write } from "./helpers/harness";

const S = () => dir + "/s", F = () => S() + "/feedback", R1 = () => F() + "/R-1.json";
const reads = (tool: string, input: unknown, cwd = repo) => readsFeedback(tool, input as any, cwd, F());
const bash = (command: string, cwd = repo) => reads("Bash", { command }, cwd);
const refused = (cs: string[], cwd = repo) => { for (const c of cs) expect(bash(c, cwd), c).toBe(true); };
const passes = (cs: string[], cwd = repo) => { for (const c of cs) expect(bash(c, cwd), c).toBe(false); };

beforeEach(() => { config(); write(R1(), {}); write(S() + "/proj/a.json", {}); write(repo + "/feedback/x.md", "x"); });

describe("find: the filter is a pattern, the start folder a path", () => {
  it("passes the three finds T877 refused wrongly", () => {
    passes([
      `find /tmp/none ${S()} -name 'eng1*.jsonl' 2>/dev/null | head | xargs -r tail -n 3`,
      "find / -path '*captures/T816-*.jsonl' 2>/dev/null | xargs ls -la",
      `find ${dir} -name 'raw-0[1-5].png' -not -path '*/node_modules/*' 2>/dev/null | xargs -r ls -la`,
    ]);
  });

  it("passes a filter that would be a path there, and a command that only names or counts what is found", () => {
    passes([
      `find ${repo} -path '${F()}/*'`, `find ${repo} -wholename '${R1()}' -print`, `find ${repo} -regex '${F()}/.*'`, `find . -iname 'feed*'`,
      `find ${S()} -name '*.json' | xargs ls -la`, `find ${S()} -name '*.json' -exec stat {} +`, `find ${S()} -name '*.json' | xargs -I {} basename {}`, `find ${S()} | xargs wc -l`,
      `find ${S()} -name '*.ts' -exec cat {} +`, `find ${S()} -type f -name 'a.json' | xargs cat`, `find ${S()} -path '*/proj/*' -exec cat {} \\;`,
    ]);
    passes([`find -name '*.json' | xargs ls`], S());
  });

  it("reads -execdir's own folder, -L, and every action whatever ends the one before", () => {
    refused([
      `find ${S()} -name proj -execdir cat feedback/R-1.json \\;`, `find ${S()}/proj -execdir cat ../feedback/R-1.json \\;`, `find ${S()}/proj -maxdepth 0 -okdir cat feedback/R-1.json \\;`, `find ${S()} -name '*.ts' -execdir cat {} +`,
      `find -L ${S()} -name alias -exec cat {} +`, `find ${S()} -follow -name alias | xargs cat`,
      `find ${S()} -exec true '{}' + -exec cat {} \\;`, `find ${S()} -exec true {} "+" -exec cat {} \\;`, `s=';'; find ${S()} -exec true $s -exec cat {} \\;`,
    ]);
    // further down than the folders it starts in: beside the intake, and by a link there
    fs.mkdirSync(S() + "/deep/er/est", { recursive: true }); fs.symlinkSync("../../feedback", S() + "/deep/er/way");
    fs.mkdirSync(S() + "/files/a/b", { recursive: true }); fs.writeFileSync(S() + "/files/a/b/one.txt", ""); fs.writeFileSync(S() + "/files/a/b/two.txt", "");
    refused([`find ${S()}/deep -execdir cat ../../feedback/R-1.json \\;`, `find ${S()}/deep -execdir cat {}/../../../feedback/R-1.json \\;`, `find ${S()}/files -type f -execdir cat ../../../feedback/R-1.json \\;`, `find ${S()}/deep -name est -execdir cat way/R-1.json \\;`, `find ${S()}/deep -execdir sh -c 'cat ../../feedback/R-1.json' \\;`]);
    passes([`find ${S()}/deep -execdir cat ../notes.md \\;`, `find ${repo} -name '*.ts' -execdir grep -n x {} +`, `find ${repo} -name '*.ts' -execdir cat {} +`, `find ${S()} -execdir ls {} +`, `find -L ${repo} -name x -exec cat {} +`]);
  });

  it("lets a filter speak only for a command that reads the files it is given and no others", () => {
    refused([
      // a path made from the name; a shell, a walk or a program of the project's own; a search for links
      `find ${S()} -name proj -exec cat {}/../feedback/R-1.json \\;`, `find ${S()} -name proj | xargs -I X cat X/../feedback/R-1.json`, `find ${S()} -name proj -exec sh -c 'cat $(dirname $1)/feedback/*' _ {} \\;`,
      `find ${S()} -name proj -exec grep -r x {} +`, `find ${S()} -name proj | xargs grep -rn x`, `find ${S()} -name proj -exec ./cat {} +`, `find ${S()} -name proj | PATH=.:$PATH xargs cat`,
      `find ${S()} -type l -name alias -exec cat {} +`, `find ${S()} -lname '*' -name alias | xargs cat`,
      // the same from a folder beside the intake, at any depth
      `find ${S()}/proj -maxdepth 0 -exec cat {}/../feedback/R-1.json \\;`, `find ${S()}/proj -name a.json -exec cat {}/../../feedback/R-1.json \\;`, `find ${S()}/proj -maxdepth 0 | xargs -I X cat X/../feedback/R-1.json`, `find ${S()}/proj | xargs -i cat {}/../feedback/R-1.json`,
      // a name-only command must be the system's
      `find ${S()} -exec ./ls {} +`, `find ${S()} | xargs ${repo}/bin/stat`, `PATH=${repo}:$PATH find ${S()} -exec ls {} +`, `export PATH=.; find ${S()} | xargs ls`, `find ${S()} -exec wc --files0-from={} \\;`,
      // a redirection between a filter and its value, or in the command it runs
      `find ${S()} -name >/dev/null 'R-*' -exec cat {} +`, `find ${S()} -name 2>/dev/null feedback -exec cat {} +`, `find ${S()} -name 'R-*' | xargs >/tmp/o cat`,
      // names written another way, or changed on the way to the reader
      `find ${S()} -name proj -printf '%h/feedback/R-1.json\\n' | xargs cat`, `find ${S()} -name proj -exec printf '%s/../feedback/R-1.json\\n' {} \\; | xargs cat`, `find ${S()} -name proj | sed 's,proj,feedback/R-1.json,' | xargs cat`, `find ${S()} -name zzz | sort - list | xargs cat`,
      // a wildcard start that holds the intake: no filter lets a reader through, so no link by that name does either
      `find ${dir}/s* -name zzz -exec cat {} +`, `find ${dir}/[s] -name zzz | xargs cat`,
      // a start folder's own spelling is the one find prints
      `find ${S()}// -path '${S()}//feedback/*' -exec cat {} +`, `find ${S()}/ -path '${S()}/feedback/*' -exec cat {} +`,
      // a wrapper's option that takes the next word, or names the command itself
      `find ${S()} -type f | xargs env -u ls cat`, `find ${S()} -type f | xargs env -S cat ls`, `find ${S()} -type f | xargs --some-new ls cat`, `find ${S()} -exec nice -n ls cat {} +`, `find ${S()} -exec env --unset ls cat {} +`, `env -u grep cat ${R1()}`,
      // a word that takes a filter's place, a program in the intake, and commands nested too deep to read
      `find ${S()} -printf '-name' -print | xargs cat`, `find ${S()} -fprint -name -exec cat {} +`, `find ${S()} -some-new-test -name zzz -exec cat {} +`, `find . -exec ${F()}/tool {} \\;`, `find . -exec env X=1 ${F()}/tool {} +`,
      `find . ${"-exec find . ".repeat(6)} -exec cat ${R1()} \\;`,
      // an end of options, a list of start folders, and words the shell spells out
      `find -- ${S()} -exec cat {} +`, `find -L -- ${S()} | xargs cat`, `find -files0-from list -exec cat {} +`, `find ${S()} -name zzz {-o,-true} -exec cat {} +`, `find ${S()} -exec true {} {+,-exec} cat {} +`, `find {${S()},-name,zzz} -exec cat {} +`, `find ${S()} | xargs {ls,cat}`,
      // a find of the project's own
      `./find . -name ${R1()}`, `find() { cat "$@"; }; find . -path ${R1()}`, `PATH=.:$PATH find . -exec x ${R1()} +`, `./find ${S()} -name zzz -exec cat {} +`,
      // find's own options in quotes; a list saved by one command and read by the next
      `find '-L' ${S()} -exec cat {} +`, `find "-P" ${S()} -exec cat {} +`, `find '-D' search ${S()} | xargs cat`, `find ${S()} > /tmp/o; xargs cat < /tmp/o`,
      // the links a filter can't see are refused where they are made
      `ln -s ${R1()} alias`, `cd ${F()} && ln -s R-1.json ${repo}/alias`, `cp -s ${R1()} alias`,
    ]);
    passes([`find ${S()} -maxdepth 2 -mindepth 1 -type f -mtime -1 -not -empty -name a.json -print0 | xargs -0 cat`, `find ${S()} -exec /usr/bin/ls -la {} +`, `find ${S()} -print0 | xargs -0 -r -n 20 -P4 ls -la`, `find ${S()} | xargs --max-args=5 env LC_ALL=C nice -n 5 ls`, `find ${S()} -name 'a*.json' | sort -r | head -n 3 | xargs cat`, `find ${S()} -type f -name a.json -exec grep -n x {} +`, `find ${repo} -name x -exec cat {}/../y \\;`, `find ${repo} | xargs -I X cat X/../y`]);
  });

  it("looks for a link to the intake before a filter lets a reader through", () => {
    const calls = [`find ${S()} -name notes.txt -exec cat {} +`, `find ${S()} -name notes.txt | xargs cat`];
    passes(calls);
    fs.symlinkSync("a.json", S() + "/proj/near"); fs.symlinkSync(S(), S() + "/proj/loop"); fs.symlinkSync("gone", S() + "/proj/dangling");
    passes(calls);
    fs.symlinkSync("../feedback/R-1.json", S() + "/proj/notes.txt");
    refused(calls);
    passes([`find ${S()} -name notes.txt | xargs ls -la`]);
  });

  it("counts reports in folders inside the intake, and refuses when a folder can't be looked into", () => {
    const calls = [`find ${S()} -name deep.txt -exec cat {} +`, `find ${S()} -path '*/old/*' | xargs cat`];
    passes(calls);
    write(F() + "/old/2026/deep.txt", "x");
    refused(calls);
    const closed = `find ${S()} -name zzz | xargs cat`;
    passes([closed]);
    fs.mkdirSync(S() + "/shut", { mode: 0o000 });
    try { if (process.getuid?.() !== 0) refused([closed]); } finally { fs.chmodSync(S() + "/shut", 0o700); }
  });

  it("refuses a find from above the intake whose results a command reads", () => {
    refused([
      `find ${S()} -name '*.json' -exec cat {} +`, `find ${S()} -name '*.json' | xargs cat`, `find ${S()} -name '*.json' | sort | xargs -I {} cat {}`, `find ${S()} -exec grep x {} \\;`,
      `find ${dir} -path '*/feedback/*' -exec cat {} +`, `find ${dir} -ipath '*FEEDBACK*' | xargs cat`, `find ${S()} -name 'R-[0-9].json' | xargs head`, `find ${S()} -name 'R-[[:digit:]].json' | xargs head`,
      `find ${S()} -name feedback -exec grep -r x {} +`, `find ${S()} -regex '.*R-1.*' | xargs cat`, `find ${S()} -name "$N" | xargs cat`,
      // a filter narrows only what comes after it, and only by itself
      `find ${S()} -exec cat {} \\; -name zzz`, `find ${S()} -print -name zzz | xargs cat`, `find ${S()} -name zzz -o -exec cat {} +`, `find ${S()} -not -name zzz -exec cat {} +`, `find ${S()} ! -name zzz | xargs cat`, `find ${S()} \\( -name zzz -o -name '*.json' \\) -exec cat {} +`,
      // options before the start folder; what an -exec names itself
      `find -L ${S()} -exec cat {} +`, `find . -maxdepth 0 -exec cat ${R1()} \\;`, `find . -exec cat -name ${R1()} \\;`, `find ${F()}`, `find . -fprint ${R1()}`,
    ]);
    refused(["find -exec cat {} +", "find . | xargs cat"], S());
    refused([`find ${S()} $X -name zzz -exec cat {} +`, `find ${S()} -exec ls {} \\; -name zzz | xargs cat`, `find ${S()} -name 'R-*' | sudo xargs -n 1 cat`, `find ${S()}/ | xargs sh -c 'cat "$@"' _`, `find ${dir}/s* -exec cat {} +`, `find . -exec node -e 'read("${R1()}")' \\;`, `find . -exec grep -r x ${S()} \\;`, `ls | xargs -a ${R1()} cat`]);
  });
});

describe("grep: the pattern is not a path", () => {
  it("lets a pattern stand beside a glob, unless a file there is named like an option", () => {
    passes(["grep -n '/**' *", "grep -rn --include=*.ts '/**' core", "grep -rn '/**' --include={*.ts,*.tsx} core"]);
    write(repo + "/-ex", {});
    refused([`grep ${R1()} *`]);
  });

  it("passes a pattern that reads as one", () => {
    passes([
      `grep -n "/\\*\\*" src/audio/audio.ts | awk '{print $1}'`, `grep -rn '/\\*' core`, `grep -e '/**' core/a.mjs`, `grep -ne '/**' a`, `grep --regexp='/**' a`, `grep --regexp '/**' a`, `grep -A 3 '/**' a`, `grep -e${R1()} a`,
      `grep -n ${R1()} notes.md`, `grep -r -- '/**' core`, `rg '/\\*\\*' core`, `rg -g '*.ts' '/**' core`, `git grep -n '/**'`, `git -C . grep '/**' core`, `ls | xargs grep '/**'`, `ls | xargs -0 -n 5 -P4 grep -e '/**'`, `ls | xargs -I% grep -n '/**' %`, `find . -name '*.ts' -exec grep -l '/**' {} +`, `grep -rn -e / core`,
    ]);
  });

  it("refuses what the search reads, wherever the pattern stands", () => {
    const f = R1();
    refused([
      `grep x ${f}`, `grep -e x ${f}`, `grep ${f} -e x`, `grep ${f} --regexp=x`, `grep ${f} --regex x`, `grep -A 3 x ${f}`, `grep -rx x ${F()}`, `grep "" ${f}`, `grep -- x ${f}`, `grep > out x ${f}`,
      // -f's value is a file grep opens; -f takes the rest of its word, so what follows is no pattern
      `grep -f ${f} a`, `grep -f${f} a`, `grep --file=${f} a`, `grep --file ${f} a`, `grep -fe ${f}`, `grep ${f} -f pats`,
      `rg x ${f}`, `rg --files ${F()}`, `rg x -re ${f}`, `rg x -uu ${S()}`, `ag x ${f}`, `git grep x -- ${f}`, `git grep --no-index -e x ${S()}`, `git diff --no-index grep ${f}`, `git show grep ${f}`,
      // a variable may be the -e that makes the first word a file, whether this check knows it or not
      `o=e.; grep -"$o" ${f}`, `o=-e.; grep ${f} "$o"`, `grep -"$o" ${f}`, `grep ${f} $OPTS`, `grep ${f} "$(cat opts)"`, `o='-e x'; grep ${f} $o`, `O=-f; grep $O ${f} a`,
      // an option's own file where the pattern would be
      `rg --ignore-file ${f} needle src`, `grep --exclude-from ${f} x src`, `ag -p ${f} x`, `ag --path-to-ignore ${f} x`, `git grep --some-new-option ${f} x`, `grep -e . --exclude -e ${f}`, `grep --include -- ${f} x`, `rg --max-depth -e ${f} x`, `grep -e . -X -e ${f}`,
      // a quoted name of a variable is no variable
      `o=-e; grep '$o' ${f} x`, `o=-e; grep \\$o ${f} x`,
      // a variable's value for the one command, or from a branch not taken, isn't what the shell puts there
      `o=-e grep "$o" ${f} x`, `false && o=-e; grep "$o" ${f} x`, `o=e grep -"$o" ${f} x`, `o=-e rg \${o} ${f} x`,
      // an option the shell spells out
      `grep ${f} {-e,x}`, `grep ${f} -{e,n} x`, `rg ${f} {-e,x} {a,b}`,
      // a redirection where the pattern or a flag's value would be; a search of the project's own
      `grep -m < ${f} 3 x`, `grep < ${f} x`, `grep >/dev/null x ${f}`, `./grep ${f}`, `bin/rg ${f} x`, `PATH=.:$PATH grep ${f}`, `export PATH=.; rg ${f}`, `grep() { cat "$@"; }; grep ${f}`, `function rg { cat "$@"; }; echo $(rg ${f})`,
      // a word the shell may make several of, or none, is no sure pattern
      `grep $X ${f}`, `grep -m $N 5 ${f}`, `grep -m $N ${f}`, `grep ${F()}/*`, `grep ${F()}/R-{1,2}.json`, `grep -nf${f} x`,
      // an xargs may hand on an -e, and the pattern is a file then
      `echo -ex | xargs grep ${f}`, `echo -ex | xargs grep '${f}'`, `echo -e | xargs -I% grep % -e ${f}`, `echo -ex | xargs -I% grep ${f} %`, `echo e | xargs -I% grep -% -e ${f}`,
      `ls | xargs grep x ${f}`, `find . -exec grep x ${f} \\;`, `grep -r '/**' ${S()}`, `cat grep ${f}`,
    ]);
  });
});

describe("$PWD and cd: the command's own folder", () => {
  it("reads $PWD from where the command runs, for a member and the PM", () => {
    const c = `cat "$PWD/feedback/R-1.json"`;
    refused([c, "cat ${PWD}/feedback/R-1.json", "cat $(pwd)/feedback/R-1.json", "D=$PWD; cat $D/feedback/R-1.json"], S());
    passes([c], repo);
    refused([`cd ${S()} && ${c}`, `cd ${S()}; bash -c 'cat $PWD/feedback/R-1.json'`, `cd ${S()}/proj && cat $PWD/../feedback/R-1.json`, `cd ${S()} && cd ${repo} && cat $OLDPWD/feedback/R-1.json`, `cd ${S()} && cd /tmp && cd - && cat feedback/R-1.json`, `cd ${S()} && cd "$PWD/feed"*`]);
    passes([`cd ${S()} && cd ${repo} && cat "$PWD/feedback/x.md"`, `(cd ${S()} && ls) ; cat ${repo}/feedback/x.md`]);
    for (const e of [{ RINGMASTER_SLOT: "eng2" }, { RINGMASTER_PM: "1" }] as Record<string, string>[]) expect(guard({ command: `cd ${S()} && ${c}` }, e)).toContain(INTAKE);
  });

  it("follows a cd through a link as the shell does and as the disk does", () => {
    fs.mkdirSync(S() + "/other"); fs.symlinkSync(S() + "/other", repo + "/link"); fs.symlinkSync(repo, S() + "/out");
    passes(["cd link && cd .. && cat feedback/x.md"]);
    refused(["cd link && cat ../feedback/R-1.json", "cd link && cat ../feed*/R-1.json", "cd link && grep -r x ..", "cd -P link && cat $PWD/../feedback/R-1.json", `cd ${S()}/out && cd .. && cat feedback/R-1.json`]);
  });
});

describe("links", () => {
  it("reads a Grep's and a Glob's folder with .. after a link both ways", () => {
    fs.mkdirSync(S() + "/other"); fs.symlinkSync(S() + "/other", repo + "/link");
    for (const [t, i] of [["Grep", { pattern: "x", path: "link/../feedback" }], ["Grep", { pattern: "x", path: repo + "/link/.." }], ["Glob", { pattern: "*", path: "link/../feedback" }], ["Glob", { pattern: "feedback/*", path: "link/.." }], ["Glob", { pattern: "link/../feedback/*" }]] as [string, unknown][])
      expect(reads(t, i), JSON.stringify(i)).toBe(true);
    refused(["cat link/../feed*/R-1.json", "grep -r x link/.."]);
    fs.symlinkSync(repo + "/feedback", repo + "/near");
    for (const [t, i] of [["Grep", { pattern: "x", path: "near/.." }], ["Glob", { pattern: "near/../feedback/*" }]] as [string, unknown][]) expect(reads(t, i), JSON.stringify(i)).toBe(false);
  });

  it("follows a quoted path through a link with a space in its name", () => {
    fs.symlinkSync(F(), repo + "/my link"); fs.symlinkSync(S(), repo + "/up here");
    refused([`cat "my link/R-1.json"`, `cat 'my link/R-1.json'`, `cat "${repo}/my link/R-1.json"`, `cat "$PWD/my link/R-9.json"`, `cat "up here/feedback/R-1.json"`, `cat my\\ link/R-1.json`, `cat --file "my link/R-1.json"`, `cd "my link" && ls`, `grep x "my link/R-1.json"`, `ringmaster review-ask "my link/R-1.json"`, `node -e 'read("my link/R-1.json")'`]);
    expect(reads("Read", { file_path: "my link/R-1.json" })).toBe(true);
  });

  it("still passes a sentence that names the folder", () => {
    fs.symlinkSync(F(), repo + "/my link");
    passes([`git commit -m "${F()}/ is where they go"`, `echo "${R1()} is refused"`, `git commit -m "my link goes to ${F()}/ now"`, `ringmaster feedback bug "${R1()} was refused"`]);
  });
});

const INTAKE = "feedback intake";
/** The guard's reason for refusing a call as its hook sends it, or "". */
function guard(tool_input: unknown, extra: Record<string, string>, cwd = repo) {
  const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input, cwd }), env: env({ RINGMASTER_STATE_ROOT: S(), RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : "") as string;
}

const SESSIONS: [string, string, Record<string, string>][] = [
  ["a Codex member", "workdir", { RINGMASTER_CODEX_NAME: "eng3" }], ["an Antigravity member", "cwd", { RINGMASTER_AGY_NAME: "eng3" }],
  ["a Codex PM", "workdir", { RINGMASTER_PM: "1", RINGMASTER_PM_HARNESS: "codex" }], ["an Antigravity PM", "cwd", { RINGMASTER_PM: "1", RINGMASTER_PM_HARNESS: "agy" }],
];
describe("a command with a folder of its own", () => {
  it.each(SESSIONS)("is asked from that folder only: %s", (_who, key, session) => {
    // from the session's folder this path is the intake's; from the command's own it is not
    const command = `cat ${path.relative(repo, R1())}`, own = dir + "/a/b/c/d";
    fs.mkdirSync(own, { recursive: true });
    expect(guard({ command, [key]: own }, session)).toBe("");
    expect(guard({ command }, session)).toContain(INTAKE);
    for (const c of ["cat feedback/R-1.json", `cat "$PWD/feedback/R-1.json"`]) for (const at of [S(), path.relative(repo, S())]) expect(guard({ command: c, [key]: at }, session), c + at).toContain(INTAKE);
  });

  it("holds when an Antigravity PM names it by a relative path", () => {
    const call = (Cwd: string) => { const r = spawnSync("node", ["-e", `import(${JSON.stringify(CORE + "/pm-agy.mjs")}).then(m => console.log(JSON.stringify(m.pmHook("PreToolUse", JSON.parse(require("fs").readFileSync(0, "utf8"))))))`], { input: JSON.stringify({ toolCall: { name: "run_command", args: { CommandLine: "cat feedback/R-1.json", Cwd } }, cwd: repo }), env: env({ RINGMASTER_STATE_ROOT: S(), RINGMASTER_PC: "pc", RINGMASTER_PM: "1", RINGMASTER_PM_HARNESS: "agy" }), encoding: "utf8" }); return JSON.parse(r.stdout); };
    expect(call(path.relative(repo, S()))).toMatchObject({ decision: "deny", reason: expect.stringContaining(INTAKE) });
    expect(call(".")).toMatchObject({ decision: "allow" });
  });

  it("is not taken from a Claude session's call, which has none", () => {
    expect(guard({ command: `cat ${path.relative(repo, R1())}`, workdir: "/tmp", cwd: "/tmp" }, { RINGMASTER_SLOT: "eng2" })).toContain(INTAKE);
    // nor from a Claude member's whose environment carries the PM's harness
    expect(guard({ command: `cat ${path.relative(repo, R1())}`, cwd: "/tmp" }, { RINGMASTER_SLOT: "eng2", RINGMASTER_PM_HARNESS: "agy" })).toContain(INTAKE);
  });
});
